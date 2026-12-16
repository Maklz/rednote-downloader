import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdir, mkdtemp, readFile, symlink, writeFile } from 'node:fs/promises';
import { createRednoteApp } from '../src/server-app.js';

const SILENT_LOG = {
  log() {},
  warn() {},
  error() {},
};

async function createTestApp(t, options = {}) {
  const rootDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-server-test-'));
  const app = await createRednoteApp({
    port: 0,
    host: '127.0.0.1',
    downloadDir: path.join(rootDir, 'downloads'),
    appConfigPath: path.join(rootDir, 'config', '.rednote-config.json'),
    appStatePath: path.join(rootDir, 'config', '.rednote-state.json'),
    env: {
      TELEGRAM_ENABLED: 'false',
    },
    log: SILENT_LOG,
    skipMigrations: true,
    ...options,
  });

  await app.start();
  t.after(async () => {
    await app.stop();
  });

  return {
    app,
    origin: app.getOrigin(),
    rootDir,
  };
}

async function requestJson(url, options = {}) {
  const headers = {
    ...(options.headers || {}),
  };
  const hasJsonBody = options.body && typeof options.body !== 'string';
  if (hasJsonBody) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(url, {
    ...options,
    headers,
    body: hasJsonBody ? JSON.stringify(options.body) : options.body,
  });
  const text = await response.text();

  return {
    response,
    text,
    json: text ? JSON.parse(text) : null,
  };
}

test('admin endpoints require the configured token and only echo allowed CORS origins', async (t) => {
  const { origin } = await createTestApp(t, {
    adminToken: 'secret-token',
    corsAllowedOrigins: ['http://allowed.example'],
  });

  const unauthorized = await requestJson(`${origin}/api/config`);
  assert.equal(unauthorized.response.status, 401);
  assert.equal(unauthorized.json.ok, false);
  assert.match(unauthorized.json.error, /Admin token required/);
  assert.doesNotMatch(unauthorized.json.error, /not configured/i);

  const allowed = await requestJson(`${origin}/api/config`, {
    headers: {
      Origin: 'http://allowed.example',
      'X-Admin-Token': 'secret-token',
    },
  });
  assert.equal(allowed.response.status, 200);
  assert.equal(allowed.response.headers.get('access-control-allow-origin'), 'http://allowed.example');
  assert.equal(allowed.json.ok, true);

  const blocked = await requestJson(`${origin}/api/config`, {
    headers: {
      Origin: 'http://blocked.example',
      'X-Admin-Token': 'secret-token',
    },
  });
  assert.equal(blocked.response.status, 200);
  assert.equal(blocked.response.headers.get('access-control-allow-origin'), null);
});

test('admin endpoints fail closed when no admin token is configured', async (t) => {
  const { origin } = await createTestApp(t);

  const result = await requestJson(`${origin}/api/config`);
  assert.equal(result.response.status, 401);
  assert.equal(result.json.ok, false);
  assert.match(result.json.error, /REDNOTE_ADMIN_TOKEN/);
});

test('config writes persist to disk and return a masked public snapshot', async (t) => {
  const { origin, app } = await createTestApp(t, {
    adminToken: 'secret-token',
  });

  const payload = {
    telegram: {
      enabled: true,
      botToken: '123456:ABCDEF',
      allowedChatIds: '10001,10002',
      deliveryMode: 'preview',
    },
  };

  const result = await requestJson(`${origin}/api/config`, {
    method: 'POST',
    headers: {
      'X-Admin-Token': 'secret-token',
    },
    body: payload,
  });

  assert.equal(result.response.status, 200);
  assert.equal(result.json.ok, true);
  assert.equal(result.json.config.telegram.botTokenSet, true);
  assert.equal(result.json.config.telegram.botTokenMasked, '1234***CDEF');
  assert.equal(result.json.config.telegram.deliveryMode, 'preview');

  const savedConfig = JSON.parse(await readFile(app.settings.appConfigPath, 'utf8'));
  assert.equal(savedConfig.telegram.botToken, '123456:ABCDEF');
  assert.equal(savedConfig.telegram.allowedChatIds, '10001,10002');
});

test('Telegram runtime stays disabled when its chat allowlist is empty', async (t) => {
  let starts = 0;
  class FakeTelegramBotRunner {
    async start() {
      starts += 1;
    }

    async stop() {}
  }

  const { origin } = await createTestApp(t, {
    adminToken: 'test-admin-token',
    env: {
      TELEGRAM_ENABLED: 'true',
      TELEGRAM_BOT_TOKEN: 'test-bot-token',
      TELEGRAM_ALLOWED_CHAT_IDS: '',
    },
    dependencies: {
      TelegramBotRunner: FakeTelegramBotRunner,
    },
  });

  const status = await requestJson(`${origin}/api/telegram/status`, {
    headers: {
      'X-Admin-Token': 'test-admin-token',
    },
  });

  assert.equal(status.response.status, 200);
  assert.equal(status.json.telegram.runtimeEnabled, false);
  assert.equal(status.json.telegram.allowedChatIdsConfigured, false);
  assert.equal(starts, 0);
});

test('agent integration endpoints are no longer exposed', async (t) => {
  const { origin } = await createTestApp(t, {
    adminToken: 'test-admin-token',
  });

  const template = await requestJson(`${origin}/api/openclaw/template`);
  assert.equal(template.response.status, 404);
  assert.equal(template.json.ok, false);

  const diagnostics = await requestJson(`${origin}/api/diagnostics`, {
    headers: {
      'X-Admin-Token': 'test-admin-token',
    },
  });
  assert.equal(diagnostics.response.status, 200);
  assert.equal(diagnostics.json.diagnostics.openclaw, undefined);
  assert.equal(diagnostics.json.diagnostics.hermes, undefined);
});

test('batch resolve honors the configured concurrency limit and preserves input order', async (t) => {
  let activeResolves = 0;
  let maxActiveResolves = 0;

  const { origin } = await createTestApp(t, {
    batchResolveConcurrency: 2,
    dependencies: {
      async resolveNote(input) {
        activeResolves += 1;
        maxActiveResolves = Math.max(maxActiveResolves, activeResolves);
        await new Promise((resolve) => setTimeout(resolve, input.endsWith('/1') ? 30 : 10));
        activeResolves -= 1;

        return {
          noteId: input.split('/').pop(),
          title: 'Batch Note',
          description: '',
          type: 'normal',
          author: {
            nickname: 'tester',
          },
          media: [],
          warnings: [],
          resolvedUrl: input,
        };
      },
    },
  });

  const input = [
    'https://x.com/demo/status/1',
    'https://x.com/demo/status/2',
    'https://x.com/demo/status/3',
  ].join('\n');
  const result = await requestJson(`${origin}/api/resolve`, {
    method: 'POST',
    body: {
      input,
      download: false,
    },
  });

  assert.equal(result.response.status, 200);
  assert.equal(result.json.batch, true);
  assert.deepEqual(
    result.json.results.map((item) => item.input),
    [
      'https://x.com/demo/status/1',
      'https://x.com/demo/status/2',
      'https://x.com/demo/status/3',
    ],
  );
  assert.equal(maxActiveResolves, 2);
});

test('resolve rejects oversized JSON bodies with HTTP 413', async (t) => {
  const { origin } = await createTestApp(t, {
    adminToken: 'secret-token',
  });
  const body = JSON.stringify({
    input: 'https://x.com/demo/status/1',
    padding: 'x'.repeat(1024 * 1024),
  });

  const response = await fetch(`${origin}/api/resolve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
    },
    body,
  });

  assert.equal(response.status, 413);
  const payload = await response.json();
  assert.match(payload.error, /Request body too large/);
});

test('resolve limits simultaneous requests and releases capacity after completion', async (t) => {
  let releaseFirst;
  let markStarted;
  const started = new Promise((resolve) => { markStarted = resolve; });
  const firstGate = new Promise((resolve) => { releaseFirst = resolve; });
  const { origin } = await createTestApp(t, {
    resolveRequestConcurrency: 1,
    dependencies: {
      async resolveNote(input) {
        markStarted();
        await firstGate;
        return {
          noteId: input.split('/').pop(),
          title: 'Concurrency test',
          description: '',
          type: 'normal',
          media: [],
        };
      },
    },
  });

  const firstRequest = fetch(`${origin}/api/resolve?input=${encodeURIComponent('https://x.com/demo/status/first')}`);
  await started;
  const rejected = await fetch(`${origin}/api/resolve?input=${encodeURIComponent('https://x.com/demo/status/second')}`);
  assert.equal(rejected.status, 429);
  assert.equal(rejected.headers.get('retry-after'), '2');

  releaseFirst();
  const firstResponse = await firstRequest;
  assert.equal(firstResponse.status, 200);

  const retry = await fetch(`${origin}/api/resolve?input=${encodeURIComponent('https://x.com/demo/status/third')}`);
  assert.equal(retry.status, 200);
});

test('server passes the configured media file size limit to the downloader', async (t) => {
  let receivedLimit = null;
  const { origin } = await createTestApp(t, {
    maxMediaFileBytes: 12345,
    dependencies: {
      async resolveNote(input) {
        return {
          noteId: input.split('/').pop(),
          title: 'Limit propagation',
          description: '',
          type: 'normal',
          media: [{ index: 1, type: 'video', url: 'https://video.twimg.com/demo.mp4' }],
        };
      },
      async downloadMedia(media, title, noteId, downloadDir, options) {
        receivedLimit = options.maxBytes;
        return { outputDir: downloadDir, files: [], external: false };
      },
    },
  });

  const result = await requestJson(`${origin}/api/resolve?input=${encodeURIComponent('https://x.com/demo/status/limit')}&download=true`);
  assert.equal(result.response.status, 200);
  assert.equal(receivedLimit, 12345);
});

test('persistent job API requires admin auth and exposes queued download lifecycle', async (t) => {
  const protectedApp = await createTestApp(t);
  const unauthorized = await requestJson(`${protectedApp.origin}/api/jobs`, {
    method: 'POST',
    body: { input: 'https://x.com/demo/status/unauthorized', download: false },
  });
  assert.equal(unauthorized.response.status, 401);

  const { origin } = await createTestApp(t, {
    adminToken: 'jobs-secret',
    dependencies: {
      async resolveNote(input) {
        return {
          noteId: input.split('/').pop(),
          title: 'Queued job test',
          description: '',
          type: 'normal',
          media: [],
        };
      },
    },
  });

  const created = await requestJson(`${origin}/api/jobs`, {
    method: 'POST',
    headers: { 'X-Admin-Token': 'jobs-secret' },
    body: { input: 'https://x.com/demo/status/queued-1', download: false },
  });
  assert.equal(created.response.status, 202);
  assert.equal(created.json.job.status, 'queued');
  assert.ok(created.response.headers.get('location'));

  let job = created.json.job;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const current = await requestJson(`${origin}/api/jobs/${job.id}`, {
      headers: { 'X-Admin-Token': 'jobs-secret' },
    });
    assert.equal(current.response.status, 200);
    job = current.json.job;
    if (job.status === 'completed' || job.status === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  assert.equal(job.status, 'completed');
  assert.equal(job.result.note.noteId, 'queued-1');

  const listing = await requestJson(`${origin}/api/jobs?status=completed`, {
    headers: { 'X-Admin-Token': 'jobs-secret' },
  });
  assert.equal(listing.response.status, 200);
  assert.equal(listing.json.jobs.length, 1);
  assert.equal(listing.json.stats.completed, 1);
});

test('failed persistent jobs can be retried through the authenticated API', async (t) => {
  let attempts = 0;
  const { origin } = await createTestApp(t, {
    adminToken: 'retry-secret',
    dependencies: {
      async resolveNote(input) {
        attempts += 1;
        if (attempts === 1) throw new Error('temporary upstream failure');
        return {
          noteId: input.split('/').pop(),
          title: 'Retry test',
          description: '',
          type: 'normal',
          media: [],
        };
      },
    },
  });
  const headers = { 'X-Admin-Token': 'retry-secret', 'Content-Type': 'application/json' };
  const created = await requestJson(`${origin}/api/jobs`, {
    method: 'POST',
    headers,
    body: { input: 'https://x.com/demo/status/retry', download: false },
  });
  assert.equal(created.response.status, 202);

  let failedJob = created.json.job;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const current = await requestJson(`${origin}/api/jobs/${failedJob.id}`, { headers });
    failedJob = current.json.job;
    if (failedJob.status === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(failedJob.status, 'failed');

  const retried = await requestJson(`${origin}/api/jobs/${failedJob.id}/retry`, {
    method: 'POST',
    headers,
  });
  assert.equal(retried.response.status, 202);
  assert.notEqual(retried.json.job.id, failedJob.id);

  let completedJob = retried.json.job;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const current = await requestJson(`${origin}/api/jobs/${completedJob.id}`, { headers });
    completedJob = current.json.job;
    if (completedJob.status === 'completed' || completedJob.status === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(completedJob.status, 'completed');
  assert.equal(attempts, 2);
});

test('media library lists supported files and safely deletes only files inside its roots', async (t) => {
  const { origin, rootDir } = await createTestApp(t, { adminToken: 'library-secret' });
  const downloadsDir = path.join(rootDir, 'downloads');
  const nestedDir = path.join(downloadsDir, 'creator');
  await mkdir(nestedDir, { recursive: true });
  await writeFile(path.join(nestedDir, 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
  await writeFile(path.join(nestedDir, 'cover-copy.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
  await writeFile(path.join(nestedDir, 'clip.mp4'), Buffer.from([0, 0, 0, 0]));
  await writeFile(path.join(nestedDir, 'notes.txt'), 'not media');
  const outsideFile = path.join(rootDir, 'outside.txt');
  const outsideImage = path.join(rootDir, 'outside.jpg');
  await writeFile(outsideFile, 'keep me');
  await writeFile(outsideImage, Buffer.from([1, 2, 3]));
  await symlink(outsideImage, path.join(nestedDir, 'linked.jpg'));

  const unauthorized = await requestJson(`${origin}/api/library`);
  assert.equal(unauthorized.response.status, 401);

  const headers = { 'X-Admin-Token': 'library-secret' };
  const listed = await requestJson(`${origin}/api/library?limit=100`, { headers });
  assert.equal(listed.response.status, 200);
  assert.equal(listed.json.stats.total, 3);
  assert.ok(!listed.json.files.some((file) => file.name === 'linked.jpg'));
  assert.equal(listed.json.stats.images, 2);
  assert.equal(listed.json.stats.videos, 1);
  assert.equal(listed.json.stats.duplicateGroups, 1);
  assert.ok(listed.json.files.some((file) => file.name === 'cover.jpg' && file.relativePath === 'creator/cover.jpg'));
  assert.ok(listed.json.files.some((file) => file.name === 'cover-copy.jpg' && file.relativePath === 'creator/cover-copy.jpg'));
  assert.ok(listed.json.files.some((file) => file.name === 'clip.mp4'));

  const filtered = await requestJson(`${origin}/api/library?type=image&q=cover.jpg`, { headers });
  assert.equal(filtered.json.files.length, 1);
  assert.equal(filtered.json.files[0].name, 'cover.jpg');

  const duplicates = await requestJson(`${origin}/api/library?duplicates=1`, { headers });
  assert.equal(duplicates.json.files.length, 2);
  assert.ok(duplicates.json.files.every((file) => file.duplicateCount === 2));

  const createdCollection = await requestJson(`${origin}/api/library/collections`, {
    method: 'POST',
    headers,
    body: { name: 'Research clips' },
  });
  assert.equal(createdCollection.response.status, 201);
  const itemId = encodeURIComponent(filtered.json.files[0].id);
  const updatedMetadata = await requestJson(`${origin}/api/library/items/${itemId}`, {
    method: 'PATCH',
    headers,
    body: { favorite: true, collectionIds: [createdCollection.json.collection.id] },
  });
  assert.equal(updatedMetadata.response.status, 200);
  assert.equal(updatedMetadata.json.metadata.favorite, true);

  const favorites = await requestJson(`${origin}/api/library?favorites=1`, { headers });
  assert.ok(favorites.json.files.some((file) => file.name === 'cover.jpg' && file.favorite));
  const collectionItems = await requestJson(
    `${origin}/api/library?collection=${createdCollection.json.collection.id}`,
    { headers },
  );
  assert.equal(collectionItems.json.files.length, 1);
  assert.deepEqual(collectionItems.json.files[0].collectionIds, [createdCollection.json.collection.id]);

  const removedCollection = await requestJson(
    `${origin}/api/library/collections/${createdCollection.json.collection.id}`,
    { method: 'DELETE', headers },
  );
  assert.equal(removedCollection.response.status, 200);
  const unassigned = await requestJson(`${origin}/api/library?type=image&q=cover`, { headers });
  assert.deepEqual(unassigned.json.files[0].collectionIds, []);

  const preview = await fetch(`${origin}${filtered.json.files[0].url}`, {
    headers: { Range: 'bytes=1-2' },
  });
  assert.equal(preview.status, 206);
  assert.equal(preview.headers.get('content-range'), 'bytes 1-2/3');
  assert.deepEqual(Buffer.from(await preview.arrayBuffer()), Buffer.from([0xd8, 0xff]));

  const unindexedDelete = await requestJson(`${origin}/api/library/delete`, {
    method: 'POST',
    headers,
    body: { root: 'downloads', path: 'creator/notes.txt' },
  });
  assert.equal(unindexedDelete.response.status, 404);
  assert.equal(await readFile(path.join(nestedDir, 'notes.txt'), 'utf8'), 'not media');

  const deleted = await requestJson(`${origin}/api/library/delete`, {
    method: 'POST',
    headers,
    body: { root: 'downloads', path: 'creator/cover.jpg' },
  });
  assert.equal(deleted.response.status, 200, JSON.stringify(deleted.json));
  await assert.rejects(readFile(path.join(nestedDir, 'cover.jpg')));
  const refreshedAfterDelete = await requestJson(`${origin}/api/library`, { headers });
  assert.equal(refreshedAfterDelete.json.stats.total, 2);
  assert.equal(refreshedAfterDelete.json.stats.duplicateGroups, 0);

  const traversal = await requestJson(`${origin}/api/library/delete`, {
    method: 'POST',
    headers,
    body: { root: 'downloads', path: '../outside.txt' },
  });
  assert.equal(traversal.response.status, 404);

  const linkedDelete = await requestJson(`${origin}/api/library/delete`, {
    method: 'POST',
    headers,
    body: { root: 'downloads', path: 'creator/linked.jpg' },
  });
  assert.equal(linkedDelete.response.status, 404);
  assert.equal(await readFile(outsideFile, 'utf8'), 'keep me');
  assert.deepEqual(Buffer.from(await readFile(outsideImage)), Buffer.from([1, 2, 3]));
});

test('media library paginates, sorts, generates video thumbnails, and applies safe bulk actions', async (t) => {
  let thumbnailPath = '';
  const { origin, rootDir } = await createTestApp(t, {
    adminToken: 'bulk-library-secret',
    mediaThumbnailService: {
      async getVideoThumbnail() { return thumbnailPath; },
    },
  });
  const downloadsDir = path.join(rootDir, 'downloads');
  const mediaDir = path.join(downloadsDir, 'batch');
  await mkdir(mediaDir, { recursive: true });
  await writeFile(path.join(mediaDir, 'b-video.mp4'), Buffer.from('video-b'));
  await writeFile(path.join(mediaDir, 'a-video.mp4'), Buffer.from('video-a'));
  thumbnailPath = path.join(rootDir, 'preview.jpg');
  await writeFile(thumbnailPath, Buffer.from('jpeg-preview'));

  // The app accepts an injected thumbnail service for deterministic tests.
  const headers = { 'X-Admin-Token': 'bulk-library-secret' };
  const firstPage = await requestJson(`${origin}/api/library?limit=1&offset=0&sort=name&order=asc`, { headers });
  assert.equal(firstPage.response.status, 200);
  assert.equal(firstPage.json.files.length, 1);
  assert.equal(firstPage.json.files[0].name, 'a-video.mp4');
  assert.equal(firstPage.json.pagination.total, 2);
  assert.equal(firstPage.json.pagination.hasMore, true);
  assert.ok(firstPage.json.files[0].thumbnailUrl);

  const unauthorizedThumbnail = await fetch(`${origin}${firstPage.json.files[0].thumbnailUrl}`);
  assert.equal(unauthorizedThumbnail.status, 401);
  const thumbnailResponse = await fetch(`${origin}${firstPage.json.files[0].thumbnailUrl}`, { headers });
  assert.equal(thumbnailResponse.status, 200);
  assert.equal(thumbnailResponse.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await thumbnailResponse.arrayBuffer()), Buffer.from('jpeg-preview'));

  const secondPage = await requestJson(`${origin}/api/library?limit=1&offset=1&sort=name&order=asc`, { headers });
  assert.equal(secondPage.json.files[0].name, 'b-video.mp4');
  assert.equal(secondPage.json.pagination.hasMore, false);

  const ids = firstPage.json.files.concat(secondPage.json.files).map((file) => file.id);
  const favorite = await requestJson(`${origin}/api/library/bulk`, {
    method: 'POST',
    headers,
    body: { action: 'favorite', ids, favorite: true },
  });
  assert.equal(favorite.response.status, 200);
  assert.equal(favorite.json.updated, 2);
  const favorites = await requestJson(`${origin}/api/library?favorites=1&limit=10`, { headers });
  assert.equal(favorites.json.pagination.total, 2);

  const collection = await requestJson(`${origin}/api/library/collections`, {
    method: 'POST', headers, body: { name: 'Batch' },
  });
  const assigned = await requestJson(`${origin}/api/library/bulk`, {
    method: 'POST',
    headers,
    body: { action: 'collection', ids, collectionId: collection.json.collection.id },
  });
  assert.equal(assigned.response.status, 200);
  const collectionFiles = await requestJson(
    `${origin}/api/library?collection=${collection.json.collection.id}&limit=10`,
    { headers },
  );
  assert.equal(collectionFiles.json.pagination.total, 2);

  await writeFile(path.join(mediaDir, 'a-video.mp4'), Buffer.from('changed video contents'));
  const staleDelete = await requestJson(`${origin}/api/library/bulk`, {
    method: 'POST', headers, body: { action: 'delete', ids },
  });
  assert.equal(staleDelete.response.status, 409);
  assert.equal((await readFile(path.join(mediaDir, 'b-video.mp4'))).toString(), 'video-b');
  await requestJson(`${origin}/api/library?refresh=1&limit=10`, { headers });

  const deleted = await requestJson(`${origin}/api/library/bulk`, {
    method: 'POST', headers, body: { action: 'delete', ids },
  });
  assert.equal(deleted.response.status, 200);
  assert.equal(deleted.json.deleted, 2);
  const empty = await requestJson(`${origin}/api/library?limit=10`, { headers });
  assert.equal(empty.json.pagination.total, 0);
});

test('media library associates files with source platform and author metadata', async (t) => {
  const { origin, rootDir } = await createTestApp(t, {
    adminToken: 'library-meta-secret',
    dependencies: {
      async resolveNote(input) {
        return {
          noteId: 'library-meta',
          title: 'Library metadata',
          description: '',
          type: 'normal',
          author: { nickname: 'Alice Example', userId: 'alice' },
          media: [],
        };
      },
      async downloadMedia(media, title, noteId, downloadDir) {
        return { outputDir: downloadDir, files: [], external: false };
      },
    },
  });
  const downloadDir = path.join(rootDir, 'downloads');
  const mediaDir = path.join(downloadDir, 'alice');
  await mkdir(mediaDir, { recursive: true });
  await writeFile(path.join(mediaDir, 'alice-video.mp4'), Buffer.from([1, 2, 3]));

  const headers = { 'X-Admin-Token': 'library-meta-secret' };
  const created = await requestJson(`${origin}/api/jobs`, {
    method: 'POST',
    headers,
    body: { input: 'https://x.com/alice/status/12345', download: true },
  });
  assert.equal(created.response.status, 202);

  let job = created.json.job;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const current = await requestJson(`${origin}/api/jobs/${job.id}`, { headers });
    job = current.json.job;
    if (job.status === 'completed' || job.status === 'failed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(job.status, 'completed');

  const listed = await requestJson(
    `${origin}/api/library?platform=x&q=alice&after=2000-01-01&before=2100-01-01`,
    { headers },
  );
  assert.equal(listed.response.status, 200);
  assert.equal(listed.json.files.length, 1, JSON.stringify(listed.json));
  assert.equal(listed.json.files[0].platform, 'x');
  assert.equal(listed.json.files[0].author, 'Alice Example');
  assert.equal(listed.json.files[0].sourceUrl, 'https://x.com/alice/status/12345');
});

test('media proxy rejects symlinks that resolve outside allowed media directories', async (t) => {
  const { origin, rootDir } = await createTestApp(t);
  const secretPath = path.join(rootDir, 'outside-secret.txt');
  const linkPath = path.join(rootDir, 'downloads', 'outside-link.txt');
  await writeFile(secretPath, 'must-not-be-readable');
  await symlink(secretPath, linkPath);

  const response = await fetch(
    `${origin}/api/media?path=${encodeURIComponent(linkPath)}`,
  );

  assert.equal(response.status, 502);
  const payload = await response.json();
  assert.match(payload.error, /Unsupported local media path/);
});

test('media proxy falls back to alternate URLs and forwards range headers', async (t) => {
  const seenRanges = [];
  const { origin } = await createTestApp(t, {
    dependencies: {
      async fetchMediaResponse(url, options = {}) {
        if (String(url).includes('primary')) {
          throw new Error('primary failed');
        }

        seenRanges.push(options.headers?.Range || '');
        return {
          url: new URL(String(url)),
          response: new Response('proxied-media', {
            status: 206,
            headers: {
              'Accept-Ranges': 'bytes',
              'Content-Length': '13',
              'Content-Range': 'bytes 0-12/13',
              'Content-Type': 'video/mp4',
            },
          }),
        };
      },
    },
  });

  const response = await fetch(
    `${origin}/api/media?url=${encodeURIComponent('https://video.twimg.com/demo/primary.mp4')}&fallback=${encodeURIComponent('https://video.twimg.com/demo/fallback.mp4')}&filename=${encodeURIComponent('custom.mp4')}&inline=1`,
    {
      headers: {
        Range: 'bytes=0-12',
      },
    },
  );

  assert.equal(response.status, 206);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  assert.match(response.headers.get('content-disposition') || '', /^inline;/);
  assert.match(response.headers.get('content-disposition') || '', /custom\.mp4/);
  assert.equal(response.headers.get('content-type'), 'video/mp4');
  assert.equal(await response.text(), 'proxied-media');
  assert.deepEqual(seenRanges, ['bytes=0-12']);
});

test('shared media filename helper is served as a browser module', async (t) => {
  const { origin } = await createTestApp(t);
  const response = await fetch(`${origin}/media-filenames.js`);
  const text = await response.text();

  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(text, /export function inferMediaFileName/);
});

test('backup and maintenance APIs require admin authentication and support the full operations flow', async (t) => {
  const maintenanceReport = {
    ranAt: '2026-12-15T12:00:00.000Z',
    cache: { removed: 2, inspected: 5 },
    integrity: { checked: 7, stale: 0, indexInvalidated: false, unavailableRoots: [] },
  };
  const maintenanceService = {
    start() {},
    async stop() {},
    async runNow() { return maintenanceReport; },
  };
  const { origin, app } = await createTestApp(t, {
    adminToken: 'operations-test-token',
    maintenanceService,
  });
  const headers = { 'X-Admin-Token': 'operations-test-token' };

  const deniedBackups = await requestJson(`${origin}/api/backups`);
  assert.equal(deniedBackups.response.status, 401);

  const deniedMaintenance = await requestJson(`${origin}/api/maintenance/run`, { method: 'POST' });
  assert.equal(deniedMaintenance.response.status, 401);

  const created = await requestJson(`${origin}/api/backups`, { method: 'POST', headers });
  assert.equal(created.response.status, 201);
  assert.equal(created.json.ok, true);
  assert.match(created.json.backup.fileName, /^media-library-/);
  assert.match(created.json.backup.checksum, /^[a-f0-9]{64}$/);

  const listed = await requestJson(`${origin}/api/backups`, { headers });
  assert.equal(listed.response.status, 200);
  assert.equal(listed.json.backups.length, 1);
  assert.equal(listed.json.backups[0].fileName, created.json.backup.fileName);

  const verified = await requestJson(`${origin}/api/backups/verify`, {
    method: 'POST',
    headers,
    body: { fileName: created.json.backup.fileName },
  });
  assert.equal(verified.response.status, 200);
  assert.equal(verified.json.backup.checksum, created.json.backup.checksum);

  const unconfirmedRestore = await requestJson(`${origin}/api/backups/restore`, {
    method: 'POST',
    headers,
    body: { fileName: created.json.backup.fileName },
  });
  assert.equal(unconfirmedRestore.response.status, 400);

  const restored = await requestJson(`${origin}/api/backups/restore`, {
    method: 'POST',
    headers,
    body: { fileName: created.json.backup.fileName, confirm: true },
  });
  assert.equal(restored.response.status, 200);
  assert.equal(restored.json.backup.restored, true);

  const maintenance = await requestJson(`${origin}/api/maintenance/run`, {
    method: 'POST',
    headers,
  });
  assert.equal(maintenance.response.status, 200);
  assert.deepEqual(maintenance.json.report, maintenanceReport);
  assert.equal(app.settings.backupDir, path.join(path.dirname(app.settings.appConfigPath), 'backups'));
});


test('Media Hub serves the operations panel and its browser controls', async (t) => {
  const { origin } = await createTestApp(t);

  const page = await fetch(`${origin}/`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /id="maintenance-title"/);
  assert.match(html, /id="create-backup-button"/);
  assert.match(html, /id="run-maintenance-button"/);
  assert.match(html, /id="backup-list"/);

  const script = await fetch(`${origin}/app.js`);
  assert.equal(script.status, 200);
  const javascript = await script.text();
  assert.match(javascript, /async function loadOperationsPanel/);
  assert.match(javascript, /async function verifyBackup/);
  assert.match(javascript, /async function restoreBackup/);
  assert.match(javascript, /async function runMediaMaintenance/);

  const styles = await fetch(`${origin}/styles.css`);
  assert.equal(styles.status, 200);
  assert.match(await styles.text(), /\.maintenance-panel/);
});

