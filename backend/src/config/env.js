import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const backendRoot = path.resolve(__dirname, '..', '..');
const workspaceRoot = path.resolve(backendRoot, '..');

// Load backend/.env first if present, then root .env without overriding existing process.env
dotenv.config({ path: path.join(backendRoot, '.env') });
dotenv.config({ path: path.join(workspaceRoot, '.env') });

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function parseBool(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  return String(value).toLowerCase() === 'true';
}

export const env = Object.freeze({
  port: parsePositiveInt(process.env.PORT, 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  appUrl: (process.env.APP_URL || '').replace(/\/+$/, ''),
  telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
  telegramWebhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || '').trim(),
  allowedOrigins: (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
  requireHttpsSources: parseBool(process.env.REQUIRE_HTTPS_SOURCES, true),
  maxDirectDownloadBytes: parsePositiveInt(process.env.MAX_DIRECT_DOWNLOAD_BYTES, 2 * 1024 * 1024 * 1024),
  telegramMaxFileBytes: parsePositiveInt(process.env.TELEGRAM_MAX_FILE_BYTES, 20 * 1024 * 1024),
  tempRetentionMs: parsePositiveInt(process.env.TEMP_RETENTION_MS, 30 * 60 * 1000),
  cleanupIntervalMs: parsePositiveInt(process.env.CLEANUP_INTERVAL_MS, 5 * 60 * 1000),
  rateLimitWindowMs: parsePositiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60 * 1000),
  rateLimitMaxRequests: parsePositiveInt(process.env.RATE_LIMIT_MAX_REQUESTS, 60),
  logLevel: process.env.LOG_LEVEL || 'info',
  paths: Object.freeze({
    backendRoot,
    workspaceRoot,
    tempDir: path.join(backendRoot, 'temp'),
    websiteDir: path.join(workspaceRoot, 'website'),
  }),
});
