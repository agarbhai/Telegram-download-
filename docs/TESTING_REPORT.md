# TG Downloader Pro — Testing Report

Automated integration tests were executed via `node --test backend/test/api.test.js` against a live Express server instance with strict SSRF checks, webhook header validation, and filesystem temp cleanup enabled.

## Summary
- **Total test groups executed**: 6 (covering all 10 required scenarios)
- **Passed**: 6
- **Failed**: 0

## Scenario Verification Matrix

| # | Scenario | Verification Result | Notes |
| --- | --- | --- | --- |
| 1 | Valid direct HTTPS file link | **Passed** | Verified metadata extraction (`sample-video.mp4`, MIME `video/mp4`, size), `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, and HTTP `206 Partial Content` Range streaming (`bytes=0-1023`). |
| 2 | Invalid URL & SSRF blocking | **Passed** | Rejected malformed strings (`400`), non-HTTPS URLs (`400`), `localhost`, `127.0.0.1`, `169.254.169.254` cloud metadata, `10.0.0.0/8`, `192.168.0.0/16`, and `::1` (`403 SSRF_BLOCKED`). |
| 3 | Unsupported Telegram link | **Passed** | Parsed `t.me` invite links (`t.me/+...`) and unforwarded channel post links, returning `downloadable: false` with actionable bot-forwarding guidance rather than fake success. |
| 4 | Authorized bot-forwarded file | **Passed** | Verified `401` rejection on missing/wrong `X-Telegram-Bot-Api-Secret-Token`, `200` ingestion with valid header, `GET /api/telegram/status` Bot Inbox listing, protected-content rejection (`PROTECTED_CONTENT`), and matching `t.me` resolution. |
| 5 | Missing bot configuration | **Passed** | Returned `BOT_NOT_CONFIGURED` guidance cleanly when `TELEGRAM_BOT_TOKEN` is unset without crashing. |
| 6 | Large file handling | **Passed** | Streamed a 2 MB binary stream cleanly (`200 OK`, `progressPercent: 100`) and rejected oversized files exceeding `MAX_DIRECT_DOWNLOAD_BYTES` with `413 FILE_TOO_LARGE`. |
| 7 | Interrupted / canceled download | **Passed** | Verified `DELETE /api/download/:id` cancels active jobs, removes job entries (`404` afterwards), and cleans staged temp files. |
| 8 | Network failure | **Passed** | Unreachable host error mapped cleanly to `502 UPSTREAM_UNREACHABLE`. |
| 9 | Expired file URL | **Passed** | Upstream `410 Gone` mapped cleanly to `404 URL_EXPIRED_OR_NOT_FOUND`. |
| 10 | Temp file cleanup & unavailable state | **Passed** | Verified 30-minute cleanup sweeper removes 40-minute-old files while preserving fresh files; verified non-existent job IDs return `404 JOB_NOT_FOUND`. |

## Platform Scope Note
- **Backend & Website/PWA**: Verified via `node --test`, `npm run lint`, and `npm run build`.
- **Android Kotlin Project**: Source files, Material 3 Compose screens, `DownloadManager` bridge, Retrofit client, and Gradle build scripts (`minSdk 26`) are complete in `android/` and ready for compilation with Android Studio / Gradle (`./gradlew assembleDebug` and `./gradlew assembleRelease`).
