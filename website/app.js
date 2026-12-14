const STORAGE_KEYS = {
  HISTORY: 'tgdp_history_v1',
  SETTINGS: 'tgdp_settings_v1',
};

const DEFAULT_SETTINGS = {
  theme: 'dark',
  backendUrl: window.location.origin,
  downloadLocation: 'Downloads/TGDownloaderPro',
  autoFilename: true,
  notifications: false,
};

const state = {
  settings: loadSettings(),
  history: loadHistory(),
  historyFilter: 'all',
  historySearch: '',
  currentScreen: 'home',
  lastInput: '',
  resolvedPreview: null,
  activeJob: null,
  pollTimer: null,
  deferredInstallPrompt: null,
  isStandalone:
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true,
};

function loadSettings() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SETTINGS);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      backendUrl: (parsed.backendUrl || window.location.origin).replace(/\/+$/, ''),
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  localStorage.setItem(STORAGE_KEYS.SETTINGS, JSON.stringify(state.settings));
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.HISTORY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveHistory() {
  localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(state.history.slice(0, 100)));
}

function getApiBase() {
  return (state.settings.backendUrl || window.location.origin).replace(/\/+$/, '');
}

function formatBytes(bytes) {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes) || bytes < 0) return 'Unknown size';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? value.toFixed(0) : value.toFixed(2)} ${units[i]}`;
}

function formatSpeed(bytesPerSec) {
  if (!bytesPerSec || bytesPerSec <= 0) return 'Measuring...';
  return `${formatBytes(bytesPerSec)}/s`;
}

function formatEta(seconds) {
  if (seconds === null || seconds === undefined || seconds < 0) return '—';
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  if (mins < 60) return `${mins}m ${secs}s`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ${mins % 60}m`;
}

function formatDate(iso) {
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso || '';
  }
}

function showToast(message) {
  const el = document.getElementById('toast-banner');
  el.textContent = message;
  el.classList.remove('hidden');
  window.clearTimeout(showToast._timer);
  showToast._timer = window.setTimeout(() => {
    el.classList.add('hidden');
  }, 3200);
}

function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', normalized);
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', normalized === 'light' ? '#F3F5F8' : '#0B0D10');
  }
  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeChoice === normalized);
  });
}

function navigateTo(screenId) {
  state.currentScreen = screenId;
  document.querySelectorAll('.screen').forEach((el) => {
    el.classList.toggle('active', el.dataset.screen === screenId);
  });

  const navTargets = new Set(['home', 'history', 'bot-guide', 'help', 'settings']);
  const highlightTarget = navTargets.has(screenId) ? screenId : 'home';

  document.querySelectorAll('.nav-link, .mobile-nav-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === highlightTarget);
  });

  if (screenId === 'history') renderHistoryList();
  if (screenId === 'home') renderRecentDownloads();
  if (screenId === 'bot-guide') refreshTelegramStatus();
  if (screenId === 'settings') syncSettingsUI();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function detectInputType(value) {
  const trimmed = value.trim();
  if (!trimmed) {
    return 'Ready · Supports Direct HTTPS URLs, t.me post links, and Bot file tokens';
  }
  if (/^tg_[a-f0-9]{8,32}$/i.test(trimmed)) {
    return 'Detected · Telegram Bot forwarded file token';
  }
  try {
    const u = new URL(trimmed);
    const host = u.hostname.toLowerCase();
    if (['t.me', 'www.t.me', 'telegram.me', 'www.telegram.me', 'telegram.dog'].includes(host)) {
      return 'Detected · Telegram post link (requires bot forward if private or uncached)';
    }
    if (u.protocol === 'https:') {
      return `Detected · Direct HTTPS file link (${host})`;
    }
    return `Warning · Protocol "${u.protocol}" is not HTTPS`;
  } catch {
    return 'Input check · Enter a complete https:// URL or tg_ bot file token';
  }
}

async function apiRequest(path, options = {}) {
  const url = `${getApiBase()}${path}`;
  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
  } catch (networkErr) {
    const err = new Error('Backend server is unreachable. Verify the Backend URL in Settings or check your network.');
    err.code = 'BACKEND_UNAVAILABLE';
    throw err;
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.ok) {
    const errorObj = payload?.error || {};
    const err = new Error(errorObj.message || `Server returned HTTP ${response.status}`);
    err.code = errorObj.code || `HTTP_${response.status}`;
    err.details = errorObj.details || null;
    throw err;
  }

  return payload.data;
}

function renderErrorScreen({ title, code, message, guidance = [], showBotGuide = false }) {
  document.getElementById('error-title').textContent = title || 'Unable to Process Link';
  document.getElementById('error-code-meta').textContent = code ? `Code: ${code}` : '';
  document.getElementById('error-message').textContent = message || 'An unexpected error occurred.';

  const list = document.getElementById('error-guidance-list');
  list.replaceChildren();
  for (const tip of guidance) {
    const li = document.createElement('li');
    li.textContent = tip;
    list.appendChild(li);
  }

  document.getElementById('error-bot-guide-btn').classList.toggle('hidden', !showBotGuide);
  navigateTo('error');
}

async function analyzeAndPreview(rawInput, autoStart = false) {
  const input = String(rawInput || '').trim();
  if (!input) {
    showToast('Paste a file link or bot token first.');
    document.getElementById('link-input').focus();
    return;
  }

  state.lastInput = input;
  document.getElementById('analyzer-target-url').textContent = input;
  navigateTo('analyzer');

  try {
    const resolved = await apiRequest('/api/download/resolve', {
      method: 'POST',
      body: JSON.stringify({ url: input }),
    });

    if (!resolved.downloadable) {
      const showBot = ['BOT_FORWARD_REQUIRED', 'BOT_NOT_CONFIGURED', 'UNSUPPORTED_TELEGRAM_LINK'].includes(
        resolved.reason
      );
      renderErrorScreen({
        title:
          resolved.reason === 'BOT_FORWARD_REQUIRED'
            ? 'Forward Post to Your Telegram Bot'
            : resolved.reason === 'PROTECTED_CONTENT'
              ? 'Protected Content Restricted'
              : 'Link Not Directly Downloadable',
        code: resolved.reason,
        message: resolved.message,
        guidance: resolved.guidance || [],
        showBotGuide: showBot,
      });
      return;
    }

    state.resolvedPreview = {
      ...resolved,
      originalInput: input,
    };

    if (autoStart) {
      await startDownloadFromResolved(resolved.fileName);
      return;
    }

    populatePreviewScreen(state.resolvedPreview);
    navigateTo('preview');
  } catch (err) {
    renderErrorScreen({
      title: err.code === 'BACKEND_UNAVAILABLE' ? 'Backend Unavailable' : 'Link Analysis Failed',
      code: err.code,
      message: err.message,
      guidance:
        err.code === 'BACKEND_UNAVAILABLE'
          ? [
              'Confirm the Node.js backend is running and reachable.',
              'Open Settings to verify your Backend API URL.',
            ]
          : ['Verify the URL is publicly accessible over HTTPS or forward the file to your Telegram bot.'],
      showBotGuide: err.code === 'BOT_NOT_CONFIGURED' || err.code === 'BOT_FILE_NOT_FOUND',
    });
  }
}

function populatePreviewScreen(resolved) {
  const nameInput = document.getElementById('preview-filename-input');
  nameInput.value = resolved.fileName || 'download.bin';
  nameInput.readOnly = Boolean(state.settings.autoFilename);

  document.getElementById('preview-source-meta').textContent = `${resolved.sourceLabel} · ${resolved.category}`;
  document.getElementById('preview-size').textContent = resolved.fileSize
    ? formatBytes(resolved.fileSize)
    : 'Unknown (streaming)';
  document.getElementById('preview-type').textContent = `${resolved.mimeType} (${resolved.category})`;
  document.getElementById('preview-source').textContent = resolved.sourceLabel;
  document.getElementById('preview-availability').textContent = 'Ready to stream';
  document.getElementById('preview-range-support').textContent = resolved.supportsRange
    ? 'Supported (Resumable)'
    : 'Not advertised by origin';
}

function triggerBrowserNativeDownload(streamPath, fileName) {
  const fullUrl = `${getApiBase()}${streamPath}`;
  const anchor = document.createElement('a');
  anchor.href = fullUrl;
  anchor.download = fileName || '';
  anchor.rel = 'noopener noreferrer';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}

function recordHistoryEntry(job, finalStatus) {
  const entry = {
    id: job.id,
    fileName: job.fileName,
    mimeType: job.mimeType,
    category: job.category || 'File',
    fileSize: job.totalBytes || job.downloadedBytes || null,
    status: finalStatus,
    sourceLabel: job.sourceLabel,
    sourceInput: state.resolvedPreview?.originalInput || state.lastInput || '',
    date: new Date().toISOString(),
  };

  state.history = [entry, ...state.history.filter((item) => item.id !== entry.id)].slice(0, 100);
  saveHistory();
  renderRecentDownloads();
  if (state.currentScreen === 'history') {
    renderHistoryList();
  }
}

function maybeNotify(title, body) {
  if (!state.settings.notifications) return;
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body, icon: '/icons/pwa-192x192.png' });
  } catch {
    // Ignore notification restrictions
  }
}

async function startDownloadFromResolved(customName) {
  if (!state.resolvedPreview) return;
  const targetInput = state.resolvedPreview.token || state.resolvedPreview.originalInput;
  const chosenFileName = (customName || state.resolvedPreview.fileName || '').trim();

  try {
    const job = await apiRequest('/api/download/start', {
      method: 'POST',
      body: JSON.stringify({
        url: targetInput,
        fileName: chosenFileName,
      }),
    });

    state.activeJob = job;
    renderProgressScreen(job);
    navigateTo('progress');

    // Hand off the actual stream directly to Chrome's native Download Manager
    triggerBrowserNativeDownload(job.streamUrl, job.fileName);
    startProgressPolling(job.id);
  } catch (err) {
    renderErrorScreen({
      title: 'Could Not Start Download',
      code: err.code,
      message: err.message,
      guidance: err.details?.guidance || ['Try analyzing the link again before starting the transfer.'],
      showBotGuide: err.code === 'BOT_NOT_CONFIGURED',
    });
  }
}

function renderProgressScreen(job) {
  document.getElementById('progress-filename').textContent = job.fileName || 'download';
  const statusEl = document.getElementById('progress-status-label');
  const titleEl = document.getElementById('progress-title');
  const track = document.getElementById('progress-track');
  const fill = document.getElementById('progress-fill');
  const percentEl = document.getElementById('progress-percent');
  const bytesEl = document.getElementById('progress-bytes');
  const speedEl = document.getElementById('progress-speed');
  const etaEl = document.getElementById('progress-eta');
  const pauseBtn = document.getElementById('pause-resume-btn');
  const retriggerBtn = document.getElementById('retrigger-stream-btn');
  const cancelBtn = document.getElementById('cancel-download-btn');
  const doneBtn = document.getElementById('done-progress-btn');

  const statusMap = {
    ready: 'Waiting for browser stream',
    downloading: 'Downloading',
    paused: 'Paused',
    completed: 'Completed',
    canceled: 'Canceled',
    failed: 'Failed',
  };

  statusEl.textContent = statusMap[job.status] || job.status;
  titleEl.textContent =
    job.status === 'completed'
      ? 'Download Complete'
      : job.status === 'canceled'
        ? 'Download Canceled'
        : job.status === 'failed'
          ? 'Download Interrupted'
          : 'Downloading File';

  if (job.totalBytes && job.progressPercent !== null) {
    fill.classList.remove('indeterminate');
    fill.style.width = `${job.progressPercent}%`;
    track.setAttribute('aria-valuenow', String(job.progressPercent));
    percentEl.textContent = `${job.progressPercent}%`;
  } else if (job.status === 'downloading' || job.status === 'ready') {
    fill.classList.add('indeterminate');
    fill.style.width = '';
    percentEl.textContent = 'Streaming';
  } else {
    fill.classList.remove('indeterminate');
    fill.style.width = job.status === 'completed' ? '100%' : '0%';
    percentEl.textContent = job.status === 'completed' ? '100%' : '—';
  }

  bytesEl.textContent = job.totalBytes
    ? `${formatBytes(job.downloadedBytes)} / ${formatBytes(job.totalBytes)}`
    : formatBytes(job.downloadedBytes);
  speedEl.textContent =
    job.status === 'downloading' ? formatSpeed(job.speedBytesPerSec) : job.status === 'completed' ? 'Finished' : '—';
  etaEl.textContent = job.status === 'downloading' ? formatEta(job.etaSeconds) : '—';

  const isTerminal = ['completed', 'canceled', 'failed'].includes(job.status);
  pauseBtn.classList.toggle('hidden', !job.supportsRange || isTerminal);
  if (job.supportsRange && !isTerminal) {
    pauseBtn.textContent = job.status === 'paused' ? 'Resume' : 'Pause';
  }
  retriggerBtn.classList.toggle('hidden', job.status !== 'completed');
  cancelBtn.classList.toggle('hidden', isTerminal);
  doneBtn.classList.toggle('hidden', !isTerminal);
}

function stopProgressPolling() {
  if (state.pollTimer) {
    window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function startProgressPolling(jobId) {
  stopProgressPolling();
  state.pollTimer = window.setInterval(async () => {
    try {
      const job = await apiRequest(`/api/download/${jobId}`, { method: 'GET' });
      state.activeJob = job;
      renderProgressScreen(job);

      if (['completed', 'canceled', 'failed'].includes(job.status)) {
        stopProgressPolling();
        recordHistoryEntry(job, job.status);
        if (job.status === 'completed') {
          maybeNotify('Download complete', `${job.fileName} finished streaming.`);
        } else if (job.status === 'failed') {
          maybeNotify('Download failed', job.error || `${job.fileName} was interrupted.`);
        }
      }
    } catch {
      stopProgressPolling();
    }
  }, 450);
}

async function refreshTelegramStatus() {
  const inboxList = document.getElementById('bot-inbox-list');
  const inboxSub = document.getElementById('bot-inbox-subtitle');
  const guideBox = document.getElementById('bot-guide-status-box');

  try {
    const status = await apiRequest('/api/telegram/status', { method: 'GET' });

    if (!status.configured) {
      inboxSub.textContent = 'Telegram bot token is not configured on the backend yet.';
      guideBox.querySelector('.callout-title').textContent = 'Bot Configuration Needed';
      guideBox.querySelector('.callout-body').textContent =
        'Set TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET in your backend environment to activate strict webhook ingestion.';
    } else {
      const botLabel = status.bot?.username ? `@${status.bot.username}` : 'Configured Bot';
      inboxSub.textContent = `${botLabel} · Strict webhook mode${status.webhook?.isSet ? ' active' : ' awaiting webhook URL'}`;
      guideBox.querySelector('.callout-title').textContent = `${botLabel} Connected`;
      guideBox.querySelector('.callout-body').textContent = status.webhook?.isSet
        ? `Webhook verified (${status.totalWebhookUpdates} updates processed in current session).`
        : 'Bot token is active. Register your HTTPS webhook URL using step 03 below.';
    }

    inboxList.replaceChildren();
    if (!status.recentFiles || status.recentFiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = status.configured
        ? 'No forwarded files received yet. Forward any file to your bot in Telegram, then click Refresh.'
        : 'Configure your Telegram bot in backend .env to receive forwarded files here.';
      inboxList.appendChild(empty);
      return;
    }

    for (const item of status.recentFiles) {
      const row = document.createElement('div');
      row.className = 'list-row';

      const main = document.createElement('div');
      main.className = 'list-row-main';

      const title = document.createElement('div');
      title.className = 'list-row-title';
      title.textContent = item.fileName;

      const meta = document.createElement('div');
      meta.className = 'list-row-meta mono tabular-nums';
      meta.textContent = `${item.category} · ${formatBytes(item.fileSize)} · ${item.sourceTitle} · ${item.token}`;

      main.appendChild(title);
      main.appendChild(meta);

      const actions = document.createElement('div');
      actions.className = 'list-row-actions';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn-secondary';
      btn.textContent = 'Select';
      btn.addEventListener('click', () => {
        document.getElementById('link-input').value = item.token;
        document.getElementById('detected-type-text').textContent = detectInputType(item.token);
        analyzeAndPreview(item.token, false);
      });

      actions.appendChild(btn);
      row.appendChild(main);
      row.appendChild(actions);
      inboxList.appendChild(row);
    }
  } catch (err) {
    inboxSub.textContent = 'Backend connection unavailable.';
    inboxList.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = err.message;
    inboxList.appendChild(empty);

    guideBox.querySelector('.callout-title').textContent = 'Backend Unavailable';
    guideBox.querySelector('.callout-body').textContent = err.message;
  }
}

function createHistoryRow(item, compact = false) {
  const row = document.createElement('div');
  row.className = 'list-row';

  const main = document.createElement('div');
  main.className = 'list-row-main';

  const title = document.createElement('div');
  title.className = 'list-row-title';
  title.textContent = item.fileName;

  const meta = document.createElement('div');
  meta.className = 'list-row-meta mono tabular-nums';
  const statusText = item.status.charAt(0).toUpperCase() + item.status.slice(1);
  meta.textContent = `${item.category || 'File'} · ${formatBytes(item.fileSize)} · ${statusText} · ${formatDate(item.date)}`;

  main.appendChild(title);
  main.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'list-row-actions';

  if (item.sourceInput) {
    const openBtn = document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'btn-secondary';
    openBtn.textContent = item.status === 'completed' ? 'Open' : 'Retry';
    openBtn.addEventListener('click', () => {
      document.getElementById('link-input').value = item.sourceInput;
      analyzeAndPreview(item.sourceInput, false);
    });
    actions.appendChild(openBtn);
  }

  if (!compact) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn-ghost';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', () => {
      state.history = state.history.filter((entry) => entry.id !== item.id);
      saveHistory();
      renderHistoryList();
      renderRecentDownloads();
      showToast('History entry deleted.');
    });
    actions.appendChild(delBtn);
  }

  row.appendChild(main);
  row.appendChild(actions);
  return row;
}

function renderRecentDownloads() {
  const container = document.getElementById('recent-downloads-list');
  container.replaceChildren();
  const recent = state.history.slice(0, 4);
  if (recent.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No downloads yet. Paste a direct HTTPS URL or select a bot-forwarded file to begin.';
    container.appendChild(empty);
    return;
  }
  for (const item of recent) {
    container.appendChild(createHistoryRow(item, true));
  }
}

function renderHistoryList() {
  const container = document.getElementById('history-list');
  container.replaceChildren();

  const query = state.historySearch.trim().toLowerCase();
  const filtered = state.history.filter((item) => {
    const matchesStatus = state.historyFilter === 'all' || item.status === state.historyFilter;
    const matchesQuery =
      !query ||
      item.fileName.toLowerCase().includes(query) ||
      (item.category || '').toLowerCase().includes(query);
    return matchesStatus && matchesQuery;
  });

  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent =
      state.history.length === 0
        ? 'No download history recorded yet.'
        : 'No history entries match your current filter.';
    container.appendChild(empty);
    return;
  }

  for (const item of filtered) {
    container.appendChild(createHistoryRow(item, false));
  }
}

function syncSettingsUI() {
  document.getElementById('setting-backend-url').value = state.settings.backendUrl;
  document.getElementById('setting-download-location').value = state.settings.downloadLocation;
  document.getElementById('setting-auto-filename').checked = Boolean(state.settings.autoFilename);
  document.getElementById('setting-notifications').checked = Boolean(state.settings.notifications);
  applyTheme(state.settings.theme);
}

async function checkServerHealth() {
  const detailEl = document.getElementById('server-status-detail');
  detailEl.textContent = 'Checking backend health...';
  try {
    const res = await fetch(`${getApiBase()}/api/health`);
    const json = await res.json();
    if (res.ok && json.ok) {
      detailEl.textContent = `Connected · v${json.version} · Bot ${json.telegramBotConfigured ? 'configured' : 'not configured'} · Temp cleanup ${json.tempRetentionMinutes}m`;
      showToast('Backend connection verified.');
    } else {
      detailEl.textContent = `Server error (HTTP ${res.status}).`;
    }
  } catch {
    detailEl.textContent = `Unreachable at ${getApiBase()}. Check URL or network.`;
  }
}

function setupPWAInstall() {
  const installBtn = document.getElementById('pwa-install-btn');
  const iosModal = document.getElementById('ios-install-modal');
  const isIOS = /iphone|ipad|ipod/i.test(window.navigator.userAgent);

  if (state.isStandalone) {
    installBtn.classList.add('hidden');
  } else if (isIOS) {
    installBtn.textContent = 'Install App';
    installBtn.classList.remove('hidden');
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    if (!state.isStandalone) {
      installBtn.classList.remove('hidden');
    }
  });

  window.addEventListener('appinstalled', () => {
    state.isStandalone = true;
    state.deferredInstallPrompt = null;
    installBtn.classList.add('hidden');
    showToast('TG Downloader Pro installed.');
  });

  installBtn.addEventListener('click', async () => {
    if (state.deferredInstallPrompt) {
      await state.deferredInstallPrompt.prompt();
      const { outcome } = await state.deferredInstallPrompt.userChoice;
      if (outcome === 'accepted') {
        installBtn.classList.add('hidden');
      }
      state.deferredInstallPrompt = null;
      return;
    }
    if (isIOS) {
      iosModal.classList.remove('hidden');
    }
  });

  document.getElementById('close-ios-modal-btn').addEventListener('click', () => {
    iosModal.classList.add('hidden');
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/service-worker.js').catch((err) => {
      console.warn('Service worker registration skipped:', err);
    });
  }
}

function setupOfflineBanner() {
  const banner = document.getElementById('offline-banner');
  const syncOnline = () => {
    banner.classList.toggle('hidden', navigator.onLine);
  };
  window.addEventListener('online', syncOnline);
  window.addEventListener('offline', syncOnline);
  syncOnline();
}

function initEvents() {
  // Navigation
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.addEventListener('click', (e) => {
      e.preventDefault();
      navigateTo(el.dataset.nav);
    });
  });

  // Theme controls
  document.getElementById('header-theme-btn').addEventListener('click', () => {
    state.settings.theme = state.settings.theme === 'dark' ? 'light' : 'dark';
    saveSettings();
    applyTheme(state.settings.theme);
  });

  document.querySelectorAll('[data-theme-choice]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.settings.theme = btn.dataset.themeChoice;
      saveSettings();
      applyTheme(state.settings.theme);
    });
  });

  // Link composer
  const linkInput = document.getElementById('link-input');
  linkInput.addEventListener('input', () => {
    document.getElementById('detected-type-text').textContent = detectInputType(linkInput.value);
  });

  document.getElementById('paste-btn').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        linkInput.value = text.trim();
        document.getElementById('detected-type-text').textContent = detectInputType(linkInput.value);
        showToast('Link pasted from clipboard.');
      } else {
        showToast('Clipboard is empty.');
      }
    } catch {
      showToast('Clipboard access blocked. Paste directly using Ctrl+V / Cmd+V.');
      linkInput.focus();
    }
  });

  document.getElementById('clear-btn').addEventListener('click', () => {
    linkInput.value = '';
    document.getElementById('detected-type-text').textContent = detectInputType('');
    linkInput.focus();
  });

  document.getElementById('link-form').addEventListener('submit', (e) => {
    e.preventDefault();
    analyzeAndPreview(linkInput.value, false);
  });

  document.getElementById('quick-download-btn').addEventListener('click', () => {
    analyzeAndPreview(linkInput.value, true);
  });

  document.getElementById('cancel-analyze-btn').addEventListener('click', () => {
    navigateTo('home');
  });

  // Preview start download
  document.getElementById('start-download-btn').addEventListener('click', () => {
    const editedName = document.getElementById('preview-filename-input').value;
    startDownloadFromResolved(editedName);
  });

  // Progress controls
  document.getElementById('cancel-download-btn').addEventListener('click', async () => {
    if (!state.activeJob) return;
    stopProgressPolling();
    const job = state.activeJob;
    try {
      const canceled = await apiRequest(`/api/download/${job.id}`, { method: 'DELETE' });
      state.activeJob = canceled;
      renderProgressScreen(canceled);
      recordHistoryEntry(canceled, 'canceled');
      showToast('Download canceled.');
    } catch {
      recordHistoryEntry(job, 'canceled');
      navigateTo('home');
    }
  });

  document.getElementById('pause-resume-btn').addEventListener('click', () => {
    if (!state.activeJob) return;
    if (state.activeJob.status === 'paused') {
      triggerBrowserNativeDownload(state.activeJob.streamUrl, state.activeJob.fileName);
      startProgressPolling(state.activeJob.id);
      showToast('Resumed download stream.');
    } else {
      showToast('For Chrome-managed downloads, pause or resume directly in Chrome’s Downloads bar.');
    }
  });

  document.getElementById('retrigger-stream-btn').addEventListener('click', () => {
    if (!state.activeJob) return;
    triggerBrowserNativeDownload(state.activeJob.streamUrl, state.activeJob.fileName);
  });

  // Bot inbox refresh
  document.getElementById('refresh-bot-btn').addEventListener('click', refreshTelegramStatus);
  document.getElementById('recheck-bot-status-btn').addEventListener('click', refreshTelegramStatus);

  // History filters
  document.getElementById('history-search').addEventListener('input', (e) => {
    state.historySearch = e.target.value;
    renderHistoryList();
  });

  document.querySelectorAll('[data-history-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.historyFilter = btn.dataset.historyFilter;
      document.querySelectorAll('[data-history-filter]').forEach((b) => {
        b.classList.toggle('active', b.dataset.historyFilter === state.historyFilter);
      });
      renderHistoryList();
    });
  });

  // Settings actions
  document.getElementById('save-backend-url-btn').addEventListener('click', () => {
    const raw = document.getElementById('setting-backend-url').value.trim().replace(/\/+$/, '');
    if (!raw || !/^https?:\/\//i.test(raw)) {
      showToast('Enter a valid http:// or https:// backend URL.');
      return;
    }
    state.settings.backendUrl = raw;
    saveSettings();
    checkServerHealth();
    refreshTelegramStatus();
  });

  document.getElementById('check-server-btn').addEventListener('click', checkServerHealth);

  document.getElementById('setting-download-location').addEventListener('change', (e) => {
    state.settings.downloadLocation = e.target.value.trim() || DEFAULT_SETTINGS.downloadLocation;
    saveSettings();
    showToast('Preferred download location label saved.');
  });

  document.getElementById('setting-auto-filename').addEventListener('change', (e) => {
    state.settings.autoFilename = e.target.checked;
    saveSettings();
  });

  document.getElementById('setting-notifications').addEventListener('change', async (e) => {
    if (e.target.checked && 'Notification' in window && Notification.permission === 'default') {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        e.target.checked = false;
        showToast('Browser notification permission was denied.');
        return;
      }
    }
    state.settings.notifications = e.target.checked;
    saveSettings();
  });

  const clearBtn = document.getElementById('clear-history-btn');
  const confirmClearBtn = document.getElementById('confirm-clear-history-btn');
  clearBtn.addEventListener('click', () => {
    clearBtn.classList.add('hidden');
    confirmClearBtn.classList.remove('hidden');
  });
  confirmClearBtn.addEventListener('click', () => {
    state.history = [];
    saveHistory();
    renderRecentDownloads();
    renderHistoryList();
    confirmClearBtn.classList.add('hidden');
    clearBtn.classList.remove('hidden');
    showToast('Local download history cleared.');
  });

  document.getElementById('error-retry-btn').addEventListener('click', () => {
    if (state.lastInput) {
      analyzeAndPreview(state.lastInput, false);
    } else {
      navigateTo('home');
    }
  });
}

function boot() {
  applyTheme(state.settings.theme);
  syncSettingsUI();
  renderRecentDownloads();
  initEvents();
  setupPWAInstall();
  setupOfflineBanner();
  refreshTelegramStatus();
  checkServerHealth();

  // Brief non-blocking splash reveal
  const splash = document.getElementById('screen-splash');
  window.setTimeout(() => {
    splash.classList.add('fade-out');
  }, 450);
}

boot();
