import type { MappingIR } from './mapping.js';
import type { OverlayGenerationResult } from './overlay.js';
import type { SchemaIR, ValidationReport } from './schema.js';

export interface MermaidExportBundle {
  schemaMapDsl: string;
  blockBetaDsl: string;
  svg?: string;
  warnings: string[];
}

export interface HtmlReportInput {
  runId: string;
  source: SchemaIR;
  target: SchemaIR;
  mapping: MappingIR;
  validationReport?: ValidationReport;
  overlay?: OverlayGenerationResult;
  diagrams: MermaidExportBundle;
  generatedAt?: string;
}
