import { Router } from 'express';
import { createDownloadController } from '../controllers/download.controller.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { validateJobIdParam, validateResolveBody, validateStartBody } from '../middleware/validation.js';

export function createDownloadRouter(options = {}) {
  const router = Router();
  const controller = createDownloadController(options);

  const strictLimiter = createRateLimiter({
    windowMs: options.rateLimitWindowMs ?? 60_000,
    maxRequests: options.rateLimitMaxRequests ?? 40,
    keyPrefix: 'dl-mutation',
  });

  const pollLimiter = createRateLimiter({
    windowMs: options.rateLimitWindowMs ?? 60_000,
    maxRequests: (options.rateLimitMaxRequests ?? 60) * 4,
    keyPrefix: 'dl-poll',
  });

  router.post('/download/resolve', strictLimiter, validateResolveBody, controller.resolve);
  router.post('/download/start', strictLimiter, validateStartBody, controller.start);
  router.get('/download/:id', pollLimiter, validateJobIdParam, controller.getStatus);
  router.get('/download/:id/file', strictLimiter, validateJobIdParam, controller.streamFile);
  router.delete('/download/:id', strictLimiter, validateJobIdParam, controller.cancelOrDelete);

  return router;
}
