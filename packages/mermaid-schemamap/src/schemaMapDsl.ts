import type {
  FieldMapping,
  MappingConfidence,
  MappingIR,
  MappingOrigin,
  SchemaIR,
  SchemaNode,
  UnmappedEntry,
} from '@icm-mapper/core';
import type {
  ParsedSchemaEdge,
  ParsedSchemaField,
  ParsedSchemaMap,
  ParsedUnmappedField,
} from './types.js';

function escapeQuoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function unescapeQuoted(value: string): string {
  return value.replace(/\\"/g, '"').replace(/\\\\/g, '\\');
}

function formatPathToken(path: string): string {
  const cleaned = path.trim() || '$';
  if (/[\s":,|[\]{}]/.test(cleaned)) {
    return `"${escapeQuoted(cleaned)}"`;
  }
  return cleaned;
}

function escapePipeLabel(label: string): string {
  return label.replace(/\|/g, '/').replace(/\r?\n/g, ' ').trim();
}

/**
 * Collect SchemaIR nodes in deterministic DFS order for rendering and DSL serialization.
 */
export function collectSchemaFields(schema: SchemaIR): SchemaNode[] {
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

  for (const rootChildId of schema.rootChildren) {
    visit(rootChildId);
  }

  // Fallback for synthetic or partial IRs where nodes are not linked via rootChildren
  for (const node of Object.values(schema.nodes)) {
    if (node.id !== schema.rootNodeId && !visited.has(node.id)) {
      visit(node.id);
    }
  }

  return result;
}

function resolveNodePath(schema: SchemaIR, nodeId: string): string {
  const node = schema.nodes[nodeId];
  if (!node) {
    return nodeId;
  }
  return node.jsonPath || node.jsonPointer || node.name || node.id;
}

function formatTransformLabel(mapping: FieldMapping): string {
  const { transform, cardinality } = mapping;
  if (transform.kind === 'constant') {
    const val = transform.defaultValue !== undefined ? JSON.stringify(transform.defaultValue) : 'null';
    return val;
  }
  if (transform.expression && transform.expression.trim().length > 0) {
    return transform.expression.trim();
  }
  if (transform.kind === 'enum_map' && transform.enumMap) {
    const count = Object.keys(transform.enumMap).length;
    return `enum(${count})`;
  }
  if (transform.defaultValue !== undefined) {
    return `default=${JSON.stringify(transform.defaultValue)}`;
  }
  return cardinality;
}

/**
 * Serialize Source SchemaIR, Target SchemaIR, and MappingIR into the human-readable `schemaMap` DSL.
 */
export function serializeSchemaMapDsl(
  source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
): string {
  const lines: string[] = [];
  lines.push('schemaMap');
  if (mapping.runId) {
    lines.push(`  title "${escapeQuoted(`${source.title} -> ${target.title} (${mapping.runId} r${mapping.revision})`)}"`);
  }

  const sourceNodes = collectSchemaFields(source);
  lines.push(`  source "${escapeQuoted(source.title || source.id)}" {`);
  for (const node of sourceNodes) {
    const typeLabel = node.format ? `${node.type}<${node.format}>` : node.type || 'any';
    const reqSuffix = node.required ? '*' : '';
    lines.push(`    ${formatPathToken(node.jsonPath || node.name)} : ${typeLabel}${reqSuffix}`);
  }
  lines.push('  }');

  const targetNodes = collectSchemaFields(target);
  lines.push(`  target "${escapeQuoted(target.title || target.id)}" {`);
  for (const node of targetNodes) {
    const typeLabel = node.format ? `${node.type}<${node.format}>` : node.type || 'any';
    const reqSuffix = node.required ? '*' : '';
    lines.push(`    ${formatPathToken(node.jsonPath || node.name)} : ${typeLabel}${reqSuffix}`);
  }
  lines.push('  }');

  for (const m of mapping.mappings) {
    if (m.status === 'rejected') {
      lines.push(`  %% rejected ${m.id}`);
      continue;
    }
    const tgtPaths = m.targetNodeIds.map((id) => formatPathToken(resolveNodePath(target, id)));
    if (tgtPaths.length === 0) {
      continue;
    }
    const isConst = m.cardinality === 'const' || m.sourceNodeIds.length === 0;
    const srcPart = isConst
      ? `const(${escapeQuoted(JSON.stringify(m.transform.defaultValue ?? null))})`
      : m.sourceNodeIds.map((id) => formatPathToken(resolveNodePath(source, id))).join(', ');
    const tgtPart = tgtPaths.join(', ');
    const label = escapePipeLabel(formatTransformLabel(m));
    lines.push(
      `  ${srcPart} -->|${m.transform.kind}: ${label}| ${tgtPart} [${m.confidence}, ${m.origin}]`,
    );
  }

  const formatUnmapped = (side: 'source' | 'target', schema: SchemaIR, entry: UnmappedEntry): string => {
    const node = schema.nodes[entry.nodeId];
    const path = node?.jsonPath || pointerToFallbackPath(entry.jsonPointer) || entry.nodeId;
    const req = entry.required ? '*' : '';
    const reason = entry.reason ? ` "${escapeQuoted(entry.reason)}"` : '';
    return `  unmapped ${side} ${formatPathToken(path)}${req}${reason}`;
  };

  for (const entry of mapping.unmappedSource) {
    lines.push(formatUnmapped('source', source, entry));
  }
  for (const entry of mapping.unmappedTarget) {
    lines.push(formatUnmapped('target', target, entry));
  }

  return lines.join('\n');
}

function pointerToFallbackPath(pointer: string): string {
  if (!pointer || pointer === '/') {
    return '$';
  }
  const segments = pointer
    .replace(/^#\//, '')
    .replace(/^\//, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => seg.replace(/~1/g, '/').replace(/~0/g, '~'));
  if (segments.length === 0) {
    return '$';
  }
  return `$.${segments.join('.')}`;
}

function parseQuotedOrToken(raw: string): { value: string; rest: string } {
  const trimmed = raw.trimStart();
  if (trimmed.startsWith('"')) {
    let i = 1;
    let out = '';
    while (i < trimmed.length) {
      const ch = trimmed[i];
      if (ch === '\\' && i + 1 < trimmed.length) {
        out += trimmed[i + 1];
        i += 2;
        continue;
      }
      if (ch === '"') {
        return { value: out, rest: trimmed.slice(i + 1).trimStart() };
      }
      out += ch;
      i += 1;
    }
    throw new Error(`Unterminated quoted string in schemaMap DSL: ${raw}`);
  }
  const spaceIdx = trimmed.search(/\s/);
  if (spaceIdx === -1) {
    return { value: trimmed, rest: '' };
  }
  return { value: trimmed.slice(0, spaceIdx), rest: trimmed.slice(spaceIdx).trimStart() };
}

function parsePathList(raw: string): string[] {
  const items: string[] = [];
  let remaining = raw.trim();
  while (remaining.length > 0) {
    if (remaining.startsWith('"')) {
      const parsed = parseQuotedOrToken(remaining);
      items.push(parsed.value);
      remaining = parsed.rest.replace(/^,\s*/, '');
    } else {
      const commaIdx = remaining.indexOf(',');
      if (commaIdx === -1) {
        items.push(remaining.trim());
        break;
      }
      items.push(remaining.slice(0, commaIdx).trim());
      remaining = remaining.slice(commaIdx + 1).trim();
    }
  }
  return items.filter(Boolean);
}

const VALID_CONFIDENCES = new Set<MappingConfidence>(['high', 'medium', 'low']);
const VALID_ORIGINS = new Set<MappingOrigin>(['llm', 'manual']);

/**
 * Parse a `schemaMap` DSL string into a structured AST.
 * Throws a descriptive Error if the DSL is syntactically invalid.
 */
export function parseSchemaMapDsl(dsl: string): ParsedSchemaMap {
  const rawLines = dsl.split(/\r?\n/);
  let started = false;
  let activeBlock: 'source' | 'target' | null = null;
  let title: string | undefined;
  let sourceTitle = 'Source';
  let targetTitle = 'Target';
  const sourceFields: ParsedSchemaField[] = [];
  const targetFields: ParsedSchemaField[] = [];
  const edges: ParsedSchemaEdge[] = [];
  const unmappedSource: ParsedUnmappedField[] = [];
  const unmappedTarget: ParsedUnmappedField[] = [];

  for (let idx = 0; idx < rawLines.length; idx += 1) {
    const lineNo = idx + 1;
    const line = rawLines[idx].trim();
    if (!line || line.startsWith('%%')) {
      continue;
    }

    if (!started) {
      if (line === 'schemaMap' || line.startsWith('schemaMap ')) {
        started = true;
        const remainder = line.slice('schemaMap'.length).trim();
        if (remainder.startsWith('"')) {
          title = parseQuotedOrToken(remainder).value;
        } else if (remainder.length > 0) {
          title = remainder;
        }
        continue;
      }
      throw new Error(`Line ${lineNo}: Expected "schemaMap" header, got "${line}"`);
    }

    if (activeBlock !== null) {
      if (line === '}' || line === 'end') {
        activeBlock = null;
        continue;
      }
      const colonIdx = line.lastIndexOf(':');
      if (colonIdx === -1) {
        throw new Error(`Line ${lineNo}: Expected "<path> : <type>" inside ${activeBlock} block, got "${line}"`);
      }
      const rawPath = line.slice(0, colonIdx).trim();
      const rawTypePart = line.slice(colonIdx + 1).trim();
      if (!rawPath || !rawTypePart) {
        throw new Error(`Line ${lineNo}: Invalid field declaration "${line}"`);
      }
      const path = rawPath.startsWith('"') ? parseQuotedOrToken(rawPath).value : rawPath;
      const required = rawTypePart.endsWith('*');
      const type = (required ? rawTypePart.slice(0, -1) : rawTypePart).trim() || 'any';
      const field: ParsedSchemaField = { path, type, required };
      if (activeBlock === 'source') {
        sourceFields.push(field);
      } else {
        targetFields.push(field);
      }
      continue;
    }

    if (line.startsWith('title ')) {
      title = parseQuotedOrToken(line.slice('title '.length)).value;
      continue;
    }

    const blockMatch = line.match(/^(source|target)\s+(.+?)\s*\{$/);
    if (blockMatch) {
      const side = blockMatch[1] as 'source' | 'target';
      const blockTitle = parseQuotedOrToken(blockMatch[2]).value;
      if (side === 'source') {
        sourceTitle = blockTitle;
      } else {
        targetTitle = blockTitle;
      }
      activeBlock = side;
      continue;
    }

    if (line.startsWith('unmapped ')) {
      const rest = line.slice('unmapped '.length).trim();
      const sideMatch = rest.match(/^(source|target)\s+(.+)$/);
      if (!sideMatch) {
        throw new Error(`Line ${lineNo}: Invalid unmapped statement "${line}"`);
      }
      const side = sideMatch[1] as 'source' | 'target';
      const parsedToken = parseQuotedOrToken(sideMatch[2]);
      let path = parsedToken.value;
      let required = false;
      if (!sideMatch[2].trimStart().startsWith('"') && path.endsWith('*')) {
        required = true;
        path = path.slice(0, -1);
      }
      let remainder = parsedToken.rest;
      if (remainder.startsWith('*')) {
        required = true;
        remainder = remainder.slice(1).trimStart();
      }
      let reason: string | undefined;
      if (remainder.startsWith('"')) {
        reason = unescapeQuoted(parseQuotedOrToken(remainder).value);
      }
      const entry: ParsedUnmappedField = { path, required, reason };
      if (side === 'source') {
        unmappedSource.push(entry);
      } else {
        unmappedTarget.push(entry);
      }
      continue;
    }

    const edgeMatch = line.match(/^(.+?)\s*-->\|([^|]*)\|\s*(.+?)(?:\s+\[([^\]]+)\])?$/);
    if (edgeMatch) {
      const rawSrc = edgeMatch[1].trim();
      const rawPipe = edgeMatch[2].trim();
      const rawTgt = edgeMatch[3].trim();
      const rawMeta = edgeMatch[4]?.trim();

      let isConstant = false;
      let constantLabel: string | undefined;
      let sourcePaths: string[] = [];
      const constMatch = rawSrc.match(/^const\((.*)\)$/);
      if (constMatch) {
        isConstant = true;
        constantLabel = unescapeQuoted(constMatch[1].trim());
      } else {
        sourcePaths = parsePathList(rawSrc);
      }

      const targetPaths = parsePathList(rawTgt);
      if (targetPaths.length === 0) {
        throw new Error(`Line ${lineNo}: Edge missing target path "${line}"`);
      }

      const pipeColon = rawPipe.indexOf(':');
      const kind = pipeColon === -1 ? rawPipe || 'direct' : rawPipe.slice(0, pipeColon).trim();
      const label = pipeColon === -1 ? '' : rawPipe.slice(pipeColon + 1).trim();

      let confidence: MappingConfidence = 'medium';
      let origin: MappingOrigin = 'llm';
      if (rawMeta) {
        const parts = rawMeta.split(',').map((p) => p.trim()).filter(Boolean);
        for (const p of parts) {
          if (VALID_CONFIDENCES.has(p as MappingConfidence)) {
            confidence = p as MappingConfidence;
          } else if (VALID_ORIGINS.has(p as MappingOrigin)) {
            origin = p as MappingOrigin;
          }
        }
      }

      edges.push({
        sourcePaths,
        targetPaths,
        kind,
        label,
        confidence,
        origin,
        isConstant,
        constantLabel,
      });
      continue;
    }

    throw new Error(`Line ${lineNo}: Unrecognized schemaMap statement "${line}"`);
  }

  if (!started) {
    throw new Error('Empty schemaMap DSL: missing "schemaMap" header');
  }
  if (activeBlock !== null) {
    throw new Error(`Unclosed "${activeBlock}" block in schemaMap DSL`);
  }

  return {
    title,
    sourceTitle,
    targetTitle,
    sourceFields,
    targetFields,
    edges,
    unmappedSource,
    unmappedTarget,
  };
}
