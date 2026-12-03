export type {
  OpenApiOverlay,
  OverlayAction,
  OverlayGenerationResult,
} from '@icm-mapper/core';

export { validateRfc9535JsonPath, splitTerminalPropertyPath } from './jsonpath.js';
export { validateOverlay, assertValidOverlay } from './validator.js';
export { applyOverlay, type ApplyOverlayResult } from './applier.js';
export {
  generateOpenApiOverlay,
  type GenerateOpenApiOverlayInput,
} from './generator.js';
