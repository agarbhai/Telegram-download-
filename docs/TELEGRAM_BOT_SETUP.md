# Telegram Bot Setup Guide (Strict Webhook Mode)

TG Downloader Pro integrates with the official Telegram Bot API using **strict webhook verification** (`X-Telegram-Bot-Api-Secret-Token`). Bot tokens are stored strictly on the backend and are never exposed to the browser or Android app.

## 1. Create a Bot with @BotFather
1. Open Telegram and start a chat with **@BotFather**.
2. Send `/newbot` and follow the prompts to choose a display name and username (ending in `bot`).
3. Copy the HTTP API token provided by BotFather (for example: `123456789:ABC...`).

## 2. Configure Backend Environment Variables
Set these environment variables in your hosting platform or `backend/.env` (never commit `.env` to Git):

```env
TELEGRAM_BOT_TOKEN="123456789:your_botfather_token"
TELEGRAM_WEBHOOK_SECRET="replace-with-a-long-random-secret-string"
```

> Generate a strong `TELEGRAM_WEBHOOK_SECRET` (only `A-Z`, `a-z`, `0-9`, `_`, and `-` are allowed by Telegram):
> `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`

## 3. Register Your HTTPS Webhook
Once your backend is deployed behind HTTPS, register the webhook with Telegram:

```bash
curl -X POST "https://api.telegram.org/bot<TELEGRAM_BOT_TOKEN>/setWebhook" \
  -H "Content-Type: application/json" \
  -d '{
    "url": "https://your-backend-domain.example.com/api/telegram/webhook",
    "secret_token": "<TELEGRAM_WEBHOOK_SECRET>",
    "allowed_updates": ["message", "channel_post", "edited_message"]
  }'
```

Verify the webhook status:
```bash
curl "https://your-backend-domain.example.com/api/telegram/status"
```

## 4. Download Accessible Files
1. Forward any downloadable document, video, audio, photo, voice message, or animation to your bot chat (or add the bot to an authorized channel).
2. Open TG Downloader Pro (Website or Android) and refresh the **Telegram Bot Inbox** on the Home Dashboard.
3. Click **Select** on the file—or paste the generated `tg_...` token—to preview and download.

## Important Telegram Platform Limits
- **20 MB Bot API Limit**: Telegram restricts Bot API `getFile` downloads to **20 MB** per file.
- **No Arbitrary Channel Scraping**: Bots cannot retrieve historical posts from arbitrary channels by URL alone unless the message was forwarded to the bot or posted while the bot was present.
- **Protected Content Respected**: Messages marked `has_protected_content` are automatically rejected and never bypassed.
