import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { promisify } from 'node:util';
import { pathToFileURL } from 'node:url';
import {
  buildFixTwitterApiUrl,
  deriveNoteFileStem,
  deriveXhsImageCdnFallbackUrls,
  downloadMedia,
  extractAllUrls,
  deriveOriginalImageUrl,
  ensureAllowedMediaUrl,
  extractFirstUrl,
  extractImages,
  extractTwitterMedia,
  extractVideo,
  fetchMediaResponse,
  fetchNotePage,
  getNoteData,
  normalizeTwitterPhotoUrl,
  parseNoteFromHtml,
  parseTweetFromApiPayload,
  withWritablePathHint,
} from '../src/xhs.js';

const execFileAsync = promisify(execFile);

test('extractFirstUrl pulls URL from share text', () => {
  const input = '23 小明发布了一篇小红书笔记，快来看吧！ 😆 http://xhslink.com/a/abc123 复制本条信息';
  assert.equal(extractFirstUrl(input), 'http://xhslink.com/a/abc123');
});

test('extractAllUrls returns all unique URLs in input order', () => {
  const input = `
https://x.com/demo/status/1
第二行还有一个 https://www.xiaohongshu.com/explore/abc123?xsec_token=demo
重复一次 https://x.com/demo/status/1
  `;

  assert.deepEqual(extractAllUrls(input), [
    'https://x.com/demo/status/1',
    'https://www.xiaohongshu.com/explore/abc123?xsec_token=demo',
  ]);
});

test('derives Huawei and Baidu CDN fallbacks from a 1040g image URL', () => {
  const input = 'https://sns-webpic-qc.xhscdn.com/202511292028/30ab642bea120348cf64a607c9eb8141/1040g00830t2hgqelk4005o49b2u097vri7c1ij8!nd_dft_wlteh_webp_3';

  assert.deepEqual(deriveXhsImageCdnFallbackUrls(input), [
    'https://sns-img-hw.xhscdn.com/1040g00830t2hgqelk4005o49b2u097vri7c1ij8?imageView2/2/w/format/png',
    'https://sns-img-bd.xhscdn.com/1040g00830t2hgqelk4005o49b2u097vri7c1ij8?imageView2/2/w/format/png',
  ]);
});

test('extractImages keeps the ci URL primary and exposes CDN fallbacks', () => {
  const result = extractImages({
    imageList: [{
      urlDefault: 'https://sns-webpic-qc.xhscdn.com/202511292028/30ab642bea120348cf64a607c9eb8141/1040g00830t2hgqelk4005o49b2u097vri7c1ij8!nd_dft_wlteh_webp_3',
    }],
  });

  assert.equal(result[0].url, 'https://ci.xiaohongshu.com/1040g00830t2hgqelk4005o49b2u097vri7c1ij8');
  assert.deepEqual(result[0].fallbackUrls.slice(0, 2), [
    'https://sns-img-hw.xhscdn.com/1040g00830t2hgqelk4005o49b2u097vri7c1ij8?imageView2/2/w/format/png',
    'https://sns-img-bd.xhscdn.com/1040g00830t2hgqelk4005o49b2u097vri7c1ij8?imageView2/2/w/format/png',
  ]);
});

test('fetchNotePage accepts xhslink.cn short URLs', async () => {
  const originalFetch = global.fetch;
  let requestedUrl = null;

  global.fetch = async (input) => {
    requestedUrl = input.toString();
    return {
      ok: false,
      status: 404,
    };
  };

  try {
    await assert.rejects(
      fetchNotePage('https://xhslink.cn/a/abc123'),
      /Failed to fetch note page: 404/,
    );
    assert.equal(requestedUrl, 'https://xhslink.cn/a/abc123');
  } finally {
    global.fetch = originalFetch;
  }
});

test('deriveOriginalImageUrl converts preview URL into ci download URL', () => {
  const input = 'http://sns-webpic-qc.xhscdn.com/202401011200/abcd1234/image-token!nd_dft_wlteh_webp_3';
  assert.equal(
    deriveOriginalImageUrl(input),
    'https://ci.xiaohongshu.com/image-token',
  );
});

test('extractImages prefers ci.xiaohongshu.com when available', () => {
  const result = extractImages({
    imageList: [
      {
        urlDefault: 'http://sns-webpic-qc.xhscdn.com/202401011200/abcd1234/token-one!nd_dft_wlteh_webp_3',
      },
    ],
  });

  assert.equal(result.length, 1);
  assert.equal(result[0].url, 'https://ci.xiaohongshu.com/token-one');
});

test('extractVideo prefers origin video key direct CDN URL', () => {
  const result = extractVideo({
    video: {
      consumer: {
        originVideoKey: 'path/to/video.mp4',
      },
      media: {
        stream: {
          h265: [
            { masterUrl: 'https://example.com/fallback.m3u8' },
          ],
        },
      },
    },
  });

  assert.ok(result);
  assert.equal(result.url, 'https://sns-video-bd.xhscdn.com/path/to/video.mp4');
});

test('getNoteData supports note.noteDetailMap pages', () => {
  const state = {
    note: {
      noteDetailMap: {
        abc123: {
          note: {
            noteId: 'abc123',
            title: '示例标题',
            type: 'normal',
            imageList: [
              {
                urlDefault: 'http://sns-webpic-qc.xhscdn.com/202401011200/abcd1234/token-two!nd_dft_wlteh_webp_3',
              },
            ],
          },
        },
      },
    },
  };

  const note = getNoteData(state, 'https://www.xiaohongshu.com/explore/abc123?xsec_token=demo');
  assert.equal(note?.noteId, 'abc123');
});

test('parseNoteFromHtml supports noteData payload pages', () => {
  const html = `
    <html>
      <head><title>我的测试笔记 - 小红书</title></head>
      <body>
        <script>
          window.__INITIAL_STATE__={
            "noteData":{
              "data":{
                "noteData":{
                  "noteId":"note123",
                  "title":"我的测试笔记",
                  "desc":"正文内容",
                  "type":"video",
                  "user":{"nickname":"作者A","userId":"user123"},
                  "video":{
                    "consumer":{"originVideoKey":"origin/video.mp4"},
                    "media":{"stream":{"h264":[{"masterUrl":"https://video-cdn.example/fallback.m3u8"}]}}
                  }
                }
              }
            }
          }
        </script>
      </body>
    </html>
  `;

  const parsed = parseNoteFromHtml(html, 'https://www.xiaohongshu.com/explore/note123');
  assert.equal(parsed.noteId, 'note123');
  assert.equal(parsed.type, 'video');
  assert.equal(parsed.media[0].url, 'https://sns-video-bd.xhscdn.com/origin/video.mp4');
});

test('parseNoteFromHtml preserves gallery images before a synthesized video', () => {
  const html = `
    <html>
      <body>
        <script>
          window.__INITIAL_STATE__={
            "noteData":{
              "data":{
                "noteData":{
                  "noteId":"mixed123",
                  "title":"Mixed gallery note",
                  "type":"video",
                  "imageList":[
                    {
                      "urlDefault":"http://sns-webpic-qc.xhscdn.com/202401011200/abcd1234/gallery-one!nd_dft_wlteh_webp_3"
                    },
                    {
                      "urlDefault":"http://sns-webpic-qc.xhscdn.com/202401011200/abcd1234/gallery-two!nd_dft_wlteh_webp_3"
                    }
                  ],
                  "video":{
                    "consumer":{"originVideoKey":"origin/gallery-video.mp4"},
                    "media":{"stream":{}}
                  }
                }
              }
            }
          }
        </script>
      </body>
    </html>
  `;

  const parsed = parseNoteFromHtml(html, 'https://www.xiaohongshu.com/explore/mixed123');

  assert.equal(parsed.type, 'video');
  assert.deepEqual(parsed.media.map((item) => item.type), ['image', 'image', 'video']);
  assert.deepEqual(parsed.media.map((item) => item.url), [
    'https://ci.xiaohongshu.com/gallery-one',
    'https://ci.xiaohongshu.com/gallery-two',
    'https://sns-video-bd.xhscdn.com/origin/gallery-video.mp4',
  ]);
});

test('parseNoteFromHtml keeps a single cover image out of genuine video media', () => {
  const html = `
    <html>
      <body>
        <script>
          window.__INITIAL_STATE__={
            "noteData":{
              "data":{
                "noteData":{
                  "noteId":"video123",
                  "type":"video",
                  "imageList":[
                    {
                      "urlDefault":"http://sns-webpic-qc.xhscdn.com/202401011200/abcd1234/video-cover!nd_dft_wlteh_webp_3"
                    }
                  ],
                  "video":{
                    "consumer":{"originVideoKey":"origin/real-video.mp4"},
                    "media":{"stream":{}}
                  }
                }
              }
            }
          }
        </script>
      </body>
    </html>
  `;

  const parsed = parseNoteFromHtml(html, 'https://www.xiaohongshu.com/explore/video123');

  assert.equal(parsed.type, 'video');
  assert.deepEqual(parsed.media.map((item) => item.type), ['video']);
  assert.equal(parsed.media[0].url, 'https://sns-video-bd.xhscdn.com/origin/real-video.mp4');
});

test('ensureAllowedMediaUrl rejects non-xiaohongshu media hosts', () => {
  assert.throws(
    () => ensureAllowedMediaUrl('https://example.com/demo.jpg'),
    /Unsupported media host/,
  );
});

test('buildFixTwitterApiUrl converts an x.com status URL into fxtwitter api URL', () => {
  assert.equal(
    buildFixTwitterApiUrl('https://x.com/imanstore_9/status/2031161811874324962'),
    'https://api.fxtwitter.com/imanstore_9/status/2031161811874324962',
  );
});

test('normalizeTwitterPhotoUrl prefers original-size image urls', () => {
  assert.equal(
    normalizeTwitterPhotoUrl('https://pbs.twimg.com/media/Example123.jpg?format=jpg&name=small'),
    'https://pbs.twimg.com/media/Example123.jpg?format=jpg&name=orig',
  );
});

test('deriveNoteFileStem prefers description over generic X title', () => {
  assert.equal(
    deriveNoteFileStem('X @imanstore_9', '皮肤很白的鲜肉弟弟，说这是吃过最大的，非常享受我的内射奖励', 'fallback'),
    '皮肤很白的鲜肉弟弟，说这是吃过最大的，非常享受我的内射奖励',
  );
});

test('withWritablePathHint explains bind-mount permission failures for NAS users', () => {
  const error = Object.assign(new Error('permission denied'), { code: 'EACCES' });
  const wrapped = withWritablePathHint(error, '/data/downloads/demo');

  assert.equal(wrapped.code, 'EACCES');
  assert.match(wrapped.message, /Unable to write to \/data\/downloads\/demo/);
  assert.match(wrapped.message, /PUID and PGID/);
  assert.match(wrapped.message, /99:100/);
});

test('extractTwitterMedia keeps image order and picks best video variant', () => {
  const media = extractTwitterMedia({
    media: {
      all: [
        {
          type: 'photo',
          url: 'https://pbs.twimg.com/media/PhotoOne.jpg?format=jpg&name=small',
          width: 1200,
          height: 900,
        },
        {
          type: 'video',
          url: 'https://video.twimg.com/amplify_video/demo/vid/avc1/640x360/base.mp4?tag=21',
          formats: [
            { url: 'https://video.twimg.com/amplify_video/demo/vid/avc1/320x180/low.mp4?tag=21', bitrate: 256000, container: 'mp4' },
            { url: 'https://video.twimg.com/amplify_video/demo/vid/avc1/1280x720/high.mp4?tag=21', bitrate: 2176000, container: 'mp4' },
          ],
        },
      ],
    },
  });

  assert.equal(media.length, 2);
  assert.equal(media[0].url, 'https://pbs.twimg.com/media/PhotoOne.jpg?format=jpg&name=orig');
  assert.equal(media[1].url, 'https://video.twimg.com/amplify_video/demo/vid/avc1/1280x720/high.mp4?tag=21');
});

test('parseTweetFromApiPayload converts fxtwitter response into note shape', () => {
  const parsed = parseTweetFromApiPayload({
    tweet: {
      id: '2031161811874324962',
      url: 'https://x.com/imanstore_9/status/2031161811874324962',
      text: '示例推文正文',
      author: {
        id: '1374708079887937536',
        name: '公穴崩坏（成都）',
        screen_name: 'imanstore_9',
      },
      media: {
        all: [
          {
            type: 'video',
            url: 'https://video.twimg.com/amplify_video/demo/vid/avc1/480x852/base.mp4?tag=21',
            formats: [
              { url: 'https://video.twimg.com/amplify_video/demo/vid/avc1/480x852/base.mp4?tag=21', bitrate: 950000, container: 'mp4' },
              { url: 'https://video.twimg.com/amplify_video/demo/vid/avc1/720x1280/best.mp4?tag=21', bitrate: 2176000, container: 'mp4' },
            ],
          },
        ],
      },
    },
  });

  assert.equal(parsed.noteId, '2031161811874324962');
  assert.equal(parsed.title, 'X @imanstore_9');
  assert.equal(parsed.author.nickname, '公穴崩坏（成都）');
  assert.equal(parsed.type, 'video');
  assert.equal(parsed.media[0].url, 'https://video.twimg.com/amplify_video/demo/vid/avc1/720x1280/best.mp4?tag=21');
});

test('ensureAllowedMediaUrl accepts twitter media hosts', () => {
  assert.doesNotThrow(() => ensureAllowedMediaUrl('https://pbs.twimg.com/media/Example123.jpg?format=jpg&name=orig'));
  assert.doesNotThrow(() => ensureAllowedMediaUrl('https://video.twimg.com/amplify_video/demo/vid/avc1/720x1280/high.mp4?tag=21'));
});

test('fetchMediaResponse follows a redirect between allowed media hosts', async () => {
  const originalFetch = global.fetch;
  const requested = [];

  global.fetch = async (url) => {
    requested.push(String(url));

    if (String(url).includes('sns-img.xhscdn.com')) {
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://ci.xiaohongshu.com/final.jpg' },
      });
    }

    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'Content-Type': 'image/jpeg' },
    });
  };

  try {
    const result = await fetchMediaResponse('https://sns-img.xhscdn.com/start.jpg');

    assert.deepEqual(requested, [
      'https://sns-img.xhscdn.com/start.jpg',
      'https://ci.xiaohongshu.com/final.jpg',
    ]);
    assert.equal((await result.response.arrayBuffer()).byteLength, 3);
    // The reported URL stays the requested one so file names do not shift.
    assert.equal(result.url.toString(), 'https://sns-img.xhscdn.com/start.jpg');
  } finally {
    global.fetch = originalFetch;
  }
});

test('fetchMediaResponse refuses a redirect that leaves the allowed hosts', async () => {
  const originalFetch = global.fetch;
  const requested = [];

  global.fetch = async (url) => {
    requested.push(String(url));

    return new Response(null, {
      status: 302,
      headers: { Location: 'http://169.254.169.254/latest/meta-data/' },
    });
  };

  try {
    await assert.rejects(
      fetchMediaResponse('https://ci.xiaohongshu.com/demo.jpg'),
      /Media redirect left the allowed hosts: ci.xiaohongshu.com -> 169.254.169.254/,
    );

    // The internal address must never be requested at all.
    assert.deepEqual(requested, ['https://ci.xiaohongshu.com/demo.jpg']);
  } finally {
    global.fetch = originalFetch;
  }
});

test('fetchMediaResponse gives up on an endless redirect chain', async () => {
  const originalFetch = global.fetch;
  let hops = 0;

  global.fetch = async () => {
    hops += 1;
    return new Response(null, {
      status: 302,
      headers: { Location: `https://ci.xiaohongshu.com/hop-${hops}.jpg` },
    });
  };

  try {
    await assert.rejects(
      fetchMediaResponse('https://ci.xiaohongshu.com/start.jpg'),
      /Too many media redirects/,
    );
    assert.equal(hops, 9);
  } finally {
    global.fetch = originalFetch;
  }
});

test('fetchMediaResponse does not mistake a 304 for a redirect', async () => {
  const originalFetch = global.fetch;

  global.fetch = async () => new Response(null, { status: 304 });

  try {
    await assert.rejects(
      fetchMediaResponse('https://ci.xiaohongshu.com/demo.jpg'),
      /Failed to download media: 304/,
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('fetchMediaResponse keeps its timeout active while the response body is being read', async () => {
  const originalFetch = global.fetch;
  let capturedSignal;

  global.fetch = async (url, options = {}) => {
    capturedSignal = options.signal;

    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(new Uint8Array([1, 2, 3]));
          capturedSignal.addEventListener('abort', () => {
            controller.error(new Error('media body aborted'));
          }, { once: true });
        },
      }),
      {
        status: 200,
        headers: {
          'Content-Type': 'image/jpeg',
        },
      },
    );
  };

  const keepAlive = setTimeout(() => {}, 100);
  try {
    const result = await fetchMediaResponse('https://ci.xiaohongshu.com/demo.jpg', {
      timeoutMs: 10,
    });

    await assert.rejects(result.response.arrayBuffer(), /media body aborted/);
    assert.equal(capturedSignal.aborted, true);
  } finally {
    clearTimeout(keepAlive);
    global.fetch = originalFetch;
  }
});

test('downloadMedia falls back to alternate media urls when the primary url fails', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-'));

  global.fetch = async (url) => {
    const value = String(url);

    if (value.includes('/primary.mp4')) {
      return new Response('missing', { status: 404 });
    }

    if (value.includes('/fallback.mp4')) {
      return new Response(
        new Uint8Array([1, 2, 3, 4]),
        {
          status: 200,
          headers: {
            'Content-Type': 'video/mp4',
          },
        },
      );
    }

    throw new Error(`Unexpected url ${value}`);
  };

  try {
    const result = await downloadMedia(
      [
        {
          index: 1,
          type: 'video',
          url: 'https://video.twimg.com/demo/primary.mp4',
          fallbackUrls: ['https://video.twimg.com/demo/fallback.mp4'],
        },
      ],
      'X @demo_user',
      'note123',
      tempDir,
      {
        noteDescription: '这是一个用于测试服务端下载命名的帖子文案',
      },
    );

    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].url, 'https://video.twimg.com/demo/fallback.mp4');
    assert.match(result.files[0].absolutePath, /这是一个用于测试服务端下载命名的帖子文案_note123/);
    assert.match(result.files[0].fileName, /^这是一个用于测试服务端下载命名的帖子文案\.mp4$/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('downloadMedia stops streams that exceed the configured per-file size limit', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-size-limit-'));

  global.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4, 5]), {
    status: 200,
    headers: {
      'Content-Type': 'video/mp4',
    },
  });

  try {
    await assert.rejects(
      downloadMedia(
        [{
          index: 1,
          type: 'video',
          url: 'https://video.twimg.com/demo/oversized.mp4',
        }],
        'Size limit test',
        'note-size-limit',
        tempDir,
        {
          noteDescription: 'size-limit-test',
          maxBytes: 3,
          retryCount: 0,
        },
      ),
      /exceeds configured maximum size of 3 bytes/,
    );

    const outputDir = path.join(tempDir, 'size-limit-test_note-size-limit');
    assert.deepEqual(await readdir(outputDir), []);
  } finally {
    global.fetch = originalFetch;
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('downloadMedia rejects oversized Content-Length before writing a file', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-declared-size-'));

  global.fetch = async () => new Response(new Uint8Array([1, 2, 3, 4, 5]), {
    status: 200,
    headers: {
      'Content-Length': '5',
      'Content-Type': 'video/mp4',
    },
  });

  try {
    await assert.rejects(
      downloadMedia(
        [{ index: 1, type: 'video', url: 'https://video.twimg.com/demo/declared-oversized.mp4' }],
        'Declared size limit',
        'note-declared-size',
        tempDir,
        { noteDescription: 'declared-size-test', maxBytes: 3, retryCount: 0 },
      ),
      /exceeds configured maximum size of 3 bytes/,
    );
    const outputDir = path.join(tempDir, 'declared-size-test_note-declared-size');
    assert.deepEqual(await readdir(outputDir), []);
  } finally {
    global.fetch = originalFetch;
    await rm(tempDir, { recursive: true, force: true });
  }
});

test('downloadMedia assigns unique indexed filenames to multiple videos in the same post', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-'));
  let responseId = 0;

  global.fetch = async (url) => {
    const value = String(url);
    responseId += 1;

    if (!value.includes('video.twimg.com')) {
      throw new Error(`Unexpected url ${value}`);
    }

    return new Response(
      new Uint8Array([responseId, responseId + 1, responseId + 2]),
      {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
        },
      },
    );
  };

  try {
    const result = await downloadMedia(
      [
        {
          index: 1,
          type: 'video',
          url: 'https://video.twimg.com/demo/first.mp4',
        },
        {
          index: 2,
          type: 'video',
          url: 'https://video.twimg.com/demo/second.mp4',
        },
      ],
      'X @demo_user',
      'note456',
      tempDir,
      {
        noteDescription: '多视频帖子测试',
      },
    );

    assert.equal(result.files.length, 2);
    assert.deepEqual(
      result.files.map((item) => item.fileName),
      ['多视频帖子测试_01.mp4', '多视频帖子测试_02.mp4'],
    );
    assert.equal(new Set(result.files.map((item) => item.absolutePath)).size, 2);
    assert.deepEqual(
      (await readdir(result.outputDir)).sort(),
      ['多视频帖子测试_01.mp4', '多视频帖子测试_02.mp4'],
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('downloadMedia honors the configured concurrency limit while preserving result order', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-'));
  let activeRequests = 0;
  let maxActiveRequests = 0;

  global.fetch = async (url) => {
    const value = String(url);
    activeRequests += 1;
    maxActiveRequests = Math.max(maxActiveRequests, activeRequests);

    await new Promise((resolve) => setTimeout(resolve, value.includes('slow') ? 30 : 10));

    activeRequests -= 1;
    return new Response(
      new Uint8Array([1, 2, 3, 4]),
      {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
        },
      },
    );
  };

  try {
    const result = await downloadMedia(
      [
        {
          index: 1,
          type: 'video',
          url: 'https://video.twimg.com/demo/slow.mp4',
        },
        {
          index: 2,
          type: 'video',
          url: 'https://video.twimg.com/demo/fast-a.mp4',
        },
        {
          index: 3,
          type: 'video',
          url: 'https://video.twimg.com/demo/fast-b.mp4',
        },
      ],
      'X @demo_user',
      'note789',
      tempDir,
      {
        noteDescription: '并发下载测试',
        concurrency: 2,
      },
    );

    assert.equal(maxActiveRequests, 2);
    assert.deepEqual(
      result.files.map((item) => item.fileName),
      ['并发下载测试_01.mp4', '并发下载测试_02.mp4', '并发下载测试_03.mp4'],
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('downloadMedia retries transient stream failures for the same media URL', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-'));
  let requestCount = 0;

  global.fetch = async () => {
    requestCount += 1;

    if (requestCount === 1) {
      return new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3]));
            controller.error(new Error('socket terminated'));
          },
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'video/mp4',
          },
        },
      );
    }

    return new Response(
      new Uint8Array([9, 8, 7, 6]),
      {
        status: 200,
        headers: {
          'Content-Type': 'video/mp4',
        },
      },
    );
  };

  try {
    const result = await downloadMedia(
      [
        {
          index: 1,
          type: 'video',
          url: 'https://video.twimg.com/demo/retry.mp4',
        },
      ],
      'X @demo_user',
      'note999',
      tempDir,
      {
        noteDescription: '重试下载测试',
        retryCount: 1,
      },
    );

    assert.equal(requestCount, 2);
    assert.equal(result.files[0].fileName, '重试下载测试.mp4');
    assert.deepEqual(
      Array.from(await readFile(result.files[0].absolutePath)),
      [9, 8, 7, 6],
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('downloadMedia defaults to MEDIA_REQUEST_TIMEOUT_MS for server-side downloads', async () => {
  const moduleUrl = pathToFileURL(path.join(process.cwd(), 'src', 'xhs.js')).href;
  const script = `
    import os from 'node:os';
    import path from 'node:path';
    import { mkdtemp } from 'node:fs/promises';

    global.fetch = async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return new Response(
        new Uint8Array([1, 2, 3, 4]),
        {
          status: 200,
          headers: {
            'Content-Type': 'video/mp4',
          },
        },
      );
    };

    const { downloadMedia } = await import(${JSON.stringify(moduleUrl)});
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-default-media-timeout-'));

    await downloadMedia(
      [
        {
          index: 1,
          type: 'video',
          url: 'https://video.twimg.com/demo/default-timeout.mp4',
        },
      ],
      'X @demo_user',
      'note-default-timeout',
      tempDir,
      {
        noteDescription: '默认媒体超时测试',
        retryCount: 0,
      },
    );
  `;

  await execFileAsync(
    process.execPath,
    ['--input-type=module', '-e', script],
    {
      cwd: process.cwd(),
      env: {
        ...process.env,
        REQUEST_TIMEOUT_MS: '1',
        MEDIA_REQUEST_TIMEOUT_MS: '100',
      },
    },
  );
});

test('downloadMedia removes partial files when all retry attempts fail', async () => {
  const originalFetch = global.fetch;
  const tempDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-download-'));

  global.fetch = async () => new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.error(new Error('socket terminated'));
      },
    }),
    {
      status: 200,
      headers: {
        'Content-Type': 'video/mp4',
      },
    },
  );

  try {
    await assert.rejects(
      downloadMedia(
        [
          {
            index: 1,
            type: 'video',
            url: 'https://video.twimg.com/demo/fail.mp4',
          },
        ],
        'X @demo_user',
        'note1000',
        tempDir,
        {
          noteDescription: '失败清理测试',
          retryCount: 0,
        },
      ),
      /socket terminated/,
    );

    const outputDir = path.join(tempDir, '失败清理测试_note1000');
    assert.deepEqual(await readdir(outputDir), []);
  } finally {
    global.fetch = originalFetch;
  }
});

test('extractVideo reports the frame size and length Telegram needs', () => {
  const video = extractVideo({
    video: {
      capa: { duration: 69 },
      media: {
        stream: {
          h264: [{ masterUrl: 'https://sns-video-bd.xhscdn.com/a.mp4', width: 720, height: 1280, duration: 69734 }],
        },
      },
    },
  });

  assert.equal(video.width, 720);
  assert.equal(video.height, 1280);
  // capa reports whole seconds; the stream entry reports milliseconds. The two
  // must never be mixed up.
  assert.equal(video.duration, 69);
});

test('extractVideo falls back to the stream duration and tolerates missing sizes', () => {
  const noCapa = extractVideo({
    video: {
      media: { stream: { h264: [{ masterUrl: 'https://sns-video-bd.xhscdn.com/a.mp4', width: 1080, height: 1920, duration: 69734 }] } },
    },
  });
  assert.equal(noCapa.duration, 70, 'milliseconds are converted, not passed through');

  const bare = extractVideo({
    video: { media: { stream: { h264: [{ masterUrl: 'https://sns-video-bd.xhscdn.com/a.mp4' }] } } },
  });
  assert.equal(bare.width, null);
  assert.equal(bare.height, null);
  assert.equal(bare.duration, null);
  assert.equal(bare.url, 'https://sns-video-bd.xhscdn.com/a.mp4', 'the video is still usable');
});
