import path from 'node:path';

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

  const response = await fetchImpl(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body)
  });
  const responseText = await response.text();
  const responseHeaders = Object.fromEntries(response.headers.entries());

  if (options.debug && options.debugDir) {
    await writeJson(path.join(options.debugDir, 'request.json'), request.sanitized);
    await writeJson(path.join(options.debugDir, 'response.json'), {
      status: response.status,
      headers: responseHeaders,
      bodyPreview: responseText.slice(0, 4000)
    });
  }

  if (!response.ok) {
    const error = new Error(`Image generation request failed with HTTP ${response.status}: ${responseText}`);
    error.status = response.status;
    throw error;
  }

  const parsed = parseResponseBody(responseText, response.headers.get('content-type') || '');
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
      status: response.status,
      headers: responseHeaders
    }
  };
}

export { buildResponsesPayload, buildRequest, extractImageGeneration, parseResponseBody };
