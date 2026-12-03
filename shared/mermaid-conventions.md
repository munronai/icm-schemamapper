# Mermaid Diagram Conventions (Layer 3)

Stage 03 previews and Stage 04 exports produce two synchronized Mermaid representations from `(source: SchemaIR, target: SchemaIR, mapping: MappingIR)`:
1. Custom **`schemaMap`** DSL (`mapping.schemamap.mmd`) rendered via `@icm-mapper/mermaid-schemamap`.
2. Standard Mermaid v11 **`block-beta`** fallback (`mapping.fallback.mmd`) for viewers without external diagram plugins.

## 1. Custom `schemaMap` DSL Syntax

- Must begin with `schemaMap` on the first non-whitespace line so `schemaMapPlugin.detector` (`txt.trimStart().startsWith('schemaMap')`) recognizes it.
- Declares `source "<title>"` and `target "<title>"` blocks listing field rows with JSONPath/pointer path, type pill, and `*` marker for `required: true`.
- Declares directed mapping edges carrying transform kind, label/expression, and confidence badge (`[high]`, `[medium]`, `[low]`):
  ```text
  schemaMap
    source "CustomerV1"
      field $.cust_id : string *
      field $.full_name : string *
    target "CustomerV2"
      field $.id : string *
      field $.firstName : string *
      field $.lastName : string *
      field $.tier : string
    $.cust_id -->|direct: cust_id -> id| $.id [high]
    $.full_name -->|split: split(" ")| $.firstName, $.lastName [medium]
    const("standard") -->|constant: "standard"| $.tier [high]
    unmapped target $.notes optional
  ```
- **Pure SVG Rendering**: `renderSchemaMapSvg(dsl)` renders dual-column schema cards, type pills, required `*` badges, color-coded cubic Bezier edges (by confidence/origin), transform labels, and unmapped field highlights deterministically in both Node.js (zero DOM dependency) and Browser.
- **Mermaid v11 Plugin Registration**: `schemaMapPlugin` implements Mermaid's `ExternalDiagramDefinition` (`id: 'schemaMap'`, `detector`, `loader`) for `mermaid.registerExternalDiagrams([schemaMapPlugin])`.

## 2. Standard Mermaid v11 `block-beta` Fallback Rules

For standard Markdown/GitHub/CLI viewers that do not load custom plugins, `serializeBlockBetaDsl` emits a valid Mermaid v11 `block-beta` 3-column grid:

- Must begin with `block-beta` followed by `columns 3`.
- Column 1: Source schema field blocks (escaped IDs + labels).
- Column 2: Transform badge blocks (`direct`, `concat`, `split`, `enum_map`, `constant`, `type_cast`, `expression`).
- Column 3: Target schema field blocks (marking required fields with `*` and unmapped required targets with warning styling).
- Edges connect Column 1 -> Column 2 -> Column 3 using `-->`, accompanied by `style` directives distinguishing confidence levels and unmapped warnings.
- Identifiers in `block-beta` must be sanitized (alphanumeric + underscores) with human-readable labels quoted in `["..."]` so Mermaid v11 parses cleanly with zero syntax errors.
