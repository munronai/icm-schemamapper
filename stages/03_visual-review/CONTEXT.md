# Stage 03: Visual Review (Human-in-the-Loop Gate)

Load [`../../shared/mapping-contract.md`](../../shared/mapping-contract.md) and [`../../shared/mermaid-conventions.md`](../../shared/mermaid-conventions.md) when reviewing or updating review state.

## Inputs
Relative to `runs/<run-id>/`:
- `01_ingest-validate/output/source-ir.json`
- `01_ingest-validate/output/target-ir.json`
- `02_propose-mapping/output/proposed-mapping.json`
- Optional draft state from `03_visual-review/output/review-state.json`

## Process
1. Launch the interactive Visual Schema Mapper UI:
   - **Antigravity (MCP App)**: Call MCP tool `open_visual_mapper` (serves `ui://schema-mapper/app.html` using `@modelcontextprotocol/ext-apps` `McpAppBridge`).
   - **Claude Code / Codex / OpenCode (Web)**: Run `icm-mapper serve --run <run-id>` (starts localhost HTTP server with `HttpBridge` API endpoints: `GET /api/session`, `PUT /api/draft`, `POST /api/revision`, `POST /api/approve`, `POST /api/preview`).
2. User inspects dual-pane schema trees, Bezier mapping edges, unmapped required target alerts, and live `schemaMap` / `block-beta` Mermaid previews, optionally editing edges (`origin: "manual"`, `status: "modified"`) or saving drafts (`review-state.json`).
3. User submits one of two `ReviewActionPayload` actions via `submit_review_action` (MCP) or HTTP review endpoints:
   - **Request Revision (`action: "request_revision"`)**: Writes `revision-request.json` and `revision-request.md` with `updatedMapping`, `userPrompt`, and `manualDiffSummary`.
   - **Approve (`action: "approve"`)**: Writes `approved-mapping.json` with the finalized `MappingIR`.

## Outputs
All paths are relative to `runs/<run-id>/` (canonical `ICM_RUN_PATHS.visualReview`):
- `03_visual-review/output/review-state.json` — Auto-saved or draft `MappingIR` during interactive editing
- `03_visual-review/output/revision-request.json` — Emitted when `action === "request_revision"` (conforms to [`../../shared/schemas/review-action.schema.json`](../../shared/schemas/review-action.schema.json))
- `03_visual-review/output/revision-request.md` — Human-readable summary of manual diffs and `userPrompt`
- `03_visual-review/output/approved-mapping.json` — Finalized `MappingIR` emitted only when `action === "approve"`

## Checks
- Verify review payloads conform to [`../../shared/schemas/review-action.schema.json`](../../shared/schemas/review-action.schema.json).
- Verify `review-state.json` and `approved-mapping.json` validate against [`../../shared/schemas/mapping-ir.schema.json`](../../shared/schemas/mapping-ir.schema.json).
- Confirm no unaddressed `required: true` entries in `unmappedTarget` were overlooked before approval.

## Gate / Next Stage
- **Revision Loop -> Stage 02**: If `03_visual-review/output/revision-request.json` is emitted (and `approved-mapping.json` is not yet finalized), return to [`../02_propose-mapping/CONTEXT.md`](../02_propose-mapping/CONTEXT.md) to generate the next `proposed-mapping.json` revision incorporating `userPrompt` and manual edits.
- **Approval Gate -> Stage 04**: Only when `03_visual-review/output/approved-mapping.json` is written may the pipeline proceed to [`../04_export-artifacts/CONTEXT.md`](../04_export-artifacts/CONTEXT.md).
