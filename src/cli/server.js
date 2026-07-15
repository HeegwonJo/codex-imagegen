#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { generateImage } from '../index.js';

const DEFAULT_BODY_LIMIT = 25 * 1024 * 1024;

function sendJson(response, status, value) {
  const body = Buffer.from(JSON.stringify(value));
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store'
  });
  response.end(body);
}

async function readJson(request, limit) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    total += chunk.length;
    if (total > limit) {
      const error = new Error(`Request body exceeds ${limit} bytes.`);
      error.status = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    const error = new Error('Request body must be valid JSON.');
    error.status = 400;
    throw error;
  }
}

function authorized(request, token) {
  if (!token) return true;
  const supplied = request.headers.authorization || '';
  const expected = `Bearer ${token}`;
  const a = Buffer.from(supplied);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function apiImage(input) {
  if (input == null || typeof input === 'string') return input;
  return {
    base64: input.base64,
    dataUrl: input.dataUrl,
    mimeType: input.mimeType || input.mime
  };
}

export function createHttpHandler({
  generator = generateImage,
  token = process.env.CIG_SERVER_TOKEN || '',
  outputDir = process.env.CIG_OUTPUT_DIR || path.join(os.homedir(), '.codex-imagegen', 'output'),
  bodyLimit = Number(process.env.CIG_BODY_LIMIT || DEFAULT_BODY_LIMIT)
} = {}) {
  let busy = false;

  return async function handler(request, response) {
    if (request.method === 'GET' && request.url === '/health') {
      sendJson(response, 200, { ok: true, busy });
      return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/images') {
      sendJson(response, 404, { error: 'Not found.' });
      return;
    }
    if (!authorized(request, token)) {
      sendJson(response, 401, { error: 'Unauthorized.' });
      return;
    }
    if (busy) {
      sendJson(response, 429, { error: 'An image generation request is already running.' });
      return;
    }

    busy = true;
    try {
      const body = await readJson(request, bodyLimit);
      if (!body.prompt || typeof body.prompt !== 'string') {
        const error = new Error('prompt is required.');
        error.status = 400;
        throw error;
      }
      await fs.mkdir(outputDir, { recursive: true });
      const format = body.format || 'png';
      const outputPath = path.join(outputDir, `${Date.now()}-${crypto.randomUUID()}.${format}`);
      const result = await generator({
        prompt: body.prompt,
        output: outputPath,
        editImage: apiImage(body.image || body.editImage),
        referenceImages: (body.referenceImages || []).map(apiImage),
        size: body.size || '1024x1024',
        quality: body.quality || 'medium',
        background: body.background || 'auto',
        format,
        moderation: body.moderation || 'low',
        action: body.action || 'auto',
        transport: body.transport || 'codex-oauth',
        model: body.model,
        imageModel: body.imageModel,
        originator: 'codex_cli_rs'
      });
      const image = await fs.readFile(result.savedPath);
      sendJson(response, 200, {
        image: { mimeType: `image/${format === 'jpg' ? 'jpeg' : format}`, base64: image.toString('base64') },
        savedPath: result.savedPath,
        responseId: result.metadata.responseId,
        revisedPrompt: result.metadata.revisedPrompt,
        transport: result.metadata.transport
      });
    } catch (error) {
      sendJson(response, error.status || 500, { error: error.message });
    } finally {
      busy = false;
    }
  };
}

export function startServer({
  host = process.env.CIG_HOST || '127.0.0.1',
  port = Number(process.env.CIG_PORT || 8789),
  token = process.env.CIG_SERVER_TOKEN || ''
} = {}) {
  const loopback = host === '127.0.0.1' || host === '::1' || host === 'localhost';
  if (!loopback && process.env.CIG_ALLOW_REMOTE !== '1') {
    throw new Error('Non-loopback binding requires CIG_ALLOW_REMOTE=1.');
  }
  if (!loopback && !token) {
    throw new Error('Non-loopback binding requires CIG_SERVER_TOKEN.');
  }
  const server = http.createServer(createHttpHandler({ token }));
  server.listen(port, host, () => {
    process.stderr.write(`codex-imagegen sidecar listening on http://${host}:${port}\n`);
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    startServer();
  } catch (error) {
    process.stderr.write(`${error?.stack || error?.message || String(error)}\n`);
    process.exitCode = 1;
  }
}
