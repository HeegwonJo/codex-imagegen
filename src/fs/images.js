import fs from 'node:fs/promises';
import path from 'node:path';

import { EXT_TO_MIME } from '../constants.js';

export async function imagePathToDataUrl(imagePath) {
  const resolved = path.resolve(imagePath);
  let stats;
  try {
    stats = await fs.stat(resolved);
  } catch {
    throw new Error(`Input image not found: ${imagePath}`);
  }
  if (!stats.isFile()) {
    throw new Error(`Input image is not a file: ${imagePath}`);
  }

  const ext = path.extname(resolved).toLowerCase().replace(/^\./, '');
  const mime = EXT_TO_MIME[ext];
  if (!mime) {
    throw new Error(`Unsupported image extension ".${ext}". Supported: ${Object.keys(EXT_TO_MIME).join(', ')}`);
  }

  const buffer = await fs.readFile(resolved);
  return {
    path: resolved,
    mime,
    dataUrl: `data:${mime};base64,${buffer.toString('base64')}`,
    bytes: buffer.length
  };
}

export async function normalizeImageInput(input) {
  if (typeof input === 'string') {
    return imagePathToDataUrl(input);
  }
  if (!input || typeof input !== 'object') {
    throw new Error('Image input must be a file path or a base64 image object.');
  }
  if (typeof input.dataUrl === 'string' && /^data:image\/[a-z0-9.+-]+;base64,/i.test(input.dataUrl)) {
    const [prefix, data] = input.dataUrl.split(',', 2);
    const mime = prefix.slice(5, prefix.indexOf(';'));
    return { path: null, mime, dataUrl: input.dataUrl, bytes: Buffer.byteLength(data, 'base64') };
  }
  if (typeof input.base64 === 'string' && typeof input.mimeType === 'string') {
    if (!/^image\/[a-z0-9.+-]+$/i.test(input.mimeType)) {
      throw new Error(`Invalid image MIME type: ${input.mimeType}`);
    }
    return {
      path: null,
      mime: input.mimeType,
      dataUrl: `data:${input.mimeType};base64,${input.base64}`,
      bytes: Buffer.byteLength(input.base64, 'base64')
    };
  }
  throw new Error('Base64 image objects require { base64, mimeType } or { dataUrl }.');
}

export async function saveBase64Image({ resultBase64, outputPath }) {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(resultBase64)) {
    throw new Error('Image payload is not standard base64.');
  }
  const resolved = path.resolve(outputPath);
  const buffer = Buffer.from(resultBase64, 'base64');
  if (buffer.length === 0) {
    throw new Error('Decoded image payload is empty.');
  }
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, buffer);
  return resolved;
}

export async function writeJson(filePath, value) {
  const resolved = path.resolve(filePath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, `${JSON.stringify(value, null, 2)}\n`);
  return resolved;
}
