export const OPENAI_API_BASE = 'https://api.openai.com/v1';
export const CODEX_OAUTH_BASE = 'https://chatgpt.com/backend-api/codex';
export const DEFAULT_MODEL = 'gpt-5.4';
export const DEFAULT_IMAGE_MODEL = 'gpt-image-1';
export const MAX_REFERENCE_IMAGES = 5;

export const SUPPORTED_IMAGE_SIZES = new Set([
  'auto',
  '1024x1024',
  '1536x1024',
  '1024x1536',
  '2048x2048',
  '2048x1152',
  '3840x2160',
  '2160x3840'
]);

export const SUPPORTED_IMAGE_FORMATS = new Set(['png', 'jpeg', 'webp']);
export const SUPPORTED_QUALITIES = new Set(['auto', 'low', 'medium', 'high']);
export const SUPPORTED_BACKGROUNDS = new Set(['auto', 'opaque', 'transparent']);
export const SUPPORTED_MODERATIONS = new Set(['auto', 'low']);
export const SUPPORTED_ACTIONS = new Set(['auto', 'generate', 'edit']);
export const SUPPORTED_TRANSPORTS = new Set(['auto', 'openai-api', 'codex-oauth']);

export const EXT_TO_MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp'
};
