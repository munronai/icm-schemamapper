export type SchemaInputKind = 'inline' | 'file' | 'url';

export type SchemaInputFormat = 'json' | 'yaml';

export interface SchemaInputSpec {
  kind: SchemaInputKind;
  content?: string;
  path?: string;
  url?: string;
  format?: SchemaInputFormat;
  componentRef?: string;
}

export type SchemaSourceKind = 'json-schema' | 'openapi-3.0' | 'openapi-3.1';

export interface SchemaNode {
  id: string;
  name: string;
  jsonPointer: string;
  jsonPath: string;
  type: string;
  format?: string;
  required: boolean;
  nullable?: boolean;
  enum?: unknown[];
  description?: string;
  parentId?: string;
  children: string[];
  itemsNodeId?: string;
}

export interface SchemaIR {
  id: string;
  title: string;
  sourceKind: SchemaSourceKind;
  sourceRef: string;
  rootNodeId: string;
  nodes: Record<string, SchemaNode>;
  rootChildren: string[];
  rawDocument?: unknown;
  componentPath?: string;
}

export type ValidationSeverity = 'error' | 'warning';

export interface ValidationIssue {
  severity: ValidationSeverity;
  code: string;
  message: string;
  jsonPointer?: string;
  line?: number;
  column?: number;
  suggestion?: string;
}

export interface ValidationReport {
  valid: boolean;
  detectedKind: string;
  availableSchemas?: string[];
  errors: ValidationIssue[];
  warnings: ValidationIssue[];
}
