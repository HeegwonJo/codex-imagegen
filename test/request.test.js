import assert from 'node:assert/strict';
import test from 'node:test';

import { buildResponsesPayload, extractImageGeneration, parseResponseBody } from '../src/index.js';
import { parseArgs } from '../src/cli/cig.js';

test('parseArgs supports edit image and multiple references', () => {
  const args = parseArgs([
    'make it watercolor',
    '--edit-image',
    'base.png',
    '--reference-image',
    'style-a.png',
    '--image',
    'style-b.png',
    '--output',
    'out.png'
  ]);

  assert.equal(args.prompt, 'make it watercolor');
  assert.equal(args.editImage, 'base.png');
  assert.deepEqual(args.referenceImages, ['style-a.png', 'style-b.png']);
});

test('buildResponsesPayload resolves edit action when edit image exists', () => {
  const payload = buildResponsesPayload({
    prompt: 'turn into pencil sketch',
    editImage: { dataUrl: 'data:image/png;base64,abc' },
    referenceImages: [{ dataUrl: 'data:image/png;base64,def' }]
  });

  assert.equal(payload.tools[0].action, 'edit');
  assert.equal(payload.input[0].content[0].type, 'input_image');
  assert.equal(payload.input[0].content[1].type, 'input_image');
  assert.match(payload.input[0].content[2].text, /Edit the first image/);
});

test('parseResponseBody handles image_generation_call JSON', () => {
  const parsed = parseResponseBody(JSON.stringify({
    id: 'resp_1',
    output: [{ type: 'image_generation_call', id: 'call_1', result: 'ZmFrZQ==' }]
  }), 'application/json');
  const image = extractImageGeneration(parsed);

  assert.equal(parsed.responseId, 'resp_1');
  assert.equal(image.resultBase64, 'ZmFrZQ==');
});

test('parseResponseBody handles partial image SSE fallback', () => {
  const sse = [
    'event: response.image_generation_call.partial_image',
    'data: {"type":"response.image_generation_call.partial_image","item_id":"call_1","partial_image_b64":"ZmFrZQ=="}',
    '',
    'event: response.completed',
    'data: {"type":"response.completed","response":{"id":"resp_1"}}',
    ''
  ].join('\n');

  const parsed = parseResponseBody(sse, 'text/event-stream');
  const image = extractImageGeneration(parsed);
  assert.equal(parsed.responseId, 'resp_1');
  assert.equal(image.resultBase64, 'ZmFrZQ==');
});
