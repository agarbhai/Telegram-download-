import { env } from '../config/env.js';
import { telegramService } from '../services/telegram.service.js';
import { verifyWebhookSecret } from '../utils/security.js';

export const telegramController = {
  async webhook(req, res, next) {
    try {
      if (!env.telegramWebhookSecret) {
        return res.status(503).json({
          ok: false,
          error: {
            code: 'WEBHOOK_SECRET_NOT_CONFIGURED',
            message: 'Strict webhook mode requires TELEGRAM_WEBHOOK_SECRET to be set on the server.',
          },
        });
      }

      const providedSecret = req.get('x-telegram-bot-api-secret-token') || '';
      if (!verifyWebhookSecret(providedSecret, env.telegramWebhookSecret)) {
        return res.status(401).json({
          ok: false,
          error: {
            code: 'INVALID_WEBHOOK_SECRET',
            message: 'Unauthorized Telegram webhook signature.',
          },
        });
      }

      const update = req.body;
      if (!update || typeof update !== 'object' || typeof update.update_id !== 'number') {
        return res.status(400).json({
          ok: false,
          error: {
            code: 'INVALID_TELEGRAM_UPDATE',
            message: 'Malformed Telegram webhook update payload.',
          },
        });
      }

      const result = telegramService.processWebhookUpdate(update);
      return res.status(200).json({ ok: true, data: result });
    } catch (err) {
      return next(err);
    }
  },

  async status(_req, res, next) {
    try {
      const status = await telegramService.getBotStatus();
      return res.status(200).json({ ok: true, data: status });
    } catch (err) {
      return next(err);
    }
  },
};
