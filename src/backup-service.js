import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BACKUP_FORMAT = 'personal-media-hub-backup';
const BACKUP_VERSION = 1;
const BACKUP_PREFIX = 'media-library-';

function checksum(payload) {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function invalidBackup(message) {
  const error = new Error(message);
  error.statusCode = 400;
  return error;
}

function validatePayload(payload) {
  if (!payload || typeof payload !== 'object'
    || payload.version !== 1
    || !Array.isArray(payload.collections)
    || !payload.items || typeof payload.items !== 'object' || Array.isArray(payload.items)
    || !Array.isArray(payload.files)
    || !(payload.indexedAt === null || typeof payload.indexedAt === 'string')
    || !(payload.scanStats === null || (typeof payload.scanStats === 'object' && !Array.isArray(payload.scanStats)))) {
    throw invalidBackup('Backup payload has an unsupported or invalid media-library schema.');
  }
}

function validateBackup(document) {
  if (!document || document.format !== BACKUP_FORMAT || document.version !== BACKUP_VERSION
    || !document.payload || typeof document.checksum !== 'string') {
    throw invalidBackup('Unsupported or invalid backup file.');
  }
  validatePayload(document.payload);
  if (checksum(document.payload) !== document.checksum) {
    throw invalidBackup('Backup integrity check failed: checksum mismatch.');
  }
  return document;
}

export class MediaLibraryBackupService {
  constructor({ directory, store, appVersion = 'unknown', maxBackups = 20, clock = () => new Date() } = {}) {
    if (!directory || !store) throw new TypeError('Backup service requires a directory and media-library store.');
    this.directory = path.resolve(directory);
    this.store = store;
    this.appVersion = appVersion;
    this.maxBackups = Math.max(1, Math.min(100, Number.parseInt(maxBackups, 10) || 20));
    this.clock = clock;
    this.operation = Promise.resolve();
  }

  async withLock(callback) {
    const run = this.operation.then(callback);
    this.operation = run.catch(() => {});
    return run;
  }

  async ensureDirectory() {
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if (process.platform !== 'win32') await chmod(this.directory, 0o700);
  }

  async create() {
    return this.withLock(async () => {
      await this.ensureDirectory();
      await this.store.load();
      await this.store.writeChain;
      const payload = this.store.snapshot();
      const createdAt = this.clock().toISOString();
      const document = {
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        createdAt,
        appVersion: this.appVersion,
        scope: ['media-library-index', 'collections', 'favorites', 'item-metadata'],
        payload,
        checksum: checksum(payload),
      };
      const stamp = createdAt.replace(/[:.]/g, '-');
      const fileName = `${BACKUP_PREFIX}${stamp}-${randomUUID()}.json`;
      const target = path.join(this.directory, fileName);
      const temporary = `${target}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, `${JSON.stringify(document, null, 2)}\\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        if (process.platform !== 'win32') await chmod(temporary, 0o600);
        await rename(temporary, target);
      } catch (error) {
        await unlink(temporary).catch(() => {});
        throw error;
      }
      await this.prune();
      return { fileName, createdAt, checksum: document.checksum, bytes: (await stat(target)).size };
    });
  }

  async list() {
    await this.ensureDirectory();
    const entries = await readdir(this.directory, { withFileTypes: true });
    const files = entries
      .filter((entry) => entry.isFile() && entry.name.startsWith(BACKUP_PREFIX) && entry.name.endsWith('.json'))
      .map((entry) => entry.name)
      .sort()
      .reverse();
    const result = [];
    for (const fileName of files) {
      try {
        const info = await stat(path.join(this.directory, fileName));
        result.push({ fileName, bytes: info.size, modifiedAt: info.mtime.toISOString() });
      } catch {
        // A concurrently removed file is simply omitted.
      }
    }
    return result;
  }

  async readBackup(fileName) {
    if (typeof fileName !== 'string' || path.basename(fileName) !== fileName
      || !/^media-library-[A-Za-z0-9T_-]+-[0-9a-f-]{36}\\.json$/.test(fileName)) {
      throw invalidBackup('Invalid backup file name.');
    }
    const document = validateBackup(JSON.parse(await readFile(path.join(this.directory, fileName), 'utf8')));
    return document;
  }

  toPublicBackup(fileName, document) {
    return { fileName, createdAt: document.createdAt, checksum: document.checksum, scope: document.scope };
  }

  async verify(fileName) {
    return this.withLock(async () => {
      const document = await this.readBackup(fileName);
      return this.toPublicBackup(fileName, document);
    });
  }

  async restore(fileName) {
    return this.withLock(async () => {
      const document = await this.readBackup(fileName);
      await this.store.replaceSnapshot(document.payload);
      return { ...this.toPublicBackup(fileName, document), restored: true };
    });
  }

  async prune() {
    const backups = await this.list();
    for (const entry of backups.slice(this.maxBackups)) {
      await unlink(path.join(this.directory, entry.fileName)).catch(() => {});
    }
  }
}
