import { describe, expect, it, vi } from 'vitest';
import type { ApproveMappingPayload, RequestRevisionPayload } from '@icm-mapper/core';
import { HttpBridge } from '../bridges/HttpBridge.js';
import { McpAppBridge, type McpAppLike } from '../bridges/McpAppBridge.js';
import { createSampleSession, MockBridge } from '../bridges/MockBridge.js';
import {
  addManualMapping,
  computeCoverageStats,
  computeManualDiffSummary,
  getMatchingNodeIds,
  inferCardinality,
  removeOrRejectMappingEdge,
  updateMappingEdge,
} from '../state/mappingState.js';

describe('@icm-mapper/mapper-ui bridges', () => {
  it('MockBridge loads session, persists drafts/revisions/approvals, and generates diagrams', async () => {
    const bridge = new MockBridge();
    const session = await bridge.loadSession();

    expect(session.source.id).toBe('src-customer-order');
    expect(session.target.id).toBe('tgt-erp-invoice');
    expect(session.mapping.mappings.length).toBeGreaterThan(0);

    const draftRes = await bridge.saveDraft(session.mapping);
    expect(draftRes.savedAt).toBeTruthy();

    const revPayload: RequestRevisionPayload = {
      action: 'request_revision',
      updatedMapping: session.mapping,
      userPrompt: 'Map tenantId',
      manualDiffSummary: ['Added const mapping'],
    };
    const revRes = await bridge.submitRevision(revPayload);
    expect(revRes.ok).toBe(true);
    expect(bridge.revisionHistory).toHaveLength(1);

    const appPayload: ApproveMappingPayload = {
      action: 'approve',
      approvedMapping: session.mapping,
    };
    const appRes = await bridge.approveMapping(appPayload);
    expect(appRes.ok).toBe(true);
    expect(bridge.approvedPayloads).toHaveLength(1);

    const preview = await bridge.previewDiagrams(session.mapping);
    expect(preview.schemaMapDsl).toContain('schemaMap');
    expect(preview.blockBetaDsl).toContain('block-beta');
  });

  it('HttpBridge calls expected REST endpoints and handles HTTP errors', async () => {
    const sample = createSampleSession();
    const calls: Array<{ url: string; method: string; body?: string }> = [];

    const fetchImpl = vi.fn(async (input: string, init?: RequestInit) => {
      calls.push({
        url: input,
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
      });

      if (input.endsWith('/api/session')) {
        return new Response(JSON.stringify(sample), { status: 200 });
      }
      if (input.endsWith('/api/draft')) {
        return new Response(JSON.stringify({ savedAt: '2026-12-03T16:00:00Z' }), { status: 200 });
      }
      if (input.endsWith('/api/revision')) {
        return new Response(
          JSON.stringify({ ok: true, revisionFile: '03_visual-review/output/revision-request.json' }),
          { status: 200 },
        );
      }
      if (input.endsWith('/api/approve')) {
        return new Response(
          JSON.stringify({ ok: true, approvedFile: '03_visual-review/output/approved-mapping.json' }),
          { status: 200 },
        );
      }
      if (input.endsWith('/api/preview')) {
        return new Response(
          JSON.stringify({ schemaMapDsl: 'schemaMap', blockBetaDsl: 'block-beta' }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    });

    const bridge = new HttpBridge({ baseUrl: 'http://localhost:4321', fetchImpl });
    const loaded = await bridge.loadSession();
    expect(loaded.mode).toBe('web');

    const draft = await bridge.saveDraft(sample.mapping);
    expect(draft.savedAt).toBe('2026-12-03T16:00:00Z');

    const rev = await bridge.submitRevision({
      action: 'request_revision',
      updatedMapping: sample.mapping,
      userPrompt: 'Fix SKU',
      manualDiffSummary: [],
    });
    expect(rev.ok).toBe(true);

    const approved = await bridge.approveMapping({
      action: 'approve',
      approvedMapping: sample.mapping,
    });
    expect(approved.ok).toBe(true);

    const preview = await bridge.previewDiagrams(sample.mapping);
    expect(preview.schemaMapDsl).toBe('schemaMap');

    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'GET http://localhost:4321/api/session',
      'PUT http://localhost:4321/api/draft',
      'POST http://localhost:4321/api/revision',
      'POST http://localhost:4321/api/approve',
      'POST http://localhost:4321/api/preview',
    ]);

    const badBridge = new HttpBridge({
      fetchImpl: async () => new Response('Server error', { status: 500 }),
    });
    await expect(badBridge.loadSession()).rejects.toThrow(/HTTP 500/);
  });

  it('McpAppBridge loads from toolresult/server tool and dispatches submit_review_action + sendMessage', async () => {
    const sample = createSampleSession();
    const callServerTool = vi.fn(async (params: { name: string; arguments?: Record<string, unknown> }) => {
      if (params.name === 'open_visual_mapper') {
        return {
          content: [{ type: 'text' as const, text: JSON.stringify(sample) }],
          structuredContent: {
            source: sample.source,
            target: sample.target,
            mapping: sample.mapping,
          },
        };
      }
      if (params.name === 'submit_review_action') {
        const action = params.arguments?.action;
        return {
          content: [{ type: 'text' as const, text: 'ok' }],
          structuredContent:
            action === 'approve'
              ? { ok: true, approvedFile: '03_visual-review/output/approved-mapping.json' }
              : { ok: true, revisionFile: '03_visual-review/output/revision-request.json' },
        };
      }
      throw new Error(`Unexpected tool ${params.name}`);
    });

    const sendMessage = vi.fn(async () => ({}));
    const updateModelContext = vi.fn(async () => ({}));

    const fakeApp: McpAppLike = {
      connect: vi.fn(async () => undefined),
      getHostContext: vi.fn(() => ({ theme: 'dark' as const })),
      callServerTool: callServerTool as McpAppLike['callServerTool'],
      sendMessage: sendMessage as McpAppLike['sendMessage'],
      updateModelContext: updateModelContext as McpAppLike['updateModelContext'],
      ontoolresult: undefined,
      ontoolinput: undefined,
      onhostcontextchanged: undefined,
    };

    const bridge = new McpAppBridge({ app: fakeApp, toolWaitTimeoutMs: 10 });
    const session = await bridge.loadSession();

    expect(session.mode).toBe('mcp-app');
    expect(session.source.id).toBe(sample.source.id);

    await bridge.saveDraft(session.mapping);
    expect(updateModelContext).toHaveBeenCalledTimes(1);

    const revRes = await bridge.submitRevision({
      action: 'request_revision',
      updatedMapping: session.mapping,
      userPrompt: 'Map tenantId to constant',
      manualDiffSummary: ['Modified map-1'],
    });
    expect(revRes.ok).toBe(true);
    expect(callServerTool).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'submit_review_action' }),
    );
    expect(sendMessage).toHaveBeenCalledTimes(1);

    const approveRes = await bridge.approveMapping({
      action: 'approve',
      approvedMapping: session.mapping,
    });
    expect(approveRes.ok).toBe(true);

    const diagrams = await bridge.previewDiagrams(session.mapping);
    expect(diagrams.schemaMapDsl).toContain('schemaMap');
    expect(diagrams.blockBetaDsl).toContain('block-beta');
  });
});

describe('@icm-mapper/mapper-ui state logic', () => {
  it('infers cardinality and manages manual add, edit, reject, delete, and diff summary', () => {
    expect(inferCardinality(1, 1)).toBe('1:1');
    expect(inferCardinality(2, 1)).toBe('N:1');
    expect(inferCardinality(1, 2)).toBe('1:N');
    expect(inferCardinality(0, 1)).toBe('const');

    const { source, target, mapping: initial } = createSampleSession();

    // Initially t-tenantId is an unmapped required target
    const initialStats = computeCoverageStats(source, target, initial);
    expect(initialStats.unmappedRequiredTargets.map((u) => u.nodeId)).toEqual(['t-tenantId']);

    // Add manual constant mapping for t-tenantId
    const { nextMapping: afterAdd, createdEdge } = addManualMapping(source, target, initial, {
      sourceNodeIds: [],
      targetNodeIds: ['t-tenantId'],
      transform: { kind: 'constant', defaultValue: 'tenant-default' },
      rationale: 'Inject default tenant',
    });

    const afterAddStats = computeCoverageStats(source, target, afterAdd);
    expect(afterAddStats.unmappedRequiredTargets).toHaveLength(0);

    // Edit an existing edge
    const afterEdit = updateMappingEdge(source, target, afterAdd, 'map-3', {
      transform: { kind: 'direct' },
      confidence: 'high',
      rationale: 'Updated manually',
    });

    // Reject an edge and verify diff summary
    const afterReject = removeOrRejectMappingEdge(source, target, afterEdit, 'map-5', 'reject');
    expect(afterReject.mappings.find((m) => m.id === 'map-5')?.status).toBe('rejected');

    const diffs = computeManualDiffSummary(source, target, initial, afterReject);
    expect(diffs.some((d) => d.includes('Added const mapping'))).toBe(true);
    expect(diffs.some((d) => d.includes('Modified $.customer.email -> $.billing.contactEmail'))).toBe(true);
    expect(diffs.some((d) => d.includes('status proposed -> rejected'))).toBe(true);

    // Delete newly created edge
    const afterDelete = removeOrRejectMappingEdge(source, target, afterReject, createdEdge.id, 'delete');
    expect(afterDelete.mappings.some((m) => m.id === createdEdge.id)).toBe(false);
  });

  it('filters schema tree while keeping ancestor nodes visible', () => {
    const { source } = createSampleSession();
    const visible = getMatchingNodeIds(source, 'email');
    expect(visible).not.toBeNull();
    expect(visible!.has('s-email')).toBe(true);
    expect(visible!.has('s-customer')).toBe(true);
    expect(visible!.has('s-orderId')).toBe(false);
  });
});
