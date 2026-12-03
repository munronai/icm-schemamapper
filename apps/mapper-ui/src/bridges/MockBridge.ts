import type {
  ApproveMappingPayload,
  MapperBridge,
  MapperSessionState,
  MappingIR,
  RequestRevisionPayload,
  SchemaIR,
} from '@icm-mapper/core';
import { serializeBlockBetaDsl, serializeSchemaMapDsl } from '@icm-mapper/mermaid-schemamap';

export function createSampleSession(): MapperSessionState {
  const source: SchemaIR = {
    id: 'src-customer-order',
    title: 'CustomerOrder v1',
    sourceKind: 'json-schema',
    sourceRef: 'examples/customer-v1.schema.json',
    rootNodeId: 'src-root',
    rootChildren: ['s-orderId', 's-customer', 's-shipping', 's-items', 's-legacyNote'],
    nodes: {
      'src-root': {
        id: 'src-root',
        name: 'CustomerOrder',
        jsonPointer: '#',
        jsonPath: '$',
        type: 'object',
        required: true,
        children: ['s-orderId', 's-customer', 's-shipping', 's-items', 's-legacyNote'],
      },
      's-orderId': {
        id: 's-orderId',
        name: 'orderId',
        jsonPointer: '#/properties/orderId',
        jsonPath: '$.orderId',
        type: 'string',
        format: 'uuid',
        required: true,
        description: 'Unique customer order UUID',
        parentId: 'src-root',
        children: [],
      },
      's-customer': {
        id: 's-customer',
        name: 'customer',
        jsonPointer: '#/properties/customer',
        jsonPath: '$.customer',
        type: 'object',
        required: true,
        parentId: 'src-root',
        children: ['s-firstName', 's-lastName', 's-email', 's-tier'],
      },
      's-firstName': {
        id: 's-firstName',
        name: 'firstName',
        jsonPointer: '#/properties/customer/properties/firstName',
        jsonPath: '$.customer.firstName',
        type: 'string',
        required: true,
        parentId: 's-customer',
        children: [],
      },
      's-lastName': {
        id: 's-lastName',
        name: 'lastName',
        jsonPointer: '#/properties/customer/properties/lastName',
        jsonPath: '$.customer.lastName',
        type: 'string',
        required: true,
        parentId: 's-customer',
        children: [],
      },
      's-email': {
        id: 's-email',
        name: 'email',
        jsonPointer: '#/properties/customer/properties/email',
        jsonPath: '$.customer.email',
        type: 'string',
        format: 'email',
        required: true,
        parentId: 's-customer',
        children: [],
      },
      's-tier': {
        id: 's-tier',
        name: 'loyaltyTier',
        jsonPointer: '#/properties/customer/properties/loyaltyTier',
        jsonPath: '$.customer.loyaltyTier',
        type: 'string',
        enum: ['bronze', 'silver', 'gold'],
        required: false,
        parentId: 's-customer',
        children: [],
      },
      's-shipping': {
        id: 's-shipping',
        name: 'shippingAddress',
        jsonPointer: '#/properties/shippingAddress',
        jsonPath: '$.shippingAddress',
        type: 'object',
        required: false,
        parentId: 'src-root',
        children: ['s-country'],
      },
      's-country': {
        id: 's-country',
        name: 'countryCode',
        jsonPointer: '#/properties/shippingAddress/properties/countryCode',
        jsonPath: '$.shippingAddress.countryCode',
        type: 'string',
        required: true,
        parentId: 's-shipping',
        children: [],
      },
      's-items': {
        id: 's-items',
        name: 'items',
        jsonPointer: '#/properties/items',
        jsonPath: '$.items[]',
        type: 'array',
        required: true,
        parentId: 'src-root',
        children: [],
        itemsNodeId: 's-sku',
      },
      's-sku': {
        id: 's-sku',
        name: 'sku',
        jsonPointer: '#/properties/items/items/properties/sku',
        jsonPath: '$.items[].sku',
        type: 'string',
        required: true,
        parentId: 's-items',
        children: [],
      },
      's-legacyNote': {
        id: 's-legacyNote',
        name: 'legacyNote',
        jsonPointer: '#/properties/legacyNote',
        jsonPath: '$.legacyNote',
        type: 'string',
        required: false,
        parentId: 'src-root',
        children: [],
      },
    },
  };

  const target: SchemaIR = {
    id: 'tgt-erp-invoice',
    title: 'ERPInvoice v2',
    sourceKind: 'openapi-3.1',
    sourceRef: 'examples/orders-v2.openapi.json',
    rootNodeId: 'tgt-root',
    rootChildren: ['t-invoiceId', 't-billing', 't-lines', 't-currency', 't-tenantId'],
    nodes: {
      'tgt-root': {
        id: 'tgt-root',
        name: 'ERPInvoice',
        jsonPointer: '#',
        jsonPath: '$',
        type: 'object',
        required: true,
        children: ['t-invoiceId', 't-billing', 't-lines', 't-currency', 't-tenantId'],
      },
      't-invoiceId': {
        id: 't-invoiceId',
        name: 'invoiceNumber',
        jsonPointer: '#/properties/invoiceNumber',
        jsonPath: '$.invoiceNumber',
        type: 'string',
        format: 'uuid',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
      't-billing': {
        id: 't-billing',
        name: 'billing',
        jsonPointer: '#/properties/billing',
        jsonPath: '$.billing',
        type: 'object',
        required: true,
        parentId: 'tgt-root',
        children: ['t-fullName', 't-contactEmail', 't-accountLevel', 't-country'],
      },
      't-fullName': {
        id: 't-fullName',
        name: 'fullName',
        jsonPointer: '#/properties/billing/properties/fullName',
        jsonPath: '$.billing.fullName',
        type: 'string',
        required: true,
        parentId: 't-billing',
        children: [],
      },
      't-contactEmail': {
        id: 't-contactEmail',
        name: 'contactEmail',
        jsonPointer: '#/properties/billing/properties/contactEmail',
        jsonPath: '$.billing.contactEmail',
        type: 'string',
        format: 'email',
        required: true,
        parentId: 't-billing',
        children: [],
      },
      't-accountLevel': {
        id: 't-accountLevel',
        name: 'accountTier',
        jsonPointer: '#/properties/billing/properties/accountTier',
        jsonPath: '$.billing.accountTier',
        type: 'string',
        enum: ['STANDARD', 'PREFERRED', 'VIP'],
        required: false,
        parentId: 't-billing',
        children: [],
      },
      't-country': {
        id: 't-country',
        name: 'countryIso2',
        jsonPointer: '#/properties/billing/properties/countryIso2',
        jsonPath: '$.billing.countryIso2',
        type: 'string',
        required: false,
        parentId: 't-billing',
        children: [],
      },
      't-lines': {
        id: 't-lines',
        name: 'lineItems',
        jsonPointer: '#/properties/lineItems',
        jsonPath: '$.lineItems[]',
        type: 'array',
        required: true,
        parentId: 'tgt-root',
        children: [],
        itemsNodeId: 't-productCode',
      },
      't-productCode': {
        id: 't-productCode',
        name: 'productCode',
        jsonPointer: '#/properties/lineItems/items/properties/productCode',
        jsonPath: '$.lineItems[].productCode',
        type: 'string',
        required: true,
        parentId: 't-lines',
        children: [],
      },
      't-currency': {
        id: 't-currency',
        name: 'currencyCode',
        jsonPointer: '#/properties/currencyCode',
        jsonPath: '$.currencyCode',
        type: 'string',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
      't-tenantId': {
        id: 't-tenantId',
        name: 'tenantId',
        jsonPointer: '#/properties/tenantId',
        jsonPath: '$.tenantId',
        type: 'string',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
    },
  };

  const mapping: MappingIR = {
    version: '1.0',
    runId: 'demo-run-001',
    revision: 1,
    sourceId: source.id,
    targetId: target.id,
    mappings: [
      {
        id: 'map-1',
        sourceNodeIds: ['s-orderId'],
        targetNodeIds: ['t-invoiceId'],
        cardinality: '1:1',
        transform: { kind: 'direct' },
        confidence: 'high',
        origin: 'llm',
        status: 'proposed',
        rationale: 'Both represent the primary UUID identifier for the order/invoice.',
      },
      {
        id: 'map-2',
        sourceNodeIds: ['s-firstName', 's-lastName'],
        targetNodeIds: ['t-fullName'],
        cardinality: 'N:1',
        transform: {
          kind: 'concat',
          expression: 'concat($.customer.firstName, " ", $.customer.lastName)',
        },
        confidence: 'high',
        origin: 'llm',
        status: 'proposed',
        rationale: 'Combine given and family names into billing.fullName.',
      },
      {
        id: 'map-3',
        sourceNodeIds: ['s-email'],
        targetNodeIds: ['t-contactEmail'],
        cardinality: '1:1',
        transform: { kind: 'expression', expression: 'lower($.customer.email)' },
        confidence: 'medium',
        origin: 'llm',
        status: 'proposed',
        rationale: 'Normalize email address casing for ERP billing.',
      },
      {
        id: 'map-4',
        sourceNodeIds: ['s-tier'],
        targetNodeIds: ['t-accountLevel'],
        cardinality: '1:1',
        transform: {
          kind: 'enum_map',
          enumMap: { bronze: 'STANDARD', silver: 'PREFERRED', gold: 'VIP' },
        },
        confidence: 'medium',
        origin: 'llm',
        status: 'proposed',
        rationale: 'Translate customer loyalty tiers to ERP account tiers.',
      },
      {
        id: 'map-5',
        sourceNodeIds: ['s-sku'],
        targetNodeIds: ['t-productCode'],
        cardinality: '1:1',
        transform: { kind: 'direct' },
        confidence: 'low',
        origin: 'llm',
        status: 'proposed',
        rationale: 'SKU may require prefix normalization depending on warehouse catalog.',
      },
      {
        id: 'map-6',
        sourceNodeIds: [],
        targetNodeIds: ['t-currency'],
        cardinality: 'const',
        transform: { kind: 'constant', defaultValue: 'USD' },
        confidence: 'high',
        origin: 'manual',
        status: 'accepted',
        rationale: 'Default billing currency for US storefront.',
      },
    ],
    unmappedSource: [
      {
        nodeId: 's-country',
        jsonPointer: '#/properties/shippingAddress/properties/countryCode',
        required: true,
        reason: 'Not yet linked to billing.countryIso2',
      },
      {
        nodeId: 's-legacyNote',
        jsonPointer: '#/properties/legacyNote',
        required: false,
        reason: 'Deprecated field without ERP equivalent',
      },
    ],
    unmappedTarget: [
      {
        nodeId: 't-country',
        jsonPointer: '#/properties/billing/properties/countryIso2',
        required: false,
      },
      {
        nodeId: 't-tenantId',
        jsonPointer: '#/properties/tenantId',
        required: true,
        reason: 'Required ERP tenant identifier has no source field',
      },
    ],
  };

  return {
    source,
    target,
    mapping,
    mode: 'web',
  };
}

/**
 * In-memory MockBridge for standalone UI development, preview, and Vitest suites.
 */
export class MockBridge implements MapperBridge {
  private session: MapperSessionState;
  public revisionHistory: RequestRevisionPayload[] = [];
  public approvedPayloads: ApproveMappingPayload[] = [];

  constructor(initialSession?: MapperSessionState) {
    this.session = initialSession ?? createSampleSession();
  }

  async loadSession(): Promise<MapperSessionState> {
    return structuredClone(this.session);
  }

  async saveDraft(mapping: MappingIR): Promise<{ savedAt: string }> {
    this.session = { ...this.session, mapping: structuredClone(mapping) };
    return { savedAt: new Date().toISOString() };
  }

  async submitRevision(
    payload: RequestRevisionPayload,
  ): Promise<{ ok: boolean; revisionFile: string }> {
    this.revisionHistory.push(structuredClone(payload));
    this.session = { ...this.session, mapping: structuredClone(payload.updatedMapping) };
    return {
      ok: true,
      revisionFile: '03_visual-review/output/revision-request.json',
    };
  }

  async approveMapping(
    payload: ApproveMappingPayload,
  ): Promise<{ ok: boolean; approvedFile: string }> {
    this.approvedPayloads.push(structuredClone(payload));
    this.session = { ...this.session, mapping: structuredClone(payload.approvedMapping) };
    return {
      ok: true,
      approvedFile: '03_visual-review/output/approved-mapping.json',
    };
  }

  async previewDiagrams(
    mapping: MappingIR,
  ): Promise<{ schemaMapDsl: string; blockBetaDsl: string }> {
    return {
      schemaMapDsl: serializeSchemaMapDsl(this.session.source, this.session.target, mapping),
      blockBetaDsl: serializeBlockBetaDsl(this.session.source, this.session.target, mapping),
    };
  }
}
