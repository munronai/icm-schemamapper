import { describe, expect, it } from 'vitest';
import { parseSchemaText } from '../src/loader.js';
import {
  validateLoadedSchema,
  validateMappingIR,
  validateReviewAction,
} from '../src/validator.js';

describe('validator', () => {
  it('validates JSON Schema Draft-07, 2019-09, and 2020-12', () => {
    const drafts = [
      'http://json-schema.org/draft-07/schema#',
      'https://json-schema.org/draft/2019-09/schema',
      'https://json-schema.org/draft/2020-12/schema',
    ];
    for (const $schema of drafts) {
      const loaded = parseSchemaText(
        JSON.stringify({
          $schema,
          type: 'object',
          properties: { id: { type: 'string', format: 'uuid' } },
          required: ['id'],
        }),
        { format: 'json', sourceRef: 'inline' },
      );
      const res = validateLoadedSchema(loaded);
      expect(res.report.valid).toBe(true);
      expect(res.sourceKind).toBe('json-schema');
    }
  });

  it('rejects Swagger / OpenAPI 2.0', () => {
    const loaded = parseSchemaText(
      JSON.stringify({
        swagger: '2.0',
        info: { title: 'Legacy', version: '1.0' },
        paths: {},
      }),
      { format: 'json', sourceRef: 'legacy.json' },
    );
    const res = validateLoadedSchema(loaded);
    expect(res.report.valid).toBe(false);
    expect(res.report.detectedKind).toBe('openapi-2.0');
    expect(res.report.errors[0]?.code).toBe('UNSUPPORTED_OPENAPI_VERSION');
  });

  it('requires componentRef when OpenAPI has multiple components.schemas and populates availableSchemas', () => {
    const doc = {
      openapi: '3.1.0',
      info: { title: 'Orders', version: '1.0' },
      components: {
        schemas: {
          OrderRequest: { type: 'object', properties: { id: { type: 'string' } } },
          LineItem: { type: 'object', properties: { sku: { type: 'string' } } },
        },
      },
    };
    const ambiguousLoaded = parseSchemaText(JSON.stringify(doc), {
      format: 'json',
      sourceRef: 'orders.json',
    });
    const ambiguousRes = validateLoadedSchema(ambiguousLoaded);
    expect(ambiguousRes.report.valid).toBe(false);
    expect(ambiguousRes.report.availableSchemas).toEqual([
      'OrderRequest',
      'LineItem',
    ]);
    expect(ambiguousRes.report.errors[0]?.code).toBe('AMBIGUOUS_COMPONENT_SCHEMA');

    const selectedLoaded = parseSchemaText(JSON.stringify(doc), {
      format: 'json',
      sourceRef: 'orders.json',
      componentRef: '#/components/schemas/OrderRequest',
    });
    const selectedRes = validateLoadedSchema(selectedLoaded);
    expect(selectedRes.report.valid).toBe(true);
    expect(selectedRes.sourceKind).toBe('openapi-3.1');
    expect(selectedRes.componentPath).toBe('#/components/schemas/OrderRequest');
  });

  it('rejects broken $ref targets and invalid meta-schema keywords', () => {
    const brokenRef = parseSchemaText(
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'object',
        properties: {
          address: { $ref: '#/$defs/DoesNotExist' },
        },
      }),
      { format: 'json', sourceRef: 'broken.json' },
    );
    const brokenRes = validateLoadedSchema(brokenRef);
    expect(brokenRes.report.valid).toBe(false);
    expect(brokenRes.report.errors.some((e) => e.code === 'BROKEN_REF')).toBe(
      true,
    );

    const invalidMeta = parseSchemaText(
      JSON.stringify({
        $schema: 'https://json-schema.org/draft/2020-12/schema',
        type: 'not-a-valid-type',
        properties: 'should-be-object',
      }),
      { format: 'json', sourceRef: 'bad-meta.json' },
    );
    const metaRes = validateLoadedSchema(invalidMeta);
    expect(metaRes.report.valid).toBe(false);
    expect(
      metaRes.report.errors.some((e) => e.code === 'INVALID_METASCHEMA'),
    ).toBe(true);
  });

  it('validates MappingIR and ReviewActionPayload using AJV', () => {
    const validMapping = {
      version: '1.0',
      runId: 'run-1',
      revision: 0,
      sourceId: 'src',
      targetId: 'tgt',
      mappings: [
        {
          id: 'm1',
          sourceNodeIds: ['root.id'],
          targetNodeIds: ['root.orderId'],
          cardinality: '1:1',
          transform: { kind: 'direct' },
          confidence: 'high',
          origin: 'llm',
          status: 'proposed',
        },
      ],
      unmappedSource: [],
      unmappedTarget: [],
    };
    expect(validateMappingIR(validMapping).valid).toBe(true);
    expect(
      validateMappingIR({ ...validMapping, version: '2.0' }).valid,
    ).toBe(false);

    expect(
      validateReviewAction({
        action: 'approve',
        approvedMapping: validMapping,
      }).valid,
    ).toBe(true);
    expect(
      validateReviewAction({
        action: 'request_revision',
        updatedMapping: validMapping,
        userPrompt: 'Fix currency transform',
        manualDiffSummary: ['Updated m1'],
      }).valid,
    ).toBe(true);
    expect(validateReviewAction({ action: 'unknown' }).valid).toBe(false);
  });
});
