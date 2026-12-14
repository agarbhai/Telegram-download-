import fs from 'node:fs/promises';
import path from 'node:path';

export async function ensureTempDir(tempDir) {
  await fs.mkdir(tempDir, { recursive: true });
}

export async function safeDeleteFile(filePath, tempDir) {
  if (!filePath || !tempDir) return false;
  const resolvedBase = path.resolve(tempDir);
  const resolvedTarget = path.resolve(filePath);
  if (!resolvedTarget.startsWith(resolvedBase + path.sep)) {
    return false;
  }
  try {
    await fs.unlink(resolvedTarget);
    return true;
  } catch (err) {
    if (err && err.code === 'ENOENT') return false;
    throw err;
  }
}

export async function sweepExpiredTempFiles(tempDir, retentionMs) {
  await ensureTempDir(tempDir);
  const now = Date.now();
  let deletedCount = 0;

  const entries = await fs.readdir(tempDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.name === '.gitkeep') continue;
    const fullPath = path.resolve(tempDir, entry.name);
    if (!fullPath.startsWith(path.resolve(tempDir) + path.sep)) continue;

    try {
      const stat = await fs.stat(fullPath);
      if (entry.isFile() && now - stat.mtimeMs >= retentionMs) {
        await fs.unlink(fullPath);
        deletedCount += 1;
      }
    } catch (err) {
      if (!err || err.code !== 'ENOENT') {
        console.warn('[cleanup] Failed to inspect/remove temp file:', entry.name, err.message);
      }
    }
  }

  return deletedCount;
}

export function startTempCleanupScheduler({ tempDir, retentionMs, intervalMs, onSweep }) {
  let timer = null;
  let lastSweepAt = null;
  let totalSwept = 0;

  const runSweep = async () => {
    try {
      const removed = await sweepExpiredTempFiles(tempDir, retentionMs);
      lastSweepAt = new Date().toISOString();
      totalSwept += removed;
      if (typeof onSweep === 'function') {
        onSweep(removed);
      }
      if (removed > 0) {
        console.info(`[cleanup] Removed ${removed} expired temp file(s).`);
      }
      return removed;
    } catch (err) {
      console.error('[cleanup] Temp cleanup sweep failed:', err.message);
      return 0;
    }
  };

  void ensureTempDir(tempDir).then(runSweep);
  timer = setInterval(runSweep, intervalMs);
  if (typeof timer.unref === 'function') {
    timer.unref();
  }

  return {
    runSweep,
    getStats: () => ({
      retentionMs,
      intervalMs,
      lastSweepAt,
      totalSwept,
    }),
    stop: () => {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
