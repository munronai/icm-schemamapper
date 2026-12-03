import {
  jsonPointerToJsonPath,
  resolveJsonPointer,
  unescapeJsonPointerToken,
  type MappingIR,
  type OpenApiOverlay,
  type OverlayAction,
  type OverlayGenerationResult,
  type SchemaIR,
  type SchemaMappingFieldExtension,
  type SchemaMappingRootExtension,
  type SchemaNode,
  type ValidationIssue,
} from '@icm-mapper/core';
import { stringify as stringifyYaml } from 'yaml';
import { applyOverlay } from './applier.js';
import { escapeSingleQuotedKey, splitTerminalPropertyPath } from './jsonpath.js';

export interface GenerateOpenApiOverlayInput {
  sourceRaw?: unknown;
  source: SchemaIR;
  target: SchemaIR;
  mapping: MappingIR;
  overlayVersion?: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Resolves a logical SchemaNode's jsonPointer against sourceRaw, following $ref indirections
 * so generated JSONPath targets actually exist in sourceRaw.
 */
function resolvePhysicalJsonPath(
  sourceRaw: unknown,
  node: SchemaNode,
): string {
  if (!sourceRaw || !node.jsonPointer || node.jsonPointer === '#') {
    return node.jsonPath;
  }

  // Fast path: if direct pointer exists in sourceRaw, node.jsonPath is already physical
  if (resolveJsonPointer(sourceRaw, node.jsonPointer) !== undefined) {
    return node.jsonPath;
  }

  // Walk segments following $ref pointers if encountered
  const stripped = node.jsonPointer.startsWith('#')
    ? node.jsonPointer.slice(1)
    : node.jsonPointer;
  if (!stripped.startsWith('/')) {
    return node.jsonPath;
  }

  const segments = stripped.slice(1).split('/').map(unescapeJsonPointerToken);
  let current: unknown = sourceRaw;
  let currentPointer = '#';

  for (const seg of segments) {
    if (isPlainObject(current) && typeof current.$ref === 'string') {
      const refPointer = current.$ref;
      const refTarget = resolveJsonPointer(sourceRaw, refPointer);
      if (refTarget !== undefined) {
        current = refTarget;
        currentPointer = refPointer;
      }
    }
    if (isPlainObject(current) && Object.prototype.hasOwnProperty.call(current, seg)) {
      current = current[seg];
      const escaped = seg.replace(/~/g, '~0').replace(/\//g, '~1');
      currentPointer = `${currentPointer}/${escaped}`;
    } else {
      return node.jsonPath;
    }
  }

  return jsonPointerToJsonPath(currentPointer);
}

function buildFieldExtension(
  mapping: MappingIR['mappings'][number],
  source: SchemaIR,
  target: SchemaIR,
): SchemaMappingFieldExtension {
  const sourceNodes = mapping.sourceNodeIds
    .map((id) => source.nodes[id])
    .filter((n): n is SchemaNode => Boolean(n));
  const targetNodes = mapping.targetNodeIds
    .map((id) => target.nodes[id])
    .filter((n): n is SchemaNode => Boolean(n));

  return {
    mappingId: mapping.id,
    sourcePointers: sourceNodes.map((n) => n.jsonPointer),
    sourcePaths: sourceNodes.map((n) => n.jsonPath),
    targetPointers: targetNodes.map((n) => n.jsonPointer),
    targetPaths: targetNodes.map((n) => n.jsonPath),
    cardinality: mapping.cardinality,
    transform: mapping.transform,
    confidence: mapping.confidence,
    origin: mapping.origin,
    status: mapping.status,
    ...(mapping.rationale ? { rationale: mapping.rationale } : {}),
  };
}

/**
 * Generates an OpenAPI Overlay 1.1.0 specification with RFC 9535 JSONPath actions
 * and `x-schema-mapping` transform metadata, verified via applyOverlay round-trip.
 */
export function generateOpenApiOverlay(
  input: GenerateOpenApiOverlayInput,
): OverlayGenerationResult {
  const { source, target, mapping } = input;
  const overlayVersion = input.overlayVersion ?? '1.1.0';
  const sourceDoc = input.sourceRaw ?? source.rawDocument;
  const warnings: ValidationIssue[] = [];

  const activeMappings = mapping.mappings.filter((m) => m.status !== 'rejected');
  const fieldExtensions = activeMappings.map((m) =>
    buildFieldExtension(m, source, target),
  );

  const rootExtension: SchemaMappingRootExtension = {
    version: '1.0',
    runId: mapping.runId,
    revision: mapping.revision,
    sourceId: source.id,
    sourceTitle: source.title,
    sourceRef: source.sourceRef,
    targetId: target.id,
    targetTitle: target.title,
    targetRef: target.sourceRef,
    mappingsCount: activeMappings.length,
    unmappedSourceCount: mapping.unmappedSource.length,
    unmappedTargetCount: mapping.unmappedTarget.length,
    mappings: fieldExtensions,
  };

  const rootSchemaPath =
    source.sourceKind !== 'json-schema' && source.componentPath
      ? jsonPointerToJsonPath(source.componentPath)
      : '$';

  const copyActions: OverlayAction[] = [];
  const updateActions: OverlayAction[] = [];
  const removeActions: OverlayAction[] = [];

  // Root schema metadata update
  updateActions.push({
    target: rootSchemaPath,
    description: `Attach schema mapping metadata (${source.title} -> ${target.title})`,
    update: {
      'x-schema-mapping': rootExtension,
    },
  });

  // Track target property names kept in the transformed document so we don't remove them
  const keptTargetPropertyNamesByParent = new Set<string>();
  const activeSourceNodeIds = new Set<string>();
  for (const m of activeMappings) {
    m.sourceNodeIds.forEach((id) => activeSourceNodeIds.add(id));
  }

  for (let idx = 0; idx < activeMappings.length; idx++) {
    const m = activeMappings[idx]!;
    const ext = fieldExtensions[idx]!;
    const srcNodes = m.sourceNodeIds
      .map((id) => source.nodes[id])
      .filter((n): n is SchemaNode => Boolean(n));
    const tgtNodes = m.targetNodeIds
      .map((id) => target.nodes[id])
      .filter((n): n is SchemaNode => Boolean(n));

    if (tgtNodes.length === 0) {
      warnings.push({
        severity: 'warning',
        code: 'MISSING_TARGET_NODE',
        message: `Mapping "${m.id}" references no valid target nodes in Target SchemaIR.`,
      });
      continue;
    }

    // Constant mapping (no source node)
    if (m.cardinality === 'const' || m.transform.kind === 'constant' || srcNodes.length === 0) {
      for (const tgtNode of tgtNodes) {
        const parentNode = tgtNode.parentId ? target.nodes[tgtNode.parentId] : undefined;
        const rootPropsPath =
          rootSchemaPath === '$'
            ? '$.properties'
            : `${rootSchemaPath}.properties`;
        const targetPropsContainer =
          parentNode && parentNode.id === target.rootNodeId
            ? rootPropsPath
            : rootPropsPath;

        const targetPropPath = `${targetPropsContainer}['${escapeSingleQuotedKey(tgtNode.name)}']`;
        keptTargetPropertyNamesByParent.add(targetPropPath);
        updateActions.push({
          target: targetPropPath,
          description: `Set constant field "${tgtNode.name}" (${m.id})`,
          update: {
            type: tgtNode.type,
            ...(tgtNode.format ? { format: tgtNode.format } : {}),
            ...(m.transform.defaultValue !== undefined
              ? { default: m.transform.defaultValue }
              : {}),
            ...(tgtNode.description ? { description: tgtNode.description } : {}),
            'x-schema-mapping': ext,
          },
        });
      }
      continue;
    }

    // Mappings with source nodes
    const primarySrc = srcNodes[0]!;
    const primarySrcPath = resolvePhysicalJsonPath(sourceDoc, primarySrc);
    const srcSplit = splitTerminalPropertyPath(primarySrcPath);

    for (const tgtNode of tgtNodes) {
      if (srcNodes.length === 1 && tgtNodes.length === 1 && primarySrc.name === tgtNode.name) {
        // Same field name: in-place update with x-schema-mapping
        keptTargetPropertyNamesByParent.add(primarySrcPath);
        updateActions.push({
          target: primarySrcPath,
          description: `Annotate mapped field "${primarySrc.name}" -> "${tgtNode.name}" (${m.transform.kind})`,
          update: {
            ...(tgtNode.type !== primarySrc.type ? { type: tgtNode.type } : {}),
            ...(tgtNode.format ? { format: tgtNode.format } : {}),
            ...(tgtNode.description ? { description: tgtNode.description } : {}),
            'x-schema-mapping': ext,
          },
        });
      } else if (srcSplit) {
        // Different field name or 1:N / N:1 projection: copy source schema node to target key + annotate
        const newTargetPath = `${srcSplit.parentPath}['${escapeSingleQuotedKey(tgtNode.name)}']`;
        keptTargetPropertyNamesByParent.add(newTargetPath);

        if (newTargetPath !== primarySrcPath) {
          copyActions.push({
            target: newTargetPath,
            copy: primarySrcPath,
            description: `Copy "${primarySrc.name}" to "${tgtNode.name}" for mapping ${m.id}`,
          });
        }
        updateActions.push({
          target: newTargetPath,
          description: `Apply ${m.transform.kind} mapping metadata for "${tgtNode.name}" (${m.id})`,
          update: {
            ...(tgtNode.type !== primarySrc.type ? { type: tgtNode.type } : {}),
            ...(tgtNode.format ? { format: tgtNode.format } : {}),
            ...(tgtNode.description ? { description: tgtNode.description } : {}),
            'x-schema-mapping': ext,
          },
        });

        // Remove old renamed source properties if not kept by another target
        for (const srcNode of srcNodes) {
          const srcPath = resolvePhysicalJsonPath(sourceDoc, srcNode);
          if (
            srcPath !== newTargetPath &&
            !keptTargetPropertyNamesByParent.has(srcPath)
          ) {
            removeActions.push({
              target: srcPath,
              remove: true,
              description: `Remove renamed source property "${srcNode.name}" after mapping ${m.id}`,
            });
          }
        }
      } else {
        // Non-property path (e.g. array items) -> annotate in place
        keptTargetPropertyNamesByParent.add(primarySrcPath);
        updateActions.push({
          target: primarySrcPath,
          description: `Annotate mapped node "${primarySrc.name}" -> "${tgtNode.name}" (${m.id})`,
          update: {
            'x-schema-mapping': ext,
          },
        });
      }
    }
  }

  // Also emit remove actions for explicitly unmapped source properties (avoiding duplicates)
  const seenRemoveTargets = new Set<string>();
  const dedupedRemoveActions: OverlayAction[] = [];

  for (const act of removeActions) {
    if (
      !keptTargetPropertyNamesByParent.has(act.target) &&
      !seenRemoveTargets.has(act.target)
    ) {
      seenRemoveTargets.add(act.target);
      dedupedRemoveActions.push(act);
    }
  }

  for (const unmapped of mapping.unmappedSource) {
    const srcNode = source.nodes[unmapped.nodeId];
    if (!srcNode || activeSourceNodeIds.has(srcNode.id)) {
      continue;
    }
    const srcPath = resolvePhysicalJsonPath(sourceDoc, srcNode);
    if (
      srcPath !== '$' &&
      srcPath !== rootSchemaPath &&
      !keptTargetPropertyNamesByParent.has(srcPath) &&
      !seenRemoveTargets.has(srcPath)
    ) {
      seenRemoveTargets.add(srcPath);
      dedupedRemoveActions.push({
        target: srcPath,
        remove: true,
        description: `Remove unmapped source field "${srcNode.name}"`,
      });
    }
  }

  const actions: OverlayAction[] = [
    ...copyActions,
    ...updateActions,
    ...dedupedRemoveActions,
  ];

  const overlay: OpenApiOverlay = {
    overlay: overlayVersion,
    info: {
      title: `${source.title} to ${target.title} Mapping Overlay`,
      version: `1.0.${mapping.revision}`,
      description: `Generated by @icm-mapper/overlay-generator for run ${mapping.runId} (revision ${mapping.revision}).`,
    },
    ...(source.sourceRef ? { extends: source.sourceRef } : {}),
    actions,
    'x-schema-mapping': rootExtension,
  };

  let appliedActionCount = 0;
  let verifiedTargetMatches: number | undefined;
  let appliedDocument: unknown;

  if (sourceDoc !== undefined) {
    const applied = applyOverlay(sourceDoc, overlay);
    appliedActionCount = applied.appliedActionCount;
    verifiedTargetMatches = applied.matchedTargets;
    appliedDocument = applied.document;
    warnings.push(...applied.warnings);
  }

  return {
    overlay,
    yaml: stringifyYaml(overlay),
    json: `${JSON.stringify(overlay, null, 2)}\n`,
    warnings,
    appliedActionCount,
    verifiedTargetMatches,
    appliedDocument,
  };
}
