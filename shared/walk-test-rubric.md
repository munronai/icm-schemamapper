# Zero-Context Walk Test Rubric (Layer 3)

The **Walk Test** verifies that a brand-new agent starting with zero prior conversation context can navigate and execute this repository solely by following ICM's progressive disclosure files.

Run automatically via:
```bash
icm-mapper walk-test
```

## Checklist

1. **Layer 0 Navigation Routers (`AGENTS.md`, `CLAUDE.md`)**
   - Both files exist at repository root.
   - Each file is **strictly <= 60 lines** (`wc -l AGENTS.md CLAUDE.md`).
   - Neither embeds domain schemas, transform rules, or implementation prose—both act strictly as navigation routers pointing to `CONTEXT.md`, `stages/`, `shared/`, CLI, MCP tools, and the Walk Test rule.

2. **Layer 1 Workspace Map (`CONTEXT.md`)**
   - Exists at repository root.
   - Explains Factory (`shared/`, `stages/`, `packages/`, `apps/`, `harnesses/`, `examples/`) vs. Product (`runs/<run-id>/`, `runs/_template/`) separation.
   - Documents all 4 pipeline stages, human-in-the-loop gates, and the harness entry table (Antigravity, Claude Code, Codex, OpenCode).

3. **Layer 2 Stage Contracts (`stages/01..04/CONTEXT.md`)**
   - All four stage `CONTEXT.md` files exist:
     - `stages/01_ingest-validate/CONTEXT.md`
     - `stages/02_propose-mapping/CONTEXT.md`
     - `stages/03_visual-review/CONTEXT.md`
     - `stages/04_export-artifacts/CONTEXT.md`
   - Each contains explicit `Inputs`, `Process`, `Outputs`, `Checks`, and `Gate / Next Stage` sections.
   - Each references exact canonical relative paths from `ICM_RUN_PATHS` (`packages/core/src/contracts/paths.ts`) and exact CLI commands / MCP tool names.
   - Stage 03 explicitly documents both the revision loop back to Stage 02 (`revision-request.json`) and approval to Stage 04 (`approved-mapping.json`).

4. **Layer 3 Shared Rules & Schemas (`shared/`)**
   - All five domain markdown files exist (`mapping-contract.md`, `validation-gate.md`, `overlay-conventions.md`, `mermaid-conventions.md`, `walk-test-rubric.md`).
   - All four JSON Schemas exist (`shared/schemas/{schema-ir,validation-report,mapping-ir,review-action}.schema.json`).

5. **Valid Path References & Template Skeleton**
   - Every relative file/directory path referenced in `AGENTS.md`, `CLAUDE.md`, `CONTEXT.md`, and `stages/*/CONTEXT.md` resolves to an existing path in the repository.
   - `runs/_template/` contains all 4 stage `{input,output}` directories with `.gitkeep` placeholders.
