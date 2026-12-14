import { sanitizeText } from '../utils/security.js';

const JOB_ID_REGEX = /^[a-f0-9-]{8,64}$/i;

export function validateResolveBody(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object') {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'INVALID_BODY',
        message: 'Request body must be a JSON object containing a "url" or "input" field.',
      },
    });
  }

  const rawInput = body.url ?? body.input ?? '';
  if (typeof rawInput !== 'string') {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'INVALID_INPUT',
        message: 'The link or file reference must be a string.',
      },
    });
  }

  const sanitized = sanitizeText(rawInput, 2048);
  if (!sanitized) {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'EMPTY_INPUT',
        message: 'Please paste a valid HTTPS file link, t.me post link, or bot file token.',
      },
    });
  }

  req.validatedInput = sanitized;
  return next();
}

export function validateStartBody(req, res, next) {
  const body = req.body;
  if (!body || typeof body !== 'object') {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'INVALID_BODY',
        message: 'Request body must be a JSON object.',
      },
    });
  }

  const rawInput = sanitizeText(body.url ?? body.input ?? '', 2048);
  const token = sanitizeText(body.token ?? body.botFileToken ?? '', 128);
  const customFileName = body.fileName ? sanitizeText(body.fileName, 160) : '';

  if (!rawInput && !token) {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'MISSING_TARGET',
        message: 'Provide either a valid "url" or a Telegram bot "token" to start a download.',
      },
    });
  }

  req.validatedStart = {
    input: rawInput || token,
    customFileName,
  };
  return next();
}

export function validateJobIdParam(req, res, next) {
  const { id } = req.params;
  if (!id || !JOB_ID_REGEX.test(id)) {
    return res.status(400).json({
      ok: false,
      error: {
        code: 'INVALID_JOB_ID',
        message: 'Invalid download identifier format.',
      },
    });
  }
  return next();
}
