# ICM Visual JSON Schema Mapper — Claude Code Router

This workspace follows **Interpretable Context Methodology (ICM)**. Do not load the whole repo; follow the progressive disclosure path below.

## Navigation Map
1. Start at [`CONTEXT.md`](CONTEXT.md) for the 4-stage pipeline, Factory vs. Product separation, and harness details.
2. Read **only** your current stage contract:
   - [`stages/01_ingest-validate/CONTEXT.md`](stages/01_ingest-validate/CONTEXT.md)
   - [`stages/02_propose-mapping/CONTEXT.md`](stages/02_propose-mapping/CONTEXT.md)
   - [`stages/03_visual-review/CONTEXT.md`](stages/03_visual-review/CONTEXT.md)
   - [`stages/04_export-artifacts/CONTEXT.md`](stages/04_export-artifacts/CONTEXT.md)

## Layer 3 Reference Contracts (`shared/`)
- [`shared/mapping-contract.md`](shared/mapping-contract.md) — Mapping IR rules (`1:1`, `1:N`, `N:1`, `const`, transforms)
- [`shared/validation-gate.md`](shared/validation-gate.md) — Strict Stage 01 validation & halt criteria
- [`shared/overlay-conventions.md`](shared/overlay-conventions.md) — OpenAPI Overlay `1.1.0` & RFC 9535 JSONPath
- [`shared/mermaid-conventions.md`](shared/mermaid-conventions.md) — `schemaMap` custom DSL & `block-beta` fallback
- [`shared/walk-test-rubric.md`](shared/walk-test-rubric.md) — Zero-context Walk Test verification checklist
- [`shared/schemas/`](shared/schemas/) — JSON Schemas (`schema-ir`, `validation-report`, `mapping-ir`, `review-action`)

## Execution Surfaces
- **MCP Tools (`icm-mapper-mcp`)**: `ingest_and_validate_schemas`, `get_stage_context`, `save_proposed_mapping`, `open_visual_mapper`, `submit_review_action`, `export_final_artifacts`
- **CLI (`icm-mapper`)**: `ingest`, `validate`, `serve`, `export`, `walk-test`
- **Harness Config**: [`harnesses/claude-code/`](harnesses/claude-code/) (`.mcp.json` + guide)

## Non-Negotiable Rules
- Keep Factory (`shared/`, `stages/`, `packages/`, `apps/`) separate from Product (`runs/<run-id>/`).
- Halt on any Stage 01 validation failure; surface `availableSchemas` if OpenAPI component selection is ambiguous.
- Never export Stage 04 artifacts without `03_visual-review/output/approved-mapping.json`.
- Verify ICM integrity with `icm-mapper walk-test` after modifying context files.
