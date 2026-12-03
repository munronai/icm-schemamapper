# Validation Gate (Layer 3)

Strict Stage 01 ingestion and validation rules governing [`ValidationReport`](schemas/validation-report.schema.json) and pipeline gating.

## 1. Strict Halt Rule

**Stage 01 is a hard gate.** Downstream stages (Stage 02 mapping proposal, Stage 03 visual review, Stage 04 artifact export) **MUST NOT** execute if either the source or target input produces `valid: false` in `validation-report.json`.

- CLI commands (`icm-mapper ingest`, `icm-mapper validate`) must exit with a non-zero status code when either schema fails validation.
- MCP tool `ingest_and_validate_schemas` must return the structured `ValidationReport` issues, write `validation-report.json` and `validation-report.md`, and halt without producing `source-ir.json` / `target-ir.json` for invalid specs.
- Warnings (`warnings[]`) do **not** halt the pipeline when `valid === true`, but must be persisted in `validation-report.json` and `validation-report.md`.

## 2. Supported Input Kinds & Formats

Inputs conform to `SchemaInputSpec` in [`packages/core/src/contracts/schema.ts`](../packages/core/src/contracts/schema.ts):

| `kind` | Required Field(s) | Supported Formats | Notes |
|---|---|---|---|
| `inline` | `content` (optional `format`) | JSON or YAML string | Auto-detects JSON vs. YAML if `format` is omitted. |
| `file` | `path` | `.json`, `.yaml`, `.yml` | Dropped or referenced local file; supports `#/components/schemas/Name` fragment or `componentRef`. |
| `url` | `url` | `http://` or `https://` | Remote JSON/YAML fetched via HTTP(S); supports JSON Pointer URL fragments (`#/...`) or `componentRef`. |

### Supported Schema Dialects
- **JSON Schema**: Draft-07 (`http://json-schema.org/draft-07/schema#`), Draft 2019-09, and Draft 2020-12 (`https://json-schema.org/draft/2020-12/schema`), validated via AJV + `ajv-formats`.
- **OpenAPI**: `3.0.x` (`openapi: "3.0.*"`) and `3.1.x` (`openapi: "3.1.*"`).

### Multi-Component OpenAPI Selection
- If an OpenAPI 3.0/3.1 document defines **1** schema under `components.schemas`, that schema is selected automatically unless `componentRef` specifies another valid pointer/name.
- If an OpenAPI 3.0/3.1 document defines **>= 2** schemas under `components.schemas` and `componentRef` (or a `#/components/schemas/<Name>` fragment) is **not** provided:
  - Validation fails (`valid: false`) with an actionable error code (e.g., `AMBIGUOUS_OPENAPI_COMPONENT`).
  - `ValidationReport.availableSchemas` **must** list all discovered schema names/pointers so the user or agent can re-run with `componentRef`.

## 3. Mandatory Rejection Conditions

Stage 01 must reject and emit structured `errors[]` for:
1. **Malformed JSON/YAML syntax** — include `line` and `column` whenever reported by the parser.
2. **Unsupported specification versions** — explicitly reject Swagger / OpenAPI `2.0` (`swagger: "2.0"`).
3. **Broken internal `$ref` pointers** — any `$ref` targeting a missing JSON Pointer or non-existent component schema.
4. **Invalid meta-schema keywords / types** — schema documents that fail AJV meta-schema validation (e.g. non-object `properties`, invalid `type`, bad `required` array).
5. **Ambiguous or missing OpenAPI component** — missing `componentRef` when multiple `components.schemas` exist, or `componentRef` pointing to a non-existent schema.
6. **Unsupported URL schemes or unreachable resources** — non-`http`/`https` URLs, HTTP error status, or empty/unparseable payloads.

## 4. Error Reporting Format

Every `ValidationReport` must conform to [`shared/schemas/validation-report.schema.json`](schemas/validation-report.schema.json):

- `valid`: `boolean` (`true` iff `errors.length === 0`)
- `detectedKind`: string such as `'json-schema'`, `'openapi-3.0'`, `'openapi-3.1'`, `'swagger-2.0'`, or `'unknown'`
- `availableSchemas`: optional `string[]` populated for OpenAPI component discovery
- `errors` / `warnings`: arrays of `ValidationIssue`:
  - `severity`: `'error' | 'warning'`
  - `code`: machine-readable uppercase code (e.g., `SYNTAX_ERROR`, `UNSUPPORTED_OPENAPI_2`, `BROKEN_REF`, `INVALID_METASCHEMA`, `AMBIGUOUS_OPENAPI_COMPONENT`)
  - `message`: human-readable explanation
  - `jsonPointer`: optional RFC 6901 pointer (e.g., `"/properties/customer/properties/id"`)
  - `line`, `column`: optional 1-based source coordinates
  - `suggestion`: optional remediation hint
