import type { MappingIR } from './mapping.js';
import type { SchemaIR } from './schema.js';

export type ReviewActionPayload =
  | {
      action: 'request_revision';
      updatedMapping: MappingIR;
      userPrompt: string;
      manualDiffSummary: string[];
    }
  | {
      action: 'approve';
      approvedMapping: MappingIR;
    };

export type RequestRevisionPayload = Extract<ReviewActionPayload, { action: 'request_revision' }>;

export type ApproveMappingPayload = Extract<ReviewActionPayload, { action: 'approve' }>;

export type MapperSessionMode = 'mcp-app' | 'web';

export interface MapperSessionState {
  source: SchemaIR;
  target: SchemaIR;
  mapping: MappingIR;
  mode: MapperSessionMode;
}

export interface MapperBridge {
  loadSession(): Promise<MapperSessionState>;
  saveDraft(mapping: MappingIR): Promise<{ savedAt: string }>;
  submitRevision(
    payload: Extract<ReviewActionPayload, { action: 'request_revision' }>,
  ): Promise<{ ok: boolean; revisionFile: string }>;
  approveMapping(
    payload: Extract<ReviewActionPayload, { action: 'approve' }>,
  ): Promise<{ ok: boolean; approvedFile: string }>;
  previewDiagrams(
    mapping: MappingIR,
  ): Promise<{ schemaMapDsl: string; blockBetaDsl: string }>;
}
