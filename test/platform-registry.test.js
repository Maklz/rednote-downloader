import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectPlatform,
  getPlatformDefinition,
  listPlatforms,
  normalizeSourceMetadata,
} from '../src/platform-registry.js';

test('platform registry identifies supported share hosts and subdomains', () => {
  assert.equal(detectPlatform('https://www.xiaohongshu.com/explore/123'), 'xhs');
  assert.equal(detectPlatform('https://xhslink.com/a/abc'), 'xhs');
  assert.equal(detectPlatform('https://mobile.twitter.com/user/status/123'), 'x');
  assert.equal(detectPlatform('https://v.douyin.com/abc/'), 'douyin');
  assert.equal(detectPlatform('https://v.iesdouyin.com/abc/'), 'douyin');
  assert.equal(detectPlatform('https://notdouyin.com/abc'), 'unknown');
  assert.equal(detectPlatform('javascript:alert(1)'), 'unknown');
  assert.equal(detectPlatform('not a url'), 'unknown');
});

test('platform definitions are returned as copies with capability metadata', () => {
  const platforms = listPlatforms();
  assert.deepEqual(platforms.map((item) => item.id), ['xhs', 'x', 'douyin']);
  assert.equal(getPlatformDefinition('douyin').capabilities.download, true);
  platforms[0].hosts.push('attacker.example');
  assert.equal(detectPlatform('https://attacker.example/'), 'unknown');
  assert.equal(getPlatformDefinition('unsupported'), null);
});

test('source metadata normalizer preserves stable fields and safe platform fallback', () => {
  const metadata = normalizeSourceMetadata({
    input: 'https://x.com/user/status/123',
    note: {
      resolvedUrl: 'https://x.com/user/status/123',
      noteId: 123,
      title: '  A post  ',
      description: ' Description ',
      type: 'VIDEO',
      author: { nickname: ' Creator ', userId: 42 },
    },
  });
  assert.deepEqual(metadata, {
    platform: 'x',
    sourceUrl: 'https://x.com/user/status/123',
    title: 'A post',
    description: 'Description',
    noteId: '123',
    type: 'video',
    author: { name: '', nickname: 'Creator', userId: '42' },
  });
  assert.equal(normalizeSourceMetadata({ input: 'https://unknown.example', fallbackPlatform: 'douyin' }).platform, 'douyin');
  assert.equal(normalizeSourceMetadata({ input: 'https://unknown.example', fallbackPlatform: 'fake' }).platform, 'unknown');
});
