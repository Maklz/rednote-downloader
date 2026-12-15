import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { chmod, mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import {
  getAppConfigPath,
  getAppStatePath,
  getPublicConfig,
  loadAppConfig,
  looksLikeLegacyDownloadEntry,
  mergeAppConfig,
  migrateLegacyAppFiles,
  migrateLegacyDownloadEntries,
  normalizeEnvBoolean,
  sanitizeAppConfig,
  sanitizeAppState,
} from '../src/config.js';

test('sanitizeAppConfig applies defaults and trims fields', () => {
  const result = sanitizeAppConfig({
    telegram: {
      enabled: true,
      botToken: '  abc123  ',
      allowedChatIds: ' 1, 2 ',
      deliveryMode: 'preview',
    },
  });

  assert.equal(result.telegram.botToken, 'abc123');
  assert.equal(result.telegram.deliveryMode, 'preview');
  assert.equal(result.openclaw, undefined);
  assert.equal(result.hermes, undefined);
});

test('mergeAppConfig preserves unspecified existing secrets', () => {
  const result = mergeAppConfig({
    telegram: {
      enabled: true,
      botToken: 'secret-token',
      allowedChatIds: '1',
      deliveryMode: 'document',
    },
  }, {
    telegram: {
      allowedChatIds: '1,2',
    },
  });

  assert.equal(result.telegram.botToken, 'secret-token');
  assert.equal(result.telegram.allowedChatIds, '1,2');
});

test('getPublicConfig masks stored telegram token', () => {
  const result = getPublicConfig({
    telegram: {
      enabled: true,
      botToken: '1234567890abcdef',
      allowedChatIds: '',
      deliveryMode: 'document',
    },
  });

  assert.equal(result.telegram.botTokenSet, true);
  assert.match(result.telegram.botTokenMasked, /^1234\*\*\*cdef$/);
  assert.equal(result.openclaw, undefined);
  assert.equal(result.hermes, undefined);
});

test('saved config and state files are private on POSIX systems', async () => {
  if (process.platform === 'win32') {
    return;
  }

  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rednote-private-config-'));
  const configPath = path.join(tempRoot, 'config', '.rednote-config.json');
  const statePath = path.join(tempRoot, 'config', '.rednote-state.json');

  await mkdir(path.dirname(configPath), { recursive: true });
  await chmod(path.dirname(configPath), 0o755);

  const { saveAppConfig, saveAppState } = await import('../src/config.js');
  await saveAppConfig(configPath, { telegram: { botToken: 'secret-token' } });
  await saveAppState(statePath, { telegram: { updateOffset: 12 } });

  assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  assert.equal((await stat(statePath)).mode & 0o777, 0o600);

  // Loading an older, permissive file must tighten it without changing its parent directory.
  await chmod(configPath, 0o644);
  await loadAppConfig(configPath);
  assert.equal((await stat(configPath)).mode & 0o777, 0o600);
  assert.equal((await stat(path.dirname(configPath))).mode & 0o777, 0o755);
});

test('sanitizeAppState keeps a non-negative telegram offset', () => {
  const result = sanitizeAppState({
    telegram: {
      updateOffset: ' 42 ',
    },
  });

  assert.equal(result.telegram.updateOffset, 42);
});

test('getAppStatePath defaults next to the config file', () => {
  const dataDir = path.resolve(path.sep, 'tmp', 'rednote-data');
  const result = getAppStatePath({}, dataDir, path.join(dataDir, '.rednote-config.json'));
  assert.equal(result, path.join(dataDir, '.rednote-state.json'));
});

test('getAppConfigPath honors explicit APP_CONFIG_PATH', () => {
  const explicitPath = path.resolve(path.sep, 'srv', 'rednote', 'config', '.rednote-config.json');
  const result = getAppConfigPath({
    APP_CONFIG_PATH: explicitPath,
  }, path.resolve(path.sep, 'tmp', 'rednote-data'));

  assert.equal(result, explicitPath);
});

test('migrateLegacyAppFiles copies legacy config and state into dedicated config dir', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rednote-config-'));
  const downloadDir = path.join(tempRoot, 'downloads');
  const configDir = path.join(tempRoot, 'config');
  const legacyConfigPath = path.join(downloadDir, '.rednote-config.json');
  const legacyStatePath = path.join(downloadDir, '.rednote-state.json');
  const nextConfigPath = path.join(configDir, '.rednote-config.json');
  const nextStatePath = path.join(configDir, '.rednote-state.json');

  await mkdir(downloadDir, { recursive: true });
  await writeFile(legacyConfigPath, '{"telegram":{"enabled":true}}\n', 'utf8');
  await writeFile(legacyStatePath, '{"telegram":{"updateOffset":12}}\n', 'utf8');

  const result = await migrateLegacyAppFiles({
    downloadDir,
    configPath: nextConfigPath,
    statePath: nextStatePath,
  });

  assert.deepEqual(result, {
    config: true,
    state: true,
  });
  assert.equal(await readFile(nextConfigPath, 'utf8'), '{"telegram":{"enabled":true}}\n');
  assert.equal(await readFile(nextStatePath, 'utf8'), '{"telegram":{"updateOffset":12}}\n');
});

test('migrateLegacyAppFiles also picks files from the parent of downloadDir for Docker layout upgrades', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rednote-config-parent-'));
  const dataDir = path.join(tempRoot, 'data');
  const downloadDir = path.join(dataDir, 'downloads');
  const configDir = path.join(dataDir, 'config');
  const legacyConfigPath = path.join(dataDir, '.rednote-config.json');
  const legacyStatePath = path.join(dataDir, '.rednote-state.json');
  const nextConfigPath = path.join(configDir, '.rednote-config.json');
  const nextStatePath = path.join(configDir, '.rednote-state.json');

  await mkdir(downloadDir, { recursive: true });
  await writeFile(legacyConfigPath, '{"telegram":{"enabled":false}}\n', 'utf8');
  await writeFile(legacyStatePath, '{"telegram":{"updateOffset":34}}\n', 'utf8');

  const result = await migrateLegacyAppFiles({
    downloadDir,
    configPath: nextConfigPath,
    statePath: nextStatePath,
  });

  assert.deepEqual(result, {
    config: true,
    state: true,
  });
  assert.equal(await readFile(nextConfigPath, 'utf8'), '{"telegram":{"enabled":false}}\n');
  assert.equal(await readFile(nextStatePath, 'utf8'), '{"telegram":{"updateOffset":34}}\n');
});

test('looksLikeLegacyDownloadEntry only matches old top-level download names', () => {
  assert.equal(looksLikeLegacyDownloadEntry('X @imanstore_9_2031161811874324962'), true);
  assert.equal(looksLikeLegacyDownloadEntry('示例标题_abcd1234'), true);
  assert.equal(looksLikeLegacyDownloadEntry('.rednote-config.json'), false);
  assert.equal(looksLikeLegacyDownloadEntry('config'), false);
  assert.equal(looksLikeLegacyDownloadEntry('downloads'), false);
});

test('migrateLegacyDownloadEntries moves legacy download folders into downloads dir', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-layout-'));
  const dataDir = path.join(tempRoot, 'data');
  const downloadDir = path.join(dataDir, 'downloads');
  const legacyEntry = path.join(dataDir, 'X @imanstore_9_2031161811874324962');
  const configDir = path.join(dataDir, 'config');

  await mkdir(path.join(legacyEntry), { recursive: true });
  await mkdir(configDir, { recursive: true });
  await writeFile(path.join(legacyEntry, 'media.mp4'), 'demo', 'utf8');
  await writeFile(path.join(dataDir, '.rednote-config.json'), '{}\n', 'utf8');

  const moved = await migrateLegacyDownloadEntries(downloadDir);

  assert.deepEqual(moved, ['X @imanstore_9_2031161811874324962']);
  assert.equal(
    await readFile(path.join(downloadDir, 'X @imanstore_9_2031161811874324962', 'media.mp4'), 'utf8'),
    'demo',
  );
  assert.equal(await readFile(path.join(dataDir, '.rednote-config.json'), 'utf8'), '{}\n');
});

test('normalizeEnvBoolean understands common truthy and falsy strings', () => {
  assert.equal(normalizeEnvBoolean('true', false), true);
  assert.equal(normalizeEnvBoolean('OFF', true), false);
  assert.equal(normalizeEnvBoolean('', true), true);
  assert.equal(normalizeEnvBoolean('unexpected', false), false);
});

test('migrateLegacyDownloadEntries leaves plain files next to the download dir alone', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-files-'));
  const downloadDir = path.join(tempRoot, 'data');

  // Names that match the legacy pattern but are ordinary files, which is what
  // the parent of downloadDir looks like when DOWNLOAD_DIR points into a repo.
  await writeFile(path.join(tempRoot, 'DOCKER_HUB_README.md'), 'docs\n', 'utf8');
  await writeFile(path.join(tempRoot, 'notes_abcdef.txt'), 'text\n', 'utf8');
  await mkdir(path.join(tempRoot, 'X @user_9_2031161811874324962'), { recursive: true });

  const moved = await migrateLegacyDownloadEntries(downloadDir);

  assert.deepEqual(moved, ['X @user_9_2031161811874324962']);
  assert.equal(await readFile(path.join(tempRoot, 'DOCKER_HUB_README.md'), 'utf8'), 'docs\n');
  assert.equal(await readFile(path.join(tempRoot, 'notes_abcdef.txt'), 'utf8'), 'text\n');
});
