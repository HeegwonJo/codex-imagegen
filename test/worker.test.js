import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { runWorker } from '../src/worker/worker.js';

function jsonResponse(value, init = {}) {
  return new Response(value == null ? null : JSON.stringify(value), {
    status: init.status || 200,
    headers: { 'Content-Type': 'application/json', ...(init.headers || {}) }
  });
}

test('pull worker claims, downloads, generates, uploads, and completes a job', async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'cig-worker-root-'));
  const calls = [];
  let generatedOptions;
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    calls.push({ href, options });
    if (href === 'https://service.example/v1/image-jobs/claim') {
      return jsonResponse({
        id: 'job-1',
        prompt: 'make it watercolor',
        input: 'https://storage.example/input',
        upload: {
          url: 'https://storage.example/output',
          publicUrl: 'https://cdn.example/output.png'
        }
      });
    }
    if (href === 'https://storage.example/input') {
      return new Response(Buffer.from('source-image'), {
        status: 200,
        headers: { 'Content-Type': 'image/png' }
      });
    }
    if (href === 'https://storage.example/output') return new Response(null, { status: 200 });
    if (href === 'https://service.example/v1/image-jobs/job-1/complete') return jsonResponse({ ok: true });
    throw new Error(`Unexpected URL: ${href}`);
  };
  const generator = async (options) => {
    generatedOptions = options;
    await fs.writeFile(options.output, Buffer.from('generated-image'));
    return {
      savedPath: options.output,
      metadata: {
        responseId: 'resp_worker',
        revisedPrompt: null,
        transport: options.transport
      }
    };
  };

  try {
    const result = await runWorker({
      fetchImpl,
      generator,
      baseUrl: 'https://service.example',
      token: 'worker-secret',
      workerId: 'studio-imac',
      once: true,
      tempRoot,
      heartbeatIntervalMs: 0,
      logger: { info() {}, error() {} }
    });

    assert.equal(result.status, 'completed');
    assert.equal(generatedOptions.action, 'edit');
    assert.equal(generatedOptions.transport, 'codex-oauth');
    assert.match(generatedOptions.editImage, /input\.png$/);
    const upload = calls.find((call) => call.href === 'https://storage.example/output');
    assert.equal(Buffer.from(upload.options.body).toString(), 'generated-image');
    assert.equal(upload.options.headers.Authorization, undefined);
    const complete = calls.find((call) => call.href.endsWith('/complete'));
    assert.equal(complete.options.headers.Authorization, 'Bearer worker-secret');
    assert.equal(JSON.parse(complete.options.body).result.url, 'https://cdn.example/output.png');
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test('pull worker reports a generation failure', async () => {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const href = String(url);
    calls.push({ href, options });
    if (href.endsWith('/claim')) {
      return jsonResponse({
        id: 'job-fail',
        prompt: 'generate an icon',
        upload: { url: 'https://storage.example/output' }
      });
    }
    if (href.endsWith('/fail')) return jsonResponse({ ok: true });
    throw new Error(`Unexpected URL: ${href}`);
  };

  await assert.rejects(() => runWorker({
    fetchImpl,
    generator: async () => { throw new Error('backend unavailable'); },
    baseUrl: 'https://service.example',
    token: 'worker-secret',
    workerId: 'studio-imac',
    once: true,
    heartbeatIntervalMs: 0,
    logger: { info() {}, error() {} }
  }), /backend unavailable/);

  const fail = calls.find((call) => call.href.endsWith('/fail'));
  assert.ok(fail);
  assert.equal(JSON.parse(fail.options.body).error.retryable, true);
});
