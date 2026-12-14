import { Router } from 'express';
import { env } from '../config/env.js';
import { telegramService } from '../services/telegram.service.js';

export function createHealthRouter({ cleanupStatsProvider }) {
  const router = Router();

  router.get('/health', (_req, res) => {
    const cleanup = cleanupStatsProvider ? cleanupStatsProvider() : null;
    const tokenFormatValid = /^\d+:[A-Za-z0-9_-]{20,}$/.test(env.telegramBotToken);
    const webhookSecretFormatValid = /^[A-Za-z0-9_-]{16,256}$/.test(env.telegramWebhookSecret);

    res.status(200).json({
      ok: true,
      service: 'tg-downloader-pro-backend',
      version: '1.0.0',
      timestamp: new Date().toISOString(),
      uptimeSeconds: Math.round(process.uptime()),
      environment: env.nodeEnv,
      appUrlConfigured: Boolean(env.appUrl),
      appUrlHttps: env.appUrl.startsWith('https://'),
      allowedOriginsConfigured: env.allowedOrigins.length > 0,
      allowedOriginsCount: env.allowedOrigins.length,
      requireHttpsSources: env.requireHttpsSources,
      maxDirectDownloadBytes: env.maxDirectDownloadBytes,
      telegramMaxFileBytes: env.telegramMaxFileBytes,
      telegramBotConfigured: telegramService.isConfigured(),
      telegramBotTokenFormatValid: tokenFormatValid,
      telegramWebhookSecretConfigured: telegramService.hasWebhookSecret(),
      telegramWebhookSecretFormatValid: webhookSecretFormatValid,
      tempRetentionMinutes: Math.round(env.tempRetentionMs / 60_000),
      cleanup,
    });
  });

  return router;
}
