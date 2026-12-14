import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { env } from '../config/env.js';
import { safeDeleteFile } from '../utils/fileCleanup.js';
import {
  resolveSafeTempPath,
  sanitizeFilename,
  SecurityValidationError,
  validateFileTypeSafety,
  validatePublicUrl,
} from '../utils/security.js';
import {
  buildContentDisposition,
  classifyFileCategory,
  inferFilenameFromUrl,
  normalizeMimeType,
  parseContentDispositionFilename,
} from './file.service.js';
import { telegramService } from './telegram.service.js';

const MAX_REDIRECTS = 5;
const MAX_JOBS_RETAINED = 200;

class DownloadService {
  constructor() {
    this.jobs = new Map();
    this.activeAbortControllers = new Map();
  }

  pruneOldJobs() {
    const now = Date.now();
    for (const [id, job] of this.jobs.entries()) {
      const isTerminal = ['completed', 'failed', 'canceled'].includes(job.status);
      if (isTerminal && now - job.updatedAtMs > env.tempRetentionMs) {
        if (job.tempFilePath) {
          void safeDeleteFile(job.tempFilePath, env.paths.tempDir).catch(() => {});
        }
        this.jobs.delete(id);
      }
    }

    if (this.jobs.size > MAX_JOBS_RETAINED) {
      const sorted = Array.from(this.jobs.values()).sort((a, b) => a.updatedAtMs - b.updatedAtMs);
      for (const candidate of sorted) {
        if (this.jobs.size <= MAX_JOBS_RETAINED) break;
        if (!['downloading'].includes(candidate.status)) {
          if (candidate.tempFilePath) {
            void safeDeleteFile(candidate.tempFilePath, env.paths.tempDir).catch(() => {});
          }
          this.jobs.delete(candidate.id);
        }
      }
    }
  }

  async fetchWithSafeRedirects(initialUrl, options = {}) {
    const {
      method = 'GET',
      headers = {},
      timeoutMs = 15_000,
      signal,
      requireHttps = env.requireHttpsSources,
      dnsLookupFn,
    } = options;

    let currentUrl = initialUrl;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      await validatePublicUrl(currentUrl, { requireHttps, dnsLookupFn });

      const timeoutSignal = AbortSignal.timeout(timeoutMs);
      const combinedSignal = signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal;

      const response = await fetch(currentUrl, {
        method,
        headers: {
          'User-Agent': 'TG-Downloader-Pro/1.0',
          ...headers,
        },
        redirect: 'manual',
        signal: combinedSignal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new SecurityValidationError('Upstream server returned a redirect without a target URL.', 'BAD_REDIRECT', 502);
        }
        try {
          await response.body?.cancel();
        } catch {
          // Ignore cancel error
        }
        currentUrl = new URL(location, currentUrl).toString();
        continue;
      }

      return { response, finalUrl: currentUrl };
    }

    throw new SecurityValidationError('Too many redirects while resolving file URL.', 'TOO_MANY_REDIRECTS', 502);
  }

  parseRangeTotal(contentRangeHeader) {
    if (!contentRangeHeader) return 0;
    const match = contentRangeHeader.match(/\/(\d+)\s*$/);
    if (!match) return 0;
    const total = Number.parseInt(match[1], 10);
    return Number.isFinite(total) && total > 0 ? total : 0;
  }

  async resolveDirectHttps(rawUrl, options = {}) {
    const { url } = await validatePublicUrl(rawUrl, {
      requireHttps: options.requireHttps ?? env.requireHttpsSources,
      dnsLookupFn: options.dnsLookupFn,
    });

    let result;
    try {
      result = await this.fetchWithSafeRedirects(url.toString(), {
        method: 'HEAD',
        timeoutMs: 12_000,
        requireHttps: options.requireHttps ?? env.requireHttpsSources,
        dnsLookupFn: options.dnsLookupFn,
      });
    } catch (err) {
      if (err instanceof SecurityValidationError) throw err;
      throw new SecurityValidationError(
        `Unable to reach file host: ${err.message || 'Network connection failed.'}`,
        'UPSTREAM_UNREACHABLE',
        502
      );
    }

    let { response, finalUrl } = result;

    // Fallback to partial GET if upstream blocks HEAD
    if (response.status === 405 || response.status === 403 || response.status === 501) {
      try {
        await response.body?.cancel();
      } catch {
        // Ignore
      }
      try {
        const fallback = await this.fetchWithSafeRedirects(finalUrl, {
          method: 'GET',
          headers: { Range: 'bytes=0-0' },
          timeoutMs: 12_000,
          requireHttps: options.requireHttps ?? env.requireHttpsSources,
          dnsLookupFn: options.dnsLookupFn,
        });
        response = fallback.response;
        finalUrl = fallback.finalUrl;
      } catch (err) {
        if (err instanceof SecurityValidationError) throw err;
        throw new SecurityValidationError(
          `Unable to inspect file metadata: ${err.message || 'Network error.'}`,
          'UPSTREAM_UNREACHABLE',
          502
        );
      }
    }

    const status = response.status;
    const headers = response.headers;
    try {
      await response.body?.cancel();
    } catch {
      // Ignore
    }

    if (status === 404 || status === 410) {
      throw new SecurityValidationError(
        `The file URL appears expired or missing (HTTP ${status}).`,
        'URL_EXPIRED_OR_NOT_FOUND',
        404
      );
    }

    if (status === 401 || status === 403) {
      throw new SecurityValidationError(
        `Access denied by remote server (HTTP ${status}).`,
        'UPSTREAM_FORBIDDEN',
        403
      );
    }

    if (status < 200 || status >= 300) {
      throw new SecurityValidationError(
        `Remote server returned unexpected HTTP status ${status}.`,
        'UPSTREAM_HTTP_ERROR',
        502
      );
    }

    const contentDisposition = headers.get('content-disposition');
    const rawContentType = headers.get('content-type') || '';
    const finalUrlObj = new URL(finalUrl);

    const parsedName = parseContentDispositionFilename(contentDisposition);
    const fileName = sanitizeFilename(parsedName || inferFilenameFromUrl(finalUrlObj, rawContentType));
    const mimeType = normalizeMimeType(rawContentType, fileName);

    validateFileTypeSafety(fileName, mimeType);

    const contentRangeTotal = this.parseRangeTotal(headers.get('content-range'));
    const contentLengthHeader = Number.parseInt(headers.get('content-length') || '0', 10);
    const fileSize = contentRangeTotal > 0 ? contentRangeTotal : Number.isFinite(contentLengthHeader) && contentLengthHeader > 0 ? contentLengthHeader : 0;

    if (fileSize > env.maxDirectDownloadBytes) {
      throw new SecurityValidationError(
        `File size exceeds the configured ${Math.round(env.maxDirectDownloadBytes / (1024 * 1024))} MB limit.`,
        'FILE_TOO_LARGE',
        413
      );
    }

    const acceptRanges = (headers.get('accept-ranges') || '').toLowerCase();
    const supportsRange = status === 206 || acceptRanges.includes('bytes');

    return {
      downloadable: true,
      sourceMethod: 'direct_https',
      sourceLabel: 'Direct HTTPS',
      sourceUrl: finalUrl,
      fileName,
      fileSize: fileSize || null,
      mimeType,
      category: classifyFileCategory(mimeType, fileName),
      supportsRange,
      etag: headers.get('etag') || null,
      lastModified: headers.get('last-modified') || null,
    };
  }

  async resolveInput(rawInput, options = {}) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) {
      throw new SecurityValidationError('Please enter a link or bot file token.', 'EMPTY_INPUT', 400);
    }

    const tgParsed = telegramService.parseTelegramUrl(trimmed);
    if (tgParsed) {
      if (tgParsed.kind === 'BOT_FILE_TOKEN') {
        const item = telegramService.getBotItem(tgParsed.token);
        if (!item) {
          throw new SecurityValidationError(
            'Bot file token not found or expired. Forward the file to your Telegram bot again.',
            'BOT_FILE_NOT_FOUND',
            404
          );
        }

        if (!item.withinBotLimit) {
          return {
            downloadable: false,
            sourceMethod: 'telegram_bot',
            sourceLabel: 'Telegram Bot API',
            token: item.token,
            fileName: item.fileName,
            fileSize: item.fileSize || null,
            mimeType: item.mimeType,
            category: item.category,
            supportsRange: false,
            reason: 'TELEGRAM_FILE_TOO_LARGE',
            message: `This file (${Math.round((item.fileSize || 0) / (1024 * 1024))} MB) exceeds Telegram Bot API’s 20 MB download limit.`,
            guidance: [
              'Telegram Bot API limits getFile downloads to 20 MB per file.',
              'If you have a direct HTTPS mirror link for this file, paste the HTTPS URL instead.',
            ],
          };
        }

        return {
          downloadable: true,
          sourceMethod: 'telegram_bot',
          sourceLabel: `Telegram Bot (${item.sourceTitle})`,
          token: item.token,
          fileName: item.fileName,
          fileSize: item.fileSize || null,
          mimeType: item.mimeType,
          category: item.category,
          supportsRange: true,
          botConfigured: telegramService.isConfigured(),
        };
      }

      if (tgParsed.kind === 'TELEGRAM_POST_LINK') {
        if (telegramService.isProtectedPost(tgParsed.postKey)) {
          return {
            downloadable: false,
            sourceMethod: 'telegram_post_link',
            sourceLabel: 'Telegram Post Link',
            parsedLink: tgParsed,
            downloadAvailable: false,
            reason: 'PROTECTED_CONTENT',
            message: 'This message has protected content enabled and cannot be downloaded.',
            guidance: [
              'Telegram restricts forwarding and saving protected content.',
              'TG Downloader Pro never bypasses protected content restrictions.',
            ],
          };
        }

        const matchedBotItem = telegramService.getBotItem(tgParsed.postKey);
        if (matchedBotItem) {
          return {
            downloadable: matchedBotItem.withinBotLimit,
            sourceMethod: 'telegram_bot',
            sourceLabel: `Telegram Bot (${matchedBotItem.sourceTitle})`,
            token: matchedBotItem.token,
            parsedLink: tgParsed,
            fileName: matchedBotItem.fileName,
            fileSize: matchedBotItem.fileSize || null,
            mimeType: matchedBotItem.mimeType,
            category: matchedBotItem.category,
            supportsRange: matchedBotItem.withinBotLimit,
            reason: matchedBotItem.withinBotLimit ? null : 'TELEGRAM_FILE_TOO_LARGE',
            message: matchedBotItem.withinBotLimit
              ? null
              : 'File exceeds Telegram Bot API’s 20 MB download limit.',
          };
        }

        const botStatus = await telegramService.getBotStatus();
        const botHandle = botStatus.bot?.username ? `@${botStatus.bot.username}` : 'your configured Telegram bot';

        return {
          downloadable: false,
          sourceMethod: 'telegram_post_link',
          sourceLabel: 'Telegram Post Link',
          parsedLink: tgParsed,
          fileName: `${tgParsed.channelIdentifier}_post_${tgParsed.messageId}`,
          fileSize: null,
          mimeType: 'message/telegram-post',
          category: 'Telegram Post',
          supportsRange: false,
          botConfigured: botStatus.configured,
          botUsername: botStatus.bot?.username || null,
          reason: botStatus.configured ? 'BOT_FORWARD_REQUIRED' : 'BOT_NOT_CONFIGURED',
          message: botStatus.configured
            ? `Telegram post parsed (${tgParsed.canonicalUrl}), but bots cannot fetch arbitrary post links directly.`
            : 'Telegram post link recognized, and the backend Telegram bot is not configured yet.',
          guidance: botStatus.configured
            ? [
                `Forward this post in Telegram to ${botHandle} (or add the bot to the channel).`,
                'Once forwarded, open the Bot Inbox on the Home screen or paste the generated tg_ token to download.',
                'Note: Telegram Bot API only permits downloading files up to 20 MB from accessible messages.',
              ]
            : [
                'Create a bot with @BotFather and set TELEGRAM_BOT_TOKEN + TELEGRAM_WEBHOOK_SECRET on the backend.',
                'Register your HTTPS webhook URL, then forward accessible files to your bot.',
                'See the Telegram Bot Setup Guide for step-by-step instructions.',
              ],
        };
      }

      return {
        downloadable: false,
        sourceMethod: 'telegram_post_link',
        sourceLabel: 'Telegram Link',
        parsedLink: tgParsed,
        supportsRange: false,
        reason: 'UNSUPPORTED_TELEGRAM_LINK',
        message: 'This Telegram link does not point to a specific message or downloadable file.',
        guidance: [
          'Supported Telegram links include specific post URLs (https://t.me/channel/123) whose content has been forwarded to your bot, or direct bot file tokens (tg_...).',
          'Channel invite links and profile URLs cannot be downloaded directly.',
        ],
      };
    }

    // Otherwise validate and resolve as Method A: Direct HTTPS URL
    return this.resolveDirectHttps(trimmed, options);
  }

  async createDownloadJob({ input, customFileName }, options = {}) {
    this.pruneOldJobs();
    const resolved = await this.resolveInput(input, options);

    if (!resolved.downloadable) {
      const code = resolved.reason || 'UNSUPPORTED_LINK';
      const status = code === 'TELEGRAM_FILE_TOO_LARGE' ? 413 : code === 'BOT_NOT_CONFIGURED' ? 503 : 422;
      const err = new SecurityValidationError(resolved.message || 'This link is not directly downloadable.', code, status);
      err.details = resolved;
      throw err;
    }

    const fileName = customFileName
      ? sanitizeFilename(customFileName, resolved.fileName)
      : resolved.fileName;

    validateFileTypeSafety(fileName, resolved.mimeType);

    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();

    const job = {
      id,
      status: 'ready',
      sourceMethod: resolved.sourceMethod,
      sourceLabel: resolved.sourceLabel,
      sourceUrl: resolved.sourceUrl || null,
      botToken: resolved.token || null,
      fileName,
      mimeType: resolved.mimeType,
      category: resolved.category,
      totalBytes: resolved.fileSize || 0,
      downloadedBytes: 0,
      progressPercent: resolved.fileSize ? 0 : null,
      speedBytesPerSec: 0,
      etaSeconds: null,
      supportsRange: Boolean(resolved.supportsRange),
      tempFilePath: null,
      error: null,
      createdAt: nowIso,
      updatedAt: nowIso,
      updatedAtMs: Date.now(),
    };

    this.jobs.set(id, job);
    return this.toPublicJob(job);
  }

  toPublicJob(job) {
    return {
      id: job.id,
      status: job.status,
      sourceMethod: job.sourceMethod,
      sourceLabel: job.sourceLabel,
      fileName: job.fileName,
      mimeType: job.mimeType,
      category: job.category,
      totalBytes: job.totalBytes || null,
      downloadedBytes: job.downloadedBytes,
      progressPercent: job.progressPercent,
      speedBytesPerSec: job.speedBytesPerSec,
      etaSeconds: job.etaSeconds,
      supportsRange: job.supportsRange,
      streamUrl: `/api/download/${job.id}/file`,
      error: job.error,
      createdAt: job.createdAt,
      updatedAt: job.updatedAt,
    };
  }

  getJob(id) {
    this.pruneOldJobs();
    const job = this.jobs.get(id);
    return job ? this.toPublicJob(job) : null;
  }

  async cancelOrDeleteJob(id) {
    const job = this.jobs.get(id);
    if (!job) return null;

    const controller = this.activeAbortControllers.get(id);
    if (controller) {
      controller.abort(new Error('USER_CANCELED'));
      this.activeAbortControllers.delete(id);
    }

    if (job.status === 'downloading' || job.status === 'ready' || job.status === 'paused') {
      job.status = 'canceled';
    }
    job.speedBytesPerSec = 0;
    job.etaSeconds = null;
    job.updatedAt = new Date().toISOString();
    job.updatedAtMs = Date.now();

    if (job.tempFilePath) {
      await safeDeleteFile(job.tempFilePath, env.paths.tempDir).catch(() => {});
      job.tempFilePath = null;
    }

    const snapshot = this.toPublicJob(job);
    this.jobs.delete(id);
    return snapshot;
  }

  parseByteRangeHeader(rangeHeader, totalSize) {
    if (!rangeHeader || typeof rangeHeader !== 'string') return null;
    const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/i);
    if (!match) return { invalid: true };

    const [, startStr, endStr] = match;
    if (!startStr && !endStr) return { invalid: true };

    if (!startStr && endStr) {
      // Suffix byte range: bytes=-N
      if (!totalSize) return { invalid: true };
      const suffixLen = Number.parseInt(endStr, 10);
      if (!Number.isFinite(suffixLen) || suffixLen <= 0) return { invalid: true };
      const start = Math.max(0, totalSize - suffixLen);
      return { start, end: totalSize - 1 };
    }

    const start = Number.parseInt(startStr, 10);
    const end = endStr ? Number.parseInt(endStr, 10) : totalSize ? totalSize - 1 : undefined;

    if (!Number.isFinite(start) || start < 0) return { invalid: true };
    if (end !== undefined && (!Number.isFinite(end) || end < start)) return { invalid: true };
    if (totalSize && (start >= totalSize || (end !== undefined && end >= totalSize))) {
      return { unsatisfiable: true };
    }

    return { start, end };
  }

  async streamJobFile(id, req, res, options = {}) {
    const job = this.jobs.get(id);
    if (!job) {
      throw new SecurityValidationError('Download job not found or expired.', 'JOB_NOT_FOUND', 404);
    }
    if (job.status === 'canceled') {
      throw new SecurityValidationError('This download was canceled.', 'JOB_CANCELED', 410);
    }

    // Check if temp file already staged (e.g., Telegram Bot resume)
    if (job.tempFilePath) {
      try {
        const stat = await fsp.stat(job.tempFilePath);
        if (stat.isFile()) {
          return this.streamLocalTempFile(job, stat.size, req, res);
        }
      } catch {
        job.tempFilePath = null;
      }
    }

    if (job.sourceMethod === 'telegram_bot') {
      return this.streamTelegramBotFile(job, req, res);
    }

    return this.streamDirectHttpsFile(job, req, res, options);
  }

  async streamLocalTempFile(job, fileSize, req, res) {
    const rangeReq = req.headers.range;
    let start = 0;
    let end = fileSize - 1;
    let isPartial = false;

    if (rangeReq) {
      const parsedRange = this.parseByteRangeHeader(rangeReq, fileSize);
      if (parsedRange?.invalid || parsedRange?.unsatisfiable) {
        res.setHeader('Content-Range', `bytes */${fileSize}`);
        return res.status(416).end();
      }
      start = parsedRange.start;
      end = parsedRange.end ?? fileSize - 1;
      isPartial = true;
    }

    const chunkLength = end - start + 1;
    job.totalBytes = fileSize;
    job.downloadedBytes = start;
    job.status = 'downloading';
    job.updatedAt = new Date().toISOString();
    job.updatedAtMs = Date.now();

    res.status(isPartial ? 206 : 200);
    res.setHeader('Content-Type', job.mimeType || 'application/octet-stream');
    res.setHeader('Content-Disposition', buildContentDisposition(job.fileName));
    res.setHeader('Content-Length', String(chunkLength));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'");
    res.setHeader('Cache-Control', 'no-store');
    if (isPartial) {
      res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
    }

    const stream = fs.createReadStream(job.tempFilePath, { start, end });
    let windowStart = Date.now();
    let windowBytes = 0;

    stream.on('data', (chunk) => {
      job.downloadedBytes += chunk.length;
      windowBytes += chunk.length;
      const now = Date.now();
      const elapsedMs = now - windowStart;
      if (elapsedMs >= 300) {
        job.speedBytesPerSec = Math.round((windowBytes * 1000) / elapsedMs);
        job.etaSeconds = job.speedBytesPerSec > 0 ? Math.max(0, Math.round((fileSize - job.downloadedBytes) / job.speedBytesPerSec)) : null;
        windowStart = now;
        windowBytes = 0;
      }
      job.progressPercent = Math.min(100, Math.round((job.downloadedBytes / fileSize) * 100));
      job.updatedAt = new Date().toISOString();
      job.updatedAtMs = now;
    });

    req.on('close', () => {
      if (!res.writableEnded) {
        stream.destroy();
        if (job.status === 'downloading') {
          job.status = 'paused';
          job.speedBytesPerSec = 0;
          job.updatedAt = new Date().toISOString();
          job.updatedAtMs = Date.now();
        }
      }
    });

    try {
      await pipeline(stream, res);
      if (job.downloadedBytes >= fileSize) {
        job.status = 'completed';
        job.progressPercent = 100;
        job.etaSeconds = 0;
      }
      job.speedBytesPerSec = 0;
      job.updatedAt = new Date().toISOString();
      job.updatedAtMs = Date.now();
    } catch (err) {
      if (job.status !== 'canceled' && !res.writableEnded) {
        job.status = 'paused';
        job.speedBytesPerSec = 0;
      }
    }
  }

  async streamTelegramBotFile(job, req, res) {
    const item = telegramService.getBotItem(job.botToken);
    if (!item) {
      job.status = 'failed';
      job.error = 'Telegram bot file reference expired. Please forward the file to the bot again.';
      throw new SecurityValidationError(job.error, 'BOT_FILE_NOT_FOUND', 404);
    }

    const abortController = new AbortController();
    this.activeAbortControllers.set(job.id, abortController);

    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort(new Error('CLIENT_DISCONNECTED'));
      }
    });

    job.status = 'downloading';
    job.downloadedBytes = 0;
    job.error = null;
    job.updatedAt = new Date().toISOString();
    job.updatedAtMs = Date.now();

    try {
      const { filePath, fileSize } = await telegramService.resolveTelegramFilePath(item.fileId);
      if (fileSize > env.telegramMaxFileBytes) {
        throw new SecurityValidationError(
          'File exceeds Telegram Bot API 20 MB limit.',
          'TELEGRAM_FILE_TOO_LARGE',
          413
        );
      }

      const upstreamRes = await fetch(`https://api.telegram.org/file/bot${env.telegramBotToken}/${filePath}`, {
        signal: abortController.signal,
      });

      if (!upstreamRes.ok || !upstreamRes.body) {
        throw new SecurityValidationError(
          `Telegram file download failed with HTTP ${upstreamRes.status}.`,
          'TELEGRAM_STREAM_FAILED',
          502
        );
      }

      const total = Number(upstreamRes.headers.get('content-length') || fileSize || item.fileSize || 0);
      if (total > 0) {
        job.totalBytes = total;
      }

      const tempFilename = `${job.id}_${sanitizeFilename(job.fileName, 'telegram_file.bin')}`;
      const destPath = resolveSafeTempPath(env.paths.tempDir, tempFilename);
      await fsp.mkdir(env.paths.tempDir, { recursive: true });

      res.status(200);
      res.setHeader('Content-Type', job.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', buildContentDisposition(job.fileName));
      if (total > 0) {
        res.setHeader('Content-Length', String(total));
      }
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Cache-Control', 'no-store');

      const sourceStream = Readable.fromWeb(upstreamRes.body);
      const clientPass = new PassThrough();
      const diskPass = new PassThrough();
      const fileWriteStream = fs.createWriteStream(destPath);

      let windowStart = Date.now();
      let windowBytes = 0;

      sourceStream.on('data', (chunk) => {
        job.downloadedBytes += chunk.length;
        windowBytes += chunk.length;
        const now = Date.now();
        const elapsedMs = now - windowStart;
        if (elapsedMs >= 300) {
          job.speedBytesPerSec = Math.round((windowBytes * 1000) / elapsedMs);
          if (job.totalBytes > 0 && job.speedBytesPerSec > 0) {
            job.etaSeconds = Math.max(0, Math.round((job.totalBytes - job.downloadedBytes) / job.speedBytesPerSec));
          }
          windowStart = now;
          windowBytes = 0;
        }
        if (job.totalBytes > 0) {
          job.progressPercent = Math.min(100, Math.round((job.downloadedBytes / job.totalBytes) * 100));
        }
        job.updatedAt = new Date().toISOString();
        job.updatedAtMs = now;

        clientPass.write(chunk);
        diskPass.write(chunk);
      });

      sourceStream.on('end', () => {
        clientPass.end();
        diskPass.end();
      });

      sourceStream.on('error', (err) => {
        clientPass.destroy(err);
        diskPass.destroy(err);
      });

      await Promise.all([
        pipeline(clientPass, res),
        pipeline(diskPass, fileWriteStream),
      ]);

      job.tempFilePath = destPath;
      job.status = 'completed';
      job.progressPercent = 100;
      job.speedBytesPerSec = 0;
      job.etaSeconds = 0;
      job.updatedAt = new Date().toISOString();
      job.updatedAtMs = Date.now();
    } catch (err) {
      if (job.status === 'canceled' || abortController.signal.reason?.message === 'USER_CANCELED') {
        job.status = 'canceled';
      } else if (abortController.signal.reason?.message === 'CLIENT_DISCONNECTED') {
        job.status = 'failed';
        job.error = 'Download interrupted before completion.';
      } else {
        job.status = 'failed';
        job.error = err.message || 'Telegram Bot file streaming failed.';
      }
      job.speedBytesPerSec = 0;
      job.updatedAt = new Date().toISOString();
      job.updatedAtMs = Date.now();

      if (!res.headersSent) {
        const statusCode = err instanceof SecurityValidationError ? err.statusCode : 502;
        res.status(statusCode).json({
          ok: false,
          error: {
            code: err.code || 'STREAM_FAILED',
            message: job.error,
          },
        });
      }
    } finally {
      this.activeAbortControllers.delete(job.id);
    }
  }

  async streamDirectHttpsFile(job, req, res, options = {}) {
    const abortController = new AbortController();
    this.activeAbortControllers.set(job.id, abortController);

    req.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort(new Error('CLIENT_DISCONNECTED'));
      }
    });

    const requestedRange = req.headers.range;
    const upstreamHeaders = {};
    let resumeOffset = 0;

    if (requestedRange && job.supportsRange) {
      const parsed = this.parseByteRangeHeader(requestedRange, job.totalBytes || 0);
      if (parsed?.invalid || parsed?.unsatisfiable) {
        this.activeAbortControllers.delete(job.id);
        if (job.totalBytes) {
          res.setHeader('Content-Range', `bytes */${job.totalBytes}`);
        }
        return res.status(416).end();
      }
      if (parsed) {
        upstreamHeaders.Range = requestedRange;
        resumeOffset = parsed.start;
      }
    }

    job.status = 'downloading';
    job.downloadedBytes = resumeOffset;
    job.error = null;
    job.updatedAt = new Date().toISOString();
    job.updatedAtMs = Date.now();

    try {
      const { response } = await this.fetchWithSafeRedirects(job.sourceUrl, {
        method: 'GET',
        headers: upstreamHeaders,
        timeoutMs: 60_000 * 15,
        signal: abortController.signal,
        requireHttps: options.requireHttps ?? env.requireHttpsSources,
        dnsLookupFn: options.dnsLookupFn,
      });

      if (response.status === 404 || response.status === 410) {
        throw new SecurityValidationError('The file URL expired or is no longer available.', 'URL_EXPIRED', 404);
      }

      if ((response.status < 200 || response.status >= 300) || !response.body) {
        throw new SecurityValidationError(
          `Upstream download failed with HTTP ${response.status}.`,
          'UPSTREAM_STREAM_FAILED',
          502
        );
      }

      const contentType = normalizeMimeType(response.headers.get('content-type') || job.mimeType, job.fileName);
      const acceptRanges = (response.headers.get('accept-ranges') || '').toLowerCase();
      const supportsRange = response.status === 206 || acceptRanges.includes('bytes') || job.supportsRange;
      job.supportsRange = supportsRange;

      const contentRange = response.headers.get('content-range');
      const rangeTotal = this.parseRangeTotal(contentRange);
      const contentLength = Number.parseInt(response.headers.get('content-length') || '0', 10);

      if (rangeTotal > 0) {
        job.totalBytes = rangeTotal;
      } else if (response.status === 200 && contentLength > 0) {
        job.totalBytes = contentLength;
      }

      if (job.totalBytes > env.maxDirectDownloadBytes) {
        throw new SecurityValidationError('File exceeds maximum allowed download size.', 'FILE_TOO_LARGE', 413);
      }

      res.status(response.status === 206 ? 206 : 200);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', buildContentDisposition(job.fileName));
      if (contentLength > 0) {
        res.setHeader('Content-Length', String(contentLength));
      }
      if (contentRange) {
        res.setHeader('Content-Range', contentRange);
      }
      res.setHeader('Accept-Ranges', supportsRange ? 'bytes' : 'none');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'");
      res.setHeader('Cache-Control', 'no-store');

      const reader = Readable.fromWeb(response.body);
      let windowStart = Date.now();
      let windowBytes = 0;

      reader.on('data', (chunk) => {
        job.downloadedBytes += chunk.length;
        windowBytes += chunk.length;

        if (job.downloadedBytes > env.maxDirectDownloadBytes) {
          abortController.abort(new Error('MAX_SIZE_EXCEEDED'));
          return;
        }

        const now = Date.now();
        const elapsedMs = now - windowStart;
        if (elapsedMs >= 300) {
          job.speedBytesPerSec = Math.round((windowBytes * 1000) / elapsedMs);
          if (job.totalBytes > 0 && job.speedBytesPerSec > 0) {
            job.etaSeconds = Math.max(0, Math.round((job.totalBytes - job.downloadedBytes) / job.speedBytesPerSec));
          }
          windowStart = now;
          windowBytes = 0;
        }

        if (job.totalBytes > 0) {
          job.progressPercent = Math.min(100, Math.round((job.downloadedBytes / job.totalBytes) * 100));
        }
        job.updatedAt = new Date().toISOString();
        job.updatedAtMs = now;
      });

      await pipeline(reader, res, { signal: abortController.signal });

      job.status = 'completed';
      if (job.totalBytes > 0) {
        job.progressPercent = 100;
      }
      job.speedBytesPerSec = 0;
      job.etaSeconds = 0;
      job.updatedAt = new Date().toISOString();
      job.updatedAtMs = Date.now();
    } catch (err) {
      const reason = abortController.signal.reason?.message;
      if (job.status === 'canceled' || reason === 'USER_CANCELED') {
        job.status = 'canceled';
      } else if (reason === 'CLIENT_DISCONNECTED') {
        job.status = job.supportsRange ? 'paused' : 'failed';
        if (!job.supportsRange) {
          job.error = 'Download connection interrupted (origin does not support resume).';
        }
      } else if (reason === 'MAX_SIZE_EXCEEDED') {
        job.status = 'failed';
        job.error = 'Stream aborted: file exceeded maximum allowed download size.';
      } else {
        job.status = 'failed';
        job.error = err.message || 'Streaming download failed.';
      }
      job.speedBytesPerSec = 0;
      job.updatedAt = new Date().toISOString();
      job.updatedAtMs = Date.now();

      if (!res.headersSent) {
        const statusCode = err instanceof SecurityValidationError ? err.statusCode : 502;
        res.status(statusCode).json({
          ok: false,
          error: {
            code: err.code || 'STREAM_FAILED',
            message: job.error || 'Download failed.',
          },
        });
      }
    } finally {
      this.activeAbortControllers.delete(job.id);
    }
  }
}

export const downloadService = new DownloadService();
