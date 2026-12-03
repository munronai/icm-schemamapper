import { ingestAndNormalizeSchema, type MappingIR } from '@icm-mapper/core';
import { describe, expect, it } from 'vitest';
import {
  applyOverlay,
  generateOpenApiOverlay,
  validateOverlay,
  validateRfc9535JsonPath,
} from '../src/index.js';

describe('@icm-mapper/overlay-generator', () => {
  it('validates RFC 9535 JSONPath expressions', () => {
    expect(validateRfc9535JsonPath("$.components.schemas['OrderRequest'].properties['id']").valid).toBe(true);
    expect(validateRfc9535JsonPath("$.properties['tags'].items").valid).toBe(true);
    expect(validateRfc9535JsonPath('$..properties[*]').valid).toBe(true);

    expect(validateRfc9535JsonPath('components.schemas').valid).toBe(false);
    expect(validateRfc9535JsonPath('$.properties[').valid).toBe(false);
    expect(validateRfc9535JsonPath("$.properties['unclosed]").valid).toBe(false);
    expect(validateRfc9535JsonPath('$.').valid).toBe(false);
  });

  it('validates overlay structure and rejects malformed actions', () => {
    const valid = validateOverlay({
      overlay: '1.1.0',
      info: { title: 'Test Overlay', version: '1.0.0' },
      actions: [
        { target: "$.properties['id']", update: { description: 'ID' } },
        { target: "$.properties['newId']", copy: "$.properties['id']" },
        { target: "$.properties['legacy']", remove: true },
      ],
    });
    expect(valid.valid).toBe(true);

    const invalid = validateOverlay({
      overlay: '',
      info: { title: '' },
      actions: [
        { target: 'bad-path', update: 'not-object' },
        { target: '$.a', remove: true, update: { x: 1 } },
      ],
    });
    expect(invalid.valid).toBe(false);
    expect(invalid.errors.length).toBeGreaterThanOrEqual(4);
  });

  it('generates and round-trips an OpenAPI 3.1 overlay with copy, update, remove, and x-schema-mapping', async () => {
    const sourceOpenApi = {
      openapi: '3.1.0',
      info: { title: 'Orders V1', version: '1.0.0' },
      components: {
        schemas: {
          OrderRequest: {
            type: 'object',
            required: ['order_id', 'cust_email'],
            properties: {
              order_id: { type: 'string' },
              cust_email: { type: 'string', format: 'email' },
              legacy_flag: { type: 'boolean' },
            },
          },
        },
      },
    };

    const targetOpenApi = {
      openapi: '3.1.0',
      info: { title: 'Orders V2', version: '2.0.0' },
      components: {
        schemas: {
          OrderV2: {
            type: 'object',
            required: ['orderId', 'email', 'schemaVersion'],
            properties: {
              orderId: { type: 'string', description: 'Canonical order ID' },
              email: { type: 'string', format: 'email' },
              schemaVersion: { type: 'string' },
            },
          },
        },
      },
    };

    const srcIngest = await ingestAndNormalizeSchema({
      kind: 'inline',
      content: JSON.stringify(sourceOpenApi),
      componentRef: '#/components/schemas/OrderRequest',
    });
    const tgtIngest = await ingestAndNormalizeSchema({
      kind: 'inline',
      content: JSON.stringify(targetOpenApi),
      componentRef: '#/components/schemas/OrderV2',
    });

    expect(srcIngest.ir).toBeDefined();
    expect(tgtIngest.ir).toBeDefined();

    const mapping: MappingIR = {
      version: '1.0',
      runId: 'run-overlay-1',
      revision: 1,
      sourceId: srcIngest.ir!.id,
      targetId: tgtIngest.ir!.id,
      mappings: [
        {
          id: 'm1',
          sourceNodeIds: ['root.order_id'],
          targetNodeIds: ['root.orderId'],
          cardinality: '1:1',
          transform: { kind: 'direct' },
          confidence: 'high',
          origin: 'llm',
          status: 'accepted',
        },
        {
          id: 'm2',
          sourceNodeIds: ['root.cust_email'],
          targetNodeIds: ['root.email'],
          cardinality: '1:1',
          transform: { kind: 'direct' },
          confidence: 'high',
          origin: 'manual',
          status: 'modified',
        },
        {
          id: 'm3',
          sourceNodeIds: [],
          targetNodeIds: ['root.schemaVersion'],
          cardinality: 'const',
          transform: { kind: 'constant', defaultValue: '2.0' },
          confidence: 'high',
          origin: 'manual',
          status: 'accepted',
        },
      ],
      unmappedSource: [
        {
          nodeId: 'root.legacy_flag',
          jsonPointer: '#/components/schemas/OrderRequest/properties/legacy_flag',
          required: false,
          reason: 'Deprecated in v2',
        },
      ],
      unmappedTarget: [],
    };

    const res = generateOpenApiOverlay({
      sourceRaw: sourceOpenApi,
      source: srcIngest.ir!,
      target: tgtIngest.ir!,
      mapping,
    });

    expect(res.overlay.overlay).toBe('1.1.0');
    expect(validateOverlay(res.overlay).valid).toBe(true);
    expect(res.warnings).toHaveLength(0);
    expect(res.appliedActionCount).toBe(res.overlay.actions.length);

    // Check actions contain OpenAPI component paths & copy/update/remove
    expect(res.overlay.actions.some((a) => a.copy !== undefined)).toBe(true);
    expect(res.overlay.actions.some((a) => a.remove === true)).toBe(true);
    expect(
      res.overlay.actions.some((a) =>
        a.target.startsWith("$.components.schemas['OrderRequest']"),
      ),
    ).toBe(true);

    // Verify round-trip applied document
    const appliedDoc = res.appliedDocument as typeof sourceOpenApi & {
      components: { schemas: { OrderRequest: { properties: Record<string, unknown>; 'x-schema-mapping'?: unknown } } };
    };
    const props = appliedDoc.components.schemas.OrderRequest.properties;
    expect(props.orderId).toBeDefined();
    expect(props.email).toBeDefined();
    expect(props.schemaVersion).toBeDefined();
    expect(props.order_id).toBeUndefined();
    expect(props.cust_email).toBeUndefined();
    expect(props.legacy_flag).toBeUndefined();
    expect(appliedDoc.components.schemas.OrderRequest['x-schema-mapping']).toBeDefined();
    // Original sourceRaw was not mutated
    expect(sourceOpenApi.components.schemas.OrderRequest.properties.order_id).toBeDefined();
  });

  it('supports standalone JSON Schema targets cleanly', async () => {
    const srcJson = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'CustomerV1',
      type: 'object',
      properties: {
        id: { type: 'string' },
        fullName: { type: 'string' },
      },
    };
    const tgtJson = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'CustomerV2',
      type: 'object',
      properties: {
        id: { type: 'string', format: 'uuid' },
        name: { type: 'string' },
      },
    };

    const srcIngest = await ingestAndNormalizeSchema({
      kind: 'inline',
      content: JSON.stringify(srcJson),
    });
    const tgtIngest = await ingestAndNormalizeSchema({
      kind: 'inline',
      content: JSON.stringify(tgtJson),
    });

    const res = generateOpenApiOverlay({
      sourceRaw: srcJson,
      source: srcIngest.ir!,
      target: tgtIngest.ir!,
      mapping: {
        version: '1.0',
        runId: 'run-js-1',
        revision: 0,
        sourceId: srcIngest.ir!.id,
        targetId: tgtIngest.ir!.id,
        mappings: [
          {
            id: 'm1',
            sourceNodeIds: ['root.id'],
            targetNodeIds: ['root.id'],
            cardinality: '1:1',
            transform: { kind: 'direct' },
            confidence: 'high',
            origin: 'llm',
            status: 'accepted',
          },
          {
            id: 'm2',
            sourceNodeIds: ['root.fullName'],
            targetNodeIds: ['root.name'],
            cardinality: '1:1',
            transform: { kind: 'direct' },
            confidence: 'high',
            origin: 'llm',
            status: 'accepted',
          },
        ],
        unmappedSource: [],
        unmappedTarget: [],
      },
    });

    expect(validateOverlay(res.overlay).valid).toBe(true);
    expect(res.overlay.actions.some((a) => a.target === "$.properties['id']")).toBe(true);
    const roundTrip = applyOverlay(srcJson, res.overlay);
    expect(roundTrip.warnings).toHaveLength(0);
    const outProps = (roundTrip.document as { properties: Record<string, unknown> }).properties;
    expect(outProps.id).toBeDefined();
    expect(outProps.name).toBeDefined();
    expect(outProps.fullName).toBeUndefined();
  });
});
