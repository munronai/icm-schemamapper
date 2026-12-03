import type {
  MappingCardinality,
  MappingConfidence,
  MappingOrigin,
  MappingStatus,
  TransformSpec,
} from './mapping.js';
import type { ValidationIssue } from './schema.js';

export interface OverlayInfo {
  title: string;
  version: string;
  description?: string;
  [extension: `x-${string}`]: unknown;
}

export interface SchemaMappingFieldExtension {
  mappingId: string;
  sourcePointers: string[];
  sourcePaths: string[];
  targetPointers: string[];
  targetPaths: string[];
  cardinality: MappingCardinality;
  transform: TransformSpec;
  confidence: MappingConfidence;
  origin: MappingOrigin;
  status: MappingStatus;
  rationale?: string;
}

export interface SchemaMappingRootExtension {
  version: '1.0';
  runId: string;
  revision: number;
  sourceId: string;
  sourceTitle?: string;
  sourceRef?: string;
  targetId: string;
  targetTitle?: string;
  targetRef?: string;
  mappingsCount: number;
  unmappedSourceCount: number;
  unmappedTargetCount: number;
  mappings?: SchemaMappingFieldExtension[];
}

export interface OverlayAction {
  target: string;
  description?: string;
  update?: Record<string, unknown>;
  remove?: boolean;
  copy?: string;
  [extension: `x-${string}`]: unknown;
}

export interface OpenApiOverlay {
  overlay: string;
  info: OverlayInfo;
  extends?: string;
  actions: OverlayAction[];
  'x-schema-mapping'?: SchemaMappingRootExtension;
  [extension: `x-${string}`]: unknown;
}

export interface OverlayGenerationResult {
  overlay: OpenApiOverlay;
  yaml: string;
  json: string;
  warnings: ValidationIssue[];
  appliedActionCount: number;
  verifiedTargetMatches?: number;
  appliedDocument?: unknown;
}
