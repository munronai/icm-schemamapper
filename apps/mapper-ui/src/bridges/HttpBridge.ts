import type {
  ApproveMappingPayload,
  MapperBridge,
  MapperSessionState,
  MappingIR,
  RequestRevisionPayload,
} from '@icm-mapper/core';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface HttpBridgeOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
}

/**
 * HTTP REST transport adapter for Claude Code, Codex, and OpenCode localhost server mode.
 */
export class HttpBridge implements MapperBridge {
  private readonly baseUrl: string;
  private readonly fetchFn: FetchLike;

  constructor(options: HttpBridgeOptions = {}) {
    this.baseUrl = (options.baseUrl ?? '').replace(/\/+$/, '');
    this.fetchFn = options.fetchImpl ?? ((input, init) => fetch(input, init));
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(init?.headers ?? {}),
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status} on ${path}${body ? `: ${body}` : ''}`);
    }
    return (await res.json()) as T;
  }

  async loadSession(): Promise<MapperSessionState> {
    const data = await this.requestJson<MapperSessionState | { session: MapperSessionState }>(
      '/api/session',
      { method: 'GET' },
    );
    const session = 'session' in data ? data.session : data;
    return {
      ...session,
      mode: 'web',
    };
  }

  async saveDraft(mapping: MappingIR): Promise<{ savedAt: string }> {
    return this.requestJson<{ savedAt: string }>('/api/draft', {
      method: 'PUT',
      body: JSON.stringify(mapping),
    });
  }

  async submitRevision(
    payload: RequestRevisionPayload,
  ): Promise<{ ok: boolean; revisionFile: string }> {
    return this.requestJson<{ ok: boolean; revisionFile: string }>('/api/revision', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async approveMapping(
    payload: ApproveMappingPayload,
  ): Promise<{ ok: boolean; approvedFile: string }> {
    return this.requestJson<{ ok: boolean; approvedFile: string }>('/api/approve', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  async previewDiagrams(
    mapping: MappingIR,
  ): Promise<{ schemaMapDsl: string; blockBetaDsl: string }> {
    return this.requestJson<{ schemaMapDsl: string; blockBetaDsl: string }>('/api/preview', {
      method: 'POST',
      body: JSON.stringify(mapping),
    });
  }
}
