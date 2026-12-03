import type { OpenApiOverlay, ValidationIssue } from '@icm-mapper/core';
import { JSONPath } from 'jsonpath-plus';
import { splitTerminalPropertyPath } from './jsonpath.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepClone<T>(value: T): T {
  return structuredClone(value);
}

function deepMerge(
  target: Record<string, unknown>,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  for (const [key, val] of Object.entries(patch)) {
    if (isPlainObject(val) && isPlainObject(target[key])) {
      deepMerge(target[key] as Record<string, unknown>, val);
    } else {
      target[key] = deepClone(val);
    }
  }
  return target;
}

interface JsonPathMatch {
  path: string;
  value: unknown;
  parent: unknown;
  parentProperty: string | number | null;
}

function queryAll(doc: unknown, jsonPath: string): JsonPathMatch[] {
  if (doc === null || doc === undefined) {
    return [];
  }
  const results = JSONPath({
    path: jsonPath,
    json: doc as object,
    resultType: 'all',
  }) as unknown;
  if (!Array.isArray(results)) {
    return [];
  }
  return results as JsonPathMatch[];
}

export interface ApplyOverlayResult {
  document: unknown;
  appliedActionCount: number;
  matchedTargets: number;
  warnings: ValidationIssue[];
}

/**
 * Sequentially applies an OpenAPI Overlay (copy, update, remove) to a cloned source document.
 */
export function applyOverlay(
  sourceDoc: unknown,
  overlay: OpenApiOverlay,
): ApplyOverlayResult {
  const doc = deepClone(sourceDoc);
  const warnings: ValidationIssue[] = [];
  let appliedActionCount = 0;
  let matchedTargets = 0;

  for (let i = 0; i < overlay.actions.length; i++) {
    const action = overlay.actions[i]!;

    // 1. Handle `copy` (OpenAPI Overlay 1.1.0)
    if (action.copy !== undefined) {
      const sourceMatches = queryAll(doc, action.copy);
      if (sourceMatches.length === 0) {
        warnings.push({
          severity: 'warning',
          code: 'OVERLAY_COPY_SOURCE_NO_MATCH',
          message: `Action ${i} copy expression "${action.copy}" matched 0 nodes.`,
          jsonPointer: `#/actions/${i}/copy`,
        });
        continue;
      }

      const copiedValue = deepClone(sourceMatches[0]!.value);
      const targetMatches = queryAll(doc, action.target);
      if (targetMatches.length > 0) {
        let updatedAny = false;
        for (const match of targetMatches) {
          if (
            match.parent !== null &&
            match.parentProperty !== null &&
            (isPlainObject(match.parent) || Array.isArray(match.parent))
          ) {
            (match.parent as Record<string | number, unknown>)[
              match.parentProperty
            ] = deepClone(copiedValue);
            updatedAny = true;
            matchedTargets++;
          }
        }
        if (updatedAny) {
          appliedActionCount++;
        }
        continue;
      }

      // Create new property on existing parent object when target is `parent['newKey']`
      const split = splitTerminalPropertyPath(action.target);
      if (split) {
        const parentMatches = queryAll(doc, split.parentPath);
        let createdAny = false;
        for (const parentMatch of parentMatches) {
          if (isPlainObject(parentMatch.value)) {
            parentMatch.value[split.key] = deepClone(copiedValue);
            createdAny = true;
            matchedTargets++;
          }
        }
        if (createdAny) {
          appliedActionCount++;
          continue;
        }
      }

      warnings.push({
        severity: 'warning',
        code: 'OVERLAY_TARGET_NO_MATCH',
        message: `Action ${i} target "${action.target}" matched 0 nodes for copy.`,
        jsonPointer: `#/actions/${i}/target`,
      });
      continue;
    }

    // 2. Handle `remove: true`
    if (action.remove === true) {
      const matches = queryAll(doc, action.target);
      if (matches.length === 0) {
        warnings.push({
          severity: 'warning',
          code: 'OVERLAY_TARGET_NO_MATCH',
          message: `Action ${i} remove target "${action.target}" matched 0 nodes.`,
          jsonPointer: `#/actions/${i}/target`,
        });
        continue;
      }

      // Sort array removals descending by index so splicing doesn't shift earlier indices
      const arrayMatches: Array<{ parent: unknown[]; index: number }> = [];
      let removedAny = false;
      for (const match of matches) {
        if (Array.isArray(match.parent) && typeof match.parentProperty === 'number') {
          arrayMatches.push({ parent: match.parent, index: match.parentProperty });
        } else if (
          isPlainObject(match.parent) &&
          match.parentProperty !== null
        ) {
          delete match.parent[String(match.parentProperty)];
          removedAny = true;
          matchedTargets++;
        }
      }
      arrayMatches
        .sort((a, b) => b.index - a.index)
        .forEach(({ parent, index }) => {
          parent.splice(index, 1);
          removedAny = true;
          matchedTargets++;
        });

      if (removedAny) {
        appliedActionCount++;
      }
      continue;
    }

    // 3. Handle `update`
    if (action.update !== undefined) {
      const matches = queryAll(doc, action.target);
      if (matches.length > 0) {
        let updatedAny = false;
        for (const match of matches) {
          if (isPlainObject(match.value) && isPlainObject(action.update)) {
            deepMerge(match.value, action.update);
            updatedAny = true;
            matchedTargets++;
          } else if (
            isPlainObject(match.parent) &&
            match.parentProperty !== null
          ) {
            match.parent[String(match.parentProperty)] = deepClone(action.update);
            updatedAny = true;
            matchedTargets++;
          }
        }
        if (updatedAny) {
          appliedActionCount++;
        }
        continue;
      }

      // Allow inserting a new terminal property if parent exists
      const split = splitTerminalPropertyPath(action.target);
      if (split) {
        const parentMatches = queryAll(doc, split.parentPath);
        let createdAny = false;
        for (const parentMatch of parentMatches) {
          if (isPlainObject(parentMatch.value)) {
            parentMatch.value[split.key] = deepClone(action.update);
            createdAny = true;
            matchedTargets++;
          }
        }
        if (createdAny) {
          appliedActionCount++;
          continue;
        }
      }

      warnings.push({
        severity: 'warning',
        code: 'OVERLAY_TARGET_NO_MATCH',
        message: `Action ${i} update target "${action.target}" matched 0 nodes.`,
        jsonPointer: `#/actions/${i}/target`,
      });
    }
  }

  return {
    document: doc,
    appliedActionCount,
    matchedTargets,
    warnings,
  };
}
