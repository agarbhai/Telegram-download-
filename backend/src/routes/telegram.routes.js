import { Router } from 'express';
import { telegramController } from '../controllers/telegram.controller.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

export function createTelegramRouter(options = {}) {
  const router = Router();

  const webhookLimiter = createRateLimiter({
    windowMs: options.rateLimitWindowMs ?? 60_000,
    maxRequests: 120,
    keyPrefix: 'tg-webhook',
  });

  const statusLimiter = createRateLimiter({
    windowMs: options.rateLimitWindowMs ?? 60_000,
    maxRequests: 60,
    keyPrefix: 'tg-status',
  });

  router.post('/telegram/webhook', webhookLimiter, telegramController.webhook);
  router.get('/telegram/status', statusLimiter, telegramController.status);

  return router;
}
