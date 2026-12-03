import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { parseDocument } from 'yaml';
import type {
  SchemaInputFormat,
  SchemaInputSpec,
  ValidationIssue,
} from './contracts/index.js';

export interface LoadedSchema {
  document: unknown;
  rawText: string;
  format: SchemaInputFormat;
  sourceRef: string;
  componentRef?: string;
  syntaxErrors: ValidationIssue[];
}

export interface LoadSchemaOptions {
  cwd?: string;
  fetchFn?: typeof fetch;
}

/**
 * Splits an optional `#/...` JSON pointer fragment from a file path or URL string.
 */
export function splitPointerFragment(ref: string): {
  baseRef: string;
  fragment?: string;
} {
  const hashIdx = ref.indexOf('#');
  if (hashIdx === -1) {
    return { baseRef: ref };
  }
  const baseRef = ref.slice(0, hashIdx);
  const fragment = ref.slice(hashIdx);
  return {
    baseRef,
    fragment: fragment.length > 1 ? fragment : undefined,
  };
}

/**
 * Unescapes a single RFC 6901 JSON Pointer reference token.
 */
export function unescapeJsonPointerToken(token: string): string {
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

/**
 * Escapes a single RFC 6901 JSON Pointer reference token.
 */
export function escapeJsonPointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Resolves a `#/...` or `/...` RFC 6901 JSON Pointer against a root document.
 */
export function resolveJsonPointer(doc: unknown, pointer: string): unknown {
  if (pointer === '' || pointer === '#') {
    return doc;
  }
  let normalized = pointer;
  if (normalized.startsWith('#')) {
    normalized = normalized.slice(1);
  }
  if (!normalized.startsWith('/')) {
    return undefined;
  }
  const segments = normalized.slice(1).split('/').map(unescapeJsonPointerToken);
  let current: unknown = doc;
  for (const seg of segments) {
    if (current === null || current === undefined) {
      return undefined;
    }
    if (Array.isArray(current)) {
      const idx = Number(seg);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
    } else if (typeof current === 'object') {
      const record = current as Record<string, unknown>;
      if (!Object.prototype.hasOwnProperty.call(record, seg)) {
        return undefined;
      }
      current = record[seg];
    } else {
      return undefined;
    }
  }
  return current;
}

function computeLineColumnFromOffset(
  text: string,
  offset: number,
): { line: number; column: number } {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lastNewline = -1;
  for (let i = 0; i < clamped; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      lastNewline = i;
    }
  }
  return { line, column: clamped - lastNewline };
}

function extractJsonSyntaxLocation(
  rawText: string,
  errMessage: string,
): { line?: number; column?: number } {
  const lineColMatch = /line\s+(\d+)\s+column\s+(\d+)/i.exec(errMessage);
  if (lineColMatch) {
    return {
      line: Number(lineColMatch[1]),
      column: Number(lineColMatch[2]),
    };
  }
  const posMatch = /position\s+(\d+)/i.exec(errMessage);
  if (posMatch) {
    return computeLineColumnFromOffset(rawText, Number(posMatch[1]));
  }
  return { line: 1, column: 1 };
}

function detectFormat(
  explicitFormat: SchemaInputFormat | undefined,
  hintPathOrContentType: string | undefined,
  rawText: string,
): SchemaInputFormat {
  if (explicitFormat) {
    return explicitFormat;
  }
  if (hintPathOrContentType) {
    const lower = hintPathOrContentType.toLowerCase();
    if (lower.endsWith('.json') || lower.includes('application/json')) {
      return 'json';
    }
    if (
      lower.endsWith('.yaml') ||
      lower.endsWith('.yml') ||
      lower.includes('yaml')
    ) {
      return 'yaml';
    }
  }
  const trimmed = rawText.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return 'json';
  }
  return 'yaml';
}

/**
 * Parses raw JSON or YAML schema text into a LoadedSchema with detailed syntax error locations.
 */
export function parseSchemaText(
  rawText: string,
  options: {
    format?: SchemaInputFormat;
    hint?: string;
    sourceRef: string;
    componentRef?: string;
  },
): LoadedSchema {
  const format = detectFormat(options.format, options.hint, rawText);
  const trimmed = rawText.trim();
  if (trimmed.length === 0) {
    return {
      document: undefined,
      rawText,
      format,
      sourceRef: options.sourceRef,
      componentRef: options.componentRef,
      syntaxErrors: [
        {
          severity: 'error',
          code: 'EMPTY_SCHEMA',
          message: 'Schema input is empty.',
          line: 1,
          column: 1,
          suggestion: 'Provide a valid JSON Schema or OpenAPI 3.x document.',
        },
      ],
    };
  }

  if (format === 'json') {
    try {
      const document = JSON.parse(rawText) as unknown;
      return {
        document,
        rawText,
        format: 'json',
        sourceRef: options.sourceRef,
        componentRef: options.componentRef,
        syntaxErrors: [],
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const loc = extractJsonSyntaxLocation(rawText, message);
      return {
        document: undefined,
        rawText,
        format: 'json',
        sourceRef: options.sourceRef,
        componentRef: options.componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'SYNTAX_ERROR',
            message: `Invalid JSON syntax: ${message}`,
            line: loc.line,
            column: loc.column,
            suggestion: 'Fix the JSON syntax error at the indicated line/column.',
          },
        ],
      };
    }
  }

  const doc = parseDocument(rawText, { prettyErrors: true });
  if (doc.errors.length > 0) {
    const syntaxErrors: ValidationIssue[] = doc.errors.map((err) => {
      const pos = err.linePos?.[0];
      return {
        severity: 'error',
        code: 'SYNTAX_ERROR',
        message: `Invalid YAML syntax: ${err.message}`,
        line: pos?.line ?? 1,
        column: pos?.col ?? 1,
        suggestion: 'Fix the YAML syntax error at the indicated line/column.',
      };
    });
    return {
      document: undefined,
      rawText,
      format: 'yaml',
      sourceRef: options.sourceRef,
      componentRef: options.componentRef,
      syntaxErrors,
    };
  }

  return {
    document: doc.toJS() as unknown,
    rawText,
    format: 'yaml',
    sourceRef: options.sourceRef,
    componentRef: options.componentRef,
    syntaxErrors: [],
  };
}

/**
 * Loads a SchemaInputSpec from inline text, a local file, or an HTTP(S) URL.
 */
export async function loadSchemaInput(
  input: SchemaInputSpec,
  options: LoadSchemaOptions = {},
): Promise<LoadedSchema> {
  if (input.kind === 'inline') {
    const rawText = input.content ?? '';
    return parseSchemaText(rawText, {
      format: input.format,
      sourceRef: 'inline',
      componentRef: input.componentRef,
    });
  }

  if (input.kind === 'file') {
    if (!input.path) {
      return {
        document: undefined,
        rawText: '',
        format: input.format ?? 'json',
        sourceRef: '',
        componentRef: input.componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'MISSING_FILE_PATH',
            message: 'SchemaInputSpec with kind="file" requires a "path" field.',
          },
        ],
      };
    }
    const { baseRef, fragment } = splitPointerFragment(input.path);
    const cwd = options.cwd ?? process.cwd();
    const resolvedPath = path.isAbsolute(baseRef)
      ? baseRef
      : path.resolve(cwd, baseRef);
    const componentRef = input.componentRef ?? fragment;
    try {
      const rawText = await readFile(resolvedPath, 'utf8');
      return parseSchemaText(rawText, {
        format: input.format,
        hint: resolvedPath,
        sourceRef: resolvedPath,
        componentRef,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        document: undefined,
        rawText: '',
        format: input.format ?? (resolvedPath.endsWith('.json') ? 'json' : 'yaml'),
        sourceRef: resolvedPath,
        componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'FILE_READ_ERROR',
            message: `Failed to read schema file "${resolvedPath}": ${message}`,
            suggestion: 'Verify the file path exists and is readable.',
          },
        ],
      };
    }
  }

  if (input.kind === 'url') {
    if (!input.url) {
      return {
        document: undefined,
        rawText: '',
        format: input.format ?? 'json',
        sourceRef: '',
        componentRef: input.componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'MISSING_URL',
            message: 'SchemaInputSpec with kind="url" requires a "url" field.',
          },
        ],
      };
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(input.url);
    } catch {
      return {
        document: undefined,
        rawText: '',
        format: input.format ?? 'json',
        sourceRef: input.url,
        componentRef: input.componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'INVALID_URL',
            message: `Invalid schema URL: "${input.url}".`,
          },
        ],
      };
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      return {
        document: undefined,
        rawText: '',
        format: input.format ?? 'json',
        sourceRef: input.url,
        componentRef: input.componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'UNSUPPORTED_URL_SCHEME',
            message: `Unsupported URL protocol "${parsedUrl.protocol}". Only http: and https: are supported.`,
          },
        ],
      };
    }

    const fragment =
      parsedUrl.hash && parsedUrl.hash.length > 1 ? parsedUrl.hash : undefined;
    const componentRef = input.componentRef ?? fragment;
    const fetchImpl = options.fetchFn ?? globalThis.fetch;

    try {
      const response = await fetchImpl(parsedUrl.toString());
      if (!response.ok) {
        return {
          document: undefined,
          rawText: '',
          format: input.format ?? 'json',
          sourceRef: input.url,
          componentRef,
          syntaxErrors: [
            {
              severity: 'error',
              code: 'HTTP_ERROR',
              message: `Failed to fetch schema from "${input.url}": HTTP ${response.status} ${response.statusText}`,
            },
          ],
        };
      }
      const rawText = await response.text();
      const contentType = response.headers.get('content-type') ?? '';
      const hint = contentType || parsedUrl.pathname;
      return parseSchemaText(rawText, {
        format: input.format,
        hint,
        sourceRef: input.url,
        componentRef,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        document: undefined,
        rawText: '',
        format: input.format ?? 'json',
        sourceRef: input.url,
        componentRef,
        syntaxErrors: [
          {
            severity: 'error',
            code: 'FETCH_ERROR',
            message: `Network error fetching schema from "${input.url}": ${message}`,
          },
        ],
      };
    }
  }

  return {
    document: undefined,
    rawText: '',
    format: 'json',
    sourceRef: '',
    syntaxErrors: [
      {
        severity: 'error',
        code: 'UNSUPPORTED_INPUT_KIND',
        message: `Unsupported SchemaInputSpec kind: ${String((input as { kind?: unknown }).kind)}`,
      },
    ],
  };
}
