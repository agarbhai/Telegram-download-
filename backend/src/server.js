import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { env } from './config/env.js';
import { mapControllerError } from './controllers/download.controller.js';
import { createDownloadRouter } from './routes/download.routes.js';
import { createHealthRouter } from './routes/health.routes.js';
import { createTelegramRouter } from './routes/telegram.routes.js';
import { startTempCleanupScheduler } from './utils/fileCleanup.js';

export function createApp(options = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  const cleanup =
    options.cleanupScheduler ??
    startTempCleanupScheduler({
      tempDir: env.paths.tempDir,
      retentionMs: env.tempRetentionMs,
      intervalMs: env.cleanupIntervalMs,
    });

  // Security headers across all API and static responses
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    next();
  });

  // Enforce HTTPS in production behind reverse proxy (except healthchecks)
  if (env.isProduction) {
    app.use((req, res, next) => {
      if (req.path === '/api/health') return next();
      const proto = req.get('x-forwarded-proto');
      if (proto && proto !== 'https' && req.hostname !== 'localhost' && req.hostname !== '127.0.0.1') {
        return res.redirect(308, `https://${req.get('host')}${req.originalUrl}`);
      }
      return next();
    });
  }

  // CORS handling for decoupled Website/PWA & mobile clients
  app.use('/api', (req, res, next) => {
    const origin = req.get('origin');
    if (origin) {
      const host = req.get('host');
      const proto = req.get('x-forwarded-proto') || req.protocol;
      const sameRequestHost = Boolean(host && origin === `${proto}://${host}`);
      const sameOrigin = Boolean(env.appUrl && origin === env.appUrl);
      const allowAllInDev = !env.isProduction && env.allowedOrigins.length === 0;
      const explicitlyAllowed = env.allowedOrigins.includes(origin);
      if (sameRequestHost || sameOrigin || allowAllInDev || explicitlyAllowed) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
        res.setHeader(
          'Access-Control-Expose-Headers',
          'Content-Disposition, Content-Length, Content-Range, Accept-Ranges'
        );
      }
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    return next();
  });

  // Strict request body size limits
  app.use(express.json({ limit: '256kb' }));

  // Request logging (without leaking query tokens or headers)
  app.use('/api', (req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (env.logLevel !== 'silent') {
        const ms = Date.now() - start;
        console.info(`[http] ${req.method} ${req.baseUrl}${req.path} -> ${res.statusCode} (${ms}ms)`);
      }
    });
    next();
  });

  // API routes
  app.use('/api', createHealthRouter({ cleanupStatsProvider: () => cleanup.getStats() }));
  app.use('/api', createDownloadRouter(options.downloadOptions || {}));
  app.use('/api', createTelegramRouter(options.telegramOptions || {}));

  // API 404 handler
  app.use('/api', (_req, res) => {
    res.status(404).json({
      ok: false,
      error: {
        code: 'API_ROUTE_NOT_FOUND',
        message: 'Requested API endpoint does not exist.',
      },
    });
  });

  // JSON parse and controller error handling
  app.use((err, _req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({
        ok: false,
        error: {
          code: 'INVALID_JSON',
          message: 'Request payload is not valid JSON.',
        },
      });
    }
    if (err && err.type === 'entity.too.large') {
      return res.status(413).json({
        ok: false,
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds the 256 KB limit.',
        },
      });
    }
    return next(err);
  });
  app.use(mapControllerError);

  // Serve standalone Website/PWA directory when present
  if (fs.existsSync(env.paths.websiteDir)) {
    app.use(
      express.static(env.paths.websiteDir, {
        extensions: ['html'],
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('service-worker.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else if (filePath.endsWith('manifest.json')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          }
        },
      })
    );

    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) return next();
      const indexFile = path.join(env.paths.websiteDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        return res.sendFile(indexFile);
      }
      return next();
    });
  }

  return { app, cleanup };
}

const isEntryPoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntryPoint) {
  const { app, cleanup } = createApp();
  const server = app.listen(env.port, '0.0.0.0', () => {
    console.info(`TG Downloader Pro backend listening on http://0.0.0.0:${env.port}`);
  });

  const shutdown = (signal) => {
    console.info(`[server] Received ${signal}, shutting down gracefully...`);
    cleanup.stop();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}
