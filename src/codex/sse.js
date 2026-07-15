function parseEventBlock(block) {
  let event = 'message';
  const dataLines = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) {
      continue;
    }
    if (line.startsWith('event:')) {
      event = line.slice(6).trim();
    } else if (line.startsWith('data:')) {
      dataLines.push(line.slice(5).trimStart());
    }
  }
  const dataText = dataLines.join('\n');
  let data = null;
  if (dataText) {
    data = JSON.parse(dataText);
  }
  return { event, data };
}

export function parseSseText(text) {
  const events = text
    .replace(/\r\n/g, '\n')
    .split(/\n\n+/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map(parseEventBlock);

  const items = [];
  let responseId = null;
  for (const event of events) {
    const type = event.data?.type;
    if (type === 'response.created') {
      responseId = event.data?.response?.id ?? responseId;
    }
    if (type === 'response.output_item.done' && event.data?.item) {
      items.push(event.data.item);
    }
    if (type === 'response.image_generation_call.partial_image' && event.data?.partial_image_b64) {
      items.push({
        type: 'image_generation_call',
        id: event.data.item_id,
        revised_prompt: event.data.revised_prompt ?? null,
        result: event.data.partial_image_b64
      });
    }
    if (type === 'response.completed') {
      responseId = event.data?.response?.id ?? responseId;
    }
  }
  return { events, items, responseId };
}

export function parseResponseBody(text, contentType = '') {
  const trimmed = text.trimStart();
  if (contentType.includes('text/event-stream') || trimmed.startsWith('event:') || trimmed.startsWith('data:')) {
    return parseSseText(text);
  }
  const payload = JSON.parse(text);
  return {
    events: [],
    items: Array.isArray(payload.output) ? payload.output : [],
    responseId: payload.id ?? null
  };
}
