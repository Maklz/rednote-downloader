import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';

const STORE_VERSION = 1;

function normalizeCollectionName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, 80) : '';
}

function normalizeStore(value) {
  if (!value || typeof value !== 'object' || value.version !== STORE_VERSION) {
    return { version: STORE_VERSION, collections: [], items: {}, files: [], indexedAt: null, scanStats: null };
  }
  return {
    version: STORE_VERSION,
    collections: Array.isArray(value.collections)
      ? value.collections.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
      : [],
    items: value.items && typeof value.items === 'object' && !Array.isArray(value.items)
      ? Object.fromEntries(Object.entries(value.items).filter(([, item]) => item && typeof item === 'object').map(([id, item]) => [id, {
        favorite: Boolean(item.favorite),
        collectionIds: Array.isArray(item.collectionIds) ? [...new Set(item.collectionIds.filter((entry) => typeof entry === 'string'))] : [],
      }]))
      : {},
    files: Array.isArray(value.files) ? value.files : [],
    indexedAt: typeof value.indexedAt === 'string' ? value.indexedAt : null,
    scanStats: value.scanStats && typeof value.scanStats === 'object' ? value.scanStats : null,
  };
}

export class PersistentMediaLibraryStore {
  constructor(filePath) {
    this.filePath = path.resolve(filePath);
    this.data = normalizeStore(null);
    this.loaded = false;
    this.writeChain = Promise.resolve();
  }

  async load() {
    if (this.loaded) return this.snapshot();
    try {
      this.data = normalizeStore(JSON.parse(await readFile(this.filePath, 'utf8')));
      if (process.platform !== 'win32') await chmod(this.filePath, 0o600);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
      this.data = normalizeStore(null);
    }
    this.loaded = true;
    return this.snapshot();
  }

  snapshot() {
    return structuredClone(this.data);
  }

  async persist() {
    const directory = path.dirname(this.filePath);
    await mkdir(directory, { recursive: true });
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    await rename(temporaryPath, this.filePath);
    if (process.platform !== 'win32') await chmod(this.filePath, 0o600);
  }

  async mutate(operation) {
    await this.load();
    const run = this.writeChain.then(async () => {
      const result = await operation(this.data);
      await this.persist();
      return result;
    });
    this.writeChain = run.catch(() => {});
    return run;
  }

  async replaceSnapshot(snapshot) {
    return this.mutate((data) => {
      const next = normalizeStore(snapshot);
      if (!snapshot || snapshot.version !== STORE_VERSION
        || !Array.isArray(snapshot.collections)
        || !snapshot.items || typeof snapshot.items !== 'object' || Array.isArray(snapshot.items)
        || !Array.isArray(snapshot.files)) {
        throw new Error('Invalid media-library backup snapshot.');
      }
      data.version = next.version;
      data.collections = next.collections;
      data.items = next.items;
      data.files = next.files;
      data.indexedAt = next.indexedAt;
      data.scanStats = next.scanStats;
      return true;
    });
  }

  async invalidateIndex() {
    return this.mutate((data) => {
      data.indexedAt = null;
      return true;
    });
  }

  async replaceIndex(files, scanStats) {
    return this.mutate((data) => {
      data.files = Array.isArray(files) ? files : [];
      data.indexedAt = new Date().toISOString();
      data.scanStats = scanStats && typeof scanStats === 'object' ? scanStats : null;
      if (!data.scanStats?.truncated) {
        const activeIds = new Set(data.files.map((file) => file.id));
        for (const id of Object.keys(data.items)) {
          if (!activeIds.has(id)) delete data.items[id];
        }
      }
      return { indexedAt: data.indexedAt, total: data.files.length };
    });
  }

  getItem(id) {
    return this.data.items[id] || { favorite: false, collectionIds: [] };
  }

  async removeItem(id) {
    return this.mutate((data) => {
      delete data.items[id];
      return true;
    });
  }

  async setItem(id, patch) {
    return this.mutate((data) => {
      const current = data.items[id] || { favorite: false, collectionIds: [] };
      const next = {
        favorite: typeof patch.favorite === 'boolean' ? patch.favorite : Boolean(current.favorite),
        collectionIds: Array.isArray(patch.collectionIds)
          ? [...new Set(patch.collectionIds.filter((value) => typeof value === 'string'))]
          : [...(current.collectionIds || [])],
      };
      const validIds = new Set(data.collections.map((collection) => collection.id));
      next.collectionIds = next.collectionIds.filter((value) => validIds.has(value));
      data.items[id] = next;
      return structuredClone(next);
    });
  }

  async createCollection(name) {
    const normalizedName = normalizeCollectionName(name);
    if (!normalizedName) throw new Error('Collection name is required.');
    return this.mutate((data) => {
      if (data.collections.some((item) => item.name.toLowerCase() === normalizedName.toLowerCase())) {
        throw new Error('A collection with this name already exists.');
      }
      const collection = { id: randomUUID(), name: normalizedName, createdAt: new Date().toISOString() };
      data.collections.push(collection);
      return structuredClone(collection);
    });
  }

  async deleteCollection(id) {
    return this.mutate((data) => {
      data.collections = data.collections.filter((item) => item.id !== id);
      for (const item of Object.values(data.items)) {
        item.collectionIds = (item.collectionIds || []).filter((value) => value !== id);
      }
      return true;
    });
  }

  listCollections() {
    return this.snapshot().collections;
  }
}
