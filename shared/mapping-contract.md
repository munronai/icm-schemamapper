# Mapping Contract (Layer 3)

Canonical rules for proposing, validating, and revising field-level schema mappings in [`MappingIR`](schemas/mapping-ir.schema.json) (`version: "1.0"`).

## 1. Cardinality Rules

Every `FieldMapping` entry in `mappings[]` must declare one of four cardinalities:

| Cardinality | `sourceNodeIds` | `targetNodeIds` | Typical Transform Kinds | Semantics |
|---|---|---|---|---|
| `1:1` | Exactly 1 | Exactly 1 | `direct`, `type_cast`, `enum_map`, `expression` | Single source leaf or object maps to a single target node. |
| `1:N` | Exactly 1 | 2 or more | `split`, `expression` | One source field decomposes into multiple target fields (e.g., `fullName` -> `firstName`, `lastName`). |
| `N:1` | 2 or more | Exactly 1 | `concat`, `expression` | Multiple source fields combine into one target field (e.g., `firstName` + `lastName` -> `fullName`). |
| `const` | `[]` (empty array) | 1 or more | `constant` | Target field receives a fixed literal (`transform.defaultValue`) with no source dependency. |

- Node IDs in `sourceNodeIds` and `targetNodeIds` must exist in `source-ir.json` (`nodes`) and `target-ir.json` (`nodes`) respectively.
- Mapping IDs (`id`) must be unique and non-empty within `MappingIR.mappings`.

## 2. Transform Kinds (`TransformSpec`)

`transform.kind` must be one of the seven canonical values defined in [`packages/core/src/contracts/mapping.ts`](../packages/core/src/contracts/mapping.ts):

| `kind` | Required / Used Fields | Description |
|---|---|---|
| `direct` | — (optional `defaultValue`) | Identity copy; compatible types and formats. |
| `type_cast` | `expression` (optional), `defaultValue` (optional) | Coerces compatible primitive representations (e.g. `integer` -> `string`, ISO date formatting). |
| `enum_map` | `enumMap` (`Record<string, string>`), `defaultValue` (optional) | Explicit lookup table mapping each source enum literal to a target enum literal. |
| `concat` | `expression` | Combines `sourceNodeIds` in order (e.g. `join(" ", firstName, lastName)`). |
| `split` | `expression` | Splits one source string/value into `targetNodeIds` (e.g. `split(" ", 0..1)`). |
| `constant` | `defaultValue` | Assigns a constant literal value; requires `cardinality: "const"` and `sourceNodeIds: []`. |
| `expression` | `expression` | General deterministic expression when built-in kinds do not capture the rule. |

## 3. Confidence, Origin, and Status

- **`confidence`**:
  - `high`: Exact or unambiguous semantic + structural match with compatible types/constraints.
  - `medium`: Plausible match requiring type coercion, enum translation, split/concat, or naming inference.
  - `low`: Uncertain heuristic match or ambiguous semantic overlap; must include an explanatory `rationale` for human review.
- **`origin`**:
  - `llm`: Proposed or revised by an LLM/agent in Stage 02.
  - `manual`: Added or edited by the human reviewer in Stage 03 (`apps/mapper-ui`).
- **`status`**:
  - `proposed`: Initial Stage 02 proposal awaiting human review.
  - `accepted`: Confirmed unchanged by reviewer or high-confidence approval.
  - `modified`: Adjusted during Stage 03 visual review or revision loop.
  - `rejected`: Explicitly excluded by reviewer; excluded from active overlay generation in Stage 04.

## 4. Required Target Field Coverage & Unmapped Entries

- Every leaf/mappable node in `source-ir.json` and `target-ir.json` not covered by an active (`status !== "rejected"`) mapping **must** be recorded in `unmappedSource` or `unmappedTarget` as an `UnmappedEntry`:
  - `nodeId`: exact `SchemaNode.id`
  - `jsonPointer`: exact `SchemaNode.jsonPointer`
  - `required`: boolean from `SchemaNode.required`
  - `reason`: concise explanation (e.g., `"No semantic equivalent in source"`, `"Deprecated in v2"`, `"Needs constant or default"`)
- **Required Target Gate**: Any entry in `unmappedTarget` with `required: true` must be surfaced prominently in `proposed-mapping.md`, highlighted in the Stage 03 Visual Mapper alert strip, and resolved (via mapping, `const` default, or explicit reviewer acknowledgement) before final approval unless the user intentionally approves with documented rationale.
- **Schema Compliance**: Every `MappingIR` file (`proposed-mapping.json`, `review-state.json`, `approved-mapping.json`) must validate cleanly against [`shared/schemas/mapping-ir.schema.json`](schemas/mapping-ir.schema.json).
