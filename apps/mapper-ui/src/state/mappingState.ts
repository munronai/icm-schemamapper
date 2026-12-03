import type {
  FieldMapping,
  MappingCardinality,
  MappingIR,
  SchemaIR,
  SchemaNode,
  TransformSpec,
  UnmappedEntry,
} from '@icm-mapper/core';

export interface CoverageStats {
  activeCount: number;
  mappedTargetCount: number;
  totalTargetCount: number;
  coveragePct: number;
  unmappedRequiredTargets: UnmappedEntry[];
  highCount: number;
  mediumCount: number;
  lowCount: number;
  manualCount: number;
}

/**
 * Return all non-root SchemaNodes in deterministic DFS order.
 */
export function getOrderedNodes(schema: SchemaIR): SchemaNode[] {
  const result: SchemaNode[] = [];
  const visited = new Set<string>();

  const visit = (nodeId: string): void => {
    if (visited.has(nodeId)) {
      return;
    }
    const node = schema.nodes[nodeId];
    if (!node) {
      return;
    }
    visited.add(nodeId);
    if (nodeId !== schema.rootNodeId) {
      result.push(node);
    }
    for (const childId of node.children) {
      visit(childId);
    }
    if (node.itemsNodeId) {
      visit(node.itemsNodeId);
    }
  };

  for (const id of schema.rootChildren) {
    visit(id);
  }
  for (const node of Object.values(schema.nodes)) {
    if (node.id !== schema.rootNodeId && !visited.has(node.id)) {
      visit(node.id);
    }
  }
  return result;
}

/**
 * Return leaf/mappable nodes of a SchemaIR (used for coverage denominator).
 */
export function getLeafNodes(schema: SchemaIR): SchemaNode[] {
  return getOrderedNodes(schema).filter((n) => n.children.length === 0 && !n.itemsNodeId);
}

/**
 * Compute visible node IDs for a search query, preserving ancestor paths so expanded trees stay coherent.
 */
export function getMatchingNodeIds(schema: SchemaIR, query: string): Set<string> | null {
  const q = query.trim().toLowerCase();
  if (!q) {
    return null;
  }
  const visible = new Set<string>();
  for (const node of Object.values(schema.nodes)) {
    if (node.id === schema.rootNodeId) {
      continue;
    }
    const matches =
      node.name.toLowerCase().includes(q) ||
      node.jsonPath.toLowerCase().includes(q) ||
      node.type.toLowerCase().includes(q) ||
      (node.description ?? '').toLowerCase().includes(q);
    if (matches) {
      let cur: SchemaNode | undefined = node;
      while (cur && cur.id !== schema.rootNodeId) {
        visible.add(cur.id);
        cur = cur.parentId ? schema.nodes[cur.parentId] : undefined;
      }
    }
  }
  return visible;
}

/**
 * Recompute unmappedSource and unmappedTarget arrays based on active (non-rejected) mappings.
 */
export function recomputeUnmapped(
  source: SchemaIR,
  target: SchemaIR,
  mappings: FieldMapping[],
  previous?: MappingIR,
): { unmappedSource: UnmappedEntry[]; unmappedTarget: UnmappedEntry[] } {
  const active = mappings.filter((m) => m.status !== 'rejected');
  const mappedSrc = new Set(active.flatMap((m) => m.sourceNodeIds));
  const mappedTgt = new Set(active.flatMap((m) => m.targetNodeIds));

  const prevSrcReasons = new Map(previous?.unmappedSource.map((u) => [u.nodeId, u.reason]) ?? []);
  const prevTgtReasons = new Map(previous?.unmappedTarget.map((u) => [u.nodeId, u.reason]) ?? []);

  const srcLeaves = getLeafNodes(source);
  const tgtLeaves = getLeafNodes(target);

  const unmappedSource: UnmappedEntry[] = srcLeaves
    .filter((n) => !mappedSrc.has(n.id))
    .map((n) => ({
      nodeId: n.id,
      jsonPointer: n.jsonPointer,
      required: n.required,
      ...(prevSrcReasons.get(n.id) ? { reason: prevSrcReasons.get(n.id) } : {}),
    }));

  const unmappedTarget: UnmappedEntry[] = tgtLeaves
    .filter((n) => !mappedTgt.has(n.id))
    .map((n) => ({
      nodeId: n.id,
      jsonPointer: n.jsonPointer,
      required: n.required,
      ...(prevTgtReasons.get(n.id) ? { reason: prevTgtReasons.get(n.id) } : {}),
    }));

  return { unmappedSource, unmappedTarget };
}

export function inferCardinality(sourceCount: number, targetCount: number): MappingCardinality {
  if (sourceCount === 0) {
    return 'const';
  }
  if (sourceCount > 1 && targetCount === 1) {
    return 'N:1';
  }
  if (sourceCount === 1 && targetCount > 1) {
    return '1:N';
  }
  return '1:1';
}

export function addManualMapping(
  source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
  params: {
    sourceNodeIds: string[];
    targetNodeIds: string[];
    transform?: TransformSpec;
    rationale?: string;
  },
): { nextMapping: MappingIR; createdEdge: FieldMapping } {
  const cardinality = inferCardinality(params.sourceNodeIds.length, params.targetNodeIds.length);
  const defaultTransform: TransformSpec =
    params.transform ??
    (cardinality === 'const'
      ? { kind: 'constant', defaultValue: '' }
      : cardinality === 'N:1'
        ? { kind: 'concat', expression: 'concat(...)' }
        : cardinality === '1:N'
          ? { kind: 'split', expression: 'split(...)' }
          : { kind: 'direct' });

  const existingIds = new Set(mapping.mappings.map((m) => m.id));
  let idx = mapping.mappings.length + 1;
  while (existingIds.has(`map-manual-${idx}`)) {
    idx += 1;
  }

  const createdEdge: FieldMapping = {
    id: `map-manual-${idx}`,
    sourceNodeIds: [...params.sourceNodeIds],
    targetNodeIds: [...params.targetNodeIds],
    cardinality,
    transform: defaultTransform,
    confidence: 'high',
    origin: 'manual',
    status: 'accepted',
    ...(params.rationale ? { rationale: params.rationale } : {}),
  };

  const nextMappings = [...mapping.mappings, createdEdge];
  const unmapped = recomputeUnmapped(source, target, nextMappings, mapping);

  return {
    createdEdge,
    nextMapping: {
      ...mapping,
      mappings: nextMappings,
      ...unmapped,
    },
  };
}

export function updateMappingEdge(
  source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
  edgeId: string,
  patch: Partial<Pick<FieldMapping, 'transform' | 'confidence' | 'status' | 'rationale' | 'cardinality'>>,
): MappingIR {
  const nextMappings = mapping.mappings.map((m) => {
    if (m.id !== edgeId) {
      return m;
    }
    return {
      ...m,
      ...patch,
      origin: 'manual' as const,
      status: patch.status ?? (m.status === 'proposed' ? 'modified' : m.status),
    };
  });

  const unmapped = recomputeUnmapped(source, target, nextMappings, mapping);
  return {
    ...mapping,
    mappings: nextMappings,
    ...unmapped,
  };
}

export function removeOrRejectMappingEdge(
  source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
  edgeId: string,
  mode: 'reject' | 'delete',
): MappingIR {
  const nextMappings =
    mode === 'delete'
      ? mapping.mappings.filter((m) => m.id !== edgeId)
      : mapping.mappings.map((m) =>
          m.id === edgeId
            ? { ...m, status: 'rejected' as const, origin: 'manual' as const }
            : m,
        );

  const unmapped = recomputeUnmapped(source, target, nextMappings, mapping);
  return {
    ...mapping,
    mappings: nextMappings,
    ...unmapped,
  };
}

function describeEdge(source: SchemaIR, target: SchemaIR, edge: FieldMapping): string {
  const src =
    edge.sourceNodeIds.length === 0
      ? `const(${JSON.stringify(edge.transform.defaultValue ?? null)})`
      : edge.sourceNodeIds.map((id) => source.nodes[id]?.jsonPath ?? id).join(', ');
  const tgt = edge.targetNodeIds.map((id) => target.nodes[id]?.jsonPath ?? id).join(', ');
  return `${src} -> ${tgt}`;
}

/**
 * Summarize manual differences between the initially loaded MappingIR and current MappingIR.
 */
export function computeManualDiffSummary(
  source: SchemaIR,
  target: SchemaIR,
  initial: MappingIR,
  current: MappingIR,
): string[] {
  const diffs: string[] = [];
  const initById = new Map(initial.mappings.map((m) => [m.id, m]));
  const currById = new Map(current.mappings.map((m) => [m.id, m]));

  for (const curr of current.mappings) {
    const prev = initById.get(curr.id);
    if (!prev) {
      diffs.push(`Added ${curr.cardinality} mapping: ${describeEdge(source, target, curr)} (${curr.transform.kind})`);
      continue;
    }
    const changes: string[] = [];
    if (JSON.stringify(prev.transform) !== JSON.stringify(curr.transform)) {
      changes.push(`transform ${prev.transform.kind} -> ${curr.transform.kind}`);
    }
    if (prev.status !== curr.status) {
      changes.push(`status ${prev.status} -> ${curr.status}`);
    }
    if (prev.confidence !== curr.confidence) {
      changes.push(`confidence ${prev.confidence} -> ${curr.confidence}`);
    }
    if ((prev.rationale ?? '') !== (curr.rationale ?? '')) {
      changes.push('updated rationale');
    }
    if (changes.length > 0) {
      diffs.push(`Modified ${describeEdge(source, target, curr)}: ${changes.join(', ')}`);
    }
  }

  for (const prev of initial.mappings) {
    if (!currById.has(prev.id)) {
      diffs.push(`Deleted mapping: ${describeEdge(source, target, prev)}`);
    }
  }

  return diffs;
}

export function computeCoverageStats(
  _source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
): CoverageStats {
  const active = mapping.mappings.filter((m) => m.status !== 'rejected');
  const mappedTargetIds = new Set(active.flatMap((m) => m.targetNodeIds));
  const targetLeaves = getLeafNodes(target);
  const totalTargetCount = Math.max(targetLeaves.length, mappedTargetIds.size + mapping.unmappedTarget.length);
  const coveragePct =
    totalTargetCount > 0 ? Math.min(100, Math.round((mappedTargetIds.size / totalTargetCount) * 100)) : 0;

  return {
    activeCount: active.length,
    mappedTargetCount: mappedTargetIds.size,
    totalTargetCount,
    coveragePct,
    unmappedRequiredTargets: mapping.unmappedTarget.filter((u) => u.required),
    highCount: active.filter((m) => m.confidence === 'high').length,
    mediumCount: active.filter((m) => m.confidence === 'medium').length,
    lowCount: active.filter((m) => m.confidence === 'low').length,
    manualCount: active.filter((m) => m.origin === 'manual').length,
  };
}
