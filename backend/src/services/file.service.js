import path from 'node:path';
import { sanitizeFilename } from '../utils/security.js';

const MIME_BY_EXTENSION = new Map([
  ['.mp4', 'video/mp4'],
  ['.mkv', 'video/x-matroska'],
  ['.webm', 'video/webm'],
  ['.mov', 'video/quicktime'],
  ['.mp3', 'audio/mpeg'],
  ['.flac', 'audio/flac'],
  ['.ogg', 'audio/ogg'],
  ['.wav', 'audio/wav'],
  ['.m4a', 'audio/mp4'],
  ['.pdf', 'application/pdf'],
  ['.zip', 'application/zip'],
  ['.rar', 'application/vnd.rar'],
  ['.7z', 'application/x-7z-compressed'],
  ['.tar', 'application/x-tar'],
  ['.gz', 'application/gzip'],
  ['.apk', 'application/vnd.android.package-archive'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
  ['.txt', 'text/plain'],
  ['.json', 'application/json'],
  ['.csv', 'text/csv'],
]);

const EXTENSION_BY_MIME = new Map([
  ['video/mp4', '.mp4'],
  ['video/webm', '.webm'],
  ['video/quicktime', '.mov'],
  ['video/x-matroska', '.mkv'],
  ['audio/mpeg', '.mp3'],
  ['audio/ogg', '.ogg'],
  ['audio/wav', '.wav'],
  ['audio/mp4', '.m4a'],
  ['application/pdf', '.pdf'],
  ['application/zip', '.zip'],
  ['application/vnd.android.package-archive', '.apk'],
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
  ['text/plain', '.txt'],
  ['application/json', '.json'],
]);

export function parseContentDispositionFilename(headerValue) {
  if (!headerValue || typeof headerValue !== 'string') return '';

  // Prefer RFC 5987 filename*=UTF-8''...
  const starMatch = headerValue.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')?([^;\r\n]+)/i);
  if (starMatch && starMatch[1]) {
    try {
      const cleaned = starMatch[1].trim().replace(/^["']|["']$/g, '');
      return sanitizeFilename(decodeURIComponent(cleaned), '');
    } catch {
      // Fallback to filename=
    }
  }

  const basicMatch = headerValue.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\r\n]+)/i);
  if (basicMatch) {
    const raw = (basicMatch[1] || basicMatch[2] || '').trim().replace(/^["']|["']$/g, '');
    return sanitizeFilename(raw, '');
  }

  return '';
}

export function inferFilenameFromUrl(urlObj, contentType = '') {
  const pathPart = urlObj.pathname.split('/').filter(Boolean).pop() || '';
  let decoded = '';
  try {
    decoded = decodeURIComponent(pathPart);
  } catch {
    decoded = pathPart;
  }

  let candidate = sanitizeFilename(decoded, '');
  const normalizedMime = String(contentType || '').split(';')[0].trim().toLowerCase();

  if (!candidate) {
    const ext = EXTENSION_BY_MIME.get(normalizedMime) || '.bin';
    candidate = `file_${Date.now()}${ext}`;
  } else if (!path.extname(candidate) && EXTENSION_BY_MIME.has(normalizedMime)) {
    candidate = `${candidate}${EXTENSION_BY_MIME.get(normalizedMime)}`;
  }

  return sanitizeFilename(candidate, 'download.bin');
}

export function normalizeMimeType(rawMime, filename = '') {
  const cleaned = String(rawMime || '').split(';')[0].trim().toLowerCase();
  if (cleaned && cleaned !== 'application/octet-stream' && cleaned !== 'binary/octet-stream') {
    return cleaned;
  }
  const ext = path.extname(filename).toLowerCase();
  return MIME_BY_EXTENSION.get(ext) || cleaned || 'application/octet-stream';
}

export function classifyFileCategory(mimeType, filename = '') {
  const mime = String(mimeType || '').toLowerCase();
  const ext = path.extname(filename).toLowerCase();

  if (mime.startsWith('video/') || ['.mp4', '.mkv', '.webm', '.mov', '.avi'].includes(ext)) return 'Video';
  if (mime.startsWith('audio/') || ['.mp3', '.flac', '.ogg', '.wav', '.m4a'].includes(ext)) return 'Audio';
  if (mime.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext)) return 'Image';
  if (ext === '.apk' || mime === 'application/vnd.android.package-archive') return 'Android Package';
  if (
    mime === 'application/pdf' ||
    mime.startsWith('text/') ||
    ['.pdf', '.doc', '.docx', '.txt', '.csv', '.md'].includes(ext)
  ) {
    return 'Document';
  }
  if (['.zip', '.rar', '.7z', '.tar', '.gz'].includes(ext) || mime.includes('zip') || mime.includes('compressed')) {
    return 'Archive';
  }
  return 'File';
}

export function buildContentDisposition(filename) {
  const safe = sanitizeFilename(filename, 'download.bin');
  const asciiFallback = safe.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(safe);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
