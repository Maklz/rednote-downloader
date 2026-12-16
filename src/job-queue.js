import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const TERMINAL_STATUSES = new Set(['completed', 'failed', 'cancelled']);
const VALID_STATUSES = new Set(['queued', 'running', ...TERMINAL_STATUSES]);

function clone(value) {
  return value == null ? value : structuredClone(value);
}

function normalizeJob(value) {
  if (!value || typeof value !== 'object'
    || typeof value.id !== 'string'
    || !value.payload || typeof value.payload !== 'object'
    || !VALID_STATUSES.has(value.status)) {
    return null;
  }

  return {
    id: value.id,
    status: value.status,
    payload: value.payload,
    result: value.result ?? null,
    error: typeof value.error === 'string' ? value.error : null,
    attempts: Number.isInteger(value.attempts) && value.attempts >= 0 ? value.attempts : 0,
    createdAt: typeof value.createdAt === 'string' ? value.createdAt : new Date(0).toISOString(),
    updatedAt: typeof value.updatedAt === 'string' ? value.updatedAt : new Date(0).toISOString(),
    startedAt: typeof value.startedAt === 'string' ? value.startedAt : null,
    finishedAt: typeof value.finishedAt === 'string' ? value.finishedAt : null,
  };
}

export class PersistentJobQueue {
  constructor({
    filePath,
    processor,
    concurrency = 2,
    maxJobs = 500,
    clock = () => new Date().toISOString(),
    onError = () => {},
  } = {}) {
    if (!filePath) throw new TypeError('PersistentJobQueue requires filePath');
    if (typeof processor !== 'function') throw new TypeError('PersistentJobQueue requires processor');

    this.filePath = path.resolve(filePath);
    this.processor = processor;
    this.concurrency = Math.max(1, Math.floor(Number(concurrency) || 2));
    this.maxJobs = Math.max(1, Math.floor(Number(maxJobs) || 500));
    this.clock = clock;
    this.onError = onError;
    this.jobs = [];
    this.running = new Map();
    this.started = false;
    this.stopped = false;
    this.pumping = false;
    this.persistChain = Promise.resolve();
  }

  async initialize() {
    await mkdir(path.dirname(this.filePath), { recursive: true, mode: 0o700 });
    try {
      const parsed = JSON.parse(await readFile(this.filePath, 'utf8'));
      const records = Array.isArray(parsed) ? parsed : parsed?.jobs;
      this.jobs = Array.isArray(records) ? records.map(normalizeJob).filter(Boolean) : [];
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      this.jobs = [];
    }

    let recovered = false;
    for (const job of this.jobs) {
      if (job.status === 'running') {
        job.status = 'queued';
        job.updatedAt = this.clock();
        job.startedAt = null;
        recovered = true;
      }
    }

    this.pruneHistory();
    await this.persist();
    return { recoveredJobs: this.jobs.filter((job) => job.status === 'queued').length, recovered };
  }

  async start() {
    this.stopped = false;
    this.started = true;
    await this.pump();
  }

  async stop() {
    this.started = false;
    this.stopped = true;
    await Promise.allSettled([...this.running.values()]);
    await this.persist();
  }

  async enqueue(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new TypeError('Job payload must be an object');
    }
    this.pruneHistory();
    if (this.jobs.length >= this.maxJobs) {
      const removable = this.jobs
        .filter((job) => TERMINAL_STATUSES.has(job.status))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      while (this.jobs.length >= this.maxJobs && removable.length) {
        const oldest = removable.shift();
        this.jobs = this.jobs.filter((job) => job.id !== oldest.id);
      }
    }
    if (this.jobs.length >= this.maxJobs) {
      const error = new Error('Job history is full; remove old jobs before adding more');
      error.statusCode = 429;
      throw error;
    }

    const now = this.clock();
    const job = {
      id: randomUUID(),
      status: 'queued',
      payload: clone(payload),
      result: null,
      error: null,
      attempts: 0,
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      finishedAt: null,
    };
    this.jobs.push(job);
    await this.persist();
    const acceptedJob = clone(job);
    void this.pump();
    return acceptedJob;
  }

  get(id) {
    const job = this.jobs.find((entry) => entry.id === id);
    return clone(job || null);
  }

  list({ status, limit = 100 } = {}) {
    const boundedLimit = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)));
    return this.jobs
      .filter((job) => !status || job.status === status)
      .slice()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, boundedLimit)
      .map(clone);
  }

  async cancel(id) {
    const job = this.jobs.find((entry) => entry.id === id);
    if (!job || job.status !== 'queued') return null;
    job.status = 'cancelled';
    job.updatedAt = this.clock();
    job.finishedAt = job.updatedAt;
    await this.persist();
    return clone(job);
  }

  getStats() {
    const stats = { queued: 0, running: this.running.size, completed: 0, failed: 0, cancelled: 0 };
    for (const job of this.jobs) {
      if (job.status === 'queued') stats.queued += 1;
      else if (TERMINAL_STATUSES.has(job.status)) stats[job.status] += 1;
    }
    return stats;
  }

  pruneHistory() {
    if (this.jobs.length <= this.maxJobs) return;
    const removable = this.jobs
      .filter((job) => TERMINAL_STATUSES.has(job.status))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    while (this.jobs.length > this.maxJobs && removable.length) {
      const oldest = removable.shift();
      this.jobs = this.jobs.filter((job) => job.id !== oldest.id);
    }
  }

  async persist() {
    const snapshot = JSON.stringify({ version: 1, jobs: this.jobs }, null, 2) + '\n';
    this.persistChain = this.persistChain.then(async () => {
      const tempPath = `${this.filePath}.${process.pid}.${randomUUID()}.tmp`;
      await writeFile(tempPath, snapshot, { encoding: 'utf8', mode: 0o600 });
      if (process.platform !== 'win32') await chmod(tempPath, 0o600);
      await rename(tempPath, this.filePath);
    });
    return this.persistChain;
  }

  async pump() {
    if (this.pumping || !this.started || this.stopped) return;
    this.pumping = true;
    try {
      while (this.started && !this.stopped && this.running.size < this.concurrency) {
        const job = this.jobs.find((entry) => entry.status === 'queued');
        if (!job) break;

        job.status = 'running';
        job.attempts += 1;
        job.startedAt = this.clock();
        job.updatedAt = job.startedAt;
        await this.persist();

        if (!this.started || this.stopped) {
          job.status = 'queued';
          job.startedAt = null;
          job.updatedAt = this.clock();
          await this.persist();
          break;
        }

        const task = this.execute(job);
        this.running.set(job.id, task);
      }
    } finally {
      this.pumping = false;
    }
  }

  async execute(job) {
    try {
      const result = await this.processor(clone(job.payload), { job: clone(job) });
      job.status = 'completed';
      job.result = result ?? null;
      job.error = null;
    } catch (error) {
      job.status = 'failed';
      job.error = error instanceof Error ? error.message : String(error);
      try {
        this.onError(error, clone(job));
      } catch {
        // Observability callbacks must not break queue state transitions.
      }
    } finally {
      job.updatedAt = this.clock();
      job.finishedAt = job.updatedAt;
      await this.persist();
      this.running.delete(job.id);
      this.pruneHistory();
      await this.persist();
      void this.pump();
    }
  }
}
