import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { MaintenanceService } from '../src/maintenance-service.js';

test('maintenance removes only stale thumbnail cache and generated temp files', async () => {
  const root = await fsTemp();
  try {
    const cache = path.join(root, 'cache');
    await mkdir(cache);
    const staleThumb = path.join(cache, `${'a'.repeat(64)}.jpg`);
    const freshThumb = path.join(cache, `${'b'.repeat(64)}.jpg`);
    const staleTemp = path.join(cache, `.${'c'.repeat(64)}.${'d'.repeat(8)}-1234-1234-1234-123456789abc.tmp.jpg`);
    const unrelated = path.join(cache, 'keep-me.tmp');
    for (const file of [staleThumb, freshThumb, staleTemp, unrelated]) await writeFile(file, 'cache');
    const now = Date.now();
    const old = new Date(now - 10_000);
    await utimes(staleThumb, old, old);
    await utimes(staleTemp, old, old);
    const service = new MaintenanceService({
      thumbnailDirectory: cache,
      cacheTtlMs: 5_000,
      tempTtlMs: 5_000,
      clock: () => now,
    });
    const report = await service.runNow();
    assert.equal(report.cache.removed, 2);
    assert.equal(await exists(staleThumb), false);
    assert.equal(await exists(staleTemp), false);
    assert.equal(await exists(freshThumb), true);
    assert.equal(await readFile(unrelated, 'utf8'), 'cache');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('maintenance runs an integrity check and coalesces concurrent invocations', async () => {
  const root = await fsTemp();
  try {
    let calls = 0;
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const service = new MaintenanceService({
      thumbnailDirectory: path.join(root, 'cache'),
      integrityCheck: async () => { calls += 1; await gate; return { checked: 4, stale: 1 }; },
    });
    const first = service.runNow();
    const second = service.runNow();
    await new Promise((resolve) => setImmediate(resolve));
    release();
    const [a, b] = await Promise.all([first, second]);
    assert.equal(calls, 1);
    assert.deepEqual(a, b);
    assert.equal(a.integrity.stale, 1);
    await service.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

async function fsTemp() {
  const { mkdtemp } = await import('node:fs/promises');
  return mkdtemp(path.join(os.tmpdir(), 'media-maintenance-'));
}

async function exists(filePath) {
  try { await readFile(filePath); return true; } catch { return false; }
}
