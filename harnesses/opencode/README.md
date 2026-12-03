# OpenCode Harness Guide

OpenCode reads [`AGENTS.md`](../../AGENTS.md) via `instructions` in [`opencode.json`](opencode.json) and registers `icm-schema-mapper` as a local stdio MCP server. Stage 03 visual review runs via the localhost HTTP UI (`HttpBridge`).

## 1. Setup
1. Build all workspaces:
   ```bash
   npm run build
   ```
2. Copy [`opencode.json`](opencode.json) to the project root (or merge the `mcp` and `instructions` entries into your existing `opencode.json`):
   ```bash
   cp harnesses/opencode/opencode.json opencode.json
   ```

## 2. Workflow
1. OpenCode ingests and validates schemas via `ingest_and_validate_schemas` (halts on any Stage 01 error).
2. OpenCode proposes mappings and persists `02_propose-mapping/output/proposed-mapping.json` via `save_proposed_mapping`.
3. Launch Stage 03 Visual Review in a terminal:
   ```bash
   npx icm-mapper serve --run <run-id>
   ```
   Use the browser UI to edit mappings, emit `revision-request.json` for Stage 02 iteration, or emit `approved-mapping.json`.
4. Run Stage 04 via `export_final_artifacts` or `npx icm-mapper export --run <run-id>`.
