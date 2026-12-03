# ICM Visual JSON Schema Mapper — Workspace Context (Layer 1)

This project converts source and target JSON Schemas or OpenAPI v3.0/v3.1 component schemas into verified field mappings, OpenAPI Overlays (`1.1.0`), Mermaid diagrams (`schemaMap` DSL + `block-beta` fallback), and a self-contained HTML report using a 4-stage **Interpretable Context Methodology (ICM)** pipeline.

## Factory vs. Product Separation

| Zone | Paths | Purpose | Mutability |
|---|---|---|---|
| **Factory** | `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, `stages/`, `shared/`, `packages/`, `apps/`, `harnesses/`, `examples/` | Reusable methodology, contracts, code, and fixtures | Versioned in git; never holds run outputs |
| **Template** | `runs/_template/` | Clean directory skeleton for new pipeline runs | Versioned in git (`.gitkeep` only) |
| **Product** | `runs/<run-id>/` | Per-run inputs, intermediate IRs, review state, final exports | Runtime workspace (gitignored except `_template/`) |

## 4-Stage Pipeline & Gates

```
[Stage 01: Ingest & Validate]
   │  Gate: valid === true for BOTH source & target (else HALT)
   ▼
[Stage 02: Propose Mapping] ◄─── Revision Loop (revision-request.json) ───┐
   │  Output: proposed-mapping.json + proposed-mapping.md                 │
   ▼                                                                      │
[Stage 03: Visual Review (Human-in-the-Loop)] ────────────────────────────┘
   │  Gate: approved-mapping.json emitted (user clicks Approve)
   ▼
[Stage 04: Export Artifacts]
      Outputs: overlay.yaml, overlay.json, mapping.schemamap.mmd,
               mapping.fallback.mmd, mapping-report.html
```

| Stage | Contract | CLI Command | Primary MCP Tool(s) | Gate / Exit Condition |
|---|---|---|---|---|
| **01 Ingest & Validate** | [`stages/01_ingest-validate/CONTEXT.md`](stages/01_ingest-validate/CONTEXT.md) | `icm-mapper ingest` / `validate` | `ingest_and_validate_schemas` | Both schemas valid; `source-ir.json` & `target-ir.json` written |
| **02 Propose Mapping** | [`stages/02_propose-mapping/CONTEXT.md`](stages/02_propose-mapping/CONTEXT.md) | — (LLM / agent stage) | `get_stage_context`, `save_proposed_mapping` | `proposed-mapping.json` passes `mapping-ir.schema.json` |
| **03 Visual Review** | [`stages/03_visual-review/CONTEXT.md`](stages/03_visual-review/CONTEXT.md) | `icm-mapper serve` | `open_visual_mapper`, `submit_review_action` | Either `revision-request.json` (loop to 02) or `approved-mapping.json` (proceed to 04) |
| **04 Export Artifacts** | [`stages/04_export-artifacts/CONTEXT.md`](stages/04_export-artifacts/CONTEXT.md) | `icm-mapper export` | `export_final_artifacts` | Overlay validated & round-trip checked; diagrams & HTML emitted |

## Canonical Contracts & Schemas

- TypeScript Contracts: [`packages/core/src/contracts/`](packages/core/src/contracts/) (`SchemaIR`, `ValidationReport`, `MappingIR`, `ReviewActionPayload`, `MapperBridge`, `OpenApiOverlay`, `ICM_RUN_PATHS`)
- JSON Schemas: [`shared/schemas/`](shared/schemas/) (`schema-ir.schema.json`, `validation-report.schema.json`, `mapping-ir.schema.json`, `review-action.schema.json`)
- Layer 3 Domain Rules: [`shared/`](shared/) (`mapping-contract.md`, `validation-gate.md`, `overlay-conventions.md`, `mermaid-conventions.md`, `walk-test-rubric.md`)
- Verification & Examples: [`examples/`](examples/) and `icm-mapper walk-test`

## Harness Entry Table

| Harness | UI Transport | Configuration & Guide |
|---|---|---|
| **Antigravity** | MCP App embedded (`ui://schema-mapper/app.html` via `@modelcontextprotocol/ext-apps`) | [`harnesses/antigravity/`](harnesses/antigravity/) |
| **Claude Code** | Localhost HTTP web app (`icm-mapper serve` + `.mcp.json`) | [`harnesses/claude-code/`](harnesses/claude-code/) |
| **Codex** | Localhost HTTP web app (`config.toml` + `AGENTS.md`) | [`harnesses/codex/`](harnesses/codex/) |
| **OpenCode** | Localhost HTTP web app (`opencode.json` + MCP) | [`harnesses/opencode/`](harnesses/opencode/) |
