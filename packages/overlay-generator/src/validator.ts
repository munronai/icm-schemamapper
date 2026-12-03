import type {
  OpenApiOverlay,
  OverlayAction,
  ValidationIssue,
  ValidationReport,
} from '@icm-mapper/core';
import { validateRfc9535JsonPath } from './jsonpath.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates an OpenAPI Overlay document against required fields, action structure, and RFC 9535 JSONPath syntax.
 */
export function validateOverlay(overlay: unknown): ValidationReport {
  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  if (!isPlainObject(overlay)) {
    return {
      valid: false,
      detectedKind: 'openapi-overlay',
      errors: [
        {
          severity: 'error',
          code: 'INVALID_OVERLAY',
          message: 'Overlay root must be an object.',
          jsonPointer: '#',
        },
      ],
      warnings,
    };
  }

  if (typeof overlay.overlay !== 'string' || overlay.overlay.trim().length === 0) {
    errors.push({
      severity: 'error',
      code: 'MISSING_OVERLAY_VERSION',
      message: 'Overlay requires a non-empty "overlay" version string (e.g. "1.1.0").',
      jsonPointer: '#/overlay',
    });
  } else if (!/^1\.(0|1)\.\d+$/.test(overlay.overlay)) {
    warnings.push({
      severity: 'warning',
      code: 'UNEXPECTED_OVERLAY_VERSION',
      message: `Overlay version "${overlay.overlay}" is outside standard 1.0.x / 1.1.x.`,
      jsonPointer: '#/overlay',
    });
  }

  if (!isPlainObject(overlay.info)) {
    errors.push({
      severity: 'error',
      code: 'MISSING_OVERLAY_INFO',
      message: 'Overlay requires an "info" object with "title" and "version".',
      jsonPointer: '#/info',
    });
  } else {
    if (typeof overlay.info.title !== 'string' || overlay.info.title.length === 0) {
      errors.push({
        severity: 'error',
        code: 'MISSING_INFO_TITLE',
        message: 'Overlay info.title must be a non-empty string.',
        jsonPointer: '#/info/title',
      });
    }
    if (
      typeof overlay.info.version !== 'string' ||
      overlay.info.version.length === 0
    ) {
      errors.push({
        severity: 'error',
        code: 'MISSING_INFO_VERSION',
        message: 'Overlay info.version must be a non-empty string.',
        jsonPointer: '#/info/version',
      });
    }
  }

  if (overlay.extends !== undefined && typeof overlay.extends !== 'string') {
    errors.push({
      severity: 'error',
      code: 'INVALID_EXTENDS',
      message: 'Overlay "extends" must be a string URI or path when provided.',
      jsonPointer: '#/extends',
    });
  }

  if (!Array.isArray(overlay.actions)) {
    errors.push({
      severity: 'error',
      code: 'MISSING_ACTIONS',
      message: 'Overlay requires an "actions" array.',
      jsonPointer: '#/actions',
    });
  } else {
    if (overlay.actions.length === 0) {
      warnings.push({
        severity: 'warning',
        code: 'EMPTY_ACTIONS',
        message: 'Overlay "actions" array is empty.',
        jsonPointer: '#/actions',
      });
    }

    overlay.actions.forEach((rawAction, idx) => {
      const pointer = `#/actions/${idx}`;
      if (!isPlainObject(rawAction)) {
        errors.push({
          severity: 'error',
          code: 'INVALID_ACTION',
          message: `Action at ${pointer} must be an object.`,
          jsonPointer: pointer,
        });
        return;
      }

      const action = rawAction as Partial<OverlayAction>;
      if (typeof action.target !== 'string' || action.target.length === 0) {
        errors.push({
          severity: 'error',
          code: 'MISSING_ACTION_TARGET',
          message: `Action at ${pointer} requires a non-empty "target" JSONPath string.`,
          jsonPointer: `${pointer}/target`,
        });
      } else {
        const pathCheck = validateRfc9535JsonPath(action.target);
        if (!pathCheck.valid) {
          errors.push({
            severity: 'error',
            code: 'INVALID_JSONPATH',
            message: `Invalid target JSONPath at ${pointer}/target: ${pathCheck.reason}`,
            jsonPointer: `${pointer}/target`,
          });
        }
      }

      const hasUpdate = action.update !== undefined;
      const hasRemove = action.remove !== undefined;
      const hasCopy = action.copy !== undefined;

      if (!hasUpdate && !hasRemove && !hasCopy) {
        errors.push({
          severity: 'error',
          code: 'EMPTY_ACTION_OPERATION',
          message: `Action at ${pointer} must specify one of "update", "remove", or "copy".`,
          jsonPointer: pointer,
        });
      }

      if (hasRemove && typeof action.remove !== 'boolean') {
        errors.push({
          severity: 'error',
          code: 'INVALID_REMOVE_FLAG',
          message: `Action "remove" at ${pointer}/remove must be a boolean.`,
          jsonPointer: `${pointer}/remove`,
        });
      }

      if (action.remove === true && (hasUpdate || hasCopy)) {
        errors.push({
          severity: 'error',
          code: 'CONFLICTING_OVERLAY_ACTION',
          message: `Action at ${pointer} cannot combine "remove: true" with "update" or "copy".`,
          jsonPointer: pointer,
        });
      }

      if (hasUpdate && !isPlainObject(action.update)) {
        errors.push({
          severity: 'error',
          code: 'INVALID_UPDATE_PAYLOAD',
          message: `Action "update" at ${pointer}/update must be an object.`,
          jsonPointer: `${pointer}/update`,
        });
      }

      if (hasCopy) {
        if (typeof action.copy !== 'string' || action.copy.length === 0) {
          errors.push({
            severity: 'error',
            code: 'INVALID_COPY_SOURCE',
            message: `Action "copy" at ${pointer}/copy must be a non-empty JSONPath string.`,
            jsonPointer: `${pointer}/copy`,
          });
        } else {
          const copyCheck = validateRfc9535JsonPath(action.copy);
          if (!copyCheck.valid) {
            errors.push({
              severity: 'error',
              code: 'INVALID_COPY_JSONPATH',
              message: `Invalid copy JSONPath at ${pointer}/copy: ${copyCheck.reason}`,
              jsonPointer: `${pointer}/copy`,
            });
          }
        }
      }
    });
  }

  return {
    valid: errors.length === 0,
    detectedKind: 'openapi-overlay',
    errors,
    warnings,
  };
}

export function assertValidOverlay(overlay: unknown): asserts overlay is OpenApiOverlay {
  const report = validateOverlay(overlay);
  if (!report.valid) {
    throw new Error(
      `Invalid OpenAPI Overlay: ${report.errors.map((e) => e.message).join('; ')}`,
    );
  }
}
