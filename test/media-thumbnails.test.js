import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { MediaThumbnailService } from '../src/media-thumbnails.js';

test('video thumbnails are generated once and reused for an unchanged source', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'media-thumbnails-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const sourcePath = path.join(directory, 'clip.mp4');
  const cacheDirectory = path.join(directory, 'cache');
  await writeFile(sourcePath, 'video fixture');
  let calls = 0;
  const service = new MediaThumbnailService({
    directory: cacheDirectory,
    async execFileImpl(command, args) {
      calls += 1;
      assert.equal(command, 'ffmpeg');
      assert.ok(args.includes(sourcePath));
      const outputPath = args.at(-1);
      await writeFile(outputPath, Buffer.from('jpeg-thumbnail'));
      return { stdout: '', stderr: '' };
    },
  });
  const source = await stat(sourcePath);
  const input = { sourcePath, size: source.size, modifiedAt: source.mtime.toISOString() };
  const [first, second] = await Promise.all([
    service.getVideoThumbnail(input),
    service.getVideoThumbnail(input),
  ]);
  assert.equal(first, second);
  assert.equal(calls, 1);
  assert.equal(await readFile(first, 'utf8'), 'jpeg-thumbnail');
  if (process.platform !== 'win32') {
    assert.equal((await stat(cacheDirectory)).mode & 0o777, 0o700);
    assert.equal((await stat(first)).mode & 0o777, 0o600);
  }
});

test('video thumbnail cache key changes when the source changes', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'media-thumbnails-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = new MediaThumbnailService({ directory, execFileImpl: async () => ({}) });
  const first = service.getCacheKey({ sourcePath: '/media/a.mp4', size: 10, modifiedAt: '2026-01-01T00:00:00.000Z' });
  const second = service.getCacheKey({ sourcePath: '/media/a.mp4', size: 11, modifiedAt: '2026-01-01T00:00:00.000Z' });
  assert.notEqual(first, second);
});


test('video thumbnail generation respects the configured concurrency limit', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'media-thumbnails-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let active = 0;
  let peak = 0;
  let calls = 0;
  const service = new MediaThumbnailService({
    directory,
    concurrency: 2,
    async execFileImpl(command, args) {
      calls += 1;
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      await writeFile(args.at(-1), Buffer.from('jpeg-thumbnail'));
      active -= 1;
      return { stdout: '', stderr: '' };
    },
  });
  const requests = Array.from({ length: 5 }, (_, index) => service.getVideoThumbnail({
    sourcePath: `/media/clip-${index}.mp4`,
    size: 100 + index,
    modifiedAt: '2026-01-01T00:00:00.000Z',
  }));
  const outputs = await Promise.all(requests);
  assert.equal(outputs.length, 5);
  assert.equal(calls, 5);
  assert.equal(peak, 2);
});
