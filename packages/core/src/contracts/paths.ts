export const ICM_RUN_PATHS = {
  ingestValidate: {
    dir: '01_ingest-validate/output',
    sourceIr: '01_ingest-validate/output/source-ir.json',
    targetIr: '01_ingest-validate/output/target-ir.json',
    validationReportJson: '01_ingest-validate/output/validation-report.json',
    validationReportMd: '01_ingest-validate/output/validation-report.md',
  },
  proposeMapping: {
    dir: '02_propose-mapping/output',
    proposedMappingJson: '02_propose-mapping/output/proposed-mapping.json',
    proposedMappingMd: '02_propose-mapping/output/proposed-mapping.md',
  },
  visualReview: {
    dir: '03_visual-review/output',
    reviewStateJson: '03_visual-review/output/review-state.json',
    revisionRequestJson: '03_visual-review/output/revision-request.json',
    revisionRequestMd: '03_visual-review/output/revision-request.md',
    approvedMappingJson: '03_visual-review/output/approved-mapping.json',
  },
  exportArtifacts: {
    dir: '04_export-artifacts/output',
    overlayYaml: '04_export-artifacts/output/overlay.yaml',
    overlayJson: '04_export-artifacts/output/overlay.json',
    schemaMapMmd: '04_export-artifacts/output/mapping.schemamap.mmd',
    fallbackMmd: '04_export-artifacts/output/mapping.fallback.mmd',
    mappingReportHtml: '04_export-artifacts/output/mapping-report.html',
  },
} as const;

export type ICMRunPaths = typeof ICM_RUN_PATHS;

export function resolveRunPath(runRoot: string, relativePath: string): string {
  const normalizedRoot = runRoot.replace(/\/+$/, '');
  const normalizedRel = relativePath.replace(/^\/+/, '');
  return `${normalizedRoot}/${normalizedRel}`;
}
