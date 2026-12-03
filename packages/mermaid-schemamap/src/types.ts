import type { MappingConfidence, MappingOrigin } from '@icm-mapper/core';

export interface ParsedSchemaField {
  path: string;
  type: string;
  required: boolean;
}

export interface ParsedSchemaEdge {
  sourcePaths: string[];
  targetPaths: string[];
  kind: string;
  label: string;
  confidence: MappingConfidence;
  origin: MappingOrigin;
  isConstant?: boolean;
  constantLabel?: string;
}

export interface ParsedUnmappedField {
  path: string;
  required: boolean;
  reason?: string;
}

export interface ParsedSchemaMap {
  title?: string;
  sourceTitle: string;
  targetTitle: string;
  sourceFields: ParsedSchemaField[];
  targetFields: ParsedSchemaField[];
  edges: ParsedSchemaEdge[];
  unmappedSource: ParsedUnmappedField[];
  unmappedTarget: ParsedUnmappedField[];
}

export interface SchemaMapSvgParts {
  width: number;
  height: number;
  viewBox: string;
  innerSvg: string;
  svg: string;
}
