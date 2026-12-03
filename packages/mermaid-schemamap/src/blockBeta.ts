import type { FieldMapping, MappingIR, SchemaIR } from '@icm-mapper/core';

function sanitizeBlockLabel(text: string): string {
  return text
    .replace(/"/g, "'")
    .replace(/[\r\n]+/g, ' ')
    .replace(/[<>]/g, '')
    .trim();
}

function resolvePath(schema: SchemaIR, nodeId: string): string {
  const node = schema.nodes[nodeId];
  return node?.jsonPath || node?.name || nodeId;
}

function formatTransformBadge(mapping: FieldMapping): string {
  const { transform, confidence } = mapping;
  if (transform.kind === 'constant') {
    const val = transform.defaultValue !== undefined ? JSON.stringify(transform.defaultValue) : 'null';
    return `const: ${val} (${confidence})`;
  }
  if (transform.expression) {
    return `${transform.kind}: ${transform.expression} (${confidence})`;
  }
  return `${transform.kind} (${confidence})`;
}

/**
 * Serialize Source SchemaIR, Target SchemaIR, and MappingIR into a valid Mermaid v11
 * `block-beta` 3-column grid fallback diagram.
 */
export function serializeBlockBetaDsl(
  source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
): string {
  const lines: string[] = [];
  lines.push('block-beta');
  lines.push('  columns 3');
  lines.push(
    `  src_hdr["Source: ${sanitizeBlockLabel(source.title || source.id)}"] space tgt_hdr["Target: ${sanitizeBlockLabel(target.title || target.id)}"]`,
  );

  const activeMappings = mapping.mappings.filter(
    (m) => m.status !== 'rejected' && m.targetNodeIds.length > 0,
  );
  const links: string[] = [];
  const styleLines: string[] = [
    '  style src_hdr fill:#0f172a,stroke:#38bdf8,color:#f8fafc',
    '  style tgt_hdr fill:#0f172a,stroke:#a78bfa,color:#f8fafc',
  ];

  activeMappings.forEach((m, idx) => {
    const srcId = `src_${idx}`;
    const xfmId = `xfm_${idx}`;
    const tgtId = `tgt_${idx}`;

    const isConst = m.cardinality === 'const' || m.sourceNodeIds.length === 0;
    const srcCell = isConst
      ? 'space'
      : `${srcId}["${sanitizeBlockLabel(m.sourceNodeIds.map((id) => resolvePath(source, id)).join(', '))}"]`;

    const xfmCell = `${xfmId}(["${sanitizeBlockLabel(formatTransformBadge(m))}"])`;
    const tgtCell = `${tgtId}["${sanitizeBlockLabel(m.targetNodeIds.map((id) => resolvePath(target, id)).join(', '))}"]`;

    lines.push(`  ${srcCell} ${xfmCell} ${tgtCell}`);

    if (!isConst) {
      links.push(`  ${srcId} --> ${xfmId}`);
    }
    links.push(`  ${xfmId} --> ${tgtId}`);

    if (m.confidence === 'high') {
      styleLines.push(`  style ${xfmId} fill:#064e3b,stroke:#10b981,color:#a7f3d0`);
    } else if (m.confidence === 'medium') {
      styleLines.push(`  style ${xfmId} fill:#78350f,stroke:#f59e0b,color:#fde68a`);
    } else {
      styleLines.push(`  style ${xfmId} fill:#7f1d1d,stroke:#ef4444,color:#fecaca`);
    }
  });

  const maxUnmapped = Math.max(mapping.unmappedSource.length, mapping.unmappedTarget.length);
  for (let i = 0; i < maxUnmapped; i += 1) {
    const uSrc = mapping.unmappedSource[i];
    const uTgt = mapping.unmappedTarget[i];

    const leftCell = uSrc
      ? `usrc_${i}["Unmapped: ${sanitizeBlockLabel(resolvePath(source, uSrc.nodeId))}"]`
      : 'space';
    const rightCell = uTgt
      ? `utgt_${i}["${uTgt.required ? 'UNMAPPED REQ' : 'Unmapped'}: ${sanitizeBlockLabel(resolvePath(target, uTgt.nodeId))}${uTgt.required ? '*' : ''}"]`
      : 'space';

    lines.push(`  ${leftCell} space ${rightCell}`);
    if (uSrc) {
      styleLines.push(`  style usrc_${i} fill:#1e293b,stroke:#64748b,color:#cbd5e1`);
    }
    if (uTgt) {
      if (uTgt.required) {
        styleLines.push(`  style utgt_${i} fill:#7f1d1d,stroke:#ef4444,color:#fecaca`);
      } else {
        styleLines.push(`  style utgt_${i} fill:#1e293b,stroke:#64748b,color:#cbd5e1`);
      }
    }
  }

  lines.push(...links);
  lines.push(...styleLines);

  return lines.join('\n');
}
