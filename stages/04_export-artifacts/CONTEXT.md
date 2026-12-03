# Stage 04: Export Artifacts

Load [`../../shared/overlay-conventions.md`](../../shared/overlay-conventions.md) and [`../../shared/mermaid-conventions.md`](../../shared/mermaid-conventions.md) before exporting.

## Inputs
Relative to `runs/<run-id>/`:
- `01_ingest-validate/output/source-ir.json`
- `01_ingest-validate/output/target-ir.json`
- `01_ingest-validate/output/validation-report.json` (optional metadata for HTML report)
- `03_visual-review/output/approved-mapping.json` (**mandatory gate input**)

## Process
1. Verify `03_visual-review/output/approved-mapping.json` exists and passes [`../../shared/schemas/mapping-ir.schema.json`](../../shared/schemas/mapping-ir.schema.json); halt if missing.
2. Call MCP tool `export_final_artifacts` or run CLI `icm-mapper export --run <run-id>`.
3. Generate the OpenAPI Overlay `1.1.0` document (`overlay.yaml` and `overlay.json`) with ordered RFC 9535 JSONPath `actions` (`copy`, `update`, `remove`) and `x-schema-mapping` metadata, then verify with `validateOverlay` and `applyOverlay`.
4. Generate custom Mermaid `schemaMap` DSL (`mapping.schemamap.mmd`) and standard Mermaid v11 `block-beta` fallback DSL (`mapping.fallback.mmd`).
5. Render the self-contained HTML5 report (`mapping-report.html`) embedding coverage KPIs, pure SVG `schemaMap` diagram, DSL toggle tabs, filterable mapping table, and downloadable Overlay YAML—with zero external `<script>` or `<link>` URLs.

## Outputs
All paths are relative to `runs/<run-id>/` (canonical `ICM_RUN_PATHS.exportArtifacts`):
- `04_export-artifacts/output/overlay.yaml` — OpenAPI Overlay `1.1.0` YAML
- `04_export-artifacts/output/overlay.json` — OpenAPI Overlay `1.1.0` JSON
- `04_export-artifacts/output/mapping.schemamap.mmd` — Custom `schemaMap` Mermaid DSL
- `04_export-artifacts/output/mapping.fallback.mmd` — Standard Mermaid v11 `block-beta` fallback DSL
- `04_export-artifacts/output/mapping-report.html` — Self-contained interactive HTML5 report

## Checks
- `validateOverlay` reports zero errors and `applyOverlay` round-trips cleanly against the source document.
- `mapping.schemamap.mmd` starts with `schemaMap` and `mapping.fallback.mmd` starts with `block-beta`.
- `mapping-report.html` contains zero external CDN `<script src="http...">` or `<link href="http...">` references.
- Run `icm-mapper walk-test` if any ICM workspace docs were updated during the run.

## Gate / Next Stage
- **Terminal Stage**: Pipeline complete. Present paths to all five exported artifacts in `runs/<run-id>/04_export-artifacts/output/` to the user.
