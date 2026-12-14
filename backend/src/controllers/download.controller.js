import { downloadService } from '../services/download.service.js';
import { SecurityValidationError } from '../utils/security.js';

export function createDownloadController(runtimeOptions = {}) {
  return {
    async resolve(req, res, next) {
      try {
        const data = await downloadService.resolveInput(req.validatedInput, runtimeOptions);
        return res.status(200).json({ ok: true, data });
      } catch (err) {
        return next(err);
      }
    },

    async start(req, res, next) {
      try {
        const job = await downloadService.createDownloadJob(req.validatedStart, runtimeOptions);
        return res.status(201).json({ ok: true, data: job });
      } catch (err) {
        return next(err);
      }
    },

    getStatus(req, res) {
      const job = downloadService.getJob(req.params.id);
      if (!job) {
        return res.status(404).json({
          ok: false,
          error: {
            code: 'JOB_NOT_FOUND',
            message: 'Download session not found or has expired.',
          },
        });
      }
      return res.status(200).json({ ok: true, data: job });
    },

    async streamFile(req, res, next) {
      try {
        await downloadService.streamJobFile(req.params.id, req, res, runtimeOptions);
      } catch (err) {
        if (res.headersSent) {
          res.end();
          return;
        }
        return next(err);
      }
    },

    async cancelOrDelete(req, res, next) {
      try {
        const deleted = await downloadService.cancelOrDeleteJob(req.params.id);
        if (!deleted) {
          return res.status(404).json({
            ok: false,
            error: {
              code: 'JOB_NOT_FOUND',
              message: 'Download session not found or already cleaned up.',
            },
          });
        }
        return res.status(200).json({ ok: true, data: deleted });
      } catch (err) {
        return next(err);
      }
    },
  };
}

export function mapControllerError(err, _req, res, _next) {
  if (err instanceof SecurityValidationError) {
    return res.status(err.statusCode).json({
      ok: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details || null,
      },
    });
  }

  console.error('[api-error]', err);
  return res.status(500).json({
    ok: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected server error occurred while processing your request.',
    },
  });
}
