# Claude Code Harness Guide

Claude Code reads [`CLAUDE.md`](../../CLAUDE.md) automatically at the repository root and connects to `icm-mapper-mcp` via `.mcp.json`. Because Claude Code does not embed MCP Apps in-pane, Stage 03 uses the local HTTP Visual Mapper (`HttpBridge`).

## 1. Setup
Build all workspaces once:
```bash
npm run build
```
Copy [`harnesses/claude-code/.mcp.json`](.mcp.json) to the repository root (or add `icm-schema-mapper` to your project `.mcp.json` / `claude mcp add`):
```bash
cp harnesses/claude-code/.mcp.json .mcp.json
```

## 2. Running the 4-Stage Pipeline
1. **Stage 01**: Claude calls `ingest_and_validate_schemas` (or `icm-mapper ingest`). Invalid schemas halt immediately.
2. **Stage 02**: Claude calls `get_stage_context`, generates `MappingIR`, and saves it with `save_proposed_mapping`.
3. **Stage 03 (Web Visual Review)**: Launch the local HTTP UI for the active run:
   ```bash
   npx icm-mapper serve --run <run-id>
   ```
   Open the printed `http://127.0.0.1:<port>` URL in your browser.
   - Clicking **Save Edits & Request LLM Revision** writes `03_visual-review/output/revision-request.json`; ask Claude to apply the revision and re-run Stage 02.
   - Clicking **Approve Mapping** writes `03_visual-review/output/approved-mapping.json`.
4. **Stage 04**: Claude calls `export_final_artifacts` (or `npx icm-mapper export --run <run-id>`).
