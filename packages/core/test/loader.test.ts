import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSchemaInput, parseSchemaText, resolveJsonPointer } from '../src/loader.js';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(
    tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});

describe('loader', () => {
  it('parses inline JSON and YAML schemas', async () => {
    const jsonRes = await loadSchemaInput({
      kind: 'inline',
      content: '{"type": "object", "properties": {"id": {"type": "string"}}}',
    });
    expect(jsonRes.syntaxErrors).toHaveLength(0);
    expect(jsonRes.format).toBe('json');
    expect((jsonRes.document as Record<string, unknown>).type).toBe('object');

    const yamlRes = await loadSchemaInput({
      kind: 'inline',
      format: 'yaml',
      content: 'type: object\nproperties:\n  name:\n    type: string\n',
    });
    expect(yamlRes.syntaxErrors).toHaveLength(0);
    expect(yamlRes.format).toBe('yaml');
    expect((yamlRes.document as Record<string, unknown>).type).toBe('object');
  });

  it('reports line and column for malformed JSON and YAML', () => {
    const badJson = parseSchemaText('{\n  "type": "object",\n  "properties": {\n}', {
      format: 'json',
      sourceRef: 'inline',
    });
    expect(badJson.syntaxErrors.length).toBeGreaterThan(0);
    expect(badJson.syntaxErrors[0]?.code).toBe('SYNTAX_ERROR');
    expect(badJson.syntaxErrors[0]?.line).toBeGreaterThanOrEqual(1);
    expect(badJson.syntaxErrors[0]?.column).toBeGreaterThanOrEqual(1);

    const badYaml = parseSchemaText('type: object\nproperties:\n  id: [unclosed\n', {
      format: 'yaml',
      sourceRef: 'inline',
    });
    expect(badYaml.syntaxErrors.length).toBeGreaterThan(0);
    expect(badYaml.syntaxErrors[0]?.code).toBe('SYNTAX_ERROR');
    expect(badYaml.syntaxErrors[0]?.line).toBeGreaterThanOrEqual(2);
    expect(badYaml.syntaxErrors[0]?.column).toBeGreaterThanOrEqual(1);
  });

  it('loads local JSON and YAML files and extracts #/components/schemas fragment', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'icm-loader-'));
    tempDirs.push(dir);
    const filePath = path.join(dir, 'orders.openapi.yaml');
    await writeFile(
      filePath,
      'openapi: "3.1.0"\ninfo:\n  title: Orders\n  version: "1.0"\ncomponents:\n  schemas:\n    Order:\n      type: object\n',
      'utf8',
    );

    const loaded = await loadSchemaInput({
      kind: 'file',
      path: `${filePath}#/components/schemas/Order`,
    });
    expect(loaded.syntaxErrors).toHaveLength(0);
    expect(loaded.format).toBe('yaml');
    expect(loaded.componentRef).toBe('#/components/schemas/Order');
    expect((loaded.document as Record<string, unknown>).openapi).toBe('3.1.0');
  });

  it('loads schemas via HTTP(S) URL with JSON pointer fragment support', async () => {
    const mockFetch: typeof fetch = async (input) => {
      expect(String(input)).toContain('https://example.test/api.yaml');
      return new Response(
        'openapi: "3.0.3"\ninfo:\n  title: Remote\n  version: "1.0"\ncomponents:\n  schemas:\n    Item:\n      type: object\n',
        {
          status: 200,
          headers: { 'content-type': 'application/yaml' },
        },
      );
    };

    const loaded = await loadSchemaInput(
      {
        kind: 'url',
        url: 'https://example.test/api.yaml#/components/schemas/Item',
      },
      { fetchFn: mockFetch },
    );
    expect(loaded.syntaxErrors).toHaveLength(0);
    expect(loaded.format).toBe('yaml');
    expect(loaded.componentRef).toBe('#/components/schemas/Item');
  });

  it('rejects non-http(s) URLs and HTTP error responses', async () => {
    const badScheme = await loadSchemaInput({
      kind: 'url',
      url: 'ftp://example.test/schema.json',
    });
    expect(badScheme.syntaxErrors[0]?.code).toBe('UNSUPPORTED_URL_SCHEME');

    const failedFetch = await loadSchemaInput(
      {
        kind: 'url',
        url: 'https://example.test/missing.json',
      },
      {
        fetchFn: async () =>
          new Response('Not Found', { status: 404, statusText: 'Not Found' }),
      },
    );
    expect(failedFetch.syntaxErrors[0]?.code).toBe('HTTP_ERROR');
  });

  it('resolves RFC 6901 JSON pointers including escaped tokens', () => {
    const doc = {
      components: {
        schemas: {
          'User/Profile~1': { type: 'object' },
        },
      },
    };
    expect(
      resolveJsonPointer(doc, '#/components/schemas/User~1Profile~01'),
    ).toEqual({ type: 'object' });
  });
});
