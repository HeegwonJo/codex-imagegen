#!/usr/bin/env node
import readline from 'node:readline';

import { generateImage } from '../index.js';

const SERVER_NAME = 'codex-imagegen';
const SERVER_VERSION = '0.1.0';
const PROTOCOL_VERSION = '2025-06-18';

const IMAGE_TOOL = {
  name: 'generate_image',
  description: 'Generate or edit an image using OpenAI image generation. Supports image-to-image via editImage and multiple referenceImages.',
  inputSchema: {
    type: 'object',
    properties: {
      prompt: {
        type: 'string',
        description: 'Image prompt or edit instruction.'
      },
      output: {
        type: 'string',
        description: 'Output image path on the local machine running this MCP server.'
      },
      editImage: {
        type: 'string',
        description: 'Optional primary image path for image-to-image editing.'
      },
      referenceImages: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional reference image paths, up to 5.'
      },
      size: {
        type: 'string',
        description: 'Output size, for example 1024x1024, 1536x1024, or auto.'
      },
      quality: {
        type: 'string',
        enum: ['auto', 'low', 'medium', 'high']
      },
      background: {
        type: 'string',
        enum: ['auto', 'opaque', 'transparent']
      },
      format: {
        type: 'string',
        enum: ['png', 'jpeg', 'webp']
      },
      moderation: {
        type: 'string',
        enum: ['auto', 'low']
      },
      metadata: {
        type: 'string',
        description: 'Optional metadata JSON output path.'
      }
    },
    required: ['prompt', 'output'],
    additionalProperties: false
  }
};

function response(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function errorResponse(id, code, message, data) {
  return {
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data === undefined ? {} : { data })
    }
  };
}

function toolResult(value) {
  const text = JSON.stringify(value, null, 2);
  return {
    content: [{ type: 'text', text }],
    structuredContent: value
  };
}

async function callGenerateImage(args) {
  const result = await generateImage({
    prompt: args.prompt,
    output: args.output,
    editImage: args.editImage ?? null,
    referenceImages: args.referenceImages ?? [],
    size: args.size ?? '1024x1024',
    quality: args.quality ?? 'medium',
    background: args.background ?? 'auto',
    format: args.format ?? 'png',
    moderation: args.moderation ?? 'low',
    metadata: args.metadata ?? null,
    transport: 'openai-api'
  });

  return {
    savedPath: result.savedPath,
    metadataPath: args.metadata ?? `${args.output}.json`,
    responseId: result.metadata.responseId,
    revisedPrompt: result.metadata.revisedPrompt,
    transport: result.metadata.transport
  };
}

export async function handleMcpRequest(message) {
  if (message.method === 'initialize') {
    return response(message.id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {
        tools: {}
      },
      serverInfo: {
        name: SERVER_NAME,
        version: SERVER_VERSION
      }
    });
  }

  if (message.method === 'notifications/initialized') {
    return null;
  }

  if (message.method === 'tools/list') {
    return response(message.id, { tools: [IMAGE_TOOL] });
  }

  if (message.method === 'tools/call') {
    const { name, arguments: args = {} } = message.params ?? {};
    if (name !== IMAGE_TOOL.name) {
      return errorResponse(message.id, -32602, `Unknown tool: ${name}`);
    }
    try {
      const result = await callGenerateImage(args);
      return response(message.id, toolResult(result));
    } catch (error) {
      return response(message.id, {
        isError: true,
        content: [{ type: 'text', text: error?.stack || error?.message || String(error) }]
      });
    }
  }

  return errorResponse(message.id ?? null, -32601, `Method not found: ${message.method}`);
}

function writeMessage(message) {
  if (!message) {
    return;
  }
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

async function main() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity
  });

  for await (const line of rl) {
    if (!line.trim()) {
      continue;
    }
    let message;
    try {
      message = JSON.parse(line);
    } catch (error) {
      writeMessage(errorResponse(null, -32700, `Parse error: ${error.message}`));
      continue;
    }
    writeMessage(await handleMcpRequest(message));
  }
}

if (import.meta.url === new URL(process.argv[1], 'file:').href) {
  main().catch((error) => {
    process.stderr.write(`${error?.stack || error?.message || String(error)}\n`);
    process.exitCode = 1;
  });
}
