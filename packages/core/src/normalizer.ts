import type {
  SchemaIR,
  SchemaInputSpec,
  SchemaNode,
  SchemaSourceKind,
  ValidationReport,
} from './contracts/index.js';
import {
  escapeJsonPointerToken,
  loadSchemaInput,
  resolveJsonPointer,
  unescapeJsonPointerToken,
  type LoadSchemaOptions,
  type LoadedSchema,
} from './loader.js';
import { validateLoadedSchema } from './validator.js';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function escapeJsonPathSingleQuote(key: string): string {
  return key.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/**
 * Converts a JSON Pointer (e.g. `#/components/schemas/OrderRequest`) into an RFC 9535 JSONPath.
 */
export function jsonPointerToJsonPath(pointer: string): string {
  if (!pointer || pointer === '#') {
    return '$';
  }
  const stripped = pointer.startsWith('#') ? pointer.slice(1) : pointer;
  if (!stripped.startsWith('/')) {
    return '$';
  }
  const segments = stripped.slice(1).split('/').map(unescapeJsonPointerToken);
  const structuralKeywords = new Set([
    'components',
    'schemas',
    'properties',
    'items',
    '$defs',
    'definitions',
  ]);
  let path = '$';
  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i]!;
    if (
      structuralKeywords.has(seg) &&
      (i === 0 || segments[i - 1] !== 'properties') &&
      (i === 0 || segments[i - 1] !== 'schemas')
    ) {
      path += `.${seg}`;
    } else if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(seg) && seg !== 'schemas') {
      // Property names & component schema names use bracket notation for RFC 9535 safety
      path += `['${escapeJsonPathSingleQuote(seg)}']`;
    } else {
      path += `['${escapeJsonPathSingleQuote(seg)}']`;
    }
  }
  return path;
}

interface ResolvedEffectiveSchema {
  type: string;
  format?: string;
  nullable?: boolean;
  enum?: unknown[];
  description?: string;
  title?: string;
  properties: Record<string, unknown>;
  required: Set<string>;
  items?: unknown;
  isCircular?: boolean;
}

function mergeEffectiveSchemas(
  base: ResolvedEffectiveSchema,
  addition: ResolvedEffectiveSchema,
  mode: 'allOf' | 'union',
): ResolvedEffectiveSchema {
  const properties = { ...base.properties, ...addition.properties };
  const required =
    mode === 'allOf'
      ? new Set([...base.required, ...addition.required])
      : new Set(
          [...base.required].filter((k) => addition.required.has(k)),
        );

  const types = new Set<string>();
  if (base.type && base.type !== 'any') {
    base.type.split(' | ').forEach((t) => types.add(t));
  }
  if (addition.type && addition.type !== 'any') {
    addition.type.split(' | ').forEach((t) => types.add(t));
  }

  let resolvedType = base.type;
  if (types.size > 0) {
    resolvedType = Array.from(types).join(' | ');
  } else if (Object.keys(properties).length > 0) {
    resolvedType = 'object';
  }

  return {
    type: resolvedType,
    format: base.format ?? addition.format,
    nullable: Boolean(base.nullable || addition.nullable),
    enum: base.enum ?? addition.enum,
    description: base.description ?? addition.description,
    title: base.title ?? addition.title,
    properties,
    required,
    items: base.items ?? addition.items,
    isCircular: Boolean(base.isCircular || addition.isCircular),
  };
}

function isNullSchema(schema: unknown): boolean {
  return isPlainObject(schema) && schema.type === 'null';
}

function resolveEffectiveSchema(
  raw: unknown,
  rootDoc: unknown,
  ancestors: Set<string>,
): ResolvedEffectiveSchema {
  if (!isPlainObject(raw)) {
    return {
      type: 'any',
      properties: {},
      required: new Set(),
    };
  }

  // Handle $ref with cycle guard
  if (typeof raw.$ref === 'string') {
    const ref = raw.$ref;
    if (ancestors.has(ref)) {
      const refName = ref.split('/').pop() ?? ref;
      return {
        type: 'object',
        description:
          typeof raw.description === 'string'
            ? raw.description
            : `Circular reference to ${refName}`,
        nullable: raw.nullable === true ? true : undefined,
        properties: {},
        required: new Set(),
        isCircular: true,
      };
    }

    const target = resolveJsonPointer(rootDoc, ref);
    if (isPlainObject(target)) {
      const nextAncestors = new Set(ancestors);
      nextAncestors.add(ref);
      const resolvedTarget = resolveEffectiveSchema(
        target,
        rootDoc,
        nextAncestors,
      );
      // Sibling annotations (JSON Schema 2020-12 / OpenAPI 3.1) override target annotations
      const siblingProps = isPlainObject(raw.properties) ? raw.properties : {};
      const siblingReq = Array.isArray(raw.required)
        ? raw.required.filter((x): x is string => typeof x === 'string')
        : [];
      return {
        ...resolvedTarget,
        description:
          typeof raw.description === 'string'
            ? raw.description
            : resolvedTarget.description,
        title: typeof raw.title === 'string' ? raw.title : resolvedTarget.title,
        nullable:
          raw.nullable === true ? true : resolvedTarget.nullable,
        properties: { ...resolvedTarget.properties, ...siblingProps },
        required: new Set([...resolvedTarget.required, ...siblingReq]),
      };
    }
  }

  let nullable = raw.nullable === true;
  let resolvedType = 'any';

  if (typeof raw.type === 'string') {
    if (raw.type === 'null') {
      nullable = true;
      resolvedType = 'null';
    } else {
      resolvedType = raw.type;
    }
  } else if (Array.isArray(raw.type)) {
    const filtered = raw.type.filter((t): t is string => {
      if (t === 'null') {
        nullable = true;
        return false;
      }
      return typeof t === 'string';
    });
    resolvedType =
      filtered.length > 0 ? filtered.join(' | ') : nullable ? 'null' : 'any';
  }

  const directProps: Record<string, unknown> = isPlainObject(raw.properties)
    ? { ...raw.properties }
    : {};
  const directRequired = new Set<string>(
    Array.isArray(raw.required)
      ? raw.required.filter((r): r is string => typeof r === 'string')
      : [],
  );

  if (resolvedType === 'any') {
    if (Object.keys(directProps).length > 0) {
      resolvedType = 'object';
    } else if (raw.items !== undefined) {
      resolvedType = 'array';
    }
  }

  let effective: ResolvedEffectiveSchema = {
    type: resolvedType,
    format: typeof raw.format === 'string' ? raw.format : undefined,
    nullable: nullable || undefined,
    enum: Array.isArray(raw.enum) ? raw.enum : undefined,
    description:
      typeof raw.description === 'string' ? raw.description : undefined,
    title: typeof raw.title === 'string' ? raw.title : undefined,
    properties: directProps,
    required: directRequired,
    items: raw.items,
  };

  // Merge allOf branches
  if (Array.isArray(raw.allOf)) {
    for (const branch of raw.allOf) {
      const resolvedBranch = resolveEffectiveSchema(branch, rootDoc, ancestors);
      effective = mergeEffectiveSchemas(effective, resolvedBranch, 'allOf');
    }
  }

  // Merge oneOf / anyOf branches (filtering null variant into nullable: true)
  for (const combinatorKey of ['oneOf', 'anyOf'] as const) {
    const branches = raw[combinatorKey];
    if (!Array.isArray(branches) || branches.length === 0) {
      continue;
    }
    const nonNullBranches: unknown[] = [];
    for (const branch of branches) {
      if (isNullSchema(branch)) {
        nullable = true;
        effective.nullable = true;
      } else {
        nonNullBranches.push(branch);
      }
    }
    if (nonNullBranches.length === 1) {
      const single = resolveEffectiveSchema(
        nonNullBranches[0],
        rootDoc,
        ancestors,
      );
      effective = mergeEffectiveSchemas(effective, single, 'allOf');
      if (nullable) {
        effective.nullable = true;
      }
    } else if (nonNullBranches.length > 1) {
      let combinedUnion: ResolvedEffectiveSchema | null = null;
      for (const branch of nonNullBranches) {
        const resolvedBranch = resolveEffectiveSchema(
          branch,
          rootDoc,
          ancestors,
        );
        combinedUnion = combinedUnion
          ? mergeEffectiveSchemas(combinedUnion, resolvedBranch, 'union')
          : resolvedBranch;
      }
      if (combinedUnion) {
        effective = mergeEffectiveSchemas(effective, combinedUnion, 'allOf');
      }
    }
  }

  return effective;
}

function sanitizeIdPart(part: string): string {
  return part.replace(/[^A-Za-z0-9_-]/g, '_');
}

function allocateNodeId(
  proposedId: string,
  nodes: Record<string, SchemaNode>,
): string {
  if (!Object.prototype.hasOwnProperty.call(nodes, proposedId)) {
    return proposedId;
  }
  let counter = 2;
  while (Object.prototype.hasOwnProperty.call(nodes, `${proposedId}_${counter}`)) {
    counter++;
  }
  return `${proposedId}_${counter}`;
}

function deriveSchemaId(sourceRef: string, title: string): string {
  const base = title || sourceRef || 'schema';
  const slug = base
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'schema';
}

export interface NormalizeSchemaOptions {
  id?: string;
  title?: string;
  sourceKind: SchemaSourceKind;
  sourceRef: string;
  componentPath?: string;
}

/**
 * Normalizes a validated JSON Schema or OpenAPI 3.x document into a canonical SchemaIR tree.
 */
export function normalizeSchema(
  doc: unknown,
  options: NormalizeSchemaOptions,
): SchemaIR {
  const rootPointer = options.componentPath ?? '#';
  const rootSchemaRaw =
    options.componentPath && rootPointer !== '#'
      ? resolveJsonPointer(doc, rootPointer)
      : doc;

  const rootResolved = resolveEffectiveSchema(rootSchemaRaw, doc, new Set());
  const componentName = options.componentPath
    ? unescapeJsonPointerToken(options.componentPath.split('/').pop() ?? '')
    : undefined;
  const docTitle =
    isPlainObject(doc) && isPlainObject(doc.info) && typeof doc.info.title === 'string'
      ? doc.info.title
      : undefined;
  const title =
    options.title ??
    rootResolved.title ??
    componentName ??
    docTitle ??
    'RootSchema';

  const nodes: Record<string, SchemaNode> = {};
  const rootNodeId = 'root';

  function buildNode(params: {
    id: string;
    name: string;
    jsonPointer: string;
    jsonPath: string;
    rawSchema: unknown;
    required: boolean;
    parentId?: string;
    ancestors: Set<string>;
  }): SchemaNode {
    // Track $ref chain for cycle detection
    const nextAncestors = new Set(params.ancestors);
    if (isPlainObject(params.rawSchema) && typeof params.rawSchema.$ref === 'string') {
      if (nextAncestors.has(params.rawSchema.$ref)) {
        const refName = params.rawSchema.$ref.split('/').pop() ?? params.rawSchema.$ref;
        const circularNode: SchemaNode = {
          id: params.id,
          name: params.name,
          jsonPointer: params.jsonPointer,
          jsonPath: params.jsonPath,
          type: 'object',
          required: params.required,
          description: `Circular reference to ${refName}`,
          parentId: params.parentId,
          children: [],
        };
        nodes[params.id] = circularNode;
        return circularNode;
      }
      nextAncestors.add(params.rawSchema.$ref);
    }

    const resolved = resolveEffectiveSchema(
      params.rawSchema,
      doc,
      params.ancestors,
    );

    const node: SchemaNode = {
      id: params.id,
      name: params.name,
      jsonPointer: params.jsonPointer,
      jsonPath: params.jsonPath,
      type: resolved.type,
      required: params.required,
      children: [],
    };
    if (resolved.format !== undefined) node.format = resolved.format;
    if (resolved.nullable !== undefined) node.nullable = resolved.nullable;
    if (resolved.enum !== undefined) node.enum = resolved.enum;
    if (resolved.description !== undefined) node.description = resolved.description;
    if (params.parentId !== undefined) node.parentId = params.parentId;

    nodes[node.id] = node;

    if (!resolved.isCircular) {
      // Traverse object properties
      for (const [propName, propSchema] of Object.entries(resolved.properties)) {
        const childId = allocateNodeId(
          `${node.id}.${sanitizeIdPart(propName)}`,
          nodes,
        );
        const childPointer = `${params.jsonPointer}/properties/${escapeJsonPointerToken(propName)}`;
        const childPath = `${params.jsonPath}.properties['${escapeJsonPathSingleQuote(propName)}']`;
        buildNode({
          id: childId,
          name: propName,
          jsonPointer: childPointer,
          jsonPath: childPath,
          rawSchema: propSchema,
          required: resolved.required.has(propName),
          parentId: node.id,
          ancestors: nextAncestors,
        });
        node.children.push(childId);
      }

      // Traverse array items
      if (resolved.items !== undefined && isPlainObject(resolved.items)) {
        const itemsId = allocateNodeId(`${node.id}[]`, nodes);
        const itemsPointer = `${params.jsonPointer}/items`;
        const itemsPath = `${params.jsonPath}.items`;
        buildNode({
          id: itemsId,
          name: 'items',
          jsonPointer: itemsPointer,
          jsonPath: itemsPath,
          rawSchema: resolved.items,
          required: false,
          parentId: node.id,
          ancestors: nextAncestors,
        });
        node.itemsNodeId = itemsId;
        node.children.push(itemsId);
      }
    }

    return node;
  }

  const rootNode = buildNode({
    id: rootNodeId,
    name: componentName ?? title,
    jsonPointer: rootPointer,
    jsonPath: jsonPointerToJsonPath(rootPointer),
    rawSchema: rootSchemaRaw,
    required: true,
    ancestors: new Set(),
  });

  return {
    id: options.id ?? deriveSchemaId(options.sourceRef, title),
    title,
    sourceKind: options.sourceKind,
    sourceRef: options.sourceRef,
    rootNodeId,
    nodes,
    rootChildren: [...rootNode.children],
    rawDocument: doc,
    componentPath: options.componentPath,
  };
}

export interface IngestSchemaResult {
  loaded: LoadedSchema;
  report: ValidationReport;
  ir?: SchemaIR;
}

/**
 * Convenience pipeline: loads, validates, and (when valid) normalizes a SchemaInputSpec into SchemaIR.
 */
export async function ingestAndNormalizeSchema(
  input: SchemaInputSpec,
  options: LoadSchemaOptions & { id?: string; title?: string } = {},
): Promise<IngestSchemaResult> {
  const loaded = await loadSchemaInput(input, options);
  const validation = validateLoadedSchema(loaded);
  if (!validation.report.valid || !validation.sourceKind) {
    return {
      loaded,
      report: validation.report,
    };
  }

  const ir = normalizeSchema(loaded.document, {
    id: options.id,
    title: options.title,
    sourceKind: validation.sourceKind,
    sourceRef: loaded.sourceRef,
    componentPath: validation.componentPath,
  });

  return {
    loaded,
    report: validation.report,
    ir,
  };
}
