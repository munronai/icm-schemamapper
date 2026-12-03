import type { MappingConfidence } from '@icm-mapper/core';
import { parseSchemaMapDsl } from './schemaMapDsl.js';
import type { ParsedSchemaField, ParsedSchemaMap, SchemaMapSvgParts } from './types.js';

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }
  return `${text.slice(0, Math.max(4, maxChars - 3))}...`;
}

const CONFIDENCE_COLORS: Record<MappingConfidence, { stroke: string; fill: string; text: string }> = {
  high: { stroke: '#10b981', fill: '#064e3b', text: '#a7f3d0' },
  medium: { stroke: '#f59e0b', fill: '#78350f', text: '#fde68a' },
  low: { stroke: '#ef4444', fill: '#7f1d1d', text: '#fecaca' },
};

interface RowPosition {
  xLeft: number;
  xRight: number;
  yCenter: number;
}

/**
 * Render a `schemaMap` DSL string (or pre-parsed AST) into deterministic SVG markup and geometry.
 * Works purely with string building in both Node.js and browser environments (no DOM required).
 */
export function renderSchemaMapSvgParts(input: string | ParsedSchemaMap): SchemaMapSvgParts {
  const ast = typeof input === 'string' ? parseSchemaMapDsl(input) : input;

  // Merge any fields referenced only in edges/unmapped so diagrams never drop endpoints
  const sourceFields = ensureFields(ast.sourceFields, [
    ...ast.edges.flatMap((e) => e.sourcePaths),
    ...ast.unmappedSource.map((u) => u.path),
  ], new Set(ast.unmappedSource.filter((u) => u.required).map((u) => u.path)));

  const targetFields = ensureFields(ast.targetFields, [
    ...ast.edges.flatMap((e) => e.targetPaths),
    ...ast.unmappedTarget.map((u) => u.path),
  ], new Set(ast.unmappedTarget.filter((u) => u.required).map((u) => u.path)));

  const unmappedSrcMap = new Map(ast.unmappedSource.map((u) => [u.path, u]));
  const unmappedTgtMap = new Map(ast.unmappedTarget.map((u) => [u.path, u]));

  const width = 1040;
  const paddingX = 28;
  const topHeaderHeight = ast.title ? 58 : 24;
  const cardWidth = 310;
  const cardHeaderHeight = 44;
  const rowHeight = 36;
  const cardPaddingBottom = 12;
  const legendHeight = 46;

  const sourceX = paddingX;
  const targetX = width - paddingX - cardWidth;
  const cardsTopY = topHeaderHeight;

  const sourceRowsCount = Math.max(1, sourceFields.length);
  const targetRowsCount = Math.max(1, targetFields.length);
  const constCount = ast.edges.filter((e) => e.isConstant).length;

  const sourceCardHeight = cardHeaderHeight + sourceRowsCount * rowHeight + cardPaddingBottom;
  const targetCardHeight = cardHeaderHeight + targetRowsCount * rowHeight + cardPaddingBottom;
  const constExtraHeight = constCount > 0 ? constCount * 36 + 24 : 0;
  const contentHeight = Math.max(sourceCardHeight, targetCardHeight, sourceCardHeight + constExtraHeight);
  const height = cardsTopY + contentHeight + legendHeight + 18;

  const sourcePositions = new Map<string, RowPosition>();
  const targetPositions = new Map<string, RowPosition>();

  const parts: string[] = [];

  parts.push(
    `<defs>` +
      `<marker id="sm-arrow-high" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981"/></marker>` +
      `<marker id="sm-arrow-medium" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b"/></marker>` +
      `<marker id="sm-arrow-low" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="#ef4444"/></marker>` +
      `</defs>`,
  );

  // Background canvas
  parts.push(
    `<rect x="0" y="0" width="${width}" height="${height}" rx="12" fill="#0f172a" stroke="#1e293b" stroke-width="1.5"/>`,
  );

  if (ast.title) {
    parts.push(
      `<text x="${width / 2}" y="34" text-anchor="middle" fill="#f8fafc" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-size="16" font-weight="700">${escapeXml(truncateText(ast.title, 88))}</text>`,
    );
  }

  // Render Source Card
  parts.push(
    renderSchemaCard({
      side: 'source',
      title: ast.sourceTitle,
      x: sourceX,
      y: cardsTopY,
      width: cardWidth,
      headerHeight: cardHeaderHeight,
      rowHeight,
      cardHeight: sourceCardHeight,
      fields: sourceFields,
      unmappedMap: unmappedSrcMap,
      positionsOut: sourcePositions,
      accentColor: '#38bdf8',
    }),
  );

  // Render Target Card
  parts.push(
    renderSchemaCard({
      side: 'target',
      title: ast.targetTitle,
      x: targetX,
      y: cardsTopY,
      width: cardWidth,
      headerHeight: cardHeaderHeight,
      rowHeight,
      cardHeight: targetCardHeight,
      fields: targetFields,
      unmappedMap: unmappedTgtMap,
      positionsOut: targetPositions,
      accentColor: '#a78bfa',
    }),
  );

  // Render Edges
  let constCursorY = cardsTopY + sourceCardHeight + 20;
  const totalEdges = Math.max(1, ast.edges.length);

  ast.edges.forEach((edge, edgeIndex) => {
    const palette = CONFIDENCE_COLORS[edge.confidence] ?? CONFIDENCE_COLORS.medium;
    const isManual = edge.origin === 'manual';
    const dashAttr = isManual ? ' stroke-dasharray="6 3"' : '';
    const strokeWidth = isManual ? '2.5' : '2';

    const startPoints: Array<{ x: number; y: number }> = [];
    if (edge.isConstant) {
      const badgeX = sourceX + cardWidth - 118;
      const badgeY = constCursorY;
      constCursorY += 36;
      const badgeText = truncateText(`const: ${edge.constantLabel ?? ''}`, 18);
      parts.push(
        `<g class="sm-const-node">` +
          `<rect x="${badgeX}" y="${badgeY}" width="118" height="24" rx="12" fill="#1e293b" stroke="#64748b" stroke-width="1.2"/>` +
          `<text x="${badgeX + 59}" y="${badgeY + 16}" text-anchor="middle" fill="#e2e8f0" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5">${escapeXml(badgeText)}</text>` +
          `</g>`,
      );
      startPoints.push({ x: badgeX + 118, y: badgeY + 12 });
    } else {
      for (const sp of edge.sourcePaths) {
        const pos = sourcePositions.get(sp);
        if (pos) {
          startPoints.push({ x: pos.xRight, y: pos.yCenter });
        }
      }
    }

    const endPoints: Array<{ x: number; y: number }> = [];
    for (const tp of edge.targetPaths) {
      const pos = targetPositions.get(tp);
      if (pos) {
        endPoints.push({ x: pos.xLeft, y: pos.yCenter });
      }
    }

    if (startPoints.length === 0 || endPoints.length === 0) {
      return;
    }

    // Draw Bezier curves for all source-target endpoint pairs of this edge
    const curveMidpoints: Array<{ x: number; y: number }> = [];
    for (const start of startPoints) {
      for (const end of endPoints) {
        const dx = Math.max(60, (end.x - start.x) * 0.48);
        const c1x = start.x + dx;
        const c1y = start.y;
        const c2x = end.x - dx;
        const c2y = end.y;

        parts.push(
          `<path d="M ${start.x} ${start.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${end.x - 4} ${end.y}"` +
            ` fill="none" stroke="${palette.stroke}" stroke-width="${strokeWidth}"${dashAttr}` +
            ` marker-end="url(#sm-arrow-${edge.confidence})" opacity="0.9"/>`,
        );
        parts.push(
          `<circle cx="${start.x}" cy="${start.y}" r="3.5" fill="${palette.stroke}"/>`,
        );

        // Stagger label t slightly across edges to reduce overlap
        const t = 0.36 + ((edgeIndex % 3) * 0.14);
        const mt = 1 - t;
        const lx =
          mt * mt * mt * start.x +
          3 * mt * mt * t * c1x +
          3 * mt * t * t * c2x +
          t * t * t * (end.x - 4);
        const ly =
          mt * mt * mt * start.y +
          3 * mt * mt * t * c1y +
          3 * mt * t * t * c2y +
          t * t * t * end.y;
        curveMidpoints.push({ x: lx, y: ly });
      }
    }

    const anchor = curveMidpoints[Math.floor(curveMidpoints.length / 2)];
    const rawPillText = edge.label && edge.label !== '1:1'
      ? `${edge.kind}: ${edge.label}`
      : edge.kind;
    const suffix = isManual ? ' [manual]' : '';
    const pillLabel = truncateText(`${rawPillText}${suffix}`, 28);
    const pillWidth = Math.max(76, pillLabel.length * 6.4 + 18);
    const pillX = Math.round(anchor.x - pillWidth / 2);
    const pillY = Math.round(anchor.y - 11 + (totalEdges > 6 && edgeIndex % 2 === 1 ? 4 : 0));

    parts.push(
      `<g class="sm-edge-label">` +
        `<rect x="${pillX}" y="${pillY}" width="${pillWidth}" height="22" rx="11" fill="${palette.fill}" stroke="${palette.stroke}" stroke-width="1"/>` +
        `<text x="${pillX + pillWidth / 2}" y="${pillY + 14.5}" text-anchor="middle" fill="${palette.text}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="10.5" font-weight="600">${escapeXml(pillLabel)}</text>` +
        `<title>${escapeXml(`${edge.sourcePaths.join(', ') || 'const'} -> ${edge.targetPaths.join(', ')} (${edge.kind}: ${edge.label}) [${edge.confidence}, ${edge.origin}]`)}</title>` +
        `</g>`,
    );
  });

  // Legend footer
  const legendY = height - legendHeight + 6;
  parts.push(renderLegend(paddingX, legendY, width - paddingX * 2));

  const innerSvg = parts.join('\n');
  const viewBox = `0 0 ${width} ${height}`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}" role="img" aria-label="${escapeXml(`${ast.sourceTitle} to ${ast.targetTitle} Schema Mapping`)}">\n${innerSvg}\n</svg>`;

  return {
    width,
    height,
    viewBox,
    innerSvg,
    svg,
  };
}

/**
 * Pure deterministic SVG renderer for `schemaMap` DSL strings.
 */
export function renderSchemaMapSvg(dsl: string): string {
  return renderSchemaMapSvgParts(dsl).svg;
}

function ensureFields(
  declared: ParsedSchemaField[],
  referencedPaths: string[],
  requiredPaths: Set<string>,
): ParsedSchemaField[] {
  const seen = new Set(declared.map((f) => f.path));
  const out = [...declared];
  for (const path of referencedPaths) {
    if (path && !seen.has(path)) {
      seen.add(path);
      out.push({ path, type: 'any', required: requiredPaths.has(path) });
    }
  }
  return out;
}

function renderSchemaCard(opts: {
  side: 'source' | 'target';
  title: string;
  x: number;
  y: number;
  width: number;
  headerHeight: number;
  rowHeight: number;
  cardHeight: number;
  fields: ParsedSchemaField[];
  unmappedMap: Map<string, { path: string; required: boolean; reason?: string }>;
  positionsOut: Map<string, RowPosition>;
  accentColor: string;
}): string {
  const {
    side,
    title,
    x,
    y,
    width,
    headerHeight,
    rowHeight,
    cardHeight,
    fields,
    unmappedMap,
    positionsOut,
    accentColor,
  } = opts;

  const chunks: string[] = [];
  const sideLabel = side === 'source' ? 'SOURCE' : 'TARGET';
  chunks.push(
    `<g class="sm-card sm-card-${side}">` +
      `<rect x="${x}" y="${y}" width="${width}" height="${cardHeight}" rx="10" fill="#1e293b" stroke="#334155" stroke-width="1.5"/>` +
      `<rect x="${x}" y="${y}" width="${width}" height="${headerHeight}" rx="10" fill="#0f172a"/>` +
      `<rect x="${x}" y="${y + headerHeight - 10}" width="${width}" height="10" fill="#0f172a"/>` +
      `<line x1="${x}" y1="${y + headerHeight}" x2="${x + width}" y2="${y + headerHeight}" stroke="#334155" stroke-width="1"/>` +
      `<rect x="${x + 12}" y="${y + 12}" width="54" height="18" rx="4" fill="${accentColor}" opacity="0.18"/>` +
      `<text x="${x + 39}" y="${y + 24.5}" text-anchor="middle" fill="${accentColor}" font-family="ui-sans-serif, system-ui, sans-serif" font-size="10" font-weight="700">${sideLabel}</text>` +
      `<text x="${x + 74}" y="${y + 26}" fill="#f8fafc" font-family="ui-sans-serif, system-ui, sans-serif" font-size="13" font-weight="700">${escapeXml(truncateText(title, 26))}</text>`,
  );

  if (fields.length === 0) {
    chunks.push(
      `<text x="${x + width / 2}" y="${y + headerHeight + 24}" text-anchor="middle" fill="#64748b" font-family="ui-sans-serif, system-ui, sans-serif" font-size="12">(no fields)</text>`,
    );
  } else {
    fields.forEach((field, idx) => {
      const rowY = y + headerHeight + idx * rowHeight;
      const yCenter = rowY + rowHeight / 2;
      positionsOut.set(field.path, {
        xLeft: x,
        xRight: x + width,
        yCenter,
      });

      const unmapped = unmappedMap.get(field.path);
      const isUnmappedRequired = Boolean(unmapped && (unmapped.required || field.required));
      const isUnmapped = Boolean(unmapped);

      const rowBg = isUnmappedRequired
        ? '#450a0a'
        : isUnmapped
          ? '#1e1b4b'
          : idx % 2 === 0
            ? '#1e293b'
            : '#172033';
      const rowStroke = isUnmappedRequired ? '#ef4444' : isUnmapped ? '#475569' : 'none';

      chunks.push(
        `<rect x="${x + 6}" y="${rowY + 3}" width="${width - 12}" height="${rowHeight - 6}" rx="6" fill="${rowBg}"${rowStroke !== 'none' ? ` stroke="${rowStroke}" stroke-width="1"` : ''}/>`,
      );

      const shortPath = truncateText(field.path, 26);
      const reqMark = field.required ? ' *' : '';
      chunks.push(
        `<text x="${x + 14}" y="${yCenter + 4}" fill="${isUnmappedRequired ? '#fecaca' : '#e2e8f0'}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="11.5">` +
          `${escapeXml(shortPath)}` +
          (reqMark ? `<tspan fill="#f87171" font-weight="700">${reqMark}</tspan>` : '') +
          `<title>${escapeXml(field.path)}${unmapped?.reason ? ` — Unmapped: ${unmapped.reason}` : ''}</title>` +
          `</text>`,
      );

      // Type pill on right side of row
      const badgeLabel = isUnmappedRequired
        ? 'UNMAPPED*'
        : truncateText(field.type, 11);
      const badgeWidth = Math.max(48, badgeLabel.length * 6.2 + 12);
      const badgeX = x + width - badgeWidth - 12;
      const badgeFill = isUnmappedRequired ? '#991b1b' : '#0f172a';
      const badgeTextFill = isUnmappedRequired ? '#fecaca' : '#94a3b8';

      chunks.push(
        `<rect x="${badgeX}" y="${rowY + 8}" width="${badgeWidth}" height="20" rx="4" fill="${badgeFill}" stroke="#334155" stroke-width="0.8"/>` +
          `<text x="${badgeX + badgeWidth / 2}" y="${rowY + 21.5}" text-anchor="middle" fill="${badgeTextFill}" font-family="ui-monospace, SFMono-Regular, Menlo, monospace" font-size="9.5" font-weight="600">${escapeXml(badgeLabel)}</text>`,
      );
    });
  }

  chunks.push(`</g>`);
  return chunks.join('\n');
}

function renderLegend(x: number, y: number, width: number): string {
  return (
    `<g class="sm-legend">` +
    `<rect x="${x}" y="${y}" width="${width}" height="34" rx="8" fill="#1e293b" stroke="#334155" stroke-width="1"/>` +
    `<line x1="${x + 16}" y1="${y + 17}" x2="${x + 42}" y2="${y + 17}" stroke="#10b981" stroke-width="2.5"/>` +
    `<text x="${x + 48}" y="${y + 21}" fill="#cbd5e1" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11">High confidence</text>` +
    `<line x1="${x + 158}" y1="${y + 17}" x2="${x + 184}" y2="${y + 17}" stroke="#f59e0b" stroke-width="2.5"/>` +
    `<text x="${x + 190}" y="${y + 21}" fill="#cbd5e1" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11">Medium confidence</text>` +
    `<line x1="${x + 314}" y1="${y + 17}" x2="${x + 340}" y2="${y + 17}" stroke="#ef4444" stroke-width="2.5"/>` +
    `<text x="${x + 346}" y="${y + 21}" fill="#cbd5e1" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11">Low confidence</text>` +
    `<line x1="${x + 454}" y1="${y + 17}" x2="${x + 480}" y2="${y + 17}" stroke="#94a3b8" stroke-width="2.5" stroke-dasharray="5 3"/>` +
    `<text x="${x + 486}" y="${y + 21}" fill="#cbd5e1" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11">Manual edit</text>` +
    `<rect x="${x + 584}" y="${y + 9}" width="16" height="16" rx="3" fill="#450a0a" stroke="#ef4444" stroke-width="1"/>` +
    `<text x="${x + 606}" y="${y + 21}" fill="#fecaca" font-family="ui-sans-serif, system-ui, sans-serif" font-size="11">Unmapped required</text>` +
    `</g>`
  );
}
