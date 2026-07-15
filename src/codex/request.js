import crypto from 'node:crypto';

import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MODEL,
  SUPPORTED_ACTIONS,
  SUPPORTED_BACKGROUNDS,
  SUPPORTED_IMAGE_FORMATS,
  SUPPORTED_IMAGE_SIZES,
  SUPPORTED_MODERATIONS,
  SUPPORTED_QUALITIES
} from '../constants.js';

const REDACTED_IMAGE_DATA = '[REDACTED_IMAGE_DATA]';

export function sanitizeHeaders(headers) {
  const clone = { ...headers };
  if (clone.Authorization) {
    clone.Authorization = 'Bearer [REDACTED]';
  }
  if (clone['ChatGPT-Account-ID']) {
    clone['ChatGPT-Account-ID'] = '[REDACTED_ACCOUNT_ID]';
  }
  if (clone.session_id) {
    clone.session_id = '[REDACTED_SESSION_ID]';
  }
  return clone;
}

export function sanitizeRequestBody(body) {
  const clone = JSON.parse(JSON.stringify(body));
  if (clone.client_metadata?.['x-codex-installation-id']) {
    clone.client_metadata['x-codex-installation-id'] = '[REDACTED_INSTALLATION_ID]';
  }
  for (const item of clone.input || []) {
    for (const block of item.content || []) {
      if (block.type === 'input_image') {
        block.image_url = REDACTED_IMAGE_DATA;
      }
    }
  }
  return clone;
}

export function validateImageOptions(options) {
  const checks = [
    ['size', options.size, SUPPORTED_IMAGE_SIZES],
    ['format', options.format, SUPPORTED_IMAGE_FORMATS],
    ['quality', options.quality, SUPPORTED_QUALITIES],
    ['background', options.background, SUPPORTED_BACKGROUNDS],
    ['moderation', options.moderation, SUPPORTED_MODERATIONS],
    ['action', options.action, SUPPORTED_ACTIONS]
  ];
  for (const [name, value, supported] of checks) {
    if (value && !supported.has(value)) {
      throw new Error(`Unsupported --${name}: ${value}. Supported: ${Array.from(supported).join(', ')}`);
    }
  }
}

export function buildUserContent({ prompt, editImage, referenceImages = [], action = 'auto' }) {
  const content = [];
  if (editImage) {
    content.push({ type: 'input_image', image_url: editImage.dataUrl });
  }
  for (const reference of referenceImages) {
    content.push({ type: 'input_image', image_url: reference.dataUrl });
  }

  const isEdit = action === 'edit' || (action === 'auto' && editImage);
  const text = isEdit
    ? `Edit the first image according to this instruction while preserving the core subject unless requested otherwise: ${prompt}`
    : prompt;
  content.push({ type: 'input_text', text });
  return content;
}

export function buildResponsesPayload({
  prompt,
  model = DEFAULT_MODEL,
  imageModel = DEFAULT_IMAGE_MODEL,
  size = '1024x1024',
  quality = 'medium',
  background = 'auto',
  format = 'png',
  moderation = 'low',
  action = 'auto',
  editImage = null,
  referenceImages = []
}) {
  validateImageOptions({ size, quality, background, format, moderation, action });
  if (!prompt || !prompt.trim()) {
    throw new Error('Prompt is required.');
  }
  if (action === 'edit' && !editImage) {
    throw new Error('--action edit requires --edit-image.');
  }
  if (action === 'generate' && editImage) {
    throw new Error('--action generate cannot be combined with --edit-image.');
  }

  const resolvedAction = action === 'auto' ? (editImage ? 'edit' : 'generate') : action;
  return {
    model,
    input: [
      {
        type: 'message',
        role: 'user',
        content: buildUserContent({ prompt, editImage, referenceImages, action })
      }
    ],
    tools: [
      {
        type: 'image_generation',
        model: imageModel,
        size,
        quality,
        background,
        moderation,
        output_format: format,
        action: resolvedAction
      }
    ],
    tool_choice: 'auto',
    parallel_tool_calls: false,
    reasoning: null,
    store: false,
    stream: true
  };
}

export function buildRequest({ baseUrl, transport, token, accountId, installationId, originator, payload }) {
  const sessionId = crypto.randomUUID();
  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Accept: transport === 'codex-oauth' ? 'text/event-stream' : 'application/json'
  };
  if (transport === 'codex-oauth') {
    headers.originator = originator;
    headers.session_id = sessionId;
    headers['User-Agent'] = 'codex-imagegen-local/0.1';
    if (accountId) {
      headers['ChatGPT-Account-ID'] = accountId;
    }
  }

  const body = transport === 'codex-oauth'
    ? {
        ...payload,
        tools: payload.tools.map((tool) => ({
          type: tool.type,
          output_format: tool.output_format,
          size: tool.size,
          action: tool.action
        })),
        include: ['reasoning.encrypted_content']
      }
    : { ...payload };
  if (transport === 'codex-oauth' && installationId) {
    body.client_metadata = { 'x-codex-installation-id': installationId };
  }

  const url = new URL('responses', baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).toString();
  return {
    url,
    sessionId,
    headers,
    body,
    sanitized: {
      url,
      headers: sanitizeHeaders(headers),
      body: sanitizeRequestBody(body)
    }
  };
}
