export function extractImageGeneration(parsed) {
  const items = parsed?.items || parsed?.output || [];
  for (const item of items) {
    if (item?.type !== 'image_generation_call') {
      continue;
    }
    if (typeof item.result === 'string' && item.result) {
      return {
        callId: item.id,
        revisedPrompt: item.revised_prompt ?? null,
        resultBase64: item.result,
        item
      };
    }
    if (Array.isArray(item.result)) {
      const found = item.result.find((chunk) => typeof chunk?.b64_json === 'string');
      if (found) {
        return {
          callId: item.id,
          revisedPrompt: item.revised_prompt ?? null,
          resultBase64: found.b64_json,
          item
        };
      }
    }
    if (typeof item.image === 'string' && item.image) {
      return {
        callId: item.id,
        revisedPrompt: item.revised_prompt ?? null,
        resultBase64: item.image,
        item
      };
    }
  }

  const error = new Error('The response completed without an image_generation_call result.');
  error.code = 'MISSING_IMAGE_GENERATION_OUTPUT';
  throw error;
}
