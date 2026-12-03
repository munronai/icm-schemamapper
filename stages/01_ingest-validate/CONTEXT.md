# Stage 01: Ingest & Validate

Load [`../../shared/validation-gate.md`](../../shared/validation-gate.md) before running this stage.

## Inputs
- Source and target `SchemaInputSpec` objects (`kind: 'inline' | 'file' | 'url'`):
  - Inline JSON or YAML string (`content`, optional `format`)
  - Local `.json`, `.yaml`, or `.yml` file (`path`, optional `componentRef`)
  - Remote `http://` or `https://` URL (`url`, optional `#/components/schemas/<Name>` fragment or `componentRef`)
- Optional run workspace directory under `runs/<run-id>/01_ingest-validate/input/` (copied from `runs/_template/`).

## Process
1. Invoke MCP tool `ingest_and_validate_schemas` (or CLI `icm-mapper validate` / `icm-mapper ingest`) with source and target `SchemaInputSpec` plus `runId`.
2. Load both inputs, detect dialect (`json-schema` Draft-07/2019-09/2020-12, `openapi-3.0`, or `openapi-3.1`), and reject OpenAPI/Swagger 2.0, syntax errors, broken `$ref` pointers, or invalid meta-schemas.
3. For OpenAPI 3.x documents with multiple `components.schemas` and no `componentRef`, halt with `availableSchemas` populated so the caller can select a component schema.
4. When both inputs validate cleanly, normalize each into canonical `SchemaIR` trees (`nodes`, `jsonPointer`, RFC 9535 `jsonPath`, `type`, `format`, `required`, `nullable`, `enum`, `children`, `itemsNodeId`).

## Outputs
All paths are relative to `runs/<run-id>/` (canonical `ICM_RUN_PATHS.ingestValidate`):
- `01_ingest-validate/output/validation-report.json` — Combined/structured `ValidationReport` conforming to [`../../shared/schemas/validation-report.schema.json`](../../shared/schemas/validation-report.schema.json)
- `01_ingest-validate/output/validation-report.md` — Human-readable validation summary and diagnostics
- `01_ingest-validate/output/source-ir.json` — Normalized `SchemaIR` for source (written only when valid)
- `01_ingest-validate/output/target-ir.json` — Normalized `SchemaIR` for target (written only when valid)

## Checks
- Verify `validation-report.json` conforms to [`../../shared/schemas/validation-report.schema.json`](../../shared/schemas/validation-report.schema.json) and reports `valid: true`.
- Verify `source-ir.json` and `target-ir.json` conform to [`../../shared/schemas/schema-ir.schema.json`](../../shared/schemas/schema-ir.schema.json).
- Verify all `SchemaNode` references (`rootNodeId`, `rootChildren`, `children`, `itemsNodeId`) resolve within `nodes`.

## Gate / Next Stage
- **Hard Halt**: If `valid === false` for either source or target, **STOP immediately**. Surface all `errors[]` (with `line`, `column`, `jsonPointer`, `suggestion`, and `availableSchemas` if applicable) and do **not** proceed to Stage 02.
- **Proceed**: When `valid === true` and both `source-ir.json` and `target-ir.json` exist, advance to [`../02_propose-mapping/CONTEXT.md`](../02_propose-mapping/CONTEXT.md).
