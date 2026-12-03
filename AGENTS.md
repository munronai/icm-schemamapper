# ICM Visual JSON Schema Mapper — Agent Router

You are operating inside an **Interpretable Context Methodology (ICM)** repository. Read only what your current stage needs.

## Entry Point
1. Read [`CONTEXT.md`](CONTEXT.md) for the workspace routing map, Factory vs. Product rules, and stage overview.
2. Load **only** the active stage's `CONTEXT.md` under `stages/`:
   - Stage 01: [`stages/01_ingest-validate/CONTEXT.md`](stages/01_ingest-validate/CONTEXT.md)
   - Stage 02: [`stages/02_propose-mapping/CONTEXT.md`](stages/02_propose-mapping/CONTEXT.md)
   - Stage 03: [`stages/03_visual-review/CONTEXT.md`](stages/03_visual-review/CONTEXT.md)
   - Stage 04: [`stages/04_export-artifacts/CONTEXT.md`](stages/04_export-artifacts/CONTEXT.md)

## Shared Contracts (`shared/`)
- [`shared/mapping-contract.md`](shared/mapping-contract.md) — Cardinality, transform kinds, confidence, required coverage
- [`shared/validation-gate.md`](shared/validation-gate.md) — Stage 01 halt rules, supported inputs, error format
- [`shared/overlay-conventions.md`](shared/overlay-conventions.md) — OpenAPI Overlay `1.1.0` & `x-schema-mapping` rules
- [`shared/mermaid-conventions.md`](shared/mermaid-conventions.md) — Custom `schemaMap` DSL & `block-beta` fallback
- [`shared/walk-test-rubric.md`](shared/walk-test-rubric.md) — Zero-context Walk Test criteria
- [`shared/schemas/`](shared/schemas/) — Canonical JSON Schemas (`schema-ir`, `validation-report`, `mapping-ir`, `review-action`)

## Tools & CLI
- **CLI (`icm-mapper`)**: `ingest`, `validate`, `serve`, `export`, `walk-test` (from `@icm-mapper/cli`)
- **MCP Server (`icm-mapper-mcp`)**: `ingest_and_validate_schemas`, `get_stage_context`, `save_proposed_mapping`, `open_visual_mapper`, `submit_review_action`, `export_final_artifacts`

## Core Rules
- **Factory vs. Product**: Never write run artifacts into `shared/` or `stages/`. All run outputs live strictly under `runs/<run-id>/`.
- **Stage 01 Gate**: Halt immediately if `validation-report.json` has `valid: false`; never propose mappings on invalid schemas.
- **Human-in-the-Loop Gate**: Never run Stage 04 until `approved-mapping.json` exists in Stage 03.
- **Walk Test**: Any structural ICM change must pass `icm-mapper walk-test` and [`shared/walk-test-rubric.md`](shared/walk-test-rubric.md).
