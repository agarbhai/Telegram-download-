# Backend Deployment Guide

The `backend/` directory is a standalone Node.js (v20+) and Express.js application ready for Cloud Run, Railway, Render, Fly.io, or any VPS behind an HTTPS reverse proxy.

## 1. Environment Variables
Copy `backend/.env.example` to `backend/.env` (or configure environment secrets in your cloud provider):

| Variable | Required | Description |
| --- | --- | --- |
| `PORT` | Yes | HTTP listen port (default `3000`) |
| `NODE_ENV` | Yes | Set to `production` for HTTPS redirect & strict CORS |
| `APP_URL` | Recommended | Public HTTPS URL of your deployment |
| `TELEGRAM_BOT_TOKEN` | For Bot API | Token from `@BotFather` |
| `TELEGRAM_WEBHOOK_SECRET` | For Bot API | Secret verified via `X-Telegram-Bot-Api-Secret-Token` |
| `ALLOWED_ORIGINS` | Recommended | Comma-separated origin URLs allowed for CORS |
| `REQUIRE_HTTPS_SOURCES` | Recommended | `true` to reject non-HTTPS direct links |
| `TEMP_RETENTION_MS` | Optional | Temp file lifetime in ms (`1800000` = 30 minutes) |
| `MAX_DIRECT_DOWNLOAD_BYTES` | Optional | Max direct stream size (`2147483648` = 2 GB) |

## 2. Production Start Command
```bash
cd backend
npm install --omit=dev
NODE_ENV=production npm start
```
The production entry point is `backend/src/server.js`.

## 3. Temporary Storage & Cleanup
- Direct HTTPS links stream directly to the client without buffering into RAM or disk.
- Telegram Bot `getFile` downloads stage into `backend/temp/` and are automatically deleted by the background scheduler **30 minutes** after creation (or immediately when `DELETE /api/download/:id` is called).
- Ensure `backend/temp/` is writable on your container/host.

## 4. Health Checks & Monitoring
Configure your load balancer or platform health check against:
- `GET /api/health` -> returns `200 OK` with uptime, cleanup stats, and boolean bot readiness flags.
