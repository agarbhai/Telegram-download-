import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { env } from '../config/env.js';
import {
  resolveSafeTempPath,
  sanitizeFilename,
  SecurityValidationError,
  validateFileTypeSafety,
} from '../utils/security.js';
import { classifyFileCategory, normalizeMimeType } from './file.service.js';

const MAX_INBOX_ITEMS = 100;

class TelegramService {
  constructor() {
    // Bounded in-memory catalog of files forwarded to the configured bot via webhook
    this.inboxByToken = new Map();
    this.tokenByPostKey = new Map();
    this.protectedNotices = new Map();
    this.cachedBotInfo = null;
    this.cachedBotCheckedAt = 0;
    this.lastWebhookAt = null;
    this.totalWebhookUpdates = 0;
  }

  isConfigured() {
    return Boolean(env.telegramBotToken);
  }

  hasWebhookSecret() {
    return Boolean(env.telegramWebhookSecret);
  }

  pruneExpiredInbox() {
    const now = Date.now();
    for (const [token, item] of this.inboxByToken.entries()) {
      if (now - item.receivedAtMs > env.tempRetentionMs) {
        this.inboxByToken.delete(token);
        if (item.postKey) {
          this.tokenByPostKey.delete(item.postKey);
        }
      }
    }
    for (const [postKey, notice] of this.protectedNotices.entries()) {
      if (now - notice.atMs > env.tempRetentionMs) {
        this.protectedNotices.delete(postKey);
      }
    }
  }

  parseTelegramUrl(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return null;

    // Direct bot reference token format: tg_<hex>
    if (/^tg_[a-f0-9]{8,32}$/i.test(trimmed)) {
      return {
        kind: 'BOT_FILE_TOKEN',
        token: trimmed.toLowerCase(),
      };
    }

    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    const isTelegramHost =
      host === 't.me' ||
      host === 'www.t.me' ||
      host === 'telegram.me' ||
      host === 'www.telegram.me' ||
      host === 'telegram.dog';

    if (!isTelegramHost) return null;

    const segments = parsed.pathname.split('/').filter(Boolean);

    // Format: https://t.me/c/<channel_internal_id>/<message_id>
    if (segments[0] === 'c' && segments.length >= 3 && /^\d+$/.test(segments[1]) && /^\d+$/.test(segments[2])) {
      const channelId = segments[1];
      const messageId = Number.parseInt(segments[2], 10);
      return {
        kind: 'TELEGRAM_POST_LINK',
        visibility: 'private_or_restricted',
        channelIdentifier: channelId,
        messageId,
        postKey: `c/${channelId}/${messageId}`,
        canonicalUrl: `https://t.me/c/${channelId}/${messageId}`,
      };
    }

    // Format: https://t.me/s/<username>/<message_id>
    if (segments[0] === 's' && segments.length >= 3 && /^\d+$/.test(segments[2])) {
      const username = segments[1].toLowerCase();
      const messageId = Number.parseInt(segments[2], 10);
      return {
        kind: 'TELEGRAM_POST_LINK',
        visibility: 'public',
        channelIdentifier: username,
        messageId,
        postKey: `${username}/${messageId}`,
        canonicalUrl: `https://t.me/${username}/${messageId}`,
      };
    }

    // Format: https://t.me/<username>/<message_id>
    if (segments.length >= 2 && /^[a-zA-Z][a-zA-Z0-9_]{3,31}$/.test(segments[0]) && /^\d+$/.test(segments[1])) {
      const username = segments[0].toLowerCase();
      const messageId = Number.parseInt(segments[1], 10);
      return {
        kind: 'TELEGRAM_POST_LINK',
        visibility: 'public',
        channelIdentifier: username,
        messageId,
        postKey: `${username}/${messageId}`,
        canonicalUrl: `https://t.me/${username}/${messageId}`,
      };
    }

    // Format: https://t.me/+<invite> or https://t.me/<username> without message ID
    return {
      kind: 'TELEGRAM_UNSUPPORTED_LINK',
      canonicalUrl: parsed.toString(),
    };
  }

  extractAttachmentFromMessage(message) {
    if (!message || typeof message !== 'object') return null;

    if (message.has_protected_content) {
      return { protectedContent: true };
    }

    if (message.document) {
      const doc = message.document;
      return {
        attachmentType: 'document',
        fileId: doc.file_id,
        fileUniqueId: doc.file_unique_id,
        fileName: sanitizeFilename(doc.file_name || `document_${doc.file_unique_id}.bin`),
        fileSize: Number(doc.file_size || 0),
        mimeType: normalizeMimeType(doc.mime_type, doc.file_name || ''),
      };
    }

    if (message.video) {
      const vid = message.video;
      const name = sanitizeFilename(vid.file_name || `video_${vid.file_unique_id}.mp4`);
      return {
        attachmentType: 'video',
        fileId: vid.file_id,
        fileUniqueId: vid.file_unique_id,
        fileName: name,
        fileSize: Number(vid.file_size || 0),
        mimeType: normalizeMimeType(vid.mime_type || 'video/mp4', name),
      };
    }

    if (message.audio) {
      const aud = message.audio;
      const name = sanitizeFilename(aud.file_name || `${aud.title || 'audio'}_${aud.file_unique_id}.mp3`);
      return {
        attachmentType: 'audio',
        fileId: aud.file_id,
        fileUniqueId: aud.file_unique_id,
        fileName: name,
        fileSize: Number(aud.file_size || 0),
        mimeType: normalizeMimeType(aud.mime_type || 'audio/mpeg', name),
      };
    }

    if (message.animation) {
      const anim = message.animation;
      const name = sanitizeFilename(anim.file_name || `animation_${anim.file_unique_id}.mp4`);
      return {
        attachmentType: 'animation',
        fileId: anim.file_id,
        fileUniqueId: anim.file_unique_id,
        fileName: name,
        fileSize: Number(anim.file_size || 0),
        mimeType: normalizeMimeType(anim.mime_type || 'video/mp4', name),
      };
    }

    if (message.voice) {
      const voice = message.voice;
      const name = sanitizeFilename(`voice_${voice.file_unique_id}.ogg`);
      return {
        attachmentType: 'voice',
        fileId: voice.file_id,
        fileUniqueId: voice.file_unique_id,
        fileName: name,
        fileSize: Number(voice.file_size || 0),
        mimeType: normalizeMimeType(voice.mime_type || 'audio/ogg', name),
      };
    }

    if (message.video_note) {
      const vn = message.video_note;
      const name = sanitizeFilename(`video_note_${vn.file_unique_id}.mp4`);
      return {
        attachmentType: 'video_note',
        fileId: vn.file_id,
        fileUniqueId: vn.file_unique_id,
        fileName: name,
        fileSize: Number(vn.file_size || 0),
        mimeType: 'video/mp4',
      };
    }

    if (Array.isArray(message.photo) && message.photo.length > 0) {
      const largest = message.photo[message.photo.length - 1];
      const name = sanitizeFilename(`photo_${largest.file_unique_id}.jpg`);
      return {
        attachmentType: 'photo',
        fileId: largest.file_id,
        fileUniqueId: largest.file_unique_id,
        fileName: name,
        fileSize: Number(largest.file_size || 0),
        mimeType: 'image/jpeg',
      };
    }

    return null;
  }

  derivePostKey(message) {
    // Channel post directly delivered to bot added as channel member/admin
    if (message.chat?.type === 'channel' && message.message_id) {
      if (message.chat.username) {
        return `${message.chat.username.toLowerCase()}/${message.message_id}`;
      }
      const rawId = String(message.chat.id || '').replace(/^-100/, '');
      if (rawId) {
        return `c/${rawId}/${message.message_id}`;
      }
    }

    // Bot API 7+ forward_origin
    if (message.forward_origin?.type === 'channel' && message.forward_origin.chat && message.forward_origin.message_id) {
      const chat = message.forward_origin.chat;
      if (chat.username) {
        return `${chat.username.toLowerCase()}/${message.forward_origin.message_id}`;
      }
      const rawId = String(chat.id || '').replace(/^-100/, '');
      if (rawId) {
        return `c/${rawId}/${message.forward_origin.message_id}`;
      }
    }

    // Legacy forward_from_chat
    if (message.forward_from_chat && message.forward_from_message_id) {
      const chat = message.forward_from_chat;
      if (chat.username) {
        return `${chat.username.toLowerCase()}/${message.forward_from_message_id}`;
      }
      const rawId = String(chat.id || '').replace(/^-100/, '');
      if (rawId) {
        return `c/${rawId}/${message.forward_from_message_id}`;
      }
    }

    return null;
  }

  processWebhookUpdate(update) {
    this.pruneExpiredInbox();
    this.lastWebhookAt = new Date().toISOString();
    this.totalWebhookUpdates += 1;

    const message = update?.message || update?.channel_post || update?.edited_message;
    if (!message) {
      return { accepted: true, stored: false, reason: 'NO_SUPPORTED_MESSAGE' };
    }

    const postKey = this.derivePostKey(message);
    const extracted = this.extractAttachmentFromMessage(message);

    if (!extracted) {
      return { accepted: true, stored: false, reason: 'NO_DOWNLOADABLE_ATTACHMENT' };
    }

    if (extracted.protectedContent) {
      if (postKey) {
        this.protectedNotices.set(postKey, { atMs: Date.now() });
      }
      return {
        accepted: true,
        stored: false,
        reason: 'PROTECTED_CONTENT',
        message: 'Protected content cannot be downloaded or forwarded.',
      };
    }

    // Validate safe file type
    validateFileTypeSafety(extracted.fileName, extracted.mimeType);

    const token = `tg_${crypto.createHash('sha256').update(extracted.fileUniqueId || extracted.fileId).digest('hex').slice(0, 14)}`;
    const withinBotLimit = !extracted.fileSize || extracted.fileSize <= env.telegramMaxFileBytes;

    const entry = {
      token,
      fileId: extracted.fileId,
      fileUniqueId: extracted.fileUniqueId,
      attachmentType: extracted.attachmentType,
      fileName: extracted.fileName,
      fileSize: extracted.fileSize,
      mimeType: extracted.mimeType,
      category: classifyFileCategory(extracted.mimeType, extracted.fileName),
      withinBotLimit,
      maxBotBytes: env.telegramMaxFileBytes,
      postKey,
      sourceTitle:
        message.forward_origin?.chat?.title ||
        message.forward_from_chat?.title ||
        message.chat?.title ||
        message.from?.username ||
        'Telegram Bot Forward',
      receivedAt: new Date().toISOString(),
      receivedAtMs: Date.now(),
    };

    if (this.inboxByToken.size >= MAX_INBOX_ITEMS && !this.inboxByToken.has(token)) {
      const oldestKey = this.inboxByToken.keys().next().value;
      const oldest = this.inboxByToken.get(oldestKey);
      this.inboxByToken.delete(oldestKey);
      if (oldest?.postKey) this.tokenByPostKey.delete(oldest.postKey);
    }

    this.inboxByToken.set(token, entry);
    if (postKey) {
      this.tokenByPostKey.set(postKey, token);
    }

    return {
      accepted: true,
      stored: true,
      item: this.toPublicItem(entry),
    };
  }

  toPublicItem(entry) {
    return {
      token: entry.token,
      fileName: entry.fileName,
      fileSize: entry.fileSize,
      mimeType: entry.mimeType,
      category: entry.category,
      attachmentType: entry.attachmentType,
      sourceTitle: entry.sourceTitle,
      postKey: entry.postKey,
      withinBotLimit: entry.withinBotLimit,
      maxBotBytes: entry.maxBotBytes,
      receivedAt: entry.receivedAt,
    };
  }

  getBotItem(tokenOrPostKey) {
    this.pruneExpiredInbox();
    if (!tokenOrPostKey) return null;
    if (this.inboxByToken.has(tokenOrPostKey)) {
      return this.inboxByToken.get(tokenOrPostKey);
    }
    const mappedToken = this.tokenByPostKey.get(tokenOrPostKey);
    if (mappedToken && this.inboxByToken.has(mappedToken)) {
      return this.inboxByToken.get(mappedToken);
    }
    return null;
  }

  isProtectedPost(postKey) {
    this.pruneExpiredInbox();
    return Boolean(postKey && this.protectedNotices.has(postKey));
  }

  listRecentBotItems() {
    this.pruneExpiredInbox();
    return Array.from(this.inboxByToken.values())
      .sort((a, b) => b.receivedAtMs - a.receivedAtMs)
      .slice(0, 25)
      .map((entry) => this.toPublicItem(entry));
  }

  async getBotStatus() {
    this.pruneExpiredInbox();
    const configured = this.isConfigured();
    const webhookSecretConfigured = this.hasWebhookSecret();

    let botProfile = null;
    let webhookStatus = null;
    let apiReachable = false;
    let statusError = null;

    if (configured) {
      const now = Date.now();
      if (this.cachedBotInfo && now - this.cachedBotCheckedAt < 60_000) {
        botProfile = this.cachedBotInfo.botProfile;
        webhookStatus = this.cachedBotInfo.webhookStatus;
        apiReachable = this.cachedBotInfo.apiReachable;
        statusError = this.cachedBotInfo.statusError;
      } else {
        try {
          const [meRes, hookRes] = await Promise.all([
            fetch(`https://api.telegram.org/bot${env.telegramBotToken}/getMe`, {
              signal: AbortSignal.timeout(5000),
            }),
            fetch(`https://api.telegram.org/bot${env.telegramBotToken}/getWebhookInfo`, {
              signal: AbortSignal.timeout(5000),
            }),
          ]);

          const meJson = await meRes.json();
          const hookJson = await hookRes.json();

          if (meJson.ok && meJson.result) {
            apiReachable = true;
            botProfile = {
              username: meJson.result.username || null,
              firstName: meJson.result.first_name || null,
              canReadAllGroupMessages: Boolean(meJson.result.can_read_all_group_messages),
            };
          } else {
            statusError = meJson.description || 'Telegram bot token verification failed.';
          }

          if (hookJson.ok && hookJson.result) {
            webhookStatus = {
              isSet: Boolean(hookJson.result.url),
              pendingUpdateCount: Number(hookJson.result.pending_update_count || 0),
              lastErrorMessage: hookJson.result.last_error_message || null,
            };
          }
        } catch (err) {
          const rawMsg = err?.message || 'Unknown network error';
          const safeMsg = env.telegramBotToken ? rawMsg.split(env.telegramBotToken).join('[REDACTED]') : rawMsg;
          statusError = `Telegram API check failed: ${safeMsg}`;
        }

        this.cachedBotInfo = { botProfile, webhookStatus, apiReachable, statusError };
        this.cachedBotCheckedAt = now;
      }
    }

    return {
      configured,
      webhookSecretConfigured,
      deliveryMode: 'strict_webhook',
      apiReachable,
      bot: botProfile,
      webhook: webhookStatus,
      lastWebhookAt: this.lastWebhookAt,
      totalWebhookUpdates: this.totalWebhookUpdates,
      maxBotFileBytes: env.telegramMaxFileBytes,
      recentFiles: this.listRecentBotItems(),
      error: statusError,
    };
  }

  async resolveTelegramFilePath(fileId) {
    if (!this.isConfigured()) {
      throw new SecurityValidationError(
        'Telegram Bot token is not configured on the backend server.',
        'BOT_NOT_CONFIGURED',
        503
      );
    }

    const res = await fetch(
      `https://api.telegram.org/bot${env.telegramBotToken}/getFile?file_id=${encodeURIComponent(fileId)}`,
      { signal: AbortSignal.timeout(15_000) }
    );

    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.ok || !payload?.result?.file_path) {
      const description = payload?.description || `Telegram getFile failed with HTTP ${res.status}.`;
      if (/file is too big/i.test(description)) {
        throw new SecurityValidationError(
          'This file exceeds Telegram Bot API’s 20 MB download limit.',
          'TELEGRAM_FILE_TOO_LARGE',
          413
        );
      }
      throw new SecurityValidationError(description, 'TELEGRAM_API_ERROR', 502);
    }

    return {
      filePath: payload.result.file_path,
      fileSize: Number(payload.result.file_size || 0),
    };
  }

  async downloadBotFileToTemp(item, job, abortSignal) {
    if (!item.withinBotLimit || (item.fileSize && item.fileSize > env.telegramMaxFileBytes)) {
      throw new SecurityValidationError(
        `File exceeds Telegram Bot API 20 MB limit (${Math.round(env.telegramMaxFileBytes / (1024 * 1024))} MB).`,
        'TELEGRAM_FILE_TOO_LARGE',
        413
      );
    }

    const { filePath, fileSize } = await this.resolveTelegramFilePath(item.fileId);
    if (fileSize > env.telegramMaxFileBytes) {
      throw new SecurityValidationError(
        'File exceeds Telegram Bot API 20 MB download limit.',
        'TELEGRAM_FILE_TOO_LARGE',
        413
      );
    }

    const tempFilename = `${job.id}_${sanitizeFilename(item.fileName, 'telegram_file.bin')}`;
    const destPath = resolveSafeTempPath(env.paths.tempDir, tempFilename);
    await fsp.mkdir(env.paths.tempDir, { recursive: true });

    const upstreamRes = await fetch(`https://api.telegram.org/file/bot${env.telegramBotToken}/${filePath}`, {
      signal: abortSignal,
    });

    if (!upstreamRes.ok || !upstreamRes.body) {
      throw new SecurityValidationError(
        `Unable to retrieve file stream from Telegram (HTTP ${upstreamRes.status}).`,
        'TELEGRAM_STREAM_FAILED',
        502
      );
    }

    const contentLength = Number(upstreamRes.headers.get('content-length') || fileSize || item.fileSize || 0);
    if (contentLength > 0) {
      job.totalBytes = contentLength;
    }

    const writeStream = fs.createWriteStream(destPath);
    const reader = Readable.fromWeb(upstreamRes.body);

    let windowStart = Date.now();
    let windowBytes = 0;

    reader.on('data', (chunk) => {
      job.downloadedBytes += chunk.length;
      windowBytes += chunk.length;
      const now = Date.now();
      const elapsedMs = now - windowStart;
      if (elapsedMs >= 400) {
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
    });

    try {
      await pipeline(reader, writeStream, { signal: abortSignal });
      job.tempFilePath = destPath;
      job.progressPercent = 100;
      job.etaSeconds = 0;
      return destPath;
    } catch (err) {
      await fsp.unlink(destPath).catch(() => {});
      throw err;
    }
  }
}

export const telegramService = new TelegramService();
