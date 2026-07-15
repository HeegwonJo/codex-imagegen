import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { generateImage } from '../index.js';

const MIME_EXTENSIONS = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpg'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif']
]);

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(signal.reason || new Error('Worker stopped.'));
    }, { once: true });
  });
}

function serviceUrl(baseUrl, target) {
  const base = new URL(baseUrl);
  const resolved = new URL(target, base);
  if (!['http:', 'https:'].includes(base.protocol) || resolved.origin !== base.origin) {
    throw new Error('Worker callbacks must use the configured service origin.');
  }
  return resolved;
}

async function responseJson(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`Service returned invalid JSON with HTTP ${response.status}.`);
  }
}

async function serviceRequest({ fetchImpl, baseUrl, token, target, method = 'POST', body, signal }) {
  const response = await fetchImpl(serviceUrl(baseUrl, target), {
    method,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal
  });
  const value = await responseJson(response);
  if (!response.ok) {
    const error = new Error(value?.error || `Service request failed with HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  return { response, value };
}

export async function claimJob({ fetchImpl = globalThis.fetch, baseUrl, token, workerId, signal }) {
  const { response, value } = await serviceRequest({
    fetchImpl,
    baseUrl,
    token,
    target: '/v1/image-jobs/claim',
    body: {
      workerId,
      capabilities: ['image-generation', 'image-to-image', 'reference-images']
    },
    signal
  });
  if (response.status === 204 || !value) return null;
  if (!value.id || !value.prompt || !value.upload?.url) {
    throw new Error('Claimed job requires id, prompt, and upload.url.');
  }
  return value;
}

function downloadSpec(input) {
  if (typeof input === 'string') return { url: input, headers: {}, mimeType: null };
  if (input && typeof input.url === 'string') {
    return { url: input.url, headers: input.headers || {}, mimeType: input.mimeType || null };
  }
  throw new Error('Image input must be a URL or { url, headers }.');
}

async function downloadImage(input, directory, name, { fetchImpl, maxBytes, signal }) {
  const spec = downloadSpec(input);
  const url = new URL(spec.url);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Image download URL must use HTTP or HTTPS.');
  }
  const response = await fetchImpl(url, { headers: spec.headers, signal });
  if (!response.ok) throw new Error(`Image download failed with HTTP ${response.status}.`);
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new Error(`Image download exceeds ${maxBytes} bytes.`);
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (!bytes.length || bytes.length > maxBytes) {
    throw new Error(`Downloaded image is empty or exceeds ${maxBytes} bytes.`);
  }
  const mime = (spec.mimeType || response.headers.get('content-type') || 'image/png')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const extension = MIME_EXTENSIONS.get(mime);
  if (!extension) throw new Error(`Unsupported downloaded image type: ${mime}`);
  const filePath = path.join(directory, `${name}.${extension}`);
  await fs.writeFile(filePath, bytes);
  return filePath;
}

async function uploadResult(upload, filePath, format, { fetchImpl, signal }) {
  const url = new URL(upload.url);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Upload URL must use HTTP or HTTPS.');
  }
  const bytes = await fs.readFile(filePath);
  const response = await fetchImpl(url, {
    method: upload.method || 'PUT',
    headers: {
      'Content-Type': `image/${format === 'jpg' ? 'jpeg' : format}`,
      ...(upload.headers || {})
    },
    body: bytes,
    signal
  });
  if (!response.ok) throw new Error(`Result upload failed with HTTP ${response.status}.`);
}

function jobEndpoint(job, kind) {
  return job[`${kind}Url`] || `/v1/image-jobs/${encodeURIComponent(job.id)}/${kind}`;
}

async function reportComplete(job, result, context) {
  await serviceRequest({
    ...context,
    target: jobEndpoint(job, 'complete'),
    body: {
      workerId: context.workerId,
      result: {
        url: job.upload.publicUrl || null,
        responseId: result.metadata.responseId,
        revisedPrompt: result.metadata.revisedPrompt,
        transport: result.metadata.transport
      }
    }
  });
}

export async function reportFailure(job, error, context) {
  await serviceRequest({
    ...context,
    target: jobEndpoint(job, 'fail'),
    body: {
      workerId: context.workerId,
      error: {
        code: error.code || 'IMAGE_JOB_FAILED',
        message: error.message,
        retryable: ![400, 401, 403, 404].includes(error.status)
      }
    }
  });
}

function startHeartbeat(job, context) {
  const intervalMs = Number(job.heartbeatIntervalMs || context.heartbeatIntervalMs || 30_000);
  if (intervalMs <= 0) return () => {};
  const timer = setInterval(() => {
    serviceRequest({
      ...context,
      target: jobEndpoint(job, 'heartbeat'),
      body: { workerId: context.workerId }
    }).catch((error) => context.logger?.warn?.(`heartbeat failed for ${job.id}: ${error.message}`));
  }, intervalMs);
  timer.unref?.();
  return () => clearInterval(timer);
}

export async function processJob(job, {
  fetchImpl = globalThis.fetch,
  generator = generateImage,
  baseUrl,
  token,
  workerId,
  transport = 'codex-oauth',
  tempRoot = os.tmpdir(),
  maxDownloadBytes = 25 * 1024 * 1024,
  heartbeatIntervalMs = 30_000,
  signal,
  logger = console
}) {
  const directory = await fs.mkdtemp(path.join(tempRoot, 'cig-worker-'));
  const context = { fetchImpl, baseUrl, token, workerId, signal, heartbeatIntervalMs, logger };
  const stopHeartbeat = startHeartbeat(job, context);
  try {
    const editImage = job.input
      ? await downloadImage(job.input, directory, 'input', { fetchImpl, maxBytes: maxDownloadBytes, signal })
      : null;
    const referenceImages = [];
    for (const [index, input] of (job.referenceImages || []).entries()) {
      referenceImages.push(await downloadImage(input, directory, `reference-${index + 1}`, {
        fetchImpl,
        maxBytes: maxDownloadBytes,
        signal
      }));
    }

    const options = job.options || {};
    const format = options.format || 'png';
    const output = path.join(directory, `result.${format}`);
    const result = await generator({
      prompt: job.prompt,
      output,
      editImage,
      referenceImages,
      transport,
      action: editImage ? 'edit' : 'generate',
      size: options.size || '1024x1024',
      quality: options.quality || 'medium',
      background: options.background || 'auto',
      format,
      moderation: options.moderation || 'low',
      model: options.model,
      imageModel: options.imageModel,
      originator: 'codex_cli_rs'
    });
    await uploadResult(job.upload, result.savedPath, format, { fetchImpl, signal });
    await reportComplete(job, result, context);
    return { jobId: job.id, resultUrl: job.upload.publicUrl || null, responseId: result.metadata.responseId };
  } finally {
    stopHeartbeat();
    await fs.rm(directory, { recursive: true, force: true });
  }
}

export async function runWorker({
  fetchImpl = globalThis.fetch,
  generator = generateImage,
  baseUrl,
  token,
  workerId = os.hostname(),
  transport = 'codex-oauth',
  pollIntervalMs = 5_000,
  once = false,
  signal,
  logger = console,
  ...processOptions
}) {
  if (!baseUrl || !token) throw new Error('CIG_WORKER_BASE_URL and CIG_WORKER_TOKEN are required.');
  if (!['codex-oauth', 'openai-api'].includes(transport)) {
    throw new Error('CIG_WORKER_TRANSPORT must be codex-oauth or openai-api.');
  }
  if (!Number.isFinite(pollIntervalMs) || pollIntervalMs < 0) {
    throw new Error('CIG_WORKER_POLL_MS must be a non-negative number.');
  }
  do {
    let job = null;
    try {
      job = await claimJob({ fetchImpl, baseUrl, token, workerId, signal });
      if (!job) {
        if (once) return { status: 'idle' };
        await sleep(pollIntervalMs, signal);
        continue;
      }
      logger.info?.(`claimed image job ${job.id}`);
      const result = await processJob(job, {
        fetchImpl,
        generator,
        baseUrl,
        token,
        workerId,
        transport,
        signal,
        logger,
        ...processOptions
      });
      logger.info?.(`completed image job ${job.id}`);
      if (once) return { status: 'completed', ...result };
    } catch (error) {
      logger.error?.(`image worker error: ${error.message}`);
      if (job) {
        try {
          await reportFailure(job, error, { fetchImpl, baseUrl, token, workerId, signal });
        } catch (reportError) {
          logger.error?.(`failed to report job ${job.id}: ${reportError.message}`);
        }
      }
      if (once) throw error;
      await sleep(pollIntervalMs, signal);
    }
  } while (!signal?.aborted);
  return { status: 'stopped' };
}
