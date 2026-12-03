import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  createRunId,
  createRunStore,
  ICM_RUN_PATHS,
  ingestAndNormalizeSchema,
  loadSchemaInput,
  validateLoadedSchema,
  validateMappingIR,
  type SchemaInputFormat,
  type SchemaInputSpec,
  type ValidationReport,
} from '@icm-mapper/core';
import {
  generateOpenApiOverlay,
  validateOverlay,
} from '@icm-mapper/overlay-generator';
import { Command } from 'commander';
import { parse as parseYaml } from 'yaml';
import { loadMermaidExporter } from './mermaid-adapter.js';
import { startCliReviewServer } from './serve-http.js';
import { runWalkTest } from './walk-test.js';

export interface CliIo {
  stdout: (msg: string) => void;
  stderr: (msg: string) => void;
  setExitCode: (code: number) => void;
}

const DEFAULT_IO: CliIo = {
  stdout: (msg) => process.stdout.write(`${msg}\n`),
  stderr: (msg) => process.stderr.write(`${msg}\n`),
  setExitCode: (code) => {
    process.exitCode = code;
  },
};

export function parseInputSpec(
  rawValue: string,
  opts: {
    componentRef?: string;
    format?: SchemaInputFormat;
    inline?: boolean;
  } = {},
): SchemaInputSpec {
  const trimmed = rawValue.trim();
  if (
    opts.inline ||
    trimmed.startsWith('{') ||
    trimmed.startsWith('[') ||
    trimmed.includes('\n')
  ) {
    return {
      kind: 'inline',
      content: rawValue,
      format: opts.format,
      componentRef: opts.componentRef,
    };
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return {
      kind: 'url',
      url: trimmed,
      format: opts.format,
      componentRef: opts.componentRef,
    };
  }
  return {
    kind: 'file',
    path: rawValue,
    format: opts.format,
    componentRef: opts.componentRef,
  };
}

function formatReportIssues(label: string, report: ValidationReport): string {
  const lines: string[] = [
    `${label} (${report.detectedKind}): ${report.valid ? 'VALID' : 'INVALID'}`,
  ];
  if (report.availableSchemas && report.availableSchemas.length > 0) {
    lines.push(`  Available schemas: ${report.availableSchemas.join(', ')}`);
  }
  for (const err of report.errors) {
    const loc = err.line ? ` (line ${err.line}, col ${err.column ?? 1})` : '';
    const ptr = err.jsonPointer ? ` @ ${err.jsonPointer}` : '';
    lines.push(`  [ERROR ${err.code}]${loc}${ptr}: ${err.message}`);
    if (err.suggestion) {
      lines.push(`    Suggestion: ${err.suggestion}`);
    }
  }
  for (const warn of report.warnings) {
    lines.push(`  [WARN ${warn.code}]: ${warn.message}`);
  }
  return lines.join('\n');
}

function formatValidationMarkdown(
  runId: string,
  sourceReport: ValidationReport,
  targetReport: ValidationReport,
): string {
  return [
    `# Validation Report (Run: ${runId})`,
    '',
    '```text',
    formatReportIssues('Source', sourceReport),
    formatReportIssues('Target', targetReport),
    '```',
    '',
  ].join('\n');
}

export function createCliProgram(
  io: CliIo = DEFAULT_IO,
  options: { exitOverride?: boolean } = {},
): Command {
  const program = new Command();
  program
    .name('icm-mapper')
    .description(
      'ICM Visual JSON Schema & OpenAPI Mapper CLI (Stage 01-04 + Walk Test)',
    )
    .version('0.1.0');

  if (options.exitOverride) {
    program.exitOverride();
  }

  // 1. ingest
  program
    .command('ingest')
    .description(
      'Stage 01: Load, validate, and normalize source and target schemas into a run directory.',
    )
    .requiredOption('--source <input>', 'Source schema file path, HTTP(S) URL, or inline JSON/YAML')
    .requiredOption('--target <input>', 'Target schema file path, HTTP(S) URL, or inline JSON/YAML')
    .option('--source-component <ref>', 'Component name or JSON pointer for source OpenAPI')
    .option('--target-component <ref>', 'Component name or JSON pointer for target OpenAPI')
    .option('--source-format <format>', 'Override source format (json|yaml)')
    .option('--target-format <format>', 'Override target format (json|yaml)')
    .option('--run-id <id>', 'Run identifier under runs/<run-id>')
    .option('--run <id>', 'Alias for --run-id')
    .option('--workspace <dir>', 'Workspace root directory', process.cwd())
    .option('--json', 'Output JSON summary')
    .action(async (cmdOpts) => {
      const workspaceRoot = path.resolve(String(cmdOpts.workspace));
      const runOpt = cmdOpts.runId ?? cmdOpts.run;
      const runId = runOpt ? String(runOpt) : createRunId('map');
      const store = createRunStore(workspaceRoot, runId);
      await store.ensureRunDirectories();

      const sourceSpec = parseInputSpec(String(cmdOpts.source), {
        componentRef: cmdOpts.sourceComponent,
        format: cmdOpts.sourceFormat,
      });
      const targetSpec = parseInputSpec(String(cmdOpts.target), {
        componentRef: cmdOpts.targetComponent,
        format: cmdOpts.targetFormat,
      });

      const [sourceRes, targetRes] = await Promise.all([
        ingestAndNormalizeSchema(sourceSpec, { cwd: workspaceRoot }),
        ingestAndNormalizeSchema(targetSpec, { cwd: workspaceRoot }),
      ]);

      const valid = sourceRes.report.valid && targetRes.report.valid;
      const combinedReport: ValidationReport = {
        valid,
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

      await store.writeValidationReport(
        combinedReport,
        formatValidationMarkdown(runId, sourceRes.report, targetRes.report),
      );
      if (sourceRes.ir) await store.writeSourceIR(sourceRes.ir);
      if (targetRes.ir) await store.writeTargetIR(targetRes.ir);

      const output = {
        valid,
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
      };

      if (cmdOpts.json) {
        io.stdout(JSON.stringify(output, null, 2));
      } else {
        io.stdout(`Run ID: ${runId}`);
        io.stdout(formatReportIssues('Source', sourceRes.report));
        io.stdout(formatReportIssues('Target', targetRes.report));
        if (valid) {
          io.stdout(`Saved SchemaIRs under ${store.runRoot}`);
        }
      }

      if (!valid) {
        io.setExitCode(1);
      }
    });

  // 2. validate
  program
    .command('validate')
    .description(
      'Validate a JSON Schema, OpenAPI 3.x spec, MappingIR JSON, or OpenAPI Overlay file.',
    )
    .argument('<input>', 'File path, HTTP(S) URL, or inline schema string')
    .option('--component <ref>', 'OpenAPI component name or JSON pointer')
    .option('--format <format>', 'Override input format (json|yaml)')
    .option('--inline', 'Treat input argument as inline schema content')
    .option('--mapping', 'Validate input file as MappingIR JSON')
    .option('--overlay', 'Validate input file as OpenAPI Overlay YAML/JSON')
    .option('--workspace <dir>', 'Workspace root directory', process.cwd())
    .option('--json', 'Output ValidationReport JSON')
    .action(async (inputArg: string, cmdOpts) => {
      const workspaceRoot = path.resolve(String(cmdOpts.workspace));
      let report: ValidationReport;

      if (cmdOpts.mapping || cmdOpts.overlay) {
        const resolved = path.isAbsolute(inputArg)
          ? inputArg
          : path.resolve(workspaceRoot, inputArg);
        try {
          const text = await readFile(resolved, 'utf8');
          const parsed =
            resolved.endsWith('.yaml') || resolved.endsWith('.yml')
              ? (parseYaml(text) as unknown)
              : (JSON.parse(text) as unknown);
          report = cmdOpts.mapping
            ? validateMappingIR(parsed)
            : validateOverlay(parsed);
        } catch (err) {
          report = {
            valid: false,
            detectedKind: cmdOpts.mapping ? 'mapping-ir' : 'openapi-overlay',
            errors: [
              {
                severity: 'error',
                code: 'FILE_OR_PARSE_ERROR',
                message: err instanceof Error ? err.message : String(err),
              },
            ],
            warnings: [],
          };
        }
      } else {
        const spec = parseInputSpec(inputArg, {
          componentRef: cmdOpts.component,
          format: cmdOpts.format,
          inline: Boolean(cmdOpts.inline),
        });
        const loaded = await loadSchemaInput(spec, { cwd: workspaceRoot });
        report = validateLoadedSchema(loaded).report;
      }

      if (cmdOpts.json) {
        io.stdout(JSON.stringify(report, null, 2));
      } else {
        io.stdout(formatReportIssues('Validation', report));
      }

      if (!report.valid) {
        io.setExitCode(1);
      }
    });

  // 3. serve
  program
    .command('serve')
    .description(
      'Stage 03: Start the local Contract C HTTP review bridge & web UI server for a run.',
    )
    .option('--run-id <id>', 'Run identifier under runs/<run-id>')
    .option('--run <id>', 'Alias for --run-id')
    .option('--workspace <dir>', 'Workspace root directory', process.cwd())
    .option('--port <port>', 'Port to listen on', '4173')
    .option('--host <host>', 'Host to bind', '127.0.0.1')
    .action(async (cmdOpts) => {
      const workspaceRoot = path.resolve(String(cmdOpts.workspace));
      const runOpt = cmdOpts.runId ?? cmdOpts.run;
      if (!runOpt) {
        io.stderr('Missing required option: --run-id <id> (or --run <id>)');
        io.setExitCode(1);
        return;
      }
      const runId = String(runOpt);
      const port = Number(cmdOpts.port);
      const host = String(cmdOpts.host);
      const store = createRunStore(workspaceRoot, runId);

      const [source, target, mapping] = await Promise.all([
        store.readSourceIR(),
        store.readTargetIR(),
        store.getLatestMapping(),
      ]);
      if (!source || !target || !mapping) {
        io.stderr(
          `Run "${runId}" is missing source-ir, target-ir, or mapping artifacts under ${store.runRoot}.`,
        );
        io.setExitCode(1);
        return;
      }

      const handle = await startCliReviewServer({
        workspaceRoot,
        runId,
        port,
        host,
      });
      io.stdout(`Visual Schema Mapper review bridge listening at ${handle.url}`);
      io.stdout(`Run: ${runId} (workspace: ${workspaceRoot})`);

      await new Promise<void>((resolve) => {
        const shutdown = () => {
          handle.close().finally(resolve);
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
      });
    });

  // 4. export
  program
    .command('export')
    .description(
      'Stage 04: Generate OpenAPI Overlay (YAML/JSON), Mermaid diagrams, and self-contained HTML report.',
    )
    .option('--run-id <id>', 'Run identifier under runs/<run-id>')
    .option('--run <id>', 'Alias for --run-id')
    .option('--workspace <dir>', 'Workspace root directory', process.cwd())
    .option('--overlay-version <version>', 'OpenAPI Overlay version', '1.1.0')
    .option(
      '--allow-unapproved',
      'Allow exporting review-state/proposed-mapping when approved-mapping.json is absent',
    )
    .option('--json', 'Output JSON summary')
    .action(async (cmdOpts) => {
      const workspaceRoot = path.resolve(String(cmdOpts.workspace));
      const runOpt = cmdOpts.runId ?? cmdOpts.run;
      if (!runOpt) {
        io.stderr('Missing required option: --run-id <id> (or --run <id>)');
        io.setExitCode(1);
        return;
      }
      const runId = String(runOpt);
      const store = createRunStore(workspaceRoot, runId);

      const [source, target, validationReport, approved, latest] =
        await Promise.all([
          store.readSourceIR(),
          store.readTargetIR(),
          store.readValidationReport(),
          store.readApprovedMapping(),
          store.getLatestMapping(),
        ]);

      if (!source || !target) {
        io.stderr(`Run "${runId}" is missing source-ir or target-ir.`);
        io.setExitCode(1);
        return;
      }

      const mapping = cmdOpts.allowUnapproved ? latest : approved;
      if (!mapping) {
        io.stderr(
          `Run "${runId}" has no approved-mapping.json. Approve the mapping first or pass --allow-unapproved.`,
        );
        io.setExitCode(1);
        return;
      }

      const overlayResult = generateOpenApiOverlay({
        sourceRaw: source.rawDocument,
        source,
        target,
        mapping,
        overlayVersion: String(cmdOpts.overlayVersion),
      });
      const overlayValidation = validateOverlay(overlayResult.overlay);
      if (!overlayValidation.valid) {
        io.stderr(formatReportIssues('Overlay Validation', overlayValidation));
        io.setExitCode(1);
        return;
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
        runId,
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

      const summary = {
        ok: true,
        runId,
        appliedActionCount: overlayResult.appliedActionCount,
        verifiedTargetMatches: overlayResult.verifiedTargetMatches,
        usedFallbackExporter: Boolean(exporter.isFallback),
        writtenFiles,
      };

      if (cmdOpts.json) {
        io.stdout(JSON.stringify(summary, null, 2));
      } else {
        io.stdout(`Exported Stage 04 artifacts for run "${runId}":`);
        for (const f of writtenFiles) {
          io.stdout(`  - ${f}`);
        }
      }
    });

  // 5. walk-test
  program
    .command('walk-test')
    .description(
      'Validate ICM structure: AGENTS.md & CLAUDE.md <= 60 lines, CONTEXT.md, 4 stage contracts, and referenced paths.',
    )
    .option('--workspace <dir>', 'Workspace root directory', process.cwd())
    .option('--json', 'Output JSON results')
    .action(async (cmdOpts) => {
      const workspaceRoot = path.resolve(String(cmdOpts.workspace));
      const result = await runWalkTest(workspaceRoot);

      if (cmdOpts.json) {
        io.stdout(JSON.stringify(result, null, 2));
      } else {
        io.stdout(`ICM Walk Test (${result.workspaceRoot}):`);
        for (const check of result.checks) {
          io.stdout(
            `  [${check.passed ? 'PASS' : 'FAIL'}] ${check.name} — ${check.details}`,
          );
        }
      }

      if (!result.passed) {
        io.setExitCode(1);
      }
    });

  return program;
}

export async function runCli(
  argv: string[],
  io: CliIo = DEFAULT_IO,
  options: { exitOverride?: boolean } = {},
): Promise<void> {
  const program = createCliProgram(io, options);
  await program.parseAsync(argv);
}
