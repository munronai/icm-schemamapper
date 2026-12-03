import type { ExternalDiagramDefinition } from 'mermaid';
import { parseSchemaMapDsl } from './schemaMapDsl.js';
import { renderSchemaMapSvgParts } from './svgRenderer.js';
import type { ParsedSchemaMap } from './types.js';

type LoaderResult = Awaited<ReturnType<ExternalDiagramDefinition['loader']>>;
type DiagramDef = LoaderResult['diagram'];

interface SchemaMapDb extends NonNullable<DiagramDef['db']> {
  setAst: (ast: ParsedSchemaMap) => void;
  getAst: () => ParsedSchemaMap | null;
}

function createSchemaMapDb(): SchemaMapDb {
  let ast: ParsedSchemaMap | null = null;
  let diagramTitle = '';
  let accTitle = '';
  let accDescription = '';

  return {
    clear() {
      ast = null;
      diagramTitle = '';
      accTitle = '';
      accDescription = '';
    },
    setDiagramTitle(title: string) {
      diagramTitle = title;
    },
    getDiagramTitle() {
      return diagramTitle;
    },
    setAccTitle(title: string) {
      accTitle = title;
    },
    getAccTitle() {
      return accTitle;
    },
    setAccDescription(description: string) {
      accDescription = description;
    },
    getAccDescription() {
      return accDescription;
    },
    getConfig() {
      return undefined;
    },
    setAst(next: ParsedSchemaMap) {
      ast = next;
    },
    getAst() {
      return ast;
    },
  };
}

/**
 * Mermaid v11 external diagram plugin for `schemaMap` diagrams.
 * Compatible with `mermaid.registerExternalDiagrams([schemaMapPlugin])`.
 */
export const schemaMapPlugin: ExternalDiagramDefinition = {
  id: 'schemaMap',
  detector: (txt: string) => txt.trimStart().startsWith('schemaMap'),
  loader: async () => {
    const db = createSchemaMapDb();

    const parser: DiagramDef['parser'] = {
      parse: (text: string) => {
        db.clear?.();
        const parsed = parseSchemaMapDsl(text);
        db.setAst(parsed);
        if (parsed.title) {
          db.setDiagramTitle?.(parsed.title);
        }
      },
      parser: {
        yy: db,
      },
    };

    const renderer: DiagramDef['renderer'] = {
      draw: (text: string, id: string) => {
        const parsed = db.getAst() ?? parseSchemaMapDsl(text);
        const parts = renderSchemaMapSvgParts(parsed);

        const doc = (globalThis as {
          document?: {
            getElementById(elId: string): {
              setAttribute(name: string, value: string): void;
              innerHTML: string;
            } | null;
          };
        }).document;
        if (doc) {
          const cleanId = id.replace(/^#/, '');
          const svgEl = doc.getElementById(cleanId);
          if (svgEl) {
            svgEl.setAttribute('viewBox', parts.viewBox);
            svgEl.setAttribute('width', '100%');
            svgEl.setAttribute('style', `max-width: ${parts.width}px; height: auto;`);
            svgEl.innerHTML = parts.innerSvg;
          }
        }
      },
    };

    return {
      id: 'schemaMap',
      diagram: {
        db,
        parser,
        renderer,
      },
    };
  },
};
