# TG Downloader Pro — API Documentation

All endpoints return JSON (`{ "ok": true, "data": ... }` or `{ "ok": false, "error": { "code", "message", "details" } }`) except `GET /api/download/:id/file`, which streams raw binary bytes.

## 1. `GET /api/health`
Returns server health, uptime, temp cleanup metrics, and bot configuration readiness (never exposes secrets).

## 2. `POST /api/download/resolve`
Validates a direct HTTPS URL, `t.me` post URL, or `tg_...` bot file token and inspects metadata.
- **Body**: `{ "url": "https://example.com/archive.zip" }`
- **Response (`200`)**:
  ```json
  {
    "ok": true,
    "data": {
      "downloadable": true,
      "sourceMethod": "direct_https",
      "sourceLabel": "Direct HTTPS",
      "fileName": "archive.zip",
      "fileSize": 10485760,
      "mimeType": "application/zip",
      "category": "Archive",
      "supportsRange": true
    }
  }
  ```

## 3. `POST /api/download/start`
Creates a tracked download session and returns the streaming file URL.
- **Body**: `{ "url": "https://example.com/archive.zip", "fileName": "custom.zip" }`
- **Response (`201`)**: Job object containing `id`, `status`, `streamUrl` (`/api/download/:id/file`), `supportsRange`, and `totalBytes`.

## 4. `GET /api/download/:id`
Returns real-time transfer progress (`status`, `downloadedBytes`, `totalBytes`, `progressPercent`, `speedBytesPerSec`, `etaSeconds`).

## 5. `GET /api/download/:id/file`
Streams the authorized file with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Accept-Ranges`, and `206 Partial Content` support when `Range: bytes=...` is requested.

## 6. `DELETE /api/download/:id`
Cancels an active download stream and removes any temporary file immediately.

## 7. `POST /api/telegram/webhook`
Strict Telegram webhook receiver. Requires `X-Telegram-Bot-Api-Secret-Token` header matching `TELEGRAM_WEBHOOK_SECRET`. Extracts accessible attachments (`document`, `video`, `audio`, `photo`, `animation`, `voice`) and rejects protected content.

## 8. `GET /api/telegram/status`
Returns bot configuration status, webhook diagnostics, and the list of recent bot-forwarded files (`tg_...` tokens) ready for preview and download.
