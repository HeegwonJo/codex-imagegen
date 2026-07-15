import path from 'node:path';
import { spawnSync } from 'node:child_process';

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
import { imagePathToDataUrl, saveBase64Image, writeJson } from './fs/images.js';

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
  const editImage = options.editImage ? await imagePathToDataUrl(options.editImage) : null;
  const referenceImages = [];
  for (const imagePath of referencePaths) {
    referenceImages.push(await imagePathToDataUrl(imagePath));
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
  const completed = spawnSync('curl', args, {
    input: JSON.stringify(request.body),
    encoding: 'utf8',
    maxBuffer: 128 * 1024 * 1024
  });
  if (completed.error) {
    throw completed.error;
  }
  if (completed.status !== 0) {
    throw new Error(`curl failed: ${completed.stderr || completed.stdout}`);
  }
  const markerIndex = completed.stdout.lastIndexOf(statusMarker);
  if (markerIndex === -1) {
    throw new Error('curl response did not include an HTTP status marker.');
  }
  const responseBody = completed.stdout.slice(0, markerIndex);
  const status = Number(completed.stdout.slice(markerIndex + statusMarker.length).trim());
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: { 'content-type': 'text/event-stream' },
    contentType: 'text/event-stream',
    text: responseBody
  };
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
    originator: options.originator || 'codex-cli',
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
    ? postJsonWithCurl(request)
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
