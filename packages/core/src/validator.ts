import AjvModule, { type ErrorObject } from 'ajv';
import Ajv2019Module from 'ajv/dist/2019.js';
import Ajv2020Module from 'ajv/dist/2020.js';
import addFormatsModule from 'ajv-formats';
import type {
  SchemaSourceKind,
  ValidationIssue,
  ValidationReport,
} from './contracts/index.js';
import {
  escapeJsonPointerToken,
  resolveJsonPointer,
  type LoadedSchema,
} from './loader.js';

// Handle ESM/CJS interop safely across NodeNext & Vitest
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Ajv = (AjvModule as any).default ?? AjvModule;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Ajv2019 = (Ajv2019Module as any).default ?? Ajv2019Module;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Ajv2020 = (Ajv2020Module as any).default ?? Ajv2020Module;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const addFormats = (addFormatsModule as any).default ?? addFormatsModule;

const MAPPING_IR_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://icm-mapper.local/schemas/mapping-ir.schema.json',
  title: 'MappingIR',
  type: 'object',
  required: [
    'version',
    'runId',
    'revision',
    'sourceId',
    'targetId',
    'mappings',
    'unmappedSource',
    'unmappedTarget',
  ],
  additionalProperties: false,
  properties: {
    version: { const: '1.0' },
    runId: { type: 'string', minLength: 1 },
    revision: { type: 'integer', minimum: 0 },
    sourceId: { type: 'string', minLength: 1 },
    targetId: { type: 'string', minLength: 1 },
    mappings: {
      type: 'array',
      items: { $ref: '#/definitions/FieldMapping' },
    },
    unmappedSource: {
      type: 'array',
      items: { $ref: '#/definitions/UnmappedEntry' },
    },
    unmappedTarget: {
      type: 'array',
      items: { $ref: '#/definitions/UnmappedEntry' },
    },
  },
  definitions: {
    TransformSpec: {
      type: 'object',
      required: ['kind'],
      additionalProperties: false,
      properties: {
        kind: {
          type: 'string',
          enum: [
            'direct',
            'expression',
            'enum_map',
            'concat',
            'split',
            'constant',
            'type_cast',
          ],
        },
        expression: { type: 'string' },
        enumMap: {
          type: 'object',
          additionalProperties: { type: 'string' },
        },
        defaultValue: {},
      },
    },
    FieldMapping: {
      type: 'object',
      required: [
        'id',
        'sourceNodeIds',
        'targetNodeIds',
        'cardinality',
        'transform',
        'confidence',
        'origin',
        'status',
      ],
      additionalProperties: false,
      properties: {
        id: { type: 'string', minLength: 1 },
        sourceNodeIds: { type: 'array', items: { type: 'string' } },
        targetNodeIds: { type: 'array', items: { type: 'string' } },
        cardinality: { type: 'string', enum: ['1:1', '1:N', 'N:1', 'const'] },
        transform: { $ref: '#/definitions/TransformSpec' },
        confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
        origin: { type: 'string', enum: ['llm', 'manual'] },
        status: {
          type: 'string',
          enum: ['proposed', 'accepted', 'modified', 'rejected'],
        },
        rationale: { type: 'string' },
      },
    },
    UnmappedEntry: {
      type: 'object',
      required: ['nodeId', 'jsonPointer', 'required'],
      additionalProperties: false,
      properties: {
        nodeId: { type: 'string', minLength: 1 },
        jsonPointer: { type: 'string' },
        required: { type: 'boolean' },
        reason: { type: 'string' },
      },
    },
  },
} as const;

const REVIEW_ACTION_SCHEMA = {
  $schema: 'http://json-schema.org/draft-07/schema#',
  $id: 'https://icm-mapper.local/schemas/review-action.schema.json',
  title: 'ReviewActionPayload',
  oneOf: [
    {
      type: 'object',
      required: ['action', 'updatedMapping', 'userPrompt', 'manualDiffSummary'],
      additionalProperties: false,
      properties: {
        action: { const: 'request_revision' },
        updatedMapping: { $ref: '#/definitions/MappingIR' },
        userPrompt: { type: 'string' },
        manualDiffSummary: { type: 'array', items: { type: 'string' } },
      },
    },
    {
      type: 'object',
      required: ['action', 'approvedMapping'],
      additionalProperties: false,
      properties: {
        action: { const: 'approve' },
        approvedMapping: { $ref: '#/definitions/MappingIR' },
      },
    },
  ],
  definitions: {
    MappingIR: {
      ...MAPPING_IR_SCHEMA,
      $schema: undefined,
      $id: undefined,
      title: undefined,
      definitions: undefined,
    },
    TransformSpec: MAPPING_IR_SCHEMA.definitions.TransformSpec,
    FieldMapping: MAPPING_IR_SCHEMA.definitions.FieldMapping,
    UnmappedEntry: MAPPING_IR_SCHEMA.definitions.UnmappedEntry,
  },
} as const;

const KNOWN_JSON_SCHEMA_DRAFTS = [
  'draft-07',
  'draft-06',
  '2019-09',
  '2020-12',
  'json-schema.org/schema',
];

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function createAjvForDialect(dialect: 'draft-07' | '2019-09' | '2020-12') {
  const opts = {
    allErrors: true,
    strict: false,
    validateSchema: true,
  };
  const instance =
    dialect === '2020-12'
      ? new Ajv2020(opts)
      : dialect === '2019-09'
        ? new Ajv2019(opts)
        : new Ajv(opts);
  addFormats(instance);
  return instance;
}

function detectJsonSchemaDialect(
  schema: Record<string, unknown>,
): { dialect: 'draft-07' | '2019-09' | '2020-12'; unknownMetaSchema?: string } {
  const meta = schema.$schema;
  if (typeof meta !== 'string') {
    return { dialect: 'draft-07' };
  }
  const lower = meta.toLowerCase();
  if (lower.includes('2020-12')) {
    return { dialect: '2020-12' };
  }
  if (lower.includes('2019-09')) {
    return { dialect: '2019-09' };
  }
  if (lower.includes('draft-07') || lower.includes('draft-06')) {
    return { dialect: 'draft-07' };
  }
  if (KNOWN_JSON_SCHEMA_DRAFTS.some((token) => lower.includes(token))) {
    return { dialect: '2020-12' };
  }
  return { dialect: 'draft-07', unknownMetaSchema: meta };
}

function formatAjvErrors(
  errors: ErrorObject[] | null | undefined,
  code: string,
  basePointer = '',
): ValidationIssue[] {
  if (!errors || errors.length === 0) {
    return [];
  }
  return errors.map((err) => {
    const pointer = err.instancePath
      ? `${basePointer}${err.instancePath}`
      : basePointer || '#';
    return {
      severity: 'error',
      code,
      message: `${err.instancePath || '/'}: ${err.message ?? 'Schema validation error'}`,
      jsonPointer: pointer.startsWith('#') ? pointer : `#${pointer}`,
    };
  });
}

function collectBrokenRefs(
  rootDoc: unknown,
  node: unknown,
  pointer: string,
  issues: ValidationIssue[],
  visited: Set<object>,
): void {
  if (Array.isArray(node)) {
    node.forEach((item, idx) => {
      collectBrokenRefs(rootDoc, item, `${pointer}/${idx}`, issues, visited);
    });
    return;
  }
  if (!isPlainObject(node)) {
    return;
  }
  if (visited.has(node)) {
    return;
  }
  visited.add(node);

  if (typeof node.$ref === 'string') {
    const ref = node.$ref;
    if (ref.startsWith('#')) {
      const target = resolveJsonPointer(rootDoc, ref);
      if (target === undefined) {
        issues.push({
          severity: 'error',
          code: 'BROKEN_REF',
          message: `Broken internal $ref "${ref}" at ${pointer}: target does not exist.`,
          jsonPointer: pointer,
          suggestion: `Ensure "${ref}" points to an existing definition or component schema.`,
        });
      }
    } else {
      issues.push({
        severity: 'error',
        code: 'UNRESOLVED_EXTERNAL_REF',
        message: `Unresolved external $ref "${ref}" at ${pointer}.`,
        jsonPointer: pointer,
        suggestion:
          'Bundle external references into internal #/... definitions before ingestion.',
      });
    }
  }

  for (const [key, val] of Object.entries(node)) {
    if (key === '$ref') continue;
    collectBrokenRefs(
      rootDoc,
      val,
      `${pointer}/${escapeJsonPointerToken(key)}`,
      issues,
      visited,
    );
  }
}

export interface ValidatedSchemaResult {
  report: ValidationReport;
  sourceKind?: SchemaSourceKind;
  componentPath?: string;
  selectedSchema?: Record<string, unknown>;
}

/**
 * Resolves an OpenAPI componentRef (bare name or JSON pointer) to its pointer & schema object.
 */
export function resolveOpenApiComponent(
  doc: Record<string, unknown>,
  componentRef?: string,
): {
  availableSchemas: string[];
  componentPath?: string;
  schema?: Record<string, unknown>;
  error?: ValidationIssue;
} {
  const components = isPlainObject(doc.components) ? doc.components : undefined;
  const schemas =
    components && isPlainObject(components.schemas) ? components.schemas : undefined;
  const availableSchemas = schemas ? Object.keys(schemas) : [];

  if (!componentRef) {
    if (availableSchemas.length === 0) {
      return {
        availableSchemas,
        error: {
          severity: 'error',
          code: 'NO_COMPONENT_SCHEMAS',
          message:
            'OpenAPI document contains no components.schemas entries to map.',
          jsonPointer: '#/components/schemas',
          suggestion:
            'Define at least one schema under components.schemas or pass an explicit componentRef.',
        },
      };
    }
    if (availableSchemas.length > 1) {
      return {
        availableSchemas,
        error: {
          severity: 'error',
          code: 'AMBIGUOUS_COMPONENT_SCHEMA',
          message: `OpenAPI document contains multiple schemas (${availableSchemas.join(', ')}) and no componentRef was specified.`,
          jsonPointer: '#/components/schemas',
          suggestion: `Specify componentRef (e.g. "${availableSchemas[0]}" or "#/components/schemas/${escapeJsonPointerToken(availableSchemas[0])}").`,
        },
      };
    }
    const onlyName = availableSchemas[0]!;
    const target = schemas![onlyName];
    if (!isPlainObject(target)) {
      return {
        availableSchemas,
        error: {
          severity: 'error',
          code: 'INVALID_COMPONENT_SCHEMA',
          message: `Component schema "${onlyName}" is not a valid schema object.`,
          jsonPointer: `#/components/schemas/${escapeJsonPointerToken(onlyName)}`,
        },
      };
    }
    return {
      availableSchemas,
      componentPath: `#/components/schemas/${escapeJsonPointerToken(onlyName)}`,
      schema: target,
    };
  }

  // Explicit componentRef provided
  if (componentRef.startsWith('#') || componentRef.startsWith('/')) {
    const normalizedPointer = componentRef.startsWith('#')
      ? componentRef
      : `#${componentRef}`;
    const target = resolveJsonPointer(doc, normalizedPointer);
    if (!isPlainObject(target)) {
      return {
        availableSchemas,
        error: {
          severity: 'error',
          code: 'COMPONENT_NOT_FOUND',
          message: `Component reference "${componentRef}" was not found in the OpenAPI document.`,
          jsonPointer: normalizedPointer,
          suggestion:
            availableSchemas.length > 0
              ? `Available component schemas: ${availableSchemas.join(', ')}.`
              : undefined,
        },
      };
    }
    return {
      availableSchemas,
      componentPath: normalizedPointer,
      schema: target,
    };
  }

  // Bare schema name
  if (schemas && Object.prototype.hasOwnProperty.call(schemas, componentRef)) {
    const target = schemas[componentRef];
    if (isPlainObject(target)) {
      return {
        availableSchemas,
        componentPath: `#/components/schemas/${escapeJsonPointerToken(componentRef)}`,
        schema: target,
      };
    }
  }

  return {
    availableSchemas,
    error: {
      severity: 'error',
      code: 'COMPONENT_NOT_FOUND',
      message: `Component schema "${componentRef}" was not found under components.schemas.`,
      jsonPointer: '#/components/schemas',
      suggestion:
        availableSchemas.length > 0
          ? `Available component schemas: ${availableSchemas.join(', ')}.`
          : undefined,
    },
  };
}

/**
 * Validates a LoadedSchema against JSON Schema (Draft-07/2019-09/2020-12) or OpenAPI 3.0.x/3.1.x rules.
 */
export function validateLoadedSchema(loaded: LoadedSchema): ValidatedSchemaResult {
  if (loaded.syntaxErrors.length > 0) {
    return {
      report: {
        valid: false,
        detectedKind: 'invalid',
        errors: [...loaded.syntaxErrors],
        warnings: [],
      },
    };
  }

  const doc = loaded.document;
  if (!isPlainObject(doc)) {
    return {
      report: {
        valid: false,
        detectedKind: 'invalid',
        errors: [
          {
            severity: 'error',
            code: 'INVALID_DOCUMENT',
            message: 'Schema document root must be a JSON/YAML object.',
            jsonPointer: '#',
          },
        ],
        warnings: [],
      },
    };
  }

  const errors: ValidationIssue[] = [];
  const warnings: ValidationIssue[] = [];

  // Reject Swagger / OpenAPI 2.0
  if ('swagger' in doc) {
    return {
      report: {
        valid: false,
        detectedKind: 'openapi-2.0',
        errors: [
          {
            severity: 'error',
            code: 'UNSUPPORTED_OPENAPI_VERSION',
            message: `OpenAPI/Swagger "${String(doc.swagger)}" is not supported. Only OpenAPI 3.0.x and 3.1.x are supported.`,
            jsonPointer: '#/swagger',
            suggestion: 'Upgrade the specification to OpenAPI 3.0.x or 3.1.x.',
          },
        ],
        warnings,
      },
    };
  }

  // OpenAPI 3.x detection
  if ('openapi' in doc) {
    const version = doc.openapi;
    if (typeof version !== 'string') {
      errors.push({
        severity: 'error',
        code: 'INVALID_OPENAPI_VERSION',
        message: 'Field "openapi" must be a version string (e.g. "3.0.3" or "3.1.0").',
        jsonPointer: '#/openapi',
      });
      return {
        report: {
          valid: false,
          detectedKind: 'openapi-invalid',
          errors,
          warnings,
        },
      };
    }

    let sourceKind: SchemaSourceKind;
    if (/^3\.0(\.|$)/.test(version)) {
      sourceKind = 'openapi-3.0';
    } else if (/^3\.1(\.|$)/.test(version)) {
      sourceKind = 'openapi-3.1';
    } else {
      return {
        report: {
          valid: false,
          detectedKind: `openapi-${version}`,
          errors: [
            {
              severity: 'error',
              code: 'UNSUPPORTED_OPENAPI_VERSION',
              message: `OpenAPI version "${version}" is not supported. Only OpenAPI 3.0.x and 3.1.x are supported.`,
              jsonPointer: '#/openapi',
            },
          ],
          warnings,
        },
      };
    }

    if (!isPlainObject(doc.info) || typeof doc.info.title !== 'string') {
      warnings.push({
        severity: 'warning',
        code: 'MISSING_OPENAPI_INFO',
        message: 'OpenAPI document is missing info.title.',
        jsonPointer: '#/info',
      });
    }

    const componentResult = resolveOpenApiComponent(doc, loaded.componentRef);
    if (componentResult.error) {
      errors.push(componentResult.error);
      return {
        report: {
          valid: false,
          detectedKind: sourceKind,
          availableSchemas: componentResult.availableSchemas,
          errors,
          warnings,
        },
      };
    }

    // Validate $ref integrity across the whole OpenAPI document
    collectBrokenRefs(doc, doc, '#', errors, new Set());

    // Validate component schema(s) against JSON Schema meta-schema
    const ajv = createAjvForDialect(sourceKind === 'openapi-3.1' ? '2020-12' : 'draft-07');
    const componentsObj = isPlainObject(doc.components) ? doc.components : undefined;
    const allSchemas =
      componentsObj && isPlainObject(componentsObj.schemas)
        ? componentsObj.schemas
        : {};

    for (const [name, schemaDef] of Object.entries(allSchemas)) {
      if (!isPlainObject(schemaDef)) {
        errors.push({
          severity: 'error',
          code: 'INVALID_COMPONENT_SCHEMA',
          message: `components.schemas["${name}"] must be a schema object.`,
          jsonPointer: `#/components/schemas/${escapeJsonPointerToken(name)}`,
        });
        continue;
      }
      const isValidMeta = ajv.validateSchema(schemaDef);
      if (!isValidMeta) {
        errors.push(
          ...formatAjvErrors(
            ajv.errors,
            'INVALID_METASCHEMA',
            `#/components/schemas/${escapeJsonPointerToken(name)}`,
          ),
        );
      }
    }

    // Also validate selected schema if it lives outside components.schemas
    if (
      componentResult.schema &&
      componentResult.componentPath &&
      !componentResult.componentPath.startsWith('#/components/schemas/')
    ) {
      const isValidMeta = ajv.validateSchema(componentResult.schema);
      if (!isValidMeta) {
        errors.push(
          ...formatAjvErrors(
            ajv.errors,
            'INVALID_METASCHEMA',
            componentResult.componentPath,
          ),
        );
      }
    }

    return {
      report: {
        valid: errors.length === 0,
        detectedKind: sourceKind,
        availableSchemas: componentResult.availableSchemas,
        errors,
        warnings,
      },
      sourceKind: errors.length === 0 ? sourceKind : undefined,
      componentPath: componentResult.componentPath,
      selectedSchema: componentResult.schema,
    };
  }

  // Standalone JSON Schema validation
  const { dialect, unknownMetaSchema } = detectJsonSchemaDialect(doc);
  if (unknownMetaSchema) {
    errors.push({
      severity: 'error',
      code: 'UNSUPPORTED_METASCHEMA',
      message: `Unsupported or unknown $schema dialect "${unknownMetaSchema}". Supported: Draft-07, Draft 2019-09, Draft 2020-12.`,
      jsonPointer: '#/$schema',
    });
  }

  const ajv = createAjvForDialect(dialect);
  // Strip $schema when validating against fallback dialect if unknownMetaSchema already recorded
  const schemaForMetaCheck = unknownMetaSchema
    ? { ...doc, $schema: undefined }
    : doc;
  const metaValid = ajv.validateSchema(schemaForMetaCheck);
  if (!metaValid) {
    errors.push(...formatAjvErrors(ajv.errors, 'INVALID_METASCHEMA', '#'));
  }

  collectBrokenRefs(doc, doc, '#', errors, new Set());

  if (
    !('type' in doc) &&
    !('properties' in doc) &&
    !('$ref' in doc) &&
    !('allOf' in doc) &&
    !('oneOf' in doc) &&
    !('anyOf' in doc)
  ) {
    warnings.push({
      severity: 'warning',
      code: 'EMPTY_ROOT_SCHEMA',
      message:
        'Root JSON Schema does not declare type, properties, $ref, or combinators.',
      jsonPointer: '#',
    });
  }

  return {
    report: {
      valid: errors.length === 0,
      detectedKind: 'json-schema',
      errors,
      warnings,
    },
    sourceKind: errors.length === 0 ? 'json-schema' : undefined,
    selectedSchema: doc,
  };
}

let cachedMappingValidator: ReturnType<InstanceType<typeof Ajv>['compile']> | null =
  null;
let cachedReviewValidator: ReturnType<InstanceType<typeof Ajv>['compile']> | null =
  null;

/**
 * Validates a MappingIR payload against shared/schemas/mapping-ir.schema.json using AJV.
 */
export function validateMappingIR(mapping: unknown): ValidationReport {
  if (!cachedMappingValidator) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    cachedMappingValidator = ajv.compile(MAPPING_IR_SCHEMA);
  }
  const ok = cachedMappingValidator(mapping);
  return {
    valid: Boolean(ok),
    detectedKind: 'mapping-ir',
    errors: ok ? [] : formatAjvErrors(cachedMappingValidator.errors, 'INVALID_MAPPING_IR', '#'),
    warnings: [],
  };
}

/**
 * Validates a ReviewActionPayload against shared/schemas/review-action.schema.json using AJV.
 */
export function validateReviewAction(payload: unknown): ValidationReport {
  if (!cachedReviewValidator) {
    const ajv = new Ajv({ allErrors: true, strict: false });
    addFormats(ajv);
    cachedReviewValidator = ajv.compile(REVIEW_ACTION_SCHEMA);
  }
  const ok = cachedReviewValidator(payload);
  return {
    valid: Boolean(ok),
    detectedKind: 'review-action',
    errors: ok
      ? []
      : formatAjvErrors(cachedReviewValidator.errors, 'INVALID_REVIEW_ACTION', '#'),
    warnings: [],
  };
}
