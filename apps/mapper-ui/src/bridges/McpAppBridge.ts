import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostContext,
} from '@modelcontextprotocol/ext-apps';
import type {
  ApproveMappingPayload,
  MapperBridge,
  MapperSessionState,
  MappingIR,
  RequestRevisionPayload,
} from '@icm-mapper/core';
import { serializeBlockBetaDsl, serializeSchemaMapDsl } from '@icm-mapper/mermaid-schemamap';

export type McpAppLike = Pick<
  App,
  | 'connect'
  | 'getHostContext'
  | 'callServerTool'
  | 'sendMessage'
  | 'updateModelContext'
  | 'ontoolresult'
  | 'ontoolinput'
  | 'onhostcontextchanged'
>;

export interface McpAppBridgeOptions {
  app?: McpAppLike;
  toolWaitTimeoutMs?: number;
}

function applyHostContext(ctx?: McpUiHostContext): void {
  if (!ctx || typeof document === 'undefined') {
    return;
  }
  if (ctx.theme) {
    applyDocumentTheme(ctx.theme);
  }
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function extractSessionFromToolResult(result: {
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
}): MapperSessionState | null {
  const sc = result.structuredContent;
  if (sc && 'source' in sc && 'target' in sc && 'mapping' in sc) {
    return {
      source: sc.source as MapperSessionState['source'],
      target: sc.target as MapperSessionState['target'],
      mapping: sc.mapping as MapperSessionState['mapping'],
      mode: 'mcp-app',
    };
  }
  if (sc && 'session' in sc && sc.session && typeof sc.session === 'object') {
    const nested = sc.session as MapperSessionState;
    if (nested.source && nested.target && nested.mapping) {
      return { ...nested, mode: 'mcp-app' };
    }
  }
  for (const item of result.content ?? []) {
    if (item.type === 'text' && item.text) {
      try {
        const parsed = JSON.parse(item.text) as Partial<MapperSessionState> & {
          session?: MapperSessionState;
        };
        if (parsed.source && parsed.target && parsed.mapping) {
          return {
            source: parsed.source,
            target: parsed.target,
            mapping: parsed.mapping,
            mode: 'mcp-app',
          };
        }
        if (parsed.session?.source && parsed.session?.target && parsed.session?.mapping) {
          return { ...parsed.session, mode: 'mcp-app' };
        }
      } catch {
        // Ignore non-JSON text blocks
      }
    }
  }
  return null;
}

/**
 * MCP Apps bridge using @modelcontextprotocol/ext-apps for Antigravity side-pane embedding.
 */
export class McpAppBridge implements MapperBridge {
  private readonly app: McpAppLike;
  private readonly toolWaitTimeoutMs: number;
  private connected = false;
  private cachedSession: MapperSessionState | null = null;
  private pendingToolArgs: Record<string, unknown> = {};
  private waitingSessionResolvers: Array<(session: MapperSessionState) => void> = [];

  constructor(options: McpAppBridgeOptions = {}) {
    this.app =
      options.app ??
      new App(
        { name: 'icm-visual-schema-mapper', version: '0.1.0' },
        {},
        { autoResize: true },
      );
    this.toolWaitTimeoutMs = options.toolWaitTimeoutMs ?? 400;

    // Register handlers prior to connect() so initial notifications are never missed
    this.app.ontoolinput = (params) => {
      if (params.arguments && typeof params.arguments === 'object') {
        this.pendingToolArgs = { ...params.arguments };
      }
    };

    this.app.ontoolresult = (params) => {
      const extracted = extractSessionFromToolResult(
        params as {
          structuredContent?: Record<string, unknown>;
          content?: Array<{ type: string; text?: string }>;
        },
      );
      if (extracted) {
        this.cachedSession = extracted;
        const resolvers = this.waitingSessionResolvers.splice(0);
        resolvers.forEach((resolve) => resolve(extracted));
      }
    };

    this.app.onhostcontextchanged = (ctx) => {
      applyHostContext(ctx as McpUiHostContext);
    };
  }

  async ensureConnected(): Promise<void> {
    if (this.connected) {
      return;
    }
    await this.app.connect();
    this.connected = true;
    applyHostContext(this.app.getHostContext());
  }

  async loadSession(): Promise<MapperSessionState> {
    await this.ensureConnected();

    if (this.cachedSession) {
      return structuredClone(this.cachedSession);
    }

    const fromNotification = await new Promise<MapperSessionState | null>((resolve) => {
      const timer = setTimeout(() => {
        const idx = this.waitingSessionResolvers.indexOf(onReady);
        if (idx >= 0) {
          this.waitingSessionResolvers.splice(idx, 1);
        }
        resolve(null);
      }, this.toolWaitTimeoutMs);

      const onReady = (session: MapperSessionState): void => {
        clearTimeout(timer);
        resolve(session);
      };

      this.waitingSessionResolvers.push(onReady);
    });

    if (fromNotification) {
      return structuredClone(fromNotification);
    }

    const toolRes = await this.app.callServerTool({
      name: 'open_visual_mapper',
      arguments: this.pendingToolArgs,
    });
    const extracted = extractSessionFromToolResult(
      toolRes as {
        structuredContent?: Record<string, unknown>;
        content?: Array<{ type: string; text?: string }>;
      },
    );
    if (!extracted) {
      throw new Error('open_visual_mapper did not return valid source, target, and mapping state.');
    }
    this.cachedSession = extracted;
    return structuredClone(extracted);
  }

  async saveDraft(mapping: MappingIR): Promise<{ savedAt: string }> {
    await this.ensureConnected();
    if (this.cachedSession) {
      this.cachedSession = { ...this.cachedSession, mapping: structuredClone(mapping) };
    }
    const savedAt = new Date().toISOString();
    await this.app.updateModelContext({
      content: [
        {
          type: 'text',
          text: `Schema Mapper Draft Saved (${savedAt}) for run ${mapping.runId} revision ${mapping.revision}: ${mapping.mappings.length} mappings.`,
        },
      ],
    });
    return { savedAt };
  }

  async submitRevision(
    payload: RequestRevisionPayload,
  ): Promise<{ ok: boolean; revisionFile: string }> {
    await this.ensureConnected();
    if (this.cachedSession) {
      this.cachedSession = {
        ...this.cachedSession,
        mapping: structuredClone(payload.updatedMapping),
      };
    }

    const result = await this.app.callServerTool({
      name: 'submit_review_action',
      arguments: payload as unknown as Record<string, unknown>,
    });

    let revisionFile = '03_visual-review/output/revision-request.json';
    const sc = result.structuredContent as { ok?: boolean; revisionFile?: string } | undefined;
    if (sc?.revisionFile) {
      revisionFile = sc.revisionFile;
    }

    const diffText =
      payload.manualDiffSummary.length > 0
        ? payload.manualDiffSummary.map((d) => `- ${d}`).join('\n')
        : '- No manual edge edits';

    await this.app.updateModelContext({
      content: [
        {
          type: 'text',
          text: JSON.stringify(payload, null, 2),
        },
      ],
    });

    await this.app.sendMessage({
      role: 'user',
      content: [
        {
          type: 'text',
          text:
            `Please revise the schema mapping for run \`${payload.updatedMapping.runId}\` (saved to \`${revisionFile}\`).\n\n` +
            `Manual edits:\n${diffText}\n\n` +
            `Instructions: ${payload.userPrompt || 'Refine proposed mappings and address unmapped required fields.'}`,
        },
      ],
    });

    return { ok: !result.isError, revisionFile };
  }

  async approveMapping(
    payload: ApproveMappingPayload,
  ): Promise<{ ok: boolean; approvedFile: string }> {
    await this.ensureConnected();
    if (this.cachedSession) {
      this.cachedSession = {
        ...this.cachedSession,
        mapping: structuredClone(payload.approvedMapping),
      };
    }

    const result = await this.app.callServerTool({
      name: 'submit_review_action',
      arguments: payload as unknown as Record<string, unknown>,
    });

    let approvedFile = '03_visual-review/output/approved-mapping.json';
    const sc = result.structuredContent as { ok?: boolean; approvedFile?: string } | undefined;
    if (sc?.approvedFile) {
      approvedFile = sc.approvedFile;
    }

    await this.app.updateModelContext({
      content: [
        {
          type: 'text',
          text: `Mapping approved for run ${payload.approvedMapping.runId} (revision ${payload.approvedMapping.revision}) at ${approvedFile}.`,
        },
      ],
    });

    return { ok: !result.isError, approvedFile };
  }

  async previewDiagrams(
    mapping: MappingIR,
  ): Promise<{ schemaMapDsl: string; blockBetaDsl: string }> {
    if (!this.cachedSession) {
      await this.loadSession();
    }
    const session = this.cachedSession!;
    return {
      schemaMapDsl: serializeSchemaMapDsl(session.source, session.target, mapping),
      blockBetaDsl: serializeBlockBetaDsl(session.source, session.target, mapping),
    };
  }
}
