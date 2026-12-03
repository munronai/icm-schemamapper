import type { MappingIR, MermaidExportBundle, SchemaIR } from '@icm-mapper/core';
import { serializeBlockBetaDsl } from './blockBeta.js';
import { serializeSchemaMapDsl } from './schemaMapDsl.js';
import { renderSchemaMapSvg } from './svgRenderer.js';

export type { HtmlReportInput, MappingIR, MermaidExportBundle, SchemaIR } from '@icm-mapper/core';
export type {
  ParsedSchemaEdge,
  ParsedSchemaField,
  ParsedSchemaMap,
  ParsedUnmappedField,
  SchemaMapSvgParts,
} from './types.js';
export { collectSchemaFields, parseSchemaMapDsl, serializeSchemaMapDsl } from './schemaMapDsl.js';
export { renderSchemaMapSvg, renderSchemaMapSvgParts } from './svgRenderer.js';
export { schemaMapPlugin } from './mermaidPlugin.js';
export { serializeBlockBetaDsl } from './blockBeta.js';
export { renderFinalHtmlReport } from './htmlReport.js';

/**
 * Convenience helper to produce a full Contract D MermaidExportBundle from SchemaIR + MappingIR.
 */
export function buildMermaidExportBundle(
  source: SchemaIR,
  target: SchemaIR,
  mapping: MappingIR,
): MermaidExportBundle {
  const warnings: string[] = [];
  const schemaMapDsl = serializeSchemaMapDsl(source, target, mapping);
  const blockBetaDsl = serializeBlockBetaDsl(source, target, mapping);
  const svg = renderSchemaMapSvg(schemaMapDsl);

  const unmappedReq = mapping.unmappedTarget.filter((u) => u.required);
  if (unmappedReq.length > 0) {
    warnings.push(`${unmappedReq.length} required target field(s) remain unmapped.`);
  }

  return {
    schemaMapDsl,
    blockBetaDsl,
    svg,
    warnings,
  };
}
