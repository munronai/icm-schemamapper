import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  createRunId,
  createRunStore,
  ICM_RUN_PATHS,
  ingestAndNormalizeSchema,
  validateMappingIR,
  validateReviewAction,
  type ApproveMappingPayload,
  type MappingIR,
  type RequestRevisionPayload,
  type SchemaInputSpec,
  type ValidationReport,
} from '@icm-mapper/core';
import {
  generateOpenApiOverlay,
  validateOverlay,
} from '@icm-mapper/overlay-generator';
import { z } from 'zod';
import {
  createReviewHttpServer,
  type ReviewHttpServerHandle,
} from './http-server.js';
import { loadMermaidExporter } from './mermaid-adapter.js';

export const UI_RESOURCE_URI = 'ui://schema-mapper/app.html';
export const UI_MIME_TYPE = 'text/html;profile=mcp-app';

const SchemaInputSpecZod = z.object({
  kind: z.enum(['inline', 'file', 'url']),
  content: z.string().optional(),
  path: z.string().optional(),
  url: z.string().optional(),
  format: z.enum(['json', 'yaml']).optional(),
  componentRef: z.string().optional(),
});

function formatValidationMarkdown(
  runId: string,
  sourceReport: ValidationReport,
  targetReport: ValidationReport,
): string {
  const formatIssues = (label: string, report: ValidationReport) => {
    const lines = [
      `## ${label} (${report.detectedKind}) — ${report.valid ? 'VALID' : 'INVALID'}`,
    ];
    if (report.availableSchemas && report.availableSchemas.length > 0) {
      lines.push(`- Available schemas: ${report.availableSchemas.join(', ')}`);
    }
    for (const err of report.errors) {
      const loc = err.line ? ` (line ${err.line}, col ${err.column ?? 1})` : '';
      lines.push(`- [ERROR ${err.code}]${loc} ${err.message}`);
    }
    for (const warn of report.warnings) {
      lines.push(`- [WARN ${warn.code}] ${warn.message}`);
    }
    return lines.join('\n');
  };

  return [
    `# Validation Report (Run: ${runId})`,
    '',
    formatIssues('Source Schema', sourceReport),
    '',
    formatIssues('Target Schema', targetReport),
    '',
  ].join('\n');
}

function formatProposedMappingMarkdown(mapping: MappingIR): string {
  const rows = mapping.mappings.map(
    (m) =>
      `| ${m.id} | ${m.sourceNodeIds.join(', ') || '_const_'} | ${m.targetNodeIds.join(', ')} | ${m.cardinality} | ${m.transform.kind} | ${m.confidence} | ${m.status} |`,
  );
  return [
    `# Proposed Mapping (Run: ${mapping.runId}, Revision ${mapping.revision})`,
    '',
    '| ID | Source | Target | Cardinality | Transform | Confidence | Status |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...rows,
    '',
    `- Unmapped Source: ${mapping.unmappedSource.length}`,
    `- Unmapped Target: ${mapping.unmappedTarget.length}`,
    '',
  ].join('\n');
}

function buildFallbackMcpAppHtml(mcpAppPath: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>ICM Visual Schema Mapper</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; margin: 2rem; color: #1f2937; background: #f9fafb; }
    .card { background: #fff; border: 1px solid #e5e7eb; border-radius: 10px; padding: 1.5rem; max-width: 680px; }
    code { background: #f3f4f6; padding: 0.15rem 0.35rem; border-radius: 4px; }
  </style>
</head>
<body>
  <div class="card">
    <h1>ICM Visual Schema Mapper</h1>
    <p>The single-file MCP App UI bundle has not been built yet at:</p>
    <p><code>${mcpAppPath}</code></p>
    <p>Build it with <code>npm run build -w @icm-mapper/mapper-ui</code> and reopen the visual mapper.</p>
  </div>
</body>
</html>`;
}

function registerTypedTool<T extends z.ZodRawShape>(
  server: McpServer,
  name: string,
  config: {
    title?: string;
    description?: string;
    inputSchema: T;
    _meta?: Record<string, unknown>;
  },
  handler: (
    args: z.infer<z.ZodObject<T>>,
  ) => Promise<CallToolResult> | CallToolResult,
): void {
  // Bypass @modelcontextprotocol/sdk zod-compat v3/v4 union conditional type explosion
  (
    server.registerTool as unknown as (
      toolName: string,
      toolConfig: unknown,
      cb: unknown,
    ) => unknown
  )(name, config, handler);
}

export interface MapperMcpServerOptions {
  workspaceRoot?: string;
}

export interface MapperMcpServerHandle {
  server: McpServer;
  workspaceRoot: string;
  close(): Promise<void>;
}

/**
 * Creates and configures the ICM Visual Schema Mapper MCP Server with all Stage 01-04 tools and UI resource.
 */
export function createMapperMcpServer(
  options: MapperMcpServerOptions = {},
): MapperMcpServerHandle {
  const defaultWorkspaceRoot = path.resolve(
    options.workspaceRoot ?? process.cwd(),
  );
  const activeBridges = new Map<string, ReviewHttpServerHandle>();

  const server = new McpServer({
    name: 'icm-schema-mapper',
    version: '0.1.0',
  });

  // MCP App UI Resource
  server.registerResource(
    'schema-mapper-ui',
    UI_RESOURCE_URI,
    {
      title: 'ICM Visual Schema Mapper UI',
      description: 'Interactive dual-pane JSON Schema / OpenAPI visual mapper.',
      mimeType: UI_MIME_TYPE,
    },
    async () => {
      const mcpAppHtmlPath = path.join(
        defaultWorkspaceRoot,
        'apps',
        'mapper-ui',
        'dist',
        'mcp-app',
        'index.html',
      );
      let html: string;
      try {
        html = await readFile(mcpAppHtmlPath, 'utf8');
      } catch {
        html = buildFallbackMcpAppHtml(mcpAppHtmlPath);
      }
      return {
        contents: [
          {
            uri: UI_RESOURCE_URI,
            mimeType: UI_MIME_TYPE,
            text: html,
          },
        ],
      };
    },
  );

  // Tool 1: ingest_and_validate_schemas
  registerTypedTool(
    server,
    'ingest_and_validate_schemas',
    {
      title: 'Ingest & Validate Schemas',
      description:
        'Stage 01: Load, validate, and normalize source and target JSON Schema or OpenAPI 3.x documents into SchemaIR artifacts.',
      inputSchema: {
        workspaceRoot: z.string().optional(),
        runId: z.string().optional(),
        source: SchemaInputSpecZod,
        target: SchemaInputSpecZod,
        sourceId: z.string().optional(),
        targetId: z.string().optional(),
      },
    },
    async (args) => {
      const root = path.resolve(args.workspaceRoot ?? defaultWorkspaceRoot);
      const runId = args.runId ?? createRunId('map');
      const store = createRunStore(root, runId);
      await store.ensureRunDirectories();

      const [sourceRes, targetRes] = await Promise.all([
        ingestAndNormalizeSchema(args.source as SchemaInputSpec, {
          cwd: root,
          id: args.sourceId,
        }),
        ingestAndNormalizeSchema(args.target as SchemaInputSpec, {
          cwd: root,
          id: args.targetId,
        }),
      ]);

      const combinedValid = sourceRes.report.valid && targetRes.report.valid;
      const combinedReport: ValidationReport = {
        valid: combinedValid,
        detectedKind: `${sourceRes.report.detectedKind} -> ${targetRes.report.detectedKind}`,
        availableSchemas:
          sourceRes.report.availableSchemas ?? targetRes.report.availableSchemas,
        errors: [
          ...sourceRes.report.errors.map((e) => ({
            ...e,
            message: `[source] ${e.message}`,
          })),
          ...targetRes.report.errors.map((e) => ({
            ...e,
            message: `[target] ${e.message}`,
          })),
        ],
        warnings: [
          ...sourceRes.report.warnings.map((w) => ({
            ...w,
            message: `[source] ${w.message}`,
          })),
          ...targetRes.report.warnings.map((w) => ({
            ...w,
            message: `[target] ${w.message}`,
          })),
        ],
      };

      const md = formatValidationMarkdown(
        runId,
        sourceRes.report,
        targetRes.report,
      );
      await store.writeValidationReport(combinedReport, md);

      if (sourceRes.ir) {
        await store.writeSourceIR(sourceRes.ir);
      }
      if (targetRes.ir) {
        await store.writeTargetIR(targetRes.ir);
      }

      const summary = {
        valid: combinedValid,
        runId,
        runRoot: store.runRoot,
        sourceReport: sourceRes.report,
        targetReport: targetRes.report,
        sourceIrPath: sourceRes.ir
          ? store.resolve(ICM_RUN_PATHS.ingestValidate.sourceIr)
          : undefined,
        targetIrPath: targetRes.ir
          ? store.resolve(ICM_RUN_PATHS.ingestValidate.targetIr)
          : undefined,
        validationReportPath: store.resolve(
          ICM_RUN_PATHS.ingestValidate.validationReportJson,
        ),
      };

      return {
        isError: !combinedValid,
        content: [{ type: 'text', text: JSON.stringify(summary, null, 2) }],
      };
    },
  );

  // Tool 2: get_stage_context
  registerTypedTool(
    server,
    'get_stage_context',
    {
      title: 'Get ICM Stage Context',
      description:
        'Read the ICM Layer 1 CONTEXT.md or Layer 2 stage CONTEXT.md contract and optional run artifact status.',
      inputSchema: {
        workspaceRoot: z.string().optional(),
        stage: z
          .enum([
            'root',
            '01',
            '02',
            '03',
            '04',
            '01_ingest-validate',
            '02_propose-mapping',
            '03_visual-review',
            '04_export-artifacts',
          ])
          .default('root'),
        runId: z.string().optional(),
      },
    },
    async (args) => {
      const root = path.resolve(args.workspaceRoot ?? defaultWorkspaceRoot);
      const stageMap: Record<string, string> = {
        root: 'CONTEXT.md',
        '01': 'stages/01_ingest-validate/CONTEXT.md',
        '01_ingest-validate': 'stages/01_ingest-validate/CONTEXT.md',
        '02': 'stages/02_propose-mapping/CONTEXT.md',
        '02_propose-mapping': 'stages/02_propose-mapping/CONTEXT.md',
        '03': 'stages/03_visual-review/CONTEXT.md',
        '03_visual-review': 'stages/03_visual-review/CONTEXT.md',
        '04': 'stages/04_export-artifacts/CONTEXT.md',
        '04_export-artifacts': 'stages/04_export-artifacts/CONTEXT.md',
      };
      const relPath = stageMap[args.stage] ?? 'CONTEXT.md';
      const fullPath = path.join(root, relPath);
      let contextText: string;
      try {
        contextText = await readFile(fullPath, 'utf8');
      } catch {
        contextText = `Context file "${relPath}" was not found at ${fullPath}.`;
      }

      let runStatus: Record<string, boolean> | undefined;
      if (args.runId) {
        const store = createRunStore(root, args.runId);
        runStatus = {
          sourceIr: await store.exists(ICM_RUN_PATHS.ingestValidate.sourceIr),
          targetIr: await store.exists(ICM_RUN_PATHS.ingestValidate.targetIr),
          validationReport: await store.exists(
            ICM_RUN_PATHS.ingestValidate.validationReportJson,
          ),
          proposedMapping: await store.exists(
            ICM_RUN_PATHS.proposeMapping.proposedMappingJson,
          ),
          reviewState: await store.exists(
            ICM_RUN_PATHS.visualReview.reviewStateJson,
          ),
          revisionRequest: await store.exists(
            ICM_RUN_PATHS.visualReview.revisionRequestJson,
          ),
          approvedMapping: await store.exists(
            ICM_RUN_PATHS.visualReview.approvedMappingJson,
          ),
          overlayYaml: await store.exists(
            ICM_RUN_PATHS.exportArtifacts.overlayYaml,
          ),
        };
      }

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                contextPath: relPath,
                content: contextText,
                ...(runStatus ? { runId: args.runId, artifacts: runStatus } : {}),
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // Tool 3: save_proposed_mapping
  registerTypedTool(
    server,
    'save_proposed_mapping',
    {
      title: 'Save Proposed Mapping',
      description:
        'Stage 02: Validate and persist a MappingIR proposal to proposed-mapping.json and review-state.json.',
      inputSchema: {
        workspaceRoot: z.string().optional(),
        runId: z.string().min(1),
        mapping: z.record(z.unknown()),
      },
    },
    async (args) => {
      const root = path.resolve(args.workspaceRoot ?? defaultWorkspaceRoot);
      const validation = validateMappingIR(args.mapping);
      if (!validation.valid) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: false,
                  error: 'MappingIR validation failed.',
                  issues: validation.errors,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const mapping = args.mapping as unknown as MappingIR;
      const store = createRunStore(root, args.runId);
      await store.ensureRunDirectories();
      const proposedPath = await store.writeProposedMapping(
        mapping,
        formatProposedMappingMarkdown(mapping),
      );
      const reviewStatePath = await store.writeReviewState(mapping);

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                runId: args.runId,
                revision: mapping.revision,
                proposedMappingPath: proposedPath,
                reviewStatePath,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  // Tool 4: open_visual_mapper (MCP App entrypoint)
  registerTypedTool(
    server,
    'open_visual_mapper',
    {
      title: 'Open Visual Schema Mapper',
      description:
        'Stage 03: Open the interactive visual schema mapper UI with Source SchemaIR, Target SchemaIR, and latest MappingIR.',
      inputSchema: {
        workspaceRoot: z.string().optional(),
        runId: z.string().min(1),
        mode: z.enum(['mcp-app', 'web']).optional(),
        startWebBridge: z.boolean().optional(),
      },
      _meta: {
        ui: {
          resourceUri: UI_RESOURCE_URI,
        },
        'com.google.antigravity/ui': {
          entrypoints: [
            { type: 'aux_pane', title: 'Schema Mapper' },
            { type: 'global', title: 'Schema Mapper' },
          ],
        },
      },
    },
    async (args) => {
      const root = path.resolve(args.workspaceRoot ?? defaultWorkspaceRoot);
      const store = createRunStore(root, args.runId);
      const [source, target, mapping] = await Promise.all([
        store.readSourceIR(),
        store.readTargetIR(),
        store.getLatestMapping(),
      ]);

      if (!source || !target || !mapping) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: false,
                  error: `Run "${args.runId}" is missing source-ir, target-ir, or mapping artifacts. Complete Stages 01 and 02 first.`,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const mode = args.mode ?? 'mcp-app';
      let webUrl: string | undefined;
      if (mode === 'web' || args.startWebBridge) {
        const key = `${root}::${args.runId}`;
        let bridge = activeBridges.get(key);
        if (!bridge) {
          bridge = await createReviewHttpServer({
            workspaceRoot: root,
            runId: args.runId,
            port: 0,
          });
          activeBridges.set(key, bridge);
        }
        webUrl = bridge.url;
      }

      const payload = {
        source,
        target,
        mapping,
        mode,
        resourceUri: UI_RESOURCE_URI,
        ...(webUrl ? { webUrl } : {}),
      };

      return {
        content: [{ type: 'text', text: JSON.stringify(payload) }],
        structuredContent: payload,
      };
    },
  );

  // Tool 5: submit_review_action
  registerTypedTool(
    server,
    'submit_review_action',
    {
      title: 'Submit Review Action',
      description:
        'Stage 03: Persist a user review action (request_revision or approve) from the visual schema mapper.',
      inputSchema: {
        workspaceRoot: z.string().optional(),
        runId: z.string().min(1).optional(),
        payload: z.record(z.unknown()).optional(),
        action: z.enum(['request_revision', 'approve']).optional(),
        updatedMapping: z.record(z.unknown()).optional(),
        userPrompt: z.string().optional(),
        manualDiffSummary: z.array(z.string()).optional(),
        approvedMapping: z.record(z.unknown()).optional(),
      },
    },
    async (args) => {
      const root = path.resolve(args.workspaceRoot ?? defaultWorkspaceRoot);
      const rawPayload: unknown =
        args.payload ??
        (args.action === 'request_revision'
          ? {
              action: 'request_revision',
              updatedMapping: args.updatedMapping,
              userPrompt: args.userPrompt ?? '',
              manualDiffSummary: args.manualDiffSummary ?? [],
            }
          : args.action === 'approve'
            ? {
                action: 'approve',
                approvedMapping: args.approvedMapping,
              }
            : undefined);

      const validation = validateReviewAction(rawPayload);
      if (!validation.valid) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: false,
                  error: 'Invalid ReviewActionPayload.',
                  issues: validation.errors,
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const typedAction = rawPayload as RequestRevisionPayload | ApproveMappingPayload;
      const resolvedRunId =
        args.runId ??
        (typedAction.action === 'request_revision'
          ? typedAction.updatedMapping.runId
          : typedAction.approvedMapping.runId);

      if (!resolvedRunId) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify(
                {
                  ok: false,
                  error: 'Missing runId on submit_review_action.',
                },
                null,
                2,
              ),
            },
          ],
        };
      }

      const store = createRunStore(root, resolvedRunId);
      await store.ensureRunDirectories();

      if (typedAction.action === 'request_revision') {
        await store.writeReviewState(typedAction.updatedMapping);
        const revisionFile = await store.writeRevisionRequest(typedAction);
        const resultPayload = {
          ok: true,
          action: 'request_revision' as const,
          runId: resolvedRunId,
          revisionFile,
          nextStage: '02_propose-mapping',
        };
        return {
          content: [
            {
              type: 'text',
              text: JSON.stringify(resultPayload, null, 2),
            },
          ],
          structuredContent: resultPayload,
        };
      }

      await store.writeReviewState(typedAction.approvedMapping);
      const approvedFile = await store.writeApprovedMapping(
        typedAction.approvedMapping,
      );
      const resultPayload = {
        ok: true,
        action: 'approve' as const,
        runId: resolvedRunId,
        approvedFile,
        nextStage: '04_export-artifacts',
      };
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(resultPayload, null, 2),
          },
        ],
        structuredContent: resultPayload,
      };
    },
  );

  // Tool 6: export_final_artifacts
  registerTypedTool(
    server,
    'export_final_artifacts',
    {
      title: 'Export Final Mapping Artifacts',
      description:
        'Stage 04: Generate OpenAPI Overlay (YAML/JSON), Mermaid schemaMap & block-beta diagrams, and self-contained HTML report.',
      inputSchema: {
        workspaceRoot: z.string().optional(),
        runId: z.string().min(1),
        overlayVersion: z.string().optional(),
        allowUnapproved: z.boolean().optional(),
      },
    },
    async (args) => {
      const root = path.resolve(args.workspaceRoot ?? defaultWorkspaceRoot);
      const store = createRunStore(root, args.runId);

      const [source, target, validationReport, approved, latest] =
        await Promise.all([
          store.readSourceIR(),
          store.readTargetIR(),
          store.readValidationReport(),
          store.readApprovedMapping(),
          store.getLatestMapping(),
        ]);

      if (!source || !target) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                error: `Run "${args.runId}" is missing source-ir or target-ir.`,
              }),
            },
          ],
        };
      }

      const mapping = args.allowUnapproved ? latest : approved;
      if (!mapping) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                error: `Run "${args.runId}" has no approved-mapping.json. Approve the mapping in Stage 03 first (or pass allowUnapproved: true).`,
              }),
            },
          ],
        };
      }

      const overlayResult = generateOpenApiOverlay({
        sourceRaw: source.rawDocument,
        source,
        target,
        mapping,
        overlayVersion: args.overlayVersion ?? '1.1.0',
      });
      const overlayValidation = validateOverlay(overlayResult.overlay);
      if (!overlayValidation.valid) {
        return {
          isError: true,
          content: [
            {
              type: 'text',
              text: JSON.stringify({
                ok: false,
                error: 'Generated OpenAPI Overlay failed validation.',
                issues: overlayValidation.errors,
              }),
            },
          ],
        };
      }

      const exporter = await loadMermaidExporter({ allowFallback: true });
      const schemaMapDsl = exporter.serializeSchemaMapDsl(
        source,
        target,
        mapping,
      );
      const blockBetaDsl = exporter.serializeBlockBetaDsl(
        source,
        target,
        mapping,
      );
      const svg = exporter.renderSchemaMapSvg
        ? exporter.renderSchemaMapSvg(schemaMapDsl)
        : undefined;
      const mappingReportHtml = exporter.renderFinalHtmlReport({
        runId: args.runId,
        source,
        target,
        mapping,
        validationReport: validationReport ?? undefined,
        overlay: overlayResult,
        diagrams: {
          schemaMapDsl,
          blockBetaDsl,
          svg,
          warnings: [],
        },
      });

      const writtenFiles = await store.writeExportArtifacts({
        overlayYaml: overlayResult.yaml,
        overlayJson: overlayResult.json,
        schemaMapMmd: schemaMapDsl,
        fallbackMmd: blockBetaDsl,
        mappingReportHtml,
      });

      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify(
              {
                ok: true,
                runId: args.runId,
                appliedActionCount: overlayResult.appliedActionCount,
                verifiedTargetMatches: overlayResult.verifiedTargetMatches,
                usedFallbackExporter: Boolean(exporter.isFallback),
                writtenFiles,
              },
              null,
              2,
            ),
          },
        ],
      };
    },
  );

  return {
    server,
    workspaceRoot: defaultWorkspaceRoot,
    async close() {
      await Promise.all(
        Array.from(activeBridges.values()).map((h) => h.close()),
      );
      activeBridges.clear();
      await server.close();
    },
  };
}

export async function startStdioMcpServer(
  options: MapperMcpServerOptions = {},
): Promise<MapperMcpServerHandle> {
  const handle = createMapperMcpServer(options);
  const transport = new StdioServerTransport();
  await handle.server.connect(transport);
  return handle;
}
