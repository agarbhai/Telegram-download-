import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata',
  'instance-data',
]);

const EXECUTABLE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.com',
  '.msi',
  '.scr',
  '.pif',
  '.vbs',
  '.vbe',
  '.ps1',
  '.sh',
  '.bash',
  '.csh',
  '.hta',
  '.jar',
]);

const EXECUTABLE_MIME_TYPES = new Set([
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-dosexec',
  'application/x-sh',
  'application/x-shellscript',
  'application/x-csh',
  'application/x-bat',
]);

function ipv4ToInt(ip) {
  const parts = ip.split('.').map((part) => Number.parseInt(part, 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return null;
  }
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function inCidrV4(ipInt, networkStr, maskBits) {
  const netInt = ipv4ToInt(networkStr);
  if (netInt === null || ipInt === null) return false;
  const mask = maskBits === 0 ? 0 : (~0 << (32 - maskBits)) >>> 0;
  return (ipInt & mask) === (netInt & mask);
}

export function isPrivateOrReservedIp(ip) {
  if (!ip || typeof ip !== 'string') return true;
  const trimmed = ip.trim().toLowerCase();

  // Handle IPv4-mapped IPv6 like ::ffff:127.0.0.1
  if (trimmed.startsWith('::ffff:')) {
    const mapped = trimmed.slice(7);
    if (net.isIPv4(mapped)) {
      return isPrivateOrReservedIp(mapped);
    }
  }

  if (net.isIPv4(trimmed)) {
    const ipInt = ipv4ToInt(trimmed);
    if (ipInt === null) return true;
    return (
      inCidrV4(ipInt, '0.0.0.0', 8) || // Current network
      inCidrV4(ipInt, '10.0.0.0', 8) || // RFC1918 private
      inCidrV4(ipInt, '100.64.0.0', 10) || // CGNAT
      inCidrV4(ipInt, '127.0.0.0', 8) || // Loopback
      inCidrV4(ipInt, '169.254.0.0', 16) || // Link-local / Cloud metadata
      inCidrV4(ipInt, '172.16.0.0', 12) || // RFC1918 private
      inCidrV4(ipInt, '192.0.0.0', 24) || // IETF protocol
      inCidrV4(ipInt, '192.0.2.0', 24) || // TEST-NET-1
      inCidrV4(ipInt, '192.168.0.0', 16) || // RFC1918 private
      inCidrV4(ipInt, '198.18.0.0', 15) || // Benchmarking
      inCidrV4(ipInt, '198.51.100.0', 24) || // TEST-NET-2
      inCidrV4(ipInt, '203.0.113.0', 24) || // TEST-NET-3
      inCidrV4(ipInt, '224.0.0.0', 4) || // Multicast
      inCidrV4(ipInt, '240.0.0.0', 4) // Reserved / Broadcast
    );
  }

  if (net.isIPv6(trimmed)) {
    const normalized = trimmed.split('%')[0];
    if (normalized === '::' || normalized === '::1') return true;
    // Unique local fc00::/7 (fc.. or fd..)
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    // Link-local fe80::/10
    if (/^fe[89ab][0-9a-f]:/i.test(normalized)) return true;
    // Multicast ff00::/8
    if (normalized.startsWith('ff')) return true;
    return false;
  }

  return true;
}

export class SecurityValidationError extends Error {
  constructor(message, code = 'SECURITY_VALIDATION_ERROR', statusCode = 400) {
    super(message);
    this.name = 'SecurityValidationError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

export async function validatePublicUrl(rawUrl, options = {}) {
  const { requireHttps = true, dnsLookupFn = dns.lookup } = options;

  if (typeof rawUrl !== 'string') {
    throw new SecurityValidationError('URL must be a text string.', 'INVALID_URL', 400);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new SecurityValidationError('URL is empty or exceeds maximum length (2048 chars).', 'INVALID_URL', 400);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new SecurityValidationError('Please enter a valid URL starting with https://.', 'INVALID_URL', 400);
  }

  if (parsed.username || parsed.password) {
    throw new SecurityValidationError('URLs with embedded credentials are not permitted.', 'INVALID_URL', 400);
  }

  const allowedProtocols = requireHttps ? ['https:'] : ['https:', 'http:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    const msg = requireHttps
      ? 'Only secure HTTPS URLs are permitted for direct downloads.'
      : 'Only HTTP and HTTPS URLs are supported.';
    throw new SecurityValidationError(msg, 'UNSUPPORTED_PROTOCOL', 400);
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new SecurityValidationError(
      'Local, private, and internal network addresses are blocked for security.',
      'SSRF_BLOCKED',
      403
    );
  }

  // If hostname is a literal IP address, check immediately
  if (net.isIP(hostname)) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new SecurityValidationError(
        'Private, loopback, and cloud metadata IP addresses are blocked.',
        'SSRF_BLOCKED',
        403
      );
    }
    return { url: parsed, resolvedAddresses: [hostname] };
  }

  // Resolve DNS and inspect every returned IP address
  let records;
  try {
    records = await dnsLookupFn(hostname, { all: true, verbatim: true });
  } catch {
    throw new SecurityValidationError(
      `Could not resolve domain "${hostname}". Please check the URL and try again.`,
      'DNS_RESOLUTION_FAILED',
      422
    );
  }

  if (!Array.isArray(records) || records.length === 0) {
    throw new SecurityValidationError(`Domain "${hostname}" returned no IP addresses.`, 'DNS_RESOLUTION_FAILED', 422);
  }

  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new SecurityValidationError(
        'The target domain resolves to a restricted private or metadata network address.',
        'SSRF_BLOCKED',
        403
      );
    }
  }

  return {
    url: parsed,
    resolvedAddresses: records.map((r) => r.address),
  };
}

export function sanitizeFilename(rawName, fallbackName = 'download.bin') {
  const base = typeof rawName === 'string' ? rawName : '';
  // Strip any path segments and control characters
  const stripped = base
    .replace(/[\r\n\0<>:"/\\|?*]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim()
    .replace(/^\.+|\.+$/g, '');

  const candidate = stripped || fallbackName;
  if (candidate.length <= 160) return candidate;

  const ext = path.extname(candidate).slice(0, 16);
  const stem = path.basename(candidate, ext).slice(0, 140);
  return `${stem}${ext}`;
}

export function validateFileTypeSafety(filename, mimeType) {
  const ext = path.extname(filename || '').toLowerCase();
  const normalizedMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (EXECUTABLE_EXTENSIONS.has(ext) || EXECUTABLE_MIME_TYPES.has(normalizedMime)) {
    throw new SecurityValidationError(
      `Executable files (${ext || normalizedMime}) are blocked for safety.`,
      'BLOCKED_FILE_TYPE',
      415
    );
  }
}

export function resolveSafeTempPath(tempDir, filename) {
  const baseDir = path.resolve(tempDir);
  const safeName = sanitizeFilename(filename, `file_${crypto.randomBytes(6).toString('hex')}.bin`);
  const resolved = path.resolve(baseDir, safeName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new SecurityValidationError('Invalid file storage path.', 'PATH_TRAVERSAL_BLOCKED', 400);
  }
  return resolved;
}

export function verifyWebhookSecret(providedHeader, expectedSecret) {
  if (!expectedSecret || typeof providedHeader !== 'string' || !providedHeader) {
    return false;
  }
  const providedDigest = crypto.createHash('sha256').update(providedHeader).digest();
  const expectedDigest = crypto.createHash('sha256').update(expectedSecret).digest();
  return crypto.timingSafeEqual(providedDigest, expectedDigest);
}

export function sanitizeText(value, maxLength = 300) {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, maxLength);
}
