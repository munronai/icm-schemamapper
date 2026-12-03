import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createRunStore, ICM_RUN_PATHS, type MappingIR } from '@icm-mapper/core';
import { afterEach, describe, expect, it } from 'vitest';
import {
  runCli,
  runWalkTest,
  startCliReviewServer,
  type CliIo,
} from '../src/index.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

function createMemoryIo() {
  const out: string[] = [];
  const err: string[] = [];
  let exitCode = 0;
  const io: CliIo = {
    stdout: (msg) => out.push(msg),
    stderr: (msg) => err.push(msg),
    setExitCode: (code) => {
      exitCode = code;
    },
  };
  return {
    io,
    getStdout: () => out.join('\n'),
    getStderr: () => err.join('\n'),
    getExitCode: () => exitCode,
  };
}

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

describe('@icm-mapper/cli', () => {
  it('runs ingest, validate, and export end-to-end', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'icm-cli-'));
    tempDirs.push(workspace);

    const srcFile = path.join(workspace, 'source.json');
    const tgtFile = path.join(workspace, 'target.yaml');
    await writeFile(
      srcFile,
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        title: 'CustomerV1',
        type: 'object',
        required: ['id'],
        properties: {
          id: { type: 'string' },
          fullName: { type: 'string' },
        },
      }),
      'utf8',
    );
    await writeFile(
      tgtFile,
      `openapi: "3.1.0"
info:
  title: Customer API
  version: "2.0"
components:
  schemas:
    CustomerV2:
      type: object
      required:
        - id
        - name
      properties:
        id:
          type: string
          format: uuid
        name:
          type: string
    Extra:
      type: object
`,
      'utf8',
    );

    // 1. validate ambiguous OpenAPI without --component -> fails
    const ambIo = createMemoryIo();
    await runCli(
      ['node', 'icm-mapper', 'validate', tgtFile, '--json'],
      ambIo.io,
      { exitOverride: true },
    );
    expect(ambIo.getExitCode()).toBe(1);
    expect(ambIo.getStdout()).toContain('CustomerV2');

    // 2. validate with --component -> passes
    const valIo = createMemoryIo();
    await runCli(
      [
        'node',
        'icm-mapper',
        'validate',
        tgtFile,
        '--component',
        'CustomerV2',
        '--json',
      ],
      valIo.io,
      { exitOverride: true },
    );
    expect(valIo.getExitCode()).toBe(0);

    // 3. ingest -> writes source-ir, target-ir, validation-report
    const ingIo = createMemoryIo();
    await runCli(
      [
        'node',
        'icm-mapper',
        'ingest',
        '--source',
        srcFile,
        '--target',
        tgtFile,
        '--target-component',
        '#/components/schemas/CustomerV2',
        '--run-id',
        'cli-run-1',
        '--workspace',
        workspace,
        '--json',
      ],
      ingIo.io,
      { exitOverride: true },
    );
    expect(ingIo.getExitCode()).toBe(0);

    const store = createRunStore(workspace, 'cli-run-1');
    const srcIr = await store.readSourceIR();
    const tgtIr = await store.readTargetIR();
    expect(srcIr?.title).toBe('CustomerV1');
    expect(tgtIr?.title).toBe('CustomerV2');

    // 4. export without approved-mapping -> fails
    const unapprovedIo = createMemoryIo();
    await runCli(
      [
        'node',
        'icm-mapper',
        'export',
        '--run-id',
        'cli-run-1',
        '--workspace',
        workspace,
      ],
      unapprovedIo.io,
      { exitOverride: true },
    );
    expect(unapprovedIo.getExitCode()).toBe(1);

    // Seed approved mapping & export
    const approved: MappingIR = {
      version: '1.0',
      runId: 'cli-run-1',
      revision: 1,
      sourceId: srcIr!.id,
      targetId: tgtIr!.id,
      mappings: [
        {
          id: 'm1',
          sourceNodeIds: ['root.id'],
          targetNodeIds: ['root.id'],
          cardinality: '1:1',
          transform: { kind: 'direct' },
          confidence: 'high',
          origin: 'llm',
          status: 'accepted',
        },
        {
          id: 'm2',
          sourceNodeIds: ['root.fullName'],
          targetNodeIds: ['root.name'],
          cardinality: '1:1',
          transform: { kind: 'direct' },
          confidence: 'high',
          origin: 'manual',
          status: 'modified',
        },
      ],
      unmappedSource: [],
      unmappedTarget: [],
    };
    await store.writeApprovedMapping(approved);

    const expIo = createMemoryIo();
    await runCli(
      [
        'node',
        'icm-mapper',
        'export',
        '--run-id',
        'cli-run-1',
        '--workspace',
        workspace,
        '--json',
      ],
      expIo.io,
      { exitOverride: true },
    );
    expect(expIo.getExitCode()).toBe(0);

    const overlayYaml = await readFile(
      store.resolve(ICM_RUN_PATHS.exportArtifacts.overlayYaml),
      'utf8',
    );
    expect(overlayYaml).toContain('overlay: 1.1.0');
    const html = await readFile(
      store.resolve(ICM_RUN_PATHS.exportArtifacts.mappingReportHtml),
      'utf8',
    );
    expect(html.toLowerCase()).toContain('<!doctype html>');
  });

  it('starts the CLI review HTTP bridge and handles Contract C routes', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'icm-cli-serve-'));
    tempDirs.push(workspace);

    const store = createRunStore(workspace, 'serve-run-1');
    await store.ensureRunDirectories();
    await store.writeSourceIR({
      id: 'src',
      title: 'Src',
      sourceKind: 'json-schema',
      sourceRef: 'src.json',
      rootNodeId: 'root',
      nodes: {
        root: {
          id: 'root',
          name: 'Src',
          jsonPointer: '#',
          jsonPath: '$',
          type: 'object',
          required: true,
          children: [],
        },
      },
      rootChildren: [],
    });
    await store.writeTargetIR({
      id: 'tgt',
      title: 'Tgt',
      sourceKind: 'json-schema',
      sourceRef: 'tgt.json',
      rootNodeId: 'root',
      nodes: {
        root: {
          id: 'root',
          name: 'Tgt',
          jsonPointer: '#',
          jsonPath: '$',
          type: 'object',
          required: true,
          children: [],
        },
      },
      rootChildren: [],
    });
    await store.writeProposedMapping({
      version: '1.0',
      runId: 'serve-run-1',
      revision: 0,
      sourceId: 'src',
      targetId: 'tgt',
      mappings: [],
      unmappedSource: [],
      unmappedTarget: [],
    });

    const handle = await startCliReviewServer({
      workspaceRoot: workspace,
      runId: 'serve-run-1',
      port: 0,
    });
    try {
      const sess = await invokeHttpHandler(handle.server, 'GET', '/api/session');
      expect(sess.status).toBe(200);
      expect(JSON.parse(sess.body).mode).toBe('web');

      const preview = await invokeHttpHandler(handle.server, 'POST', '/api/preview', {
        mapping: {
          version: '1.0',
          runId: 'serve-run-1',
          revision: 0,
          sourceId: 'src',
          targetId: 'tgt',
          mappings: [],
          unmappedSource: [],
          unmappedTarget: [],
        },
      });
      expect(preview.status).toBe(200);
      expect(JSON.parse(preview.body).schemaMapDsl).toContain('schemaMap');
    } finally {
      await handle.close();
    }
  });

  it('validates ICM workspace structure via walk-test command', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'icm-walk-'));
    tempDirs.push(workspace);

    await mkdir(path.join(workspace, 'shared'), { recursive: true });
    await writeFile(path.join(workspace, 'shared/mapping-contract.md'), '# Contract\n', 'utf8');
    await writeFile(
      path.join(workspace, 'AGENTS.md'),
      '# Agents\nSee `CONTEXT.md` and `shared/mapping-contract.md`.\n',
      'utf8',
    );
    await writeFile(
      path.join(workspace, 'CLAUDE.md'),
      '# Claude\nSee `CONTEXT.md`.\n',
      'utf8',
    );
    await writeFile(
      path.join(workspace, 'CONTEXT.md'),
      '# Workspace Context\nStages: `stages/01_ingest-validate/CONTEXT.md`\n',
      'utf8',
    );

    const stages = [
      '01_ingest-validate',
      '02_propose-mapping',
      '03_visual-review',
      '04_export-artifacts',
    ];
    for (const s of stages) {
      await mkdir(path.join(workspace, 'stages', s), { recursive: true });
      await writeFile(
        path.join(workspace, 'stages', s, 'CONTEXT.md'),
        `# ${s}\n## Inputs\n- a\n## Process\n- b\n## Outputs\n- c\n## Checks\n- d\n`,
        'utf8',
      );
      await mkdir(path.join(workspace, 'runs/_template', s, 'input'), {
        recursive: true,
      });
      await mkdir(path.join(workspace, 'runs/_template', s, 'output'), {
        recursive: true,
      });
    }

    const okResult = await runWalkTest(workspace);
    expect(okResult.passed).toBe(true);

    // Violate <= 60 lines on AGENTS.md -> walk-test must fail with exit code 1
    await writeFile(
      path.join(workspace, 'AGENTS.md'),
      Array.from({ length: 65 }, (_, i) => `line ${i + 1}`).join('\n'),
      'utf8',
    );
    const failIo = createMemoryIo();
    await runCli(
      ['node', 'icm-mapper', 'walk-test', '--workspace', workspace, '--json'],
      failIo.io,
      { exitOverride: true },
    );
    expect(failIo.getExitCode()).toBe(1);
    expect(JSON.parse(failIo.getStdout()).passed).toBe(false);
  });
});
