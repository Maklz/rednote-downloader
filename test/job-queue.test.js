import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { PersistentJobQueue } from '../src/job-queue.js';

async function temporaryStore(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'rednote-job-queue-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return path.join(directory, 'jobs.json');
}

test('persistent queue processes jobs with bounded concurrency and keeps FIFO order', async (t) => {
  const filePath = await temporaryStore(t);
  const started = [];
  let active = 0;
  let maximumActive = 0;
  const queue = new PersistentJobQueue({
    filePath,
    concurrency: 2,
    processor: async (payload) => {
      active += 1;
      maximumActive = Math.max(maximumActive, active);
      started.push(payload.value);
      await new Promise((resolve) => setTimeout(resolve, 10));
      active -= 1;
      return { value: payload.value };
    },
  });

  await queue.initialize();
  await queue.start();
  const first = await queue.enqueue({ value: 1 });
  assert.equal(first.status, 'queued');
  const second = await queue.enqueue({ value: 2 });
  const third = await queue.enqueue({ value: 3 });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if ([first.id, second.id, third.id].every((id) => queue.get(id)?.status === 'completed')) break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  assert.deepEqual(started, [1, 2, 3]);
  assert.equal(maximumActive, 2);
  assert.equal(queue.get(first.id).result.value, 1);
  assert.equal(queue.getStats().completed, 3);
  await queue.stop();

  const saved = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(saved.version, 1);
  assert.equal(saved.jobs.length, 3);
});

test('queue recovers running jobs as queued after an interrupted process', async (t) => {
  const filePath = await temporaryStore(t);
  const now = new Date().toISOString();
  await writeFile(filePath, JSON.stringify({
    version: 1,
    jobs: [{
      id: 'interrupted-job',
      status: 'running',
      payload: { input: 'https://x.com/demo/status/1' },
      result: null,
      error: null,
      attempts: 1,
      createdAt: now,
      updatedAt: now,
      startedAt: now,
      finishedAt: null,
    }],
  }));

  const queue = new PersistentJobQueue({
    filePath,
    processor: async (payload) => ({ input: payload.input }),
  });
  const recovery = await queue.initialize();
  assert.equal(recovery.recovered, true);
  assert.equal(queue.get('interrupted-job').status, 'queued');

  await queue.start();
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (queue.get('interrupted-job')?.status === 'completed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(queue.get('interrupted-job').status, 'completed');
  assert.equal(queue.get('interrupted-job').attempts, 2);
  await queue.stop();
});

test('queue cancellation applies only to jobs that have not started', async (t) => {
  const filePath = await temporaryStore(t);
  let release;
  let started;
  const startedPromise = new Promise((resolve) => { started = resolve; });
  const gate = new Promise((resolve) => { release = resolve; });
  const queue = new PersistentJobQueue({
    filePath,
    concurrency: 1,
    processor: async () => {
      started();
      await gate;
      return 'done';
    },
  });

  await queue.initialize();
  await queue.start();
  const active = await queue.enqueue({ value: 'active' });
  await startedPromise;
  const pending = await queue.enqueue({ value: 'pending' });

  assert.equal(await queue.cancel(pending.id) !== null, true);
  assert.equal(queue.get(pending.id).status, 'cancelled');
  assert.equal(await queue.cancel(active.id), null);

  release();
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (queue.get(active.id)?.status === 'completed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  assert.equal(queue.get(active.id).status, 'completed');
  await queue.stop();
});

test('queue prunes the oldest terminal record when history reaches its limit', async (t) => {
  const filePath = await temporaryStore(t);
  let tick = 0;
  const queue = new PersistentJobQueue({
    filePath,
    maxJobs: 2,
    clock: () => new Date(1700000000000 + tick++).toISOString(),
    processor: async (payload) => payload.value,
  });

  await queue.initialize();
  await queue.start();
  const first = await queue.enqueue({ value: 'first' });
  const second = await queue.enqueue({ value: 'second' });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (queue.get(first.id)?.status === 'completed'
      && queue.get(second.id)?.status === 'completed') break;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }

  await queue.enqueue({ value: 'third' });
  assert.equal(queue.list().length, 2);
  assert.equal(queue.get(first.id), null);
  await queue.stop();
});

test('queue rejects invalid store data rather than silently discarding it', async (t) => {
  const filePath = await temporaryStore(t);
  await writeFile(filePath, '{invalid');
  const queue = new PersistentJobQueue({ filePath, processor: async () => null });
  await assert.rejects(queue.initialize(), SyntaxError);
});
