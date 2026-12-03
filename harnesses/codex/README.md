# Codex Harness Guide

Codex automatically loads [`AGENTS.md`](../../AGENTS.md) at the repository root (Layer 0 ICM router, <= 60 lines) and discovers MCP tools configured in `config.toml`. Stage 03 visual review runs via the localhost web server (`HttpBridge`).

## 1. Setup
1. Build the workspace packages and UI:
   ```bash
   npm run build
   ```
2. Merge [`config.toml`](config.toml) into `.codex/config.toml` or `~/.codex/config.toml` (use an absolute path to `apps/mcp-server/dist/index.js` if launching from outside the repo).

## 2. `AGENTS.md` Progressive Disclosure
Codex starts at [`AGENTS.md`](../../AGENTS.md) and reads only:
- [`CONTEXT.md`](../../CONTEXT.md)
- The active stage file in `stages/01_ingest-validate/` through `stages/04_export-artifacts/`
- Only the `shared/*.md` contract needed for the current stage.

## 3. Interactive Visual Review (Stage 03)
When Codex finishes Stage 02 (`proposed-mapping.json`), start the local HTTP mapper UI:
```bash
npx icm-mapper serve --run <run-id>
```
Review edges in the browser:
- **Request Revision** writes `revision-request.json` -> tell Codex to process Stage 02 revision.
- **Approve Mapping** writes `approved-mapping.json` -> Codex executes Stage 04 (`export_final_artifacts` / `icm-mapper export`).
