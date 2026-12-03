import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { MappingIR } from '@icm-mapper/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  createMapperMcpServer,
  createReviewHttpServer,
  UI_MIME_TYPE,
  UI_RESOURCE_URI,
} from '../src/index.js';

const tempDirs: string[] = [];

async function invokeHttpHandler(
  server: EventEmitter,
  method: string,
  url: string,
  body?: unknown,
): Promise<{ status: number; body: string }> {
  const req = Readable.from(
    body !== undefined ? [Buffer.from(JSON.stringify(body))] : [],
  ) as unknown as IncomingMessage;
  req.method = method;
  req.url = url;
  req.headers = { 'content-type': 'application/json' };

  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    const headers: Record<string, string> = {};
    let finished = false;
    const res = {
      statusCode: 200,
      setHeader(name: string, val: string) {
        headers[name.toLowerCase()] = val;
      },
      getHeader(name: string) {
        return headers[name.toLowerCase()];
      },
      end(chunk?: unknown) {
        if (chunk !== undefined) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        if (!finished) {
          finished = true;
          resolve({
            status: res.statusCode,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        }
      },
    } as unknown as ServerResponse;

    server.emit('request', req, res);
  });
}

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('@icm-mapper/mcp-server', () => {
  it('exposes tools, ui:// resource, and executes Stage 01->04 flow over MCP', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'icm-mcp-'));
    tempDirs.push(workspace);

    const handle = createMapperMcpServer({ workspaceRoot: workspace });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] =
      InMemoryTransport.createLinkedPair();

    await Promise.all([
      handle.server.connect(serverTransport),
      client.connect(clientTransport),
    ]);

    try {
      const toolsRes = await client.listTools();
      const toolNames = toolsRes.tools.map((t) => t.name);
      expect(toolNames).toEqual(
        expect.arrayContaining([
          'ingest_and_validate_schemas',
          'get_stage_context',
          'save_proposed_mapping',
          'open_visual_mapper',
          'submit_review_action',
          'export_final_artifacts',
        ]),
      );

      const openVisualTool = toolsRes.tools.find(
        (t) => t.name === 'open_visual_mapper',
      );
      expect(openVisualTool?._meta).toEqual({
        ui: { resourceUri: UI_RESOURCE_URI },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Schema Mapper' },
            { type: 'global', title: 'Schema Mapper' },
          ],
        },
      });

      const resourcesRes = await client.listResources();
      const uiRes = resourcesRes.resources.find(
        (r) => r.uri === UI_RESOURCE_URI,
      );
      expect(uiRes?.mimeType).toBe(UI_MIME_TYPE);

      const readUi = await client.readResource({ uri: UI_RESOURCE_URI });
      expect(readUi.contents[0]?.mimeType).toBe(UI_MIME_TYPE);
      expect(
        ((readUi.contents[0] as { text?: string })?.text ?? '').toLowerCase(),
      ).toContain('<!doctype html>');

      // Stage 01: ingest
      const ingestRes = await client.callTool({
        name: 'ingest_and_validate_schemas',
        arguments: {
          runId: 'run-mcp-1',
          source: {
            kind: 'inline',
            content: JSON.stringify({
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              title: 'Src',
              type: 'object',
              required: ['id'],
              properties: { id: { type: 'string' }, oldName: { type: 'string' } },
            }),
          },
          target: {
            kind: 'inline',
            content: JSON.stringify({
              $schema: 'https://json-schema.org/draft/2020-12/schema',
              title: 'Tgt',
              type: 'object',
              required: ['id', 'newName'],
              properties: { id: { type: 'string' }, newName: { type: 'string' } },
            }),
          },
        },
      });
      expect(ingestRes.isError).toBe(false);

      // Stage 02: save_proposed_mapping
      const mapping: MappingIR = {
        version: '1.0',
        runId: 'run-mcp-1',
        revision: 0,
        sourceId: 'src',
        targetId: 'tgt',
        mappings: [
          {
            id: 'm1',
            sourceNodeIds: ['root.id'],
            targetNodeIds: ['root.id'],
            cardinality: '1:1',
            transform: { kind: 'direct' },
            confidence: 'high',
            origin: 'llm',
            status: 'proposed',
          },
          {
            id: 'm2',
            sourceNodeIds: ['root.oldName'],
            targetNodeIds: ['root.newName'],
            cardinality: '1:1',
            transform: { kind: 'direct' },
            confidence: 'medium',
            origin: 'llm',
            status: 'proposed',
          },
        ],
        unmappedSource: [],
        unmappedTarget: [],
      };
      const saveRes = await client.callTool({
        name: 'save_proposed_mapping',
        arguments: { runId: 'run-mcp-1', mapping },
      });
      expect(saveRes.isError).not.toBe(true);

      // Stage 03: open_visual_mapper
      const openRes = await client.callTool({
        name: 'open_visual_mapper',
        arguments: { runId: 'run-mcp-1', mode: 'mcp-app' },
      });
      expect(openRes.isError).not.toBe(true);

      // Stage 04 before approval should fail
      const premExport = await client.callTool({
        name: 'export_final_artifacts',
        arguments: { runId: 'run-mcp-1' },
      });
      expect(premExport.isError).toBe(true);

      // Stage 03: approve
      const approveRes = await client.callTool({
        name: 'submit_review_action',
        arguments: {
          runId: 'run-mcp-1',
          payload: {
            action: 'approve',
            approvedMapping: {
              ...mapping,
              revision: 1,
              mappings: mapping.mappings.map((m) => ({
                ...m,
                status: 'accepted',
              })),
            },
          },
        },
      });
      expect(approveRes.isError).not.toBe(true);

      // Stage 04: export
      const exportRes = await client.callTool({
        name: 'export_final_artifacts',
        arguments: { runId: 'run-mcp-1' },
      });
      expect(exportRes.isError).not.toBe(true);
      const exportData = JSON.parse(
        (exportRes.content[0] as { text: string }).text,
      ) as { ok: boolean; writtenFiles: string[] };
      expect(exportData.ok).toBe(true);
      expect(exportData.writtenFiles).toHaveLength(5);
    } finally {
      await client.close();
      await handle.close();
    }
  });

  it('serves Contract C REST bridge endpoints via createReviewHttpServer', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'icm-http-'));
    tempDirs.push(workspace);

    const mcpHandle = createMapperMcpServer({ workspaceRoot: workspace });
    const client = new Client({ name: 'seed-client', version: '1.0.0' });
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpHandle.server.connect(st), client.connect(ct)]);

    const mapping: MappingIR = {
      version: '1.0',
      runId: 'run-http-1',
      revision: 0,
      sourceId: 'src',
      targetId: 'tgt',
      mappings: [
        {
          id: 'm1',
          sourceNodeIds: ['root.id'],
          targetNodeIds: ['root.id'],
          cardinality: '1:1',
          transform: { kind: 'direct' },
          confidence: 'high',
          origin: 'llm',
          status: 'proposed',
        },
      ],
      unmappedSource: [],
      unmappedTarget: [],
    };

    await client.callTool({
      name: 'ingest_and_validate_schemas',
      arguments: {
        runId: 'run-http-1',
        source: {
          kind: 'inline',
          content: JSON.stringify({
            type: 'object',
            properties: { id: { type: 'string' } },
          }),
        },
        target: {
          kind: 'inline',
          content: JSON.stringify({
            type: 'object',
            properties: { id: { type: 'string' } },
          }),
        },
      },
    });
    await client.callTool({
      name: 'save_proposed_mapping',
      arguments: { runId: 'run-http-1', mapping },
    });
    await client.close();
    await mcpHandle.close();

    const httpHandle = await createReviewHttpServer({
      workspaceRoot: workspace,
      runId: 'run-http-1',
      port: 0,
    });

    try {
      const sessionRes = await invokeHttpHandler(
        httpHandle.server,
        'GET',
        '/api/session',
      );
      expect(sessionRes.status).toBe(200);
      const sessionJson = JSON.parse(sessionRes.body) as {
        mode: string;
        mapping: MappingIR;
      };
      expect(sessionJson.mode).toBe('web');
      expect(sessionJson.mapping.runId).toBe('run-http-1');

      const draftRes = await invokeHttpHandler(
        httpHandle.server,
        'PUT',
        '/api/draft',
        { ...mapping, revision: 1 },
      );
      expect(draftRes.status).toBe(200);
      expect((JSON.parse(draftRes.body) as { savedAt: string }).savedAt).toBeTruthy();

      const previewRes = await invokeHttpHandler(
        httpHandle.server,
        'POST',
        '/api/preview',
        { mapping },
      );
      expect(previewRes.status).toBe(200);
      const previewJson = JSON.parse(previewRes.body) as {
        schemaMapDsl: string;
        blockBetaDsl: string;
      };
      expect(previewJson.schemaMapDsl).toContain('schemaMap');
      expect(previewJson.blockBetaDsl).toContain('block-beta');

      const revRes = await invokeHttpHandler(
        httpHandle.server,
        'POST',
        '/api/revision',
        {
          action: 'request_revision',
          updatedMapping: { ...mapping, revision: 1 },
          userPrompt: 'Check uuid format',
          manualDiffSummary: ['Updated m1'],
        },
      );
      expect(revRes.status).toBe(200);
      expect((JSON.parse(revRes.body) as { ok: boolean }).ok).toBe(true);

      const appRes = await invokeHttpHandler(
        httpHandle.server,
        'POST',
        '/api/approve',
        {
          action: 'approve',
          approvedMapping: { ...mapping, revision: 2 },
        },
      );
      expect(appRes.status).toBe(200);
      expect((JSON.parse(appRes.body) as { ok: boolean }).ok).toBe(true);

      const rootHtml = await invokeHttpHandler(httpHandle.server, 'GET', '/');
      expect(rootHtml.status).toBe(200);
      expect(rootHtml.body.toLowerCase()).toContain('<!doctype html>');
    } finally {
      await httpHandle.close();
    }
  });
});
