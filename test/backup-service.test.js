import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { PersistentMediaLibraryStore } from '../src/media-library-store.js';
import { MediaLibraryBackupService } from '../src/backup-service.js';

test('media library backup can be created, verified, and restored', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'media-backup-test-'));
  try {
    const store = new PersistentMediaLibraryStore(path.join(root, 'media-library.json'));
    await store.load();
    const collection = await store.createCollection('Research');
    await store.setItem('media-1', { favorite: true, collectionIds: [collection.id] });
    await store.replaceIndex([{ id: 'media-1', relativePath: 'clip.mp4', size: 12 }], { truncated: false });

    const service = new MediaLibraryBackupService({
      directory: path.join(root, 'backups'),
      store,
      appVersion: 'test',
      clock: () => new Date('2026-12-15T12:00:00.000Z'),
    });
    const created = await service.create();
    const verified = await service.verify(created.fileName);
    assert.equal(verified.checksum, created.checksum);

    await store.deleteCollection(collection.id);
    await store.setItem('media-1', { favorite: false, collectionIds: [] });
    const restored = await service.restore(created.fileName);
    assert.equal(restored.restored, true);
    assert.equal(store.listCollections()[0].name, 'Research');
    assert.equal(store.getItem('media-1').favorite, true);

    const document = JSON.parse(await readFile(path.join(root, 'backups', created.fileName), 'utf8'));
    document.payload.items['media-1'].favorite = false;
    await writeFile(path.join(root, 'backups', created.fileName), JSON.stringify(document));
    await assert.rejects(() => service.verify(created.fileName), /checksum mismatch/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('backup service rejects path traversal and does not restore unverified data', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'media-backup-invalid-'));
  try {
    const store = new PersistentMediaLibraryStore(path.join(root, 'media-library.json'));
    await store.load();
    const service = new MediaLibraryBackupService({ directory: path.join(root, 'backups'), store });
    await assert.rejects(() => service.verify('../outside.json'), /Invalid backup file name/);
    await assert.rejects(() => service.restore('../outside.json'), /Invalid backup file name/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
