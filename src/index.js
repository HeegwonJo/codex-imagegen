import path from 'node:path';
import { spawn } from 'node:child_process';

import {
  CODEX_OAUTH_BASE,
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MODEL,
  MAX_REFERENCE_IMAGES,
  OPENAI_API_BASE
} from './constants.js';
import { loadCodexSession } from './auth/codexSession.js';
import { buildRequest, buildResponsesPayload } from './codex/request.js';
import { parseResponseBody } from './codex/sse.js';
import { extractImageGeneration } from './codex/extract.js';
import { normalizeImageInput, saveBase64Image, writeJson } from './fs/images.js';

export async function resolveAuth(options) {
  const apiKey = process.env[options.apiKeyEnv || 'OPENAI_API_KEY'];
  if ((options.transport === 'auto' || options.transport === 'openai-api') && apiKey) {
    return {
      transport: 'openai-api',
      token: apiKey,
      source: `env:${options.apiKeyEnv || 'OPENAI_API_KEY'}`,
      baseUrl: options.baseUrl || OPENAI_API_BASE,
      accountId: null,
      installationId: null
    };
  }

  if (options.transport === 'openai-api') {
    throw new Error(`${options.apiKeyEnv || 'OPENAI_API_KEY'} is required for --transport openai-api.`);
  }

  const session = await loadCodexSession(options);
  return {
    transport: 'codex-oauth',
    token: session.accessToken,
    source: session.authFile,
    baseUrl: options.baseUrl || CODEX_OAUTH_BASE,
    accountId: session.accountId,
    installationId: session.installationId
  };
}

async function normalizeInputs(options) {
  const referencePaths = options.referenceImages || [];
  if (referencePaths.length > MAX_REFERENCE_IMAGES) {
    throw new Error(`--reference-image may be passed at most ${MAX_REFERENCE_IMAGES} times.`);
  }
  const editImage = options.editImage ? await normalizeImageInput(options.editImage) : null;
  const referenceImages = [];
  for (const imageInput of referencePaths) {
    referenceImages.push(await normalizeImageInput(imageInput));
  }
  return { editImage, referenceImages };
}

function postJsonWithCurl(request) {
  const statusMarker = '\n__CODEX_IMAGEGEN_HTTP_STATUS__:';
  const args = ['-sS', '--max-time', '300', '-X', 'POST', request.url];
  for (const [key, value] of Object.entries(request.headers)) {
    args.push('-H', `${key}: ${value}`);
  }
  args.push('--data-binary', '@-', '-w', `${statusMarker}%{http_code}`);
  return new Promise((resolve, reject) => {
    const child = spawn('curl', args, { stdio: ['pipe', 'pipe', 'pipe'] });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.length;
      if (stdoutBytes > 128 * 1024 * 1024) {
        child.kill();
        reject(new Error('curl response exceeded 128 MiB.'));
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      const output = Buffer.concat(stdout).toString('utf8');
      const errorOutput = Buffer.concat(stderr).toString('utf8');
      if (code !== 0) {
        reject(new Error(`curl failed: ${errorOutput || output}`));
        return;
      }
      const markerIndex = output.lastIndexOf(statusMarker);
      if (markerIndex === -1) {
        reject(new Error('curl response did not include an HTTP status marker.'));
        return;
      }
      const responseBody = output.slice(0, markerIndex);
      const status = Number(output.slice(markerIndex + statusMarker.length).trim());
      resolve({
        status,
        ok: status >= 200 && status < 300,
        headers: { 'content-type': 'text/event-stream' },
        contentType: 'text/event-stream',
        text: responseBody
      });
    });
    child.stdin.end(JSON.stringify(request.body));
  });
}

async function postJsonWithFetch(request, fetchImpl) {
  const response = await fetchImpl(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body)
  });
  return {
    status: response.status,
    ok: response.ok,
    headers: Object.fromEntries(response.headers.entries()),
    contentType: response.headers.get('content-type') || '',
    text: await response.text()
  };
}

function metadataPath(outputPath, explicitPath) {
  if (explicitPath) {
    return path.resolve(explicitPath);
  }
  return `${path.resolve(outputPath)}.json`;
}

export async function generateImage(options, { fetchImpl = globalThis.fetch } = {}) {
  const auth = await resolveAuth(options);
  const { editImage, referenceImages } = await normalizeInputs(options);
  const payload = buildResponsesPayload({
    prompt: options.prompt,
    model: options.model || DEFAULT_MODEL,
    imageModel: options.imageModel || DEFAULT_IMAGE_MODEL,
    size: options.size || '1024x1024',
    quality: options.quality || 'medium',
    background: options.background || 'auto',
    format: options.format || 'png',
    moderation: options.moderation || 'low',
    action: options.action || 'auto',
    editImage,
    referenceImages
  });
  const request = buildRequest({
    baseUrl: auth.baseUrl,
    transport: auth.transport,
    token: auth.token,
    accountId: auth.accountId,
    installationId: auth.installationId,
    originator: options.originator || 'codex_cli_rs',
    payload
  });

  if (options.dryRun) {
    return {
      mode: 'dry-run',
      transport: auth.transport,
      authSource: auth.source,
      request: request.sanitized
    };
  }

  if (typeof fetchImpl !== 'function') {
    throw new Error('This Node runtime does not provide fetch.');
  }

  const posted = auth.transport === 'codex-oauth'
    ? await postJsonWithCurl(request)
    : await postJsonWithFetch(request, fetchImpl);
  const responseText = posted.text;
  const responseHeaders = posted.headers;

  if (options.debug && options.debugDir) {
    await writeJson(path.join(options.debugDir, 'request.json'), request.sanitized);
    await writeJson(path.join(options.debugDir, 'response.json'), {
      status: posted.status,
      headers: responseHeaders,
      bodyPreview: responseText.slice(0, 4000)
    });
  }

  if (posted.ok === false) {
    const error = new Error(`Image generation request failed with HTTP ${posted.status}: ${responseText}`);
    error.status = posted.status;
    throw error;
  }

  const parsed = parseResponseBody(responseText, posted.contentType || responseHeaders['content-type'] || '');
  const generation = extractImageGeneration(parsed);
  const savedPath = await saveBase64Image({
    resultBase64: generation.resultBase64,
    outputPath: options.output
  });

  const metadata = {
    savedPath,
    transport: auth.transport,
    authSource: auth.source,
    prompt: options.prompt,
    model: options.model || DEFAULT_MODEL,
    imageModel: options.imageModel || DEFAULT_IMAGE_MODEL,
    size: options.size || '1024x1024',
    quality: options.quality || 'medium',
    background: options.background || 'auto',
    format: options.format || 'png',
    moderation: options.moderation || 'low',
    action: options.action === 'auto' || !options.action ? (editImage ? 'edit' : 'generate') : options.action,
    inputs: {
      editImage: editImage ? { path: editImage.path, mime: editImage.mime, bytes: editImage.bytes } : null,
      referenceImages: referenceImages.map((item) => ({ path: item.path, mime: item.mime, bytes: item.bytes }))
    },
    revisedPrompt: generation.revisedPrompt,
    responseId: parsed.responseId,
    sessionId: request.sessionId,
    createdAt: new Date().toISOString()
  };
  await writeJson(metadataPath(options.output, options.metadata), metadata);

  if (options.events) {
    await writeJson(options.events, {
      responseId: parsed.responseId,
      itemCount: parsed.items.length,
      eventCount: parsed.events.length
    });
  }

  return {
    mode: 'live',
    savedPath,
    metadata,
    response: {
      status: posted.status,
      headers: responseHeaders
    }
  };
}

export { buildResponsesPayload, buildRequest, extractImageGeneration, parseResponseBody };
