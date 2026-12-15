import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { downloadDouyinViaExternalService } from '../src/douyin-external.js';

function jsonResponse(payload) {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('serializes manifest-backed Douyin jobs so concurrent requests receive their own files', async () => {
  const outputDir = await mkdtemp(path.join(os.tmpdir(), 'rednote-douyin-manifest-'));
  const manifestPath = path.join(outputDir, 'download_manifest.jsonl');
  let nextJob = 0;

  const fetchImpl = async (url) => {
    const target = String(url);

    if (target.endsWith('/api/v1/download')) {
      nextJob += 1;
      return jsonResponse({ job_id: `job-${nextJob}` });
    }

    const jobId = target.split('/').pop();
    if (jobId === 'job-1') {
      await new Promise((resolve) => setTimeout(resolve, 30));
    }

    await writeFile(manifestPath, JSON.stringify({
      aweme_id: jobId,
      desc: jobId,
      media_type: 'video',
      file_names: [`${jobId}.mp4`],
      file_paths: [`${jobId}.mp4`],
    }) + '\\n');

    return jsonResponse({
      job_id: jobId,
      status: 'success',
      total: 1,
      success: 1,
      failed: 0,
      skipped: 0,
    });
  };

  const config = {
    baseUrl: 'http://127.0.0.1:8000',
    outputDir,
    timeoutMs: 1000,
    pollIntervalMs: 1,
  };

  try {
    const results = await Promise.all([
      downloadDouyinViaExternalService({ input: 'https://v.douyin.com/first', config, fetchImpl }),
      downloadDouyinViaExternalService({ input: 'https://v.douyin.com/second', config, fetchImpl }),
    ]);

    assert.equal(results.length, 2);
    assert.match(results[0].files[0].localPath, /job-1\\.mp4$/);
    assert.match(results[1].files[0].localPath, /job-2\\.mp4$/);
    assert.equal(results[0].note.noteId, 'job-1');
    assert.equal(results[1].note.noteId, 'job-2');
  } finally {
    await rm(outputDir, { recursive: true, force: true });
  }
});
