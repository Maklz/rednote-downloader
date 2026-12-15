import { readdir, stat, unlink } from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const DEFAULT_TEMP_TTL_MS = 60 * 60 * 1000;

function positiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export class MaintenanceService {
  constructor({
    thumbnailDirectory,
    integrityCheck = async () => ({ checked: 0, stale: 0 }),
    intervalMs = DEFAULT_INTERVAL_MS,
    cacheTtlMs = DEFAULT_CACHE_TTL_MS,
    tempTtlMs = DEFAULT_TEMP_TTL_MS,
    clock = () => Date.now(),
    onError = () => {},
  } = {}) {
    if (!thumbnailDirectory) throw new TypeError('MaintenanceService requires thumbnailDirectory.');
    this.thumbnailDirectory = path.resolve(thumbnailDirectory);
    this.integrityCheck = integrityCheck;
    this.intervalMs = Math.min(2_147_483_647, positiveInt(intervalMs, DEFAULT_INTERVAL_MS));
    this.cacheTtlMs = positiveInt(cacheTtlMs, DEFAULT_CACHE_TTL_MS);
    this.tempTtlMs = positiveInt(tempTtlMs, DEFAULT_TEMP_TTL_MS);
    this.clock = clock;
    this.onError = onError;
    this.timer = null;
    this.running = null;
  }

  async cleanupThumbnailCache() {
    let entries;
    try {
      entries = await readdir(this.thumbnailDirectory, { withFileTypes: true });
    } catch (error) {
      if (error?.code === 'ENOENT') return { removed: 0, inspected: 0 };
      throw error;
    }

    const now = this.clock();
    let removed = 0;
    let inspected = 0;
    for (const entry of entries.slice(0, 10000)) {
      if (!entry.isFile()) continue;
      const isTemporary = /^\.[a-f0-9]{64}\.[0-9a-f-]{36}\.tmp\.jpg$/i.test(entry.name);
      const isThumbnail = /^[a-f0-9]{64}\.jpg$/i.test(entry.name);
      if (!isTemporary && !isThumbnail) continue;
      inspected += 1;
      const filePath = path.join(this.thumbnailDirectory, entry.name);
      let info;
      try {
        info = await stat(filePath);
      } catch {
        continue;
      }
      const ttl = isTemporary ? this.tempTtlMs : this.cacheTtlMs;
      if (now - info.mtimeMs < ttl) continue;
      try {
        await unlink(filePath);
        removed += 1;
      } catch (error) {
        if (error?.code !== 'ENOENT') throw error;
      }
    }
    return { removed, inspected };
  }

  async runNow() {
    if (this.running) return this.running;
    this.running = (async () => {
      const cache = await this.cleanupThumbnailCache();
      const integrity = await this.integrityCheck();
      return { ranAt: new Date(this.clock()).toISOString(), cache, integrity };
    })();
    try {
      return await this.running;
    } finally {
      this.running = null;
    }
  }

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.runNow().catch((error) => {
        try { this.onError(error); } catch { /* logging must not break maintenance */ }
      });
    }, this.intervalMs);
    this.timer.unref?.();
    void this.runNow().catch((error) => {
      try { this.onError(error); } catch { /* logging must not break maintenance */ }
    });
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.running) await this.running.catch(() => {});
  }
}
