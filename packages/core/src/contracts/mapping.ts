export type TransformKind =
  | 'direct'
  | 'expression'
  | 'enum_map'
  | 'concat'
  | 'split'
  | 'constant'
  | 'type_cast';

export interface TransformSpec {
  kind: TransformKind;
  expression?: string;
  enumMap?: Record<string, string>;
  defaultValue?: unknown;
}

export type MappingCardinality = '1:1' | '1:N' | 'N:1' | 'const';

export type MappingConfidence = 'high' | 'medium' | 'low';

export type MappingOrigin = 'llm' | 'manual';

export type MappingStatus = 'proposed' | 'accepted' | 'modified' | 'rejected';

export interface FieldMapping {
  id: string;
  sourceNodeIds: string[];
  targetNodeIds: string[];
  cardinality: MappingCardinality;
  transform: TransformSpec;
  confidence: MappingConfidence;
  origin: MappingOrigin;
  status: MappingStatus;
  rationale?: string;
}

export interface UnmappedEntry {
  nodeId: string;
  jsonPointer: string;
  required: boolean;
  reason?: string;
}

export interface MappingIR {
  version: '1.0';
  runId: string;
  revision: number;
  sourceId: string;
  targetId: string;
  mappings: FieldMapping[];
  unmappedSource: UnmappedEntry[];
  unmappedTarget: UnmappedEntry[];
}
