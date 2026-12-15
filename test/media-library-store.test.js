import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PersistentMediaLibraryStore } from '../src/media-library-store.js';

async function createStore(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'media-library-store-'));
  const filePath = path.join(directory, 'config', 'media-library.json');
  t.after(() => rm(directory, { recursive: true, force: true }));
  return { directory, filePath, store: new PersistentMediaLibraryStore(filePath) };
}

test('media library metadata and collections persist across store instances', async (t) => {
  const { filePath, store } = await createStore(t);
  await store.load();
  const collection = await store.createCollection('  Travel   clips  ');
  assert.equal(collection.name, 'Travel clips');
  await store.setItem('downloads:clip.mp4', {
    favorite: true,
    collectionIds: [collection.id],
  });

  const reloaded = new PersistentMediaLibraryStore(filePath);
  await reloaded.load();
  assert.equal(reloaded.getItem('downloads:clip.mp4').favorite, true);
  assert.deepEqual(reloaded.getItem('downloads:clip.mp4').collectionIds, [collection.id]);
  assert.equal(reloaded.listCollections()[0].name, 'Travel clips');
});

test('media library rejects duplicate collection names and removes assignments on deletion', async (t) => {
  const { store } = await createStore(t);
  await store.load();
  const collection = await store.createCollection('Favorites');
  await assert.rejects(store.createCollection(' favorites '), /already exists/);
  await store.setItem('downloads:one.jpg', { favorite: true, collectionIds: [collection.id] });
  await store.deleteCollection(collection.id);
  assert.equal(store.getItem('downloads:one.jpg').favorite, true);
  assert.deepEqual(store.getItem('downloads:one.jpg').collectionIds, []);
  assert.deepEqual(store.listCollections(), []);
});

test('replacing media index prunes metadata for files no longer present', async (t) => {
  const { filePath, store } = await createStore(t);
  await store.load();
  await store.createCollection('Archive');
  await store.setItem('downloads:gone.mp4', { favorite: true });
  await store.replaceIndex([{ id: 'downloads:kept.mp4', root: 'downloads', relativePath: 'kept.mp4' }], {
    total: 1,
  });
  assert.deepEqual(store.getItem('downloads:gone.mp4'), { favorite: false, collectionIds: [] });
  const persisted = JSON.parse(await readFile(filePath, 'utf8'));
  assert.equal(persisted.files.length, 1);
  assert.ok(persisted.indexedAt);
});


test('truncated index refresh preserves metadata for files beyond the scan boundary', async (t) => {
  const { store } = await createStore(t);
  await store.load();
  await store.setItem('downloads:unseen.mp4', { favorite: true });
  await store.replaceIndex([{ id: 'downloads:first.mp4', root: 'downloads', relativePath: 'first.mp4' }], {
    total: 1,
    truncated: true,
  });
  assert.equal(store.getItem('downloads:unseen.mp4').favorite, true);
});
