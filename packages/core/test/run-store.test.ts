import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { MappingIR, SchemaIR, ValidationReport } from '../src/contracts/index.js';
import { createRunStore, listRuns } from '../src/run-store.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('RunStore', () => {
  it('reads and writes canonical ICM run artifacts', async () => {
    const workspace = await mkdtemp(path.join(os.tmpdir(), 'icm-runstore-'));
    tempDirs.push(workspace);

    const store = createRunStore(workspace, 'run-test-01');
    await store.ensureRunDirectories();

    const runs = await listRuns(workspace);
    expect(runs).toEqual(['run-test-01']);

    const sourceIr: SchemaIR = {
      id: 'src',
      title: 'Source',
      sourceKind: 'json-schema',
      sourceRef: 'src.json',
      rootNodeId: 'root',
      nodes: {
        root: {
          id: 'root',
          name: 'Source',
          jsonPointer: '#',
          jsonPath: '$',
          type: 'object',
          required: true,
          children: [],
        },
      },
      rootChildren: [],
    };
    const report: ValidationReport = {
      valid: true,
      detectedKind: 'json-schema',
      errors: [],
      warnings: [],
    };
    const proposed: MappingIR = {
      version: '1.0',
      runId: 'run-test-01',
      revision: 0,
      sourceId: 'src',
      targetId: 'tgt',
      mappings: [],
      unmappedSource: [],
      unmappedTarget: [],
    };

    await store.writeSourceIR(sourceIr);
    await store.writeTargetIR({ ...sourceIr, id: 'tgt', title: 'Target' });
    await store.writeValidationReport(report, '# Valid\n');
    await store.writeProposedMapping(proposed, '# Proposed\n');

    expect((await store.readSourceIR())?.id).toBe('src');
    expect((await store.readTargetIR())?.id).toBe('tgt');
    expect((await store.readValidationReport())?.valid).toBe(true);
    expect((await store.getLatestMapping())?.revision).toBe(0);

    const reviewed: MappingIR = { ...proposed, revision: 1 };
    await store.writeReviewState(reviewed);
    expect((await store.getLatestMapping())?.revision).toBe(1);

    await store.writeRevisionRequest({
      action: 'request_revision',
      updatedMapping: reviewed,
      userPrompt: 'Map address',
      manualDiffSummary: ['Added street'],
    });
    expect((await store.readRevisionRequest())?.userPrompt).toBe('Map address');

    const approved: MappingIR = { ...reviewed, revision: 2 };
    await store.writeApprovedMapping(approved);
    expect((await store.getLatestMapping())?.revision).toBe(2);

    const exported = await store.writeExportArtifacts({
      overlayYaml: 'overlay: "1.1.0"\n',
      overlayJson: '{"overlay":"1.1.0"}\n',
      schemaMapMmd: 'schemaMap\n',
      fallbackMmd: 'block-beta\n',
      mappingReportHtml: '<html></html>',
    });
    expect(exported).toHaveLength(5);
  });
});
