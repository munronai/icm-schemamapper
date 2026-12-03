# ICM Visual JSON Schema Mapper

A 4-stage **Interpretable Context Methodology (ICM)** pipeline and supporting TypeScript monorepo for visually mapping one JSON Schema or OpenAPI v3+ schema to another, reviewing and refining the LLM-proposed mapping interactively, and exporting:

1. **OpenAPI Overlay Specification (`1.1.0`)** (`overlay.yaml` & `overlay.json`) with ordered RFC 9535 JSONPath `copy`, `update`, and `remove` actions plus `x-schema-mapping` transform metadata.
2. **Custom Mermaid Diagram (`schemaMap`)** (`mapping.schemamap.mmd`) backed by a dedicated Mermaid v11 external diagram plugin (`@icm-mapper/mermaid-schemamap`) and pure-Node SVG renderer.
3. **Standard Mermaid Fallback (`block-beta`)** (`mapping.fallback.mmd`) so any standard Mermaid viewer renders cleanly without custom plugins.
4. **Self-Contained Final HTML5 Report** (`mapping-report.html`) with embedded SVG, DSL toggles, filterable mapping table, and downloadable Overlay YAML (zero external CDN dependencies).

---

## Key Capabilities

- **Multi-Source Schema Ingestion (Stage 01):** Accepts inline JSON/YAML schemas in a prompt, dropped `.json`/`.yaml`/`.yml` files, OpenAPI v3.0.x / v3.1.x documents (with multi-component schema selection), or remote `http://`/`https://` URLs (including `#/components/schemas/<Name>` fragments).
- **Strict Validation Gate:** Malformed JSON/YAML syntax, Swagger/OpenAPI 2.0, broken `$ref` pointers, or invalid JSON Schema meta-schemas halt Stage 01 immediately with structured diagnostics before any mapping is proposed.
- **LLM Mapping Pass (Stage 02):** Produces a validated `MappingIR` covering `1:1`, `1:N` (split), `N:1` (concat), and `const` mappings, transforms (`direct`, `type_cast`, `enum_map`, `concat`, `split`, `constant`, `expression`), confidence levels, rationale, and unmapped field tracking.
- **Human-in-the-Loop Visual Review (Stage 03):** Dual-pane expandable Source/Target trees, live SVG Bezier connectors, transform inspector, Mermaid preview tab, and a natural-language **Fix Prompt** bar to either loop back to Stage 02 (`revision-request.json`) or lock approval (`approved-mapping.json`) for Stage 04.
- **Multi-Harness Support:** Works with **Antigravity**, **Claude (Desktop & Claude Code)**, **OpenAI Codex (Desktop & CLI)**, and **OpenCode**.

---

## Quick Start

### 1. Install & Build
Requires **Node.js 20+** and **npm 10+**.

```bash
npm install
npm run build
npm test
npx icm-mapper walk-test
```

### 2. Run the Pipeline on the Example Schemas

```bash
# Stage 01: Ingest & validate source (JSON) and target (YAML) schemas
npx icm-mapper ingest \
  --source examples/customer-v1.schema.json \
  --target examples/customer-v2.schema.yaml \
  --run demo

# Stage 02: Propose mapping (performed by your LLM agent via Stage 02 CONTEXT.md
# or MCP tool `save_proposed_mapping`, writing runs/demo/02_propose-mapping/output/proposed-mapping.json)

# Stage 03: Launch the interactive Visual Schema Mapper (for CLI/browser harnesses)
npx icm-mapper serve --run demo --port 4321
# Open http://127.0.0.1:4321 -> inspect/edit -> click "Approve Mapping" (or "Request LLM Revision")

# Stage 04: Export OpenAPI Overlay, Mermaid diagrams, and standalone HTML report
npx icm-mapper export --run demo
```

Exported artifacts are written to `runs/demo/04_export-artifacts/output/`:
- `overlay.yaml` & `overlay.json`
- `mapping.schemamap.mmd` & `mapping.fallback.mmd`
- `mapping-report.html`

---

## Harness Compatibility & Usage

The visual mapper UI (`apps/mapper-ui`) builds **two** transports from the same React codebase:
- **`McpAppBridge` (SEP-1865 / `@modelcontextprotocol/ext-apps`):** Served as `ui://schema-mapper/app.html` (`apps/mapper-ui/dist/mcp-app/index.html`) by `icm-mapper-mcp` for hosts that render MCP Apps inline.
- **`HttpBridge` (Localhost Web App):** Served at `http://127.0.0.1:<port>` (`apps/mapper-ui/dist/web/`) by `npx icm-mapper serve --run <run-id>` for terminal-only or non-MCP-App harnesses.

| Harness | Context Router | MCP Tools (`stdio`) | Inline MCP Apps (`ui://` SEP-1865) | Stage 03 Visual Review Mode |
|---|---|---|---|---|
| **Antigravity** | `AGENTS.md` | Supported | **Yes** (inline & `aux_pane` / `global` side pane) | `open_visual_mapper` MCP App (or `icm-mapper serve`) |
| **Claude Desktop / Web** | — | Supported | **Yes** (sandboxed inline iframe) | `open_visual_mapper` MCP App |
| **Claude Code (CLI)** | `CLAUDE.md` | Supported (`.mcp.json`) | **No** (terminal-only client) | `npx icm-mapper serve --run <id>` (`HttpBridge`) |
| **Codex Desktop / ChatGPT** | `AGENTS.md` | Supported (`config.toml`) | **Partial / Build-dependent** (SEP-1865 iframe rendering; bidirectional app-tool maturity varies by build) | `open_visual_mapper` MCP App or `icm-mapper serve` fallback |
| **Codex CLI** | `AGENTS.md` | Supported (`config.toml`) | **No** (terminal-only client) | `npx icm-mapper serve --run <id>` (`HttpBridge`) |
| **OpenCode** | `AGENTS.md` (`opencode.json`) | Supported (`opencode.json`) | **Not yet** (tracked in `anomalyco/opencode` `#10884`, `#14663`) | `npx icm-mapper serve --run <id>` (`HttpBridge`) |

### Antigravity
See [`harnesses/antigravity/README.md`](harnesses/antigravity/README.md).
1. Run `npm run build` so `apps/mapper-ui/dist/mcp-app/index.html` and `apps/mcp-server/dist/index.js` exist.
2. Register `icm-schema-mapper` from [`harnesses/antigravity/mcp_config.json`](harnesses/antigravity/mcp_config.json) (update paths to absolute paths).
3. Ask Antigravity to map your schemas: it follows `AGENTS.md` → `CONTEXT.md` → Stages 01–04 and opens `ui://schema-mapper/app.html` in the side pane via `open_visual_mapper`.

### Claude (Claude Code CLI & Claude Desktop)
See [`harnesses/claude-code/README.md`](harnesses/claude-code/README.md).
1. Run `npm run build`.
2. **Claude Code CLI:** Copy [`harnesses/claude-code/.mcp.json`](harnesses/claude-code/.mcp.json) to `.mcp.json` at the repo root. Claude Code reads `CLAUDE.md` automatically. At Stage 03, run `npx icm-mapper serve --run <run-id>` and review/approve in your browser.
3. **Claude Desktop:** Add the same `icm-schema-mapper` server entry (with absolute paths) to your Claude Desktop MCP config; calling `open_visual_mapper` renders `ui://schema-mapper/app.html` inline.

### OpenAI Codex (CLI & Desktop)
See [`harnesses/codex/README.md`](harnesses/codex/README.md).
1. Run `npm run build`.
2. Merge [`harnesses/codex/config.toml`](harnesses/codex/config.toml) into `.codex/config.toml` or `~/.codex/config.toml`.
3. Codex reads `AGENTS.md` automatically. In Codex CLI (or if a Desktop build does not support bidirectional MCP App tool calls), run `npx icm-mapper serve --run <run-id>` at Stage 03.

### OpenCode
See [`harnesses/opencode/README.md`](harnesses/opencode/README.md).
1. Run `npm run build`.
2. Copy [`harnesses/opencode/opencode.json`](harnesses/opencode/opencode.json) to `opencode.json` at the repo root (registers both `AGENTS.md` instructions and the `icm-schema-mapper` stdio MCP server).
3. At Stage 03, launch `npx icm-mapper serve --run <run-id>` to review and approve mappings in the browser.

---

## Navigating the Architecture

This repository cleanly separates the **ICM Pipeline Workspace** (filesystem-driven agent orchestration) from the **Supporting TypeScript Monorepo** (`packages/` and `apps/`).

### 1. ICM 5-Layer Context Hierarchy (Factory vs. Product)

Following [Interpretable Context Methodology (ICM)](https://github.com/RinDig/Interpretable-Context-Methodology) and [icm-architect](https://github.com/RinDig/icm-architect), agents load only what the active stage requires:

```text
icm-schema-mapper/
├── AGENTS.md                        # Layer 0: ≤60-line router (Antigravity, Codex, OpenCode)
├── CLAUDE.md                        # Layer 0: ≤60-line router (Claude Code)
├── CONTEXT.md                       # Layer 1: Pipeline map, gates, and harness table
│
├── stages/                          # Layer 2: Numbered stage contracts (Inputs/Process/Outputs/Checks)
│   ├── 01_ingest-validate/CONTEXT.md
│   ├── 02_propose-mapping/CONTEXT.md
│   ├── 03_visual-review/CONTEXT.md
│   └── 04_export-artifacts/CONTEXT.md
│
├── shared/                          # Layer 3 (Factory — stable across runs)
│   ├── mapping-contract.md          # Cardinality, transforms, confidence, required coverage
│   ├── validation-gate.md           # Stage 01 halt rules & diagnostics format
│   ├── overlay-conventions.md       # OpenAPI Overlay 1.1.0 & x-schema-mapping rules
│   ├── mermaid-conventions.md       # Custom `schemaMap` DSL & `block-beta` fallback rules
│   ├── walk-test-rubric.md          # Zero-context Walk Test criteria
│   └── schemas/                     # Canonical JSON Schemas (schema-ir, validation-report, mapping-ir, review-action)
│
├── runs/                            # Layer 4 (Product — isolated per-run artifacts, gitignored)
│   └── _template/                   # Clean stage directory skeleton copied per run
├── harnesses/                       # Per-harness MCP configs & guides
└── examples/                        # Golden valid & invalid JSON/YAML/OpenAPI 3.1 fixtures
```

### 2. Pipeline Flow & Gates

```mermaid
flowchart LR
    S1["01_ingest-validate<br/>JSON / YAML / OpenAPI 3+ / URL"] --> G1{"valid === true?"}
    G1 -- "No" --> H1["HALT & Report Diagnostics"]
    G1 -- "Yes" --> S2["02_propose-mapping<br/>LLM MappingIR"]
    S2 --> S3["03_visual-review<br/>MCP App / Localhost UI"]
    S3 -- "Manual Edits +<br/>Fix Prompt" --> S2
    S3 -- "approved-mapping.json" --> S4["04_export-artifacts<br/>Overlay 1.1.0 + Mermaid + HTML"]
```

### 3. Supporting Monorepo (`packages/` & `apps/`)

```text
packages/
├── core/                  # @icm-mapper/core — Frozen TS contracts, schema loader/validator/normalizer, run-store
├── overlay-generator/     # @icm-mapper/overlay-generator — OpenAPI Overlay 1.1.0 generator, validator, RFC 9535 applier
└── mermaid-schemamap/     # @icm-mapper/mermaid-schemamap — Custom `schemaMap` Mermaid plugin, SVG renderer, `block-beta`, HTML report

apps/
├── mapper-ui/             # @icm-mapper/mapper-ui — React visual mapper (builds single-file MCP App + standalone web app)
├── mcp-server/            # @icm-mapper/mcp-server — Stdio MCP server (`icm-mapper-mcp`) + `ui://` resource + HTTP review bridge
└── cli/                   # @icm-mapper/cli — `icm-mapper` CLI (`ingest`, `validate`, `serve`, `export`, `walk-test`)
```

- **Shared Contracts:** All cross-package types live in `packages/core/src/contracts/` (and are mirrored by JSON Schemas in `shared/schemas/`).
- **UI Build Outputs:** `apps/mapper-ui` emits both `dist/mcp-app/index.html` (single-file inline bundle via `vite-plugin-singlefile`) and `dist/web/` (served by `icm-mapper serve`).

---

## CLI & MCP Tool Reference

### CLI (`npx icm-mapper <command>`)
- `icm-mapper ingest --source <src> --target <tgt> [--run <id>] [--source-component <name>] [--target-component <name>]` — Ingest & validate source/target schemas into `runs/<id>/01_ingest-validate/output/`.
- `icm-mapper validate --schema <path|url> [--component <name>]` — Validate a single schema or OpenAPI 3.x document (exits non-zero on error).
- `icm-mapper serve --run <id> [--port 4321]` — Start the Stage 03 localhost Visual Schema Mapper UI (`HttpBridge`).
- `icm-mapper export --run <id>` — Run Stage 04 export (requires `03_visual-review/output/approved-mapping.json`).
- `icm-mapper walk-test` — Audit the ICM workspace against [`shared/walk-test-rubric.md`](shared/walk-test-rubric.md).

### MCP Server (`icm-mapper-mcp`)
- `ingest_and_validate_schemas` — Stage 01 ingestion, validation gate, and IR emission.
- `get_stage_context` — Progressive-disclosure loader returning only the requested stage's `CONTEXT.md` and run artifacts.
- `save_proposed_mapping` — Stage 02 validator & writer for `proposed-mapping.json` and `proposed-mapping.md`.
- `open_visual_mapper` — Stage 03 interactive UI tool linked to `ui://schema-mapper/app.html` (`text/html;profile=mcp-app`).
- `submit_review_action` — Persists Stage 03 `request_revision` or `approve` payloads.
- `export_final_artifacts` — Stage 04 generator for Overlay (`yaml`/`json`), `schemaMap` + `block-beta` Mermaid files, and `mapping-report.html`.

---

## Development & Verification

```bash
npm run typecheck         # Type-check all 6 workspaces
npm run build             # Build libraries, CLI, MCP server, MCP App HTML, and Web UI
npm test                  # Run Vitest suites across all workspaces
npx icm-mapper walk-test  # Verify ICM Layer 0-3 contracts and file links
```
