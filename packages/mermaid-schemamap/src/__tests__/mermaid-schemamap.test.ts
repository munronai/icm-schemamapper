import { describe, expect, it } from 'vitest';
import DOMPurify from 'dompurify';
import mermaid from 'mermaid';
import type { HtmlReportInput, MappingIR, SchemaIR } from '@icm-mapper/core';
import {
  buildMermaidExportBundle,
  parseSchemaMapDsl,
  renderFinalHtmlReport,
  renderSchemaMapSvg,
  schemaMapPlugin,
  serializeBlockBetaDsl,
  serializeSchemaMapDsl,
} from '../index.js';

function createFixtureSchemas(): { source: SchemaIR; target: SchemaIR; mapping: MappingIR } {
  const source: SchemaIR = {
    id: 'src-order',
    title: 'CustomerOrder',
    sourceKind: 'json-schema',
    sourceRef: 'examples/source-order.json',
    rootNodeId: 'src-root',
    rootChildren: ['s-id', 's-first', 's-last', 's-items', 's-note'],
    nodes: {
      'src-root': {
        id: 'src-root',
        name: 'CustomerOrder',
        jsonPointer: '#',
        jsonPath: '$',
        type: 'object',
        required: true,
        children: ['s-id', 's-first', 's-last', 's-items', 's-note'],
      },
      's-id': {
        id: 's-id',
        name: 'orderId',
        jsonPointer: '#/properties/orderId',
        jsonPath: '$.orderId',
        type: 'string',
        format: 'uuid',
        required: true,
        parentId: 'src-root',
        children: [],
      },
      's-first': {
        id: 's-first',
        name: 'firstName',
        jsonPointer: '#/properties/firstName',
        jsonPath: '$.firstName',
        type: 'string',
        required: true,
        parentId: 'src-root',
        children: [],
      },
      's-last': {
        id: 's-last',
        name: 'lastName',
        jsonPointer: '#/properties/lastName',
        jsonPath: '$.lastName',
        type: 'string',
        required: true,
        parentId: 'src-root',
        children: [],
      },
      's-items': {
        id: 's-items',
        name: 'items',
        jsonPointer: '#/properties/items',
        jsonPath: '$.items[]',
        type: 'array',
        required: false,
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
      's-note': {
        id: 's-note',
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
    id: 'tgt-invoice',
    title: 'ERPInvoice',
    sourceKind: 'openapi-3.1',
    sourceRef: 'examples/target-invoice.yaml',
    rootNodeId: 'tgt-root',
    rootChildren: ['t-num', 't-name', 't-code', 't-curr', 't-tenant'],
    nodes: {
      'tgt-root': {
        id: 'tgt-root',
        name: 'ERPInvoice',
        jsonPointer: '#',
        jsonPath: '$',
        type: 'object',
        required: true,
        children: ['t-num', 't-name', 't-code', 't-curr', 't-tenant'],
      },
      't-num': {
        id: 't-num',
        name: 'invoiceNumber',
        jsonPointer: '#/properties/invoiceNumber',
        jsonPath: '$.invoiceNumber',
        type: 'string',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
      't-name': {
        id: 't-name',
        name: 'customerName',
        jsonPointer: '#/properties/customerName',
        jsonPath: '$.customerName',
        type: 'string',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
      't-code': {
        id: 't-code',
        name: 'productCode',
        jsonPointer: '#/properties/lines/items/properties/productCode',
        jsonPath: '$.lines[].productCode',
        type: 'string',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
      't-curr': {
        id: 't-curr',
        name: 'currency',
        jsonPointer: '#/properties/currency',
        jsonPath: '$.currency',
        type: 'string',
        required: true,
        parentId: 'tgt-root',
        children: [],
      },
      't-tenant': {
        id: 't-tenant',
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
    runId: 'run-demo-01',
    revision: 2,
    sourceId: source.id,
    targetId: target.id,
    mappings: [
      {
        id: 'm1',
        sourceNodeIds: ['s-id'],
        targetNodeIds: ['t-num'],
        cardinality: '1:1',
        transform: { kind: 'direct' },
        confidence: 'high',
        origin: 'llm',
        status: 'accepted',
        rationale: 'Direct UUID invoice identifier.',
      },
      {
        id: 'm2',
        sourceNodeIds: ['s-first', 's-last'],
        targetNodeIds: ['t-name'],
        cardinality: 'N:1',
        transform: { kind: 'concat', expression: 'concat(firstName, " ", lastName)' },
        confidence: 'medium',
        origin: 'manual',
        status: 'modified',
        rationale: 'Join first and last names.',
      },
      {
        id: 'm3',
        sourceNodeIds: ['s-sku'],
        targetNodeIds: ['t-code'],
        cardinality: '1:1',
        transform: { kind: 'expression', expression: 'upper(sku)' },
        confidence: 'low',
        origin: 'llm',
        status: 'proposed',
      },
      {
        id: 'm4',
        sourceNodeIds: [],
        targetNodeIds: ['t-curr'],
        cardinality: 'const',
        transform: { kind: 'constant', defaultValue: 'USD' },
        confidence: 'high',
        origin: 'manual',
        status: 'accepted',
      },
      {
        id: 'm5-rej',
        sourceNodeIds: ['s-note'],
        targetNodeIds: ['t-tenant'],
        cardinality: '1:1',
        transform: { kind: 'direct' },
        confidence: 'low',
        origin: 'llm',
        status: 'rejected',
      },
    ],
    unmappedSource: [
      {
        nodeId: 's-note',
        jsonPointer: '#/properties/legacyNote',
        required: false,
        reason: 'Deprecated field',
      },
    ],
    unmappedTarget: [
      {
        nodeId: 't-tenant',
        jsonPointer: '#/properties/tenantId',
        required: true,
        reason: 'Must be injected from auth context',
      },
    ],
  };

  return { source, target, mapping };
}

describe('@icm-mapper/mermaid-schemamap', () => {
  it('round-trips schemaMap DSL via serializeSchemaMapDsl and parseSchemaMapDsl', () => {
    const { source, target, mapping } = createFixtureSchemas();
    const dsl = serializeSchemaMapDsl(source, target, mapping);

    expect(dsl.startsWith('schemaMap')).toBe(true);
    expect(dsl).toContain('source "CustomerOrder"');
    expect(dsl).toContain('target "ERPInvoice"');
    expect(dsl).toContain('$.orderId -->|direct: 1:1| $.invoiceNumber [high, llm]');
    expect(dsl).toContain('$.firstName, $.lastName -->|concat:');
    expect(dsl).toContain('const(\\"USD\\") -->|constant:');
    expect(dsl).toContain('unmapped target $.tenantId*');

    const parsed = parseSchemaMapDsl(dsl);
    expect(parsed.sourceTitle).toBe('CustomerOrder');
    expect(parsed.targetTitle).toBe('ERPInvoice');
    expect(parsed.sourceFields.some((f) => f.path === '$.orderId' && f.required)).toBe(true);
    expect(parsed.targetFields.some((f) => f.path === '$.tenantId' && f.required)).toBe(true);
    expect(parsed.edges).toHaveLength(4);
    expect(parsed.edges[1].sourcePaths).toEqual(['$.firstName', '$.lastName']);
    expect(parsed.edges[1].origin).toBe('manual');
    expect(parsed.edges[3].isConstant).toBe(true);
    expect(parsed.unmappedSource).toHaveLength(1);
    expect(parsed.unmappedTarget).toHaveLength(1);
    expect(parsed.unmappedTarget[0].required).toBe(true);
  });

  it('throws clear errors on invalid schemaMap DSL', () => {
    expect(() => parseSchemaMapDsl('flowchart LR\n  A --> B')).toThrow(/schemaMap/);
    expect(() => parseSchemaMapDsl('schemaMap\n  source "A" {\n    bad line\n  }')).toThrow(/Line 3/);
  });

  it('renders deterministic pure-Node SVG with cards, Bezier edges, and unmapped warnings', () => {
    const { source, target, mapping } = createFixtureSchemas();
    const dsl = serializeSchemaMapDsl(source, target, mapping);

    const svg1 = renderSchemaMapSvg(dsl);
    const svg2 = renderSchemaMapSvg(dsl);

    expect(svg1).toBe(svg2);
    expect(svg1.startsWith('<svg ')).toBe(true);
    expect(svg1).toContain('viewBox="0 0 ');
    expect(svg1).toContain('CustomerOrder');
    expect(svg1).toContain('ERPInvoice');
    expect(svg1).toContain('<path d="M ');
    expect(svg1).toContain('UNMAPPED*');
    expect(svg1).toContain('const:');
  });

  it('exposes valid Mermaid v11 schemaMapPlugin with detector and loader', async () => {
    const { source, target, mapping } = createFixtureSchemas();
    const dsl = serializeSchemaMapDsl(source, target, mapping);

    expect(schemaMapPlugin.id).toBe('schemaMap');
    expect(schemaMapPlugin.detector(dsl)).toBe(true);
    expect(schemaMapPlugin.detector('  schemaMap\n')).toBe(true);
    expect(schemaMapPlugin.detector('block-beta\n  columns 3')).toBe(false);

    const loaded = await schemaMapPlugin.loader();
    expect(loaded.id).toBe('schemaMap');
    await loaded.diagram.parser.parse(dsl);
    expect(() => loaded.diagram.renderer.draw(dsl, 'mermaid-test-svg', '11.17.2', {} as never)).not.toThrow();

    mermaid.initialize({ startOnLoad: false });
    await mermaid.registerExternalDiagrams([schemaMapPlugin]);
    const parseRes = await mermaid.parse(dsl);
    expect(parseRes).toBeTruthy();
  });

  it('serializes valid Mermaid v11 block-beta 3-column fallback DSL', async () => {
    const dp = DOMPurify as unknown as { addHook?: unknown; sanitize?: unknown };
    if (typeof dp.addHook !== 'function') {
      dp.addHook = () => {};
    }
    if (typeof dp.sanitize !== 'function') {
      dp.sanitize = (input: string) => input;
    }

    const { source, target, mapping } = createFixtureSchemas();
    const blockDsl = serializeBlockBetaDsl(source, target, mapping);

    expect(blockDsl.startsWith('block-beta')).toBe(true);
    expect(blockDsl).toContain('columns 3');
    expect(blockDsl).toContain('-->');
    expect(blockDsl).toContain('style ');
    expect(blockDsl).toContain('UNMAPPED REQ');

    mermaid.initialize({ startOnLoad: false });
    const parsed = await mermaid.parse(blockDsl);
    expect(parsed).toBeTruthy();
  });

  it('renders completely self-contained HTML5 report with zero external URLs', () => {
    const { source, target, mapping } = createFixtureSchemas();
    const diagrams = buildMermaidExportBundle(source, target, mapping);

    const reportInput: HtmlReportInput = {
      runId: mapping.runId,
      source,
      target,
      mapping,
      diagrams,
      generatedAt: '2026-12-03T16:00:00Z',
      validationReport: {
        valid: true,
        detectedKind: 'json-schema',
        errors: [],
        warnings: [],
      },
      overlay: {
        overlay: {
          overlay: '1.0.0',
          info: { title: 'Test Overlay', version: '1.0.0' },
          actions: [],
        },
        yaml: 'overlay: 1.0.0\ninfo:\n  title: Test Overlay\n  version: 1.0.0\nactions: []\n',
        json: '{}',
        warnings: [],
        appliedActionCount: 4,
      },
    };

    const html = renderFinalHtmlReport(reportInput);

    expect(html).toContain('<!DOCTYPE html>');
    expect(html).toContain('run-demo-01');
    expect(html).toContain('CustomerOrder');
    expect(html).toContain('ERPInvoice');
    expect(html).toContain('<svg ');
    expect(html).toContain('block-beta');
    expect(html).toContain('overlay: 1.0.0');
    expect(html).toContain('Unmapped Required Target Field');

    // Verify ZERO external script/link/CDN/Google Fonts URLs (excluding standard SVG xmlns)
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link\b/i);
    expect(html).not.toMatch(/@import\b/i);
    const nonXmlUrls = (html.match(/https?:\/\/[^\s"'<>]+/gi) ?? []).filter(
      (url) => url !== 'http://www.w3.org/2000/svg',
    );
    expect(nonXmlUrls).toEqual([]);
  });
});
