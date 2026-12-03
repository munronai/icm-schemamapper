# Antigravity Harness Guide

Antigravity supports embedded **MCP Apps** directly in the auxiliary side pane via `@modelcontextprotocol/ext-apps` (`McpAppBridge`), plus automatic discovery of root [`AGENTS.md`](../../AGENTS.md).

## 1. Prerequisites
Build the monorepo so both the MCP server and the single-file MCP App bundle exist:
```bash
npm run build
```
Verify `apps/mapper-ui/dist/mcp-app/index.html` and `apps/mcp-server/dist/index.js` are present.

## 2. Configure MCP Server
Copy or merge [`mcp_config.json`](mcp_config.json) into your Antigravity MCP configuration (using absolute paths if launching outside the repo root):
```json
{
  "mcpServers": {
    "icm-schema-mapper": {
      "command": "node",
      "args": ["/ABS/PATH/TO/icm-schema-mapper/apps/mcp-server/dist/index.js"],
      "env": {
        "ICM_WORKSPACE_ROOT": "/ABS/PATH/TO/icm-schema-mapper"
      }
    }
  }
}
```

## 3. Workflow in Antigravity
1. Agent reads [`AGENTS.md`](../../AGENTS.md) -> [`CONTEXT.md`](../../CONTEXT.md) -> Stage 01.
2. Run `ingest_and_validate_schemas` to validate inputs and emit `source-ir.json` & `target-ir.json`.
3. Agent proposes mappings and calls `save_proposed_mapping`.
4. Call `open_visual_mapper`: Antigravity opens `ui://schema-mapper/app.html` in the `aux_pane` (`com.google.antigravity/ui`).
5. Reviewer edits edges, requests revisions (`app.sendMessage` + `submit_review_action` -> loops to Stage 02), or clicks **Approve Mapping** (emits `approved-mapping.json`).
6. Run `export_final_artifacts` to generate OpenAPI Overlay, Mermaid diagrams, and the self-contained HTML report.
