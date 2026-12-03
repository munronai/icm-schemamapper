import { describe, expect, it } from 'vitest';
import { ingestAndNormalizeSchema, normalizeSchema } from '../src/normalizer.js';

describe('normalizer', () => {
  it('normalizes nested objects, arrays, nullable, enums, $ref, allOf, and cycles', () => {
    const schema = {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      title: 'CustomerV1',
      type: 'object',
      required: ['id', 'profile'],
      allOf: [
        {
          properties: {
            createdAt: { type: 'string', format: 'date-time' },
          },
          required: ['createdAt'],
        },
      ],
      properties: {
        id: { type: 'string', format: 'uuid', description: 'Unique ID' },
        status: { type: 'string', enum: ['ACTIVE', 'INACTIVE'] },
        nickname: { type: ['string', 'null'] },
        altEmail: { anyOf: [{ type: 'string', format: 'email' }, { type: 'null' }] },
        profile: { $ref: '#/$defs/Profile' },
        tags: {
          type: 'array',
          items: {
            type: 'object',
            required: ['key'],
            properties: {
              key: { type: 'string' },
              value: { type: 'string' },
            },
          },
        },
        parent: { $ref: '#/$defs/RecursiveNode' },
      },
      $defs: {
        Profile: {
          type: 'object',
          required: ['email'],
          properties: {
            email: { type: 'string', format: 'email' },
          },
        },
        RecursiveNode: {
          type: 'object',
          properties: {
            label: { type: 'string' },
            next: { $ref: '#/$defs/RecursiveNode' },
          },
        },
      },
    };

    const ir = normalizeSchema(schema, {
      sourceKind: 'json-schema',
      sourceRef: 'customer.json',
    });

    expect(ir.title).toBe('CustomerV1');
    expect(ir.rootNodeId).toBe('root');
    expect(ir.nodes['root.id']?.jsonPath).toBe("$.properties['id']");
    expect(ir.nodes['root.id']?.required).toBe(true);
    expect(ir.nodes['root.id']?.format).toBe('uuid');
    expect(ir.nodes['root.createdAt']?.required).toBe(true);
    expect(ir.nodes['root.status']?.enum).toEqual(['ACTIVE', 'INACTIVE']);
    expect(ir.nodes['root.nickname']?.nullable).toBe(true);
    expect(ir.nodes['root.nickname']?.type).toBe('string');
    expect(ir.nodes['root.altEmail']?.nullable).toBe(true);
    expect(ir.nodes['root.altEmail']?.format).toBe('email');
    expect(ir.nodes['root.profile.email']?.required).toBe(true);

    const tagsNode = ir.nodes['root.tags'];
    expect(tagsNode?.type).toBe('array');
    expect(tagsNode?.itemsNodeId).toBe('root.tags[]');
    expect(ir.nodes['root.tags[].key']?.required).toBe(true);
    expect(ir.nodes['root.tags[].key']?.jsonPath).toBe(
      "$.properties['tags'].items.properties['key']",
    );

    // Cycle guard terminates without infinite recursion
    expect(ir.nodes['root.parent.label']?.type).toBe('string');
    expect(ir.nodes['root.parent.next']?.description).toContain('Circular');
  });

  it('ingests OpenAPI 3.1 component schemas with RFC 9535 jsonPath', async () => {
    const openapiYaml = `
openapi: "3.1.0"
info:
  title: Orders API
  version: "1.0.0"
components:
  schemas:
    OrderRequest:
      type: object
      required:
        - orderId
      properties:
        orderId:
          type: string
        customer:
          $ref: "#/components/schemas/Customer"
    Customer:
      type: object
      properties:
        name:
          type: string
`;
    const result = await ingestAndNormalizeSchema({
      kind: 'inline',
      format: 'yaml',
      content: openapiYaml,
      componentRef: '#/components/schemas/OrderRequest',
    });

    expect(result.report.valid).toBe(true);
    expect(result.ir?.sourceKind).toBe('openapi-3.1');
    expect(result.ir?.componentPath).toBe('#/components/schemas/OrderRequest');
    expect(result.ir?.nodes['root']?.jsonPath).toBe(
      "$.components.schemas['OrderRequest']",
    );
    expect(result.ir?.nodes['root.orderId']?.jsonPath).toBe(
      "$.components.schemas['OrderRequest'].properties['orderId']",
    );
    expect(result.ir?.nodes['root.customer.name']?.type).toBe('string');
  });
});
