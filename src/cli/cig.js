#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { generateImage } from '../index.js';
import {
  DEFAULT_IMAGE_MODEL,
  DEFAULT_MODEL,
  SUPPORTED_ACTIONS,
  SUPPORTED_BACKGROUNDS,
  SUPPORTED_IMAGE_FORMATS,
  SUPPORTED_IMAGE_SIZES,
  SUPPORTED_MODERATIONS,
  SUPPORTED_QUALITIES,
  SUPPORTED_TRANSPORTS
} from '../constants.js';

function readOption(argv, index, name) {
  const value = argv[index + 1];
  if (!value || value.startsWith('--')) {
    throw new Error(`${name} requires a value.`);
  }
  return value;
}

export function parseArgs(argv) {
  const args = {
    prompt: null,
    output: null,
    metadata: null,
    events: null,
    transport: 'auto',
    model: DEFAULT_MODEL,
    imageModel: DEFAULT_IMAGE_MODEL,
    size: '1024x1024',
    quality: 'medium',
    background: 'auto',
    format: 'png',
    moderation: 'low',
    action: 'auto',
    editImage: null,
    referenceImages: [],
    apiKeyEnv: 'OPENAI_API_KEY',
    dryRun: false,
    debug: false,
    debugDir: null,
    originator: 'codex_cli_rs',
    codexHome: undefined,
    authFile: undefined,
    installationIdFile: undefined,
    baseUrl: undefined,
    help: false,
    version: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    switch (token) {
      case '-h':
      case '--help':
        args.help = true;
        break;
      case '-v':
      case '--version':
        args.version = true;
        break;
      case '-o':
      case '--output':
        args.output = readOption(argv, index, token);
        index += 1;
        break;
      case '--prompt':
        args.prompt = readOption(argv, index, token);
        index += 1;
        break;
      case '--metadata':
        args.metadata = readOption(argv, index, token);
        index += 1;
        break;
      case '--events':
        args.events = readOption(argv, index, token);
        index += 1;
        break;
      case '--transport':
        args.transport = readOption(argv, index, token);
        index += 1;
        break;
      case '--model':
        args.model = readOption(argv, index, token);
        index += 1;
        break;
      case '--image-model':
        args.imageModel = readOption(argv, index, token);
        index += 1;
        break;
      case '--size':
        args.size = readOption(argv, index, token);
        index += 1;
        break;
      case '--quality':
        args.quality = readOption(argv, index, token);
        index += 1;
        break;
      case '--background':
        args.background = readOption(argv, index, token);
        index += 1;
        break;
      case '--format':
        args.format = readOption(argv, index, token);
        index += 1;
        break;
      case '--moderation':
        args.moderation = readOption(argv, index, token);
        index += 1;
        break;
      case '--action':
        args.action = readOption(argv, index, token);
        index += 1;
        break;
      case '--edit-image':
        args.editImage = readOption(argv, index, token);
        index += 1;
        break;
      case '--reference-image':
      case '--image':
        args.referenceImages.push(readOption(argv, index, token));
        index += 1;
        break;
      case '--api-key-env':
        args.apiKeyEnv = readOption(argv, index, token);
        index += 1;
        break;
      case '--dry-run':
        args.dryRun = true;
        break;
      case '--debug':
        args.debug = true;
        break;
      case '--debug-dir':
        args.debugDir = readOption(argv, index, token);
        index += 1;
        break;
      case '--originator':
        args.originator = readOption(argv, index, token);
        index += 1;
        break;
      case '--codex-home':
        args.codexHome = readOption(argv, index, token);
        index += 1;
        break;
      case '--auth-file':
        args.authFile = readOption(argv, index, token);
        index += 1;
        break;
      case '--installation-id-file':
        args.installationIdFile = readOption(argv, index, token);
        index += 1;
        break;
      case '--base-url':
        args.baseUrl = readOption(argv, index, token);
        index += 1;
        break;
      default:
        if (!token.startsWith('-') && !args.prompt) {
          args.prompt = token;
        } else {
          throw new Error(`Unknown argument: ${token}`);
        }
    }
  }
  return args;
}

function assertChoice(name, value, supported) {
  if (!supported.has(value)) {
    throw new Error(`Unsupported ${name}: ${value}. Supported: ${Array.from(supported).join(', ')}`);
  }
}

function validateArgs(args) {
  assertChoice('--transport', args.transport, SUPPORTED_TRANSPORTS);
  assertChoice('--size', args.size, SUPPORTED_IMAGE_SIZES);
  assertChoice('--quality', args.quality, SUPPORTED_QUALITIES);
  assertChoice('--background', args.background, SUPPORTED_BACKGROUNDS);
  assertChoice('--format', args.format, SUPPORTED_IMAGE_FORMATS);
  assertChoice('--moderation', args.moderation, SUPPORTED_MODERATIONS);
  assertChoice('--action', args.action, SUPPORTED_ACTIONS);
  if (!args.prompt && !args.help && !args.version) {
    throw new Error('Prompt is required.');
  }
  if (!args.output && !args.dryRun && !args.help && !args.version) {
    throw new Error('--output is required unless --dry-run is used.');
  }
}

async function readVersion() {
  const packagePath = path.resolve(fileURLToPath(import.meta.url), '..', '..', '..', 'package.json');
  return JSON.parse(await fs.readFile(packagePath, 'utf8')).version;
}

function printHelp() {
  console.log(`Usage:
  cig "prompt" --output ./out.png
  cig "edit instruction" --edit-image ./input.png --output ./edited.png
  cig "make a poster using these visual references" --reference-image ./a.png --reference-image ./b.png -o ./poster.png

Options:
  --prompt <text>                 Prompt text instead of positional prompt
  -o, --output <path>             Output image path
  --edit-image <path>             Primary image-to-image edit target
  --reference-image <path>        Reference image path, repeatable up to 5
  --image <path>                  Alias for --reference-image
  --action <value>                auto | generate | edit
  --transport <value>             auto | openai-api | codex-oauth
  --model <name>                  Responses model, default ${DEFAULT_MODEL}
  --image-model <name>            Image tool model, default ${DEFAULT_IMAGE_MODEL}
  --size <value>                  auto, 1024x1024, 1536x1024, 1024x1536, 2048x2048, 2048x1152, 3840x2160, 2160x3840
  --quality <value>               auto | low | medium | high
  --background <value>            auto | opaque | transparent
  --format <value>                png | jpeg | webp
  --moderation <value>            auto | low
  --metadata <path>               Metadata JSON path, defaults to output path + .json
  --events <path>                 Parsed response summary JSON path
  --api-key-env <name>            Env var for OpenAI API key, default OPENAI_API_KEY
  --codex-home <path>             Override ~/.codex
  --auth-file <path>              Override Codex auth.json
  --installation-id-file <path>   Override Codex installation_id
  --base-url <url>                Override selected transport base URL
  --debug                         Write sanitized request/response artifacts when paired with --debug-dir
  --debug-dir <path>              Debug artifact directory
  --dry-run                       Print sanitized request without calling the backend
  -v, --version                   Print version
  -h, --help                      Show help`);
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.version) {
    console.log(await readVersion());
    return;
  }
  if (args.help) {
    printHelp();
    return;
  }
  validateArgs(args);

  const result = await generateImage(args);
  if (result.mode === 'dry-run') {
    console.log(JSON.stringify(result, null, 2));
    return;
  }
  console.log(JSON.stringify({
    savedPath: result.savedPath,
    transport: result.metadata.transport,
    responseId: result.metadata.responseId,
    revisedPrompt: result.metadata.revisedPrompt
  }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error?.stack || error?.message || String(error));
    process.exitCode = 1;
  });
}
