# Stage 02: Propose Mapping

Load [`../../shared/mapping-contract.md`](../../shared/mapping-contract.md) before proposing or revising mappings.

## Inputs
Relative to `runs/<run-id>/`:
- `01_ingest-validate/output/source-ir.json` (canonical `SchemaIR`)
- `01_ingest-validate/output/target-ir.json` (canonical `SchemaIR`)
- **On Revision Loop (optional)**:
  - `03_visual-review/output/revision-request.json` (contains `updatedMapping`, `userPrompt`, `manualDiffSummary`)
  - `03_visual-review/output/revision-request.md`

## Process
1. Call MCP tool `get_stage_context` for `stage: "02_propose-mapping"` (or read `source-ir.json`, `target-ir.json`, and any `revision-request.json` from `runs/<run-id>/`).
2. Analyze source and target `SchemaNode` trees (names, types, formats, enums, descriptions, required flags, parent paths) and produce a `MappingIR` (`version: "1.0"`):
   - Initial pass: set `revision: 1`, `origin: "llm"`, `status: "proposed"`.
   - Revision pass: increment `revision` from `revision-request.json`, preserve human `manual` edits (`origin: "manual"` / `status: "modified" | "accepted" | "rejected"`), and apply `userPrompt` instructions.
3. Assign each mapping a valid `cardinality` (`1:1`, `1:N`, `N:1`, `const`), `transform` (`direct`, `expression`, `enum_map`, `concat`, `split`, `constant`, `type_cast`), `confidence` (`high`, `medium`, `low`), and `rationale`.
4. Populate `unmappedSource` and `unmappedTarget` for every unmapped node, flagging `required: true` target nodes prominently.
5. Persist the proposal via MCP tool `save_proposed_mapping`.

## Outputs
All paths are relative to `runs/<run-id>/` (canonical `ICM_RUN_PATHS.proposeMapping`):
- `02_propose-mapping/output/proposed-mapping.json` — `MappingIR` conforming to [`../../shared/schemas/mapping-ir.schema.json`](../../shared/schemas/mapping-ir.schema.json)
- `02_propose-mapping/output/proposed-mapping.md` — Human-readable mapping summary table, transform notes, and unmapped required target warnings

## Checks
- Validate `proposed-mapping.json` against [`../../shared/schemas/mapping-ir.schema.json`](../../shared/schemas/mapping-ir.schema.json).
- Verify every `sourceNodeIds[]` entry exists in `source-ir.json` and every `targetNodeIds[]` entry exists in `target-ir.json`.
- Verify cardinality invariants (`const` has empty `sourceNodeIds`; `1:N` has >= 2 targets; `N:1` has >= 2 sources) per [`../../shared/mapping-contract.md`](../../shared/mapping-contract.md).

## Gate / Next Stage
- Once `proposed-mapping.json` and `proposed-mapping.md` pass validation, proceed to [`../03_visual-review/CONTEXT.md`](../03_visual-review/CONTEXT.md) for human-in-the-loop visual review.
