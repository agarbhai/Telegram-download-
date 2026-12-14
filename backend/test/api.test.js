import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { env } from '../src/config/env.js';
import { createApp } from '../src/server.js';
import { sweepExpiredTempFiles } from '../src/utils/fileCleanup.js';
import { isPrivateOrReservedIp, validatePublicUrl } from '../src/utils/security.js';

const PUBLIC_TEST_DNS = async () => [{ address: '93.184.216.34', family: 4 }];
const LARGE_TEST_PAYLOAD = Buffer.alloc(2 * 1024 * 1024, 0x41); // 2 MB binary test stream
const ORIGINAL_FETCH = globalThis.fetch;

let server;
let baseUrl;
let cleanupHandle;

function makeMockReadableStream(buffer, chunkSize = 65536) {
  return new ReadableStream({
    start(controller) {
      for (let offset = 0; offset < buffer.length; offset += chunkSize) {
        controller.enqueue(new Uint8Array(buffer.subarray(offset, offset + chunkSize)));
      }
      controller.close();
    },
  });
}

before(async () => {
  // Set test webhook secret without leaking any real secret
  process.env.TELEGRAM_WEBHOOK_SECRET = 'test_webhook_secret_token_123';

  // Intercept only external upstream test hosts while passing local Express test requests through
  globalThis.fetch = async (input, init = {}) => {
    const urlStr = typeof input === 'string' ? input : input.url;

    if (urlStr.startsWith(baseUrl)) {
      return ORIGINAL_FETCH(input, init);
    }

    if (urlStr === 'https://files.example.test/sample-video.mp4') {
      const rangeHeader = init.headers?.Range || init.headers?.range;
      if (init.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: {
            'content-type': 'video/mp4',
            'content-length': String(LARGE_TEST_PAYLOAD.length),
            'accept-ranges': 'bytes',
            'content-disposition': 'attachment; filename="sample-video.mp4"',
          },
        });
      }
      if (rangeHeader) {
        const match = String(rangeHeader).match(/bytes=(\d+)-(\d*)/);
        const start = match ? Number.parseInt(match[1], 10) : 0;
        const end = match && match[2] ? Number.parseInt(match[2], 10) : LARGE_TEST_PAYLOAD.length - 1;
        const slice = LARGE_TEST_PAYLOAD.subarray(start, end + 1);
        return new Response(makeMockReadableStream(slice), {
          status: 206,
          headers: {
            'content-type': 'video/mp4',
            'content-length': String(slice.length),
            'content-range': `bytes ${start}-${end}/${LARGE_TEST_PAYLOAD.length}`,
            'accept-ranges': 'bytes',
          },
        });
      }
      return new Response(makeMockReadableStream(LARGE_TEST_PAYLOAD), {
        status: 200,
        headers: {
          'content-type': 'video/mp4',
          'content-length': String(LARGE_TEST_PAYLOAD.length),
          'accept-ranges': 'bytes',
        },
      });
    }

    if (urlStr === 'https://files.example.test/expired.zip') {
      return new Response(null, { status: 410 });
    }

    if (urlStr === 'https://files.example.test/huge.iso') {
      return new Response(null, {
        status: 200,
        headers: {
          'content-type': 'application/octet-stream',
          'content-length': String(5 * 1024 * 1024 * 1024), // 5 GB exceeds 2 GB cap
        },
      });
    }

    if (urlStr === 'https://unreachable.example.test/file.bin') {
      throw new TypeError('fetch failed: connect ECONNREFUSED');
    }

    if (urlStr.startsWith('https://api.telegram.org/bot') && urlStr.includes('/getFile')) {
      return new Response(
        JSON.stringify({
          ok: true,
          result: {
            file_id: 'BQACAgIAAxkBAAM',
            file_unique_id: 'AgAD_tg_test_01',
            file_size: 16,
            file_path: 'documents/test_report.pdf',
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (urlStr.startsWith('https://api.telegram.org/file/bot')) {
      const pdfBytes = Buffer.from('%PDF-1.4\nTG_TEST', 'utf8');
      return new Response(makeMockReadableStream(pdfBytes, 8), {
        status: 200,
        headers: {
          'content-type': 'application/pdf',
          'content-length': String(pdfBytes.length),
        },
      });
    }

    return ORIGINAL_FETCH(input, init);
  };

  const created = createApp({
    downloadOptions: {
      requireHttps: true,
      dnsLookupFn: PUBLIC_TEST_DNS,
      rateLimitMaxRequests: 500,
    },
  });
  cleanupHandle = created.cleanup;

  await new Promise((resolve) => {
    server = created.app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  globalThis.fetch = ORIGINAL_FETCH;
  cleanupHandle?.stop();
  await new Promise((resolve) => server?.close(resolve));
});

test('Scenario 0: Health endpoint returns OK without leaking secrets', async () => {
  const res = await fetch(`${baseUrl}/api/health`);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'tg-downloader-pro-backend');
  assert.equal('telegramBotToken' in body, false);
});

test('Scenario 1 & 6: Direct HTTPS resolve, 2 MB streaming download, Content-Disposition, and Range 206 resume', async () => {
  const resolveRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://files.example.test/sample-video.mp4' }),
  });
  assert.equal(resolveRes.status, 200);
  const resolved = await resolveRes.json();
  assert.equal(resolved.ok, true);
  assert.equal(resolved.data.downloadable, true);
  assert.equal(resolved.data.fileName, 'sample-video.mp4');
  assert.equal(resolved.data.fileSize, LARGE_TEST_PAYLOAD.length);
  assert.equal(resolved.data.mimeType, 'video/mp4');
  assert.equal(resolved.data.supportsRange, true);

  const startRes = await fetch(`${baseUrl}/api/download/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://files.example.test/sample-video.mp4' }),
  });
  assert.equal(startRes.status, 201);
  const started = await startRes.json();
  const jobId = started.data.id;

  // Test HTTP Range partial request (bytes=0-1023)
  const rangeRes = await fetch(`${baseUrl}${started.data.streamUrl}`, {
    headers: { Range: 'bytes=0-1023' },
  });
  assert.equal(rangeRes.status, 206);
  assert.match(rangeRes.headers.get('content-disposition') || '', /sample-video\.mp4/);
  assert.equal(rangeRes.headers.get('x-content-type-options'), 'nosniff');
  const partialBuf = Buffer.from(await rangeRes.arrayBuffer());
  assert.equal(partialBuf.length, 1024);

  // Full 2 MB stream check
  const fullRes = await fetch(`${baseUrl}${started.data.streamUrl}`);
  assert.equal(fullRes.status, 200);
  const fullBuf = Buffer.from(await fullRes.arrayBuffer());
  assert.equal(fullBuf.length, LARGE_TEST_PAYLOAD.length);

  const statusRes = await fetch(`${baseUrl}/api/download/${jobId}`);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.data.status, 'completed');
  assert.equal(statusJson.data.progressPercent, 100);
});

test('Scenario 2: Invalid URLs, non-HTTPS URLs, and SSRF private/metadata targets are blocked', async () => {
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true);
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
  assert.equal(isPrivateOrReservedIp('10.12.0.5'), true);
  assert.equal(isPrivateOrReservedIp('192.168.1.50'), true);
  assert.equal(isPrivateOrReservedIp('::1'), true);
  assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);

  await assert.rejects(() => validatePublicUrl('https://169.254.169.254/latest/meta-data/'), {
    code: 'SSRF_BLOCKED',
  });

  for (const badUrl of [
    'not-a-valid-url',
    'http://files.example.test/insecure.zip',
    'https://localhost/secret.txt',
    'https://127.0.0.1/internal.bin',
  ]) {
    const res = await fetch(`${baseUrl}/api/download/resolve`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: badUrl }),
    });
    assert.equal(res.ok, false);
    assert.ok(res.status === 400 || res.status === 403);
  }
});

test('Scenario 3 & 5: Unsupported t.me links and missing bot config return honest guidance', async () => {
  const postRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://t.me/samplechannel/42' }),
  });
  assert.equal(postRes.status, 200);
  const postJson = await postRes.json();
  assert.equal(postJson.data.downloadable, false);
  assert.equal(postJson.data.reason, 'BOT_NOT_CONFIGURED');
  assert.ok(Array.isArray(postJson.data.guidance) && postJson.data.guidance.length > 0);

  const inviteRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://t.me/+AbCdEfGhIjK' }),
  });
  const inviteJson = await inviteRes.json();
  assert.equal(inviteJson.data.downloadable, false);
  assert.equal(inviteJson.data.reason, 'UNSUPPORTED_TELEGRAM_LINK');
});

test('Scenario 4: Strict Telegram webhook verification, protected content rejection, and Bot file streaming', async () => {
  // Reject missing secret header
  const unauthRes = await fetch(`${baseUrl}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ update_id: 1 }),
  });
  assert.equal(unauthRes.status, 401);

  // Accept valid secret header over HTTP POST /api/telegram/webhook
  const validWebhookRes = await fetch(`${baseUrl}/api/telegram/webhook`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-telegram-bot-api-secret-token': 'test_webhook_secret_token_123',
    },
    body: JSON.stringify({
      update_id: 999,
      message: {
        message_id: 77,
        forward_from_chat: { id: -100555666, username: 'verifiedchan', title: 'Verified Channel' },
        forward_from_message_id: 77,
        document: {
          file_id: 'BQACAgIAAxkBAAM_HTTP',
          file_unique_id: 'AgAD_tg_http_01',
          file_name: 'webhook_doc.pdf',
          mime_type: 'application/pdf',
          file_size: 1024,
        },
      },
    }),
  });
  assert.equal(validWebhookRes.status, 200);
  const validWebhookJson = await validWebhookRes.json();
  assert.equal(validWebhookJson.data.stored, true);

  const tgStatusRes = await fetch(`${baseUrl}/api/telegram/status`);
  assert.equal(tgStatusRes.status, 200);
  const tgStatusJson = await tgStatusRes.json();
  assert.ok(tgStatusJson.data.recentFiles.some((f) => f.fileName === 'webhook_doc.pdf'));

  const { telegramService } = await import('../src/services/telegram.service.js');

  const protectedOutcome = telegramService.processWebhookUpdate({
    update_id: 1001,
    message: {
      message_id: 55,
      has_protected_content: true,
      forward_from_chat: { id: -100112233, username: 'protectedchan', title: 'Protected' },
      forward_from_message_id: 55,
      document: { file_id: 'f1', file_unique_id: 'u1', file_name: 'secret.pdf', file_size: 100 },
    },
  });
  assert.equal(protectedOutcome.stored, false);
  assert.equal(protectedOutcome.reason, 'PROTECTED_CONTENT');

  const validOutcome = telegramService.processWebhookUpdate({
    update_id: 1002,
    message: {
      message_id: 88,
      forward_from_chat: { id: -100998877, username: 'publicreleases', title: 'Public Releases' },
      forward_from_message_id: 88,
      document: {
        file_id: 'BQACAgIAAxkBAAM',
        file_unique_id: 'AgAD_tg_test_01',
        file_name: 'test_report.pdf',
        mime_type: 'application/pdf',
        file_size: 16,
      },
    },
  });
  assert.equal(validOutcome.stored, true);
  const botToken = validOutcome.item.token;
  assert.match(botToken, /^tg_/);

  // Resolving matching t.me link now finds the authorized bot-forwarded entry!
  const matchedRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://t.me/publicreleases/88' }),
  });
  const matchedJson = await matchedRes.json();
  assert.equal(matchedJson.data.downloadable, true);
  assert.equal(matchedJson.data.sourceMethod, 'telegram_bot');
  assert.equal(matchedJson.data.fileName, 'test_report.pdf');
});

test('Scenario 6b, 7, 8, 9, 10: Oversized reject, cancel/delete, unreachable host, expired URL, and temp cleanup', async () => {
  // Oversized file (>2 GB)
  const hugeRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://files.example.test/huge.iso' }),
  });
  assert.equal(hugeRes.status, 413);

  // Unreachable host
  const netErrRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://unreachable.example.test/file.bin' }),
  });
  assert.equal(netErrRes.status, 502);

  // Expired URL (410)
  const expiredRes = await fetch(`${baseUrl}/api/download/resolve`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://files.example.test/expired.zip' }),
  });
  assert.equal(expiredRes.status, 404);

  // Start & Cancel job (DELETE /api/download/:id)
  const startRes = await fetch(`${baseUrl}/api/download/start`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ url: 'https://files.example.test/sample-video.mp4' }),
  });
  const started = await startRes.json();
  const delRes = await fetch(`${baseUrl}/api/download/${started.data.id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
  const afterDel = await fetch(`${baseUrl}/api/download/${started.data.id}`);
  assert.equal(afterDel.status, 404);

  // Temp cleanup deletes files older than 30 minutes and keeps fresh ones
  const stalePath = path.join(env.paths.tempDir, 'stale_test_file.tmp');
  const freshPath = path.join(env.paths.tempDir, 'fresh_test_file.tmp');
  await fs.mkdir(env.paths.tempDir, { recursive: true });
  await fs.writeFile(stalePath, 'old');
  await fs.writeFile(freshPath, 'new');
  const fortyMinutesAgo = new Date(Date.now() - 40 * 60 * 1000);
  await fs.utimes(stalePath, fortyMinutesAgo, fortyMinutesAgo);

  const removed = await sweepExpiredTempFiles(env.paths.tempDir, 30 * 60 * 1000);
  assert.ok(removed >= 1);
  await assert.rejects(() => fs.stat(stalePath));
  const freshStat = await fs.stat(freshPath);
  assert.equal(freshStat.isFile(), true);
  await fs.unlink(freshPath);
});
