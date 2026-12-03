import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ICM_RUN_PATHS,
  resolveRunPath,
  type MappingIR,
  type RequestRevisionPayload,
  type SchemaIR,
  type ValidationReport,
} from './contracts/index.js';

const STAGE_DIRS = [
  '01_ingest-validate',
  '02_propose-mapping',
  '03_visual-review',
  '04_export-artifacts',
] as const;

export function createRunId(prefix = 'run'): string {
  const iso = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${iso}-${rand}`;
}

export async function listRuns(workspaceRoot: string): Promise<string[]> {
  const runsDir = path.join(workspaceRoot, 'runs');
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('_'))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

export class RunStore {
  public readonly workspaceRoot: string;
  public readonly runId: string;
  public readonly runRoot: string;

  constructor(workspaceRoot: string, runId: string) {
    this.workspaceRoot = path.resolve(workspaceRoot);
    this.runId = runId;
    this.runRoot = path.join(this.workspaceRoot, 'runs', runId);
  }

  public resolve(relativePath: string): string {
    return resolveRunPath(this.runRoot, relativePath);
  }

  public async ensureRunDirectories(): Promise<void> {
    for (const stage of STAGE_DIRS) {
      await mkdir(path.join(this.runRoot, stage, 'input'), { recursive: true });
      await mkdir(path.join(this.runRoot, stage, 'output'), { recursive: true });
    }
  }

  public async exists(relativePath: string): Promise<boolean> {
    try {
      await stat(this.resolve(relativePath));
      return true;
    } catch {
      return false;
    }
  }

  public async writeTextArtifact(
    relativePath: string,
    content: string,
  ): Promise<string> {
    const fullPath = this.resolve(relativePath);
    await mkdir(path.dirname(fullPath), { recursive: true });
    await writeFile(fullPath, content, 'utf8');
    return fullPath;
  }

  public async readTextArtifact(relativePath: string): Promise<string | null> {
    try {
      return await readFile(this.resolve(relativePath), 'utf8');
    } catch {
      return null;
    }
  }

  public async writeJsonArtifact(
    relativePath: string,
    data: unknown,
  ): Promise<string> {
    return this.writeTextArtifact(
      relativePath,
      `${JSON.stringify(data, null, 2)}\n`,
    );
  }

  public async readJsonArtifact<T>(relativePath: string): Promise<T | null> {
    const text = await this.readTextArtifact(relativePath);
    if (text === null) {
      return null;
    }
    return JSON.parse(text) as T;
  }

  public async writeSourceIR(ir: SchemaIR): Promise<string> {
    return this.writeJsonArtifact(ICM_RUN_PATHS.ingestValidate.sourceIr, ir);
  }

  public async readSourceIR(): Promise<SchemaIR | null> {
    return this.readJsonArtifact<SchemaIR>(ICM_RUN_PATHS.ingestValidate.sourceIr);
  }

  public async writeTargetIR(ir: SchemaIR): Promise<string> {
    return this.writeJsonArtifact(ICM_RUN_PATHS.ingestValidate.targetIr, ir);
  }

  public async readTargetIR(): Promise<SchemaIR | null> {
    return this.readJsonArtifact<SchemaIR>(ICM_RUN_PATHS.ingestValidate.targetIr);
  }

  public async writeValidationReport(
    report: ValidationReport,
    markdown?: string,
  ): Promise<string> {
    const jsonPath = await this.writeJsonArtifact(
      ICM_RUN_PATHS.ingestValidate.validationReportJson,
      report,
    );
    if (markdown !== undefined) {
      await this.writeTextArtifact(
        ICM_RUN_PATHS.ingestValidate.validationReportMd,
        markdown,
      );
    }
    return jsonPath;
  }

  public async readValidationReport(): Promise<ValidationReport | null> {
    return this.readJsonArtifact<ValidationReport>(
      ICM_RUN_PATHS.ingestValidate.validationReportJson,
    );
  }

  public async writeProposedMapping(
    mapping: MappingIR,
    markdown?: string,
  ): Promise<string> {
    const jsonPath = await this.writeJsonArtifact(
      ICM_RUN_PATHS.proposeMapping.proposedMappingJson,
      mapping,
    );
    if (markdown !== undefined) {
      await this.writeTextArtifact(
        ICM_RUN_PATHS.proposeMapping.proposedMappingMd,
        markdown,
      );
    }
    return jsonPath;
  }

  public async readProposedMapping(): Promise<MappingIR | null> {
    return this.readJsonArtifact<MappingIR>(
      ICM_RUN_PATHS.proposeMapping.proposedMappingJson,
    );
  }

  public async writeReviewState(mapping: MappingIR): Promise<string> {
    return this.writeJsonArtifact(
      ICM_RUN_PATHS.visualReview.reviewStateJson,
      mapping,
    );
  }

  public async readReviewState(): Promise<MappingIR | null> {
    return this.readJsonArtifact<MappingIR>(
      ICM_RUN_PATHS.visualReview.reviewStateJson,
    );
  }

  public async writeRevisionRequest(
    payload: RequestRevisionPayload,
    markdown?: string,
  ): Promise<string> {
    const jsonPath = await this.writeJsonArtifact(
      ICM_RUN_PATHS.visualReview.revisionRequestJson,
      payload,
    );
    const mdContent =
      markdown ??
      [
        `# Revision Request (Run: ${this.runId}, Revision ${payload.updatedMapping.revision})`,
        '',
        '## User Prompt',
        payload.userPrompt || '_None provided_',
        '',
        '## Manual Edit Diff Summary',
        ...(payload.manualDiffSummary.length > 0
          ? payload.manualDiffSummary.map((line) => `- ${line}`)
          : ['- No manual edge edits recorded']),
        '',
      ].join('\n');
    await this.writeTextArtifact(
      ICM_RUN_PATHS.visualReview.revisionRequestMd,
      mdContent,
    );
    return jsonPath;
  }

  public async readRevisionRequest(): Promise<RequestRevisionPayload | null> {
    return this.readJsonArtifact<RequestRevisionPayload>(
      ICM_RUN_PATHS.visualReview.revisionRequestJson,
    );
  }

  public async writeApprovedMapping(mapping: MappingIR): Promise<string> {
    return this.writeJsonArtifact(
      ICM_RUN_PATHS.visualReview.approvedMappingJson,
      mapping,
    );
  }

  public async readApprovedMapping(): Promise<MappingIR | null> {
    return this.readJsonArtifact<MappingIR>(
      ICM_RUN_PATHS.visualReview.approvedMappingJson,
    );
  }

  /**
   * Returns the latest mapping state for the run: approved -> reviewState -> proposed.
   */
  public async getLatestMapping(): Promise<MappingIR | null> {
    return (
      (await this.readApprovedMapping()) ??
      (await this.readReviewState()) ??
      (await this.readProposedMapping())
    );
  }

  public async writeExportArtifacts(artifacts: {
    overlayYaml?: string;
    overlayJson?: string;
    schemaMapMmd?: string;
    fallbackMmd?: string;
    mappingReportHtml?: string;
  }): Promise<string[]> {
    const written: string[] = [];
    if (artifacts.overlayYaml !== undefined) {
      written.push(
        await this.writeTextArtifact(
          ICM_RUN_PATHS.exportArtifacts.overlayYaml,
          artifacts.overlayYaml,
        ),
      );
    }
    if (artifacts.overlayJson !== undefined) {
      written.push(
        await this.writeTextArtifact(
          ICM_RUN_PATHS.exportArtifacts.overlayJson,
          artifacts.overlayJson,
        ),
      );
    }
    if (artifacts.schemaMapMmd !== undefined) {
      written.push(
        await this.writeTextArtifact(
          ICM_RUN_PATHS.exportArtifacts.schemaMapMmd,
          artifacts.schemaMapMmd,
        ),
      );
    }
    if (artifacts.fallbackMmd !== undefined) {
      written.push(
        await this.writeTextArtifact(
          ICM_RUN_PATHS.exportArtifacts.fallbackMmd,
          artifacts.fallbackMmd,
        ),
      );
    }
    if (artifacts.mappingReportHtml !== undefined) {
      written.push(
        await this.writeTextArtifact(
          ICM_RUN_PATHS.exportArtifacts.mappingReportHtml,
          artifacts.mappingReportHtml,
        ),
      );
    }
    return written;
  }
}

export function createRunStore(workspaceRoot: string, runId: string): RunStore {
  return new RunStore(workspaceRoot, runId);
}
