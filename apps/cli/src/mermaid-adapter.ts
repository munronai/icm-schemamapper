import type {
  HtmlReportInput,
  MappingIR,
  SchemaIR,
} from '@icm-mapper/core';

export interface MermaidExporter {
  serializeSchemaMapDsl(
    source: SchemaIR,
    target: SchemaIR,
    mapping: MappingIR,
  ): string;
  serializeBlockBetaDsl(
    source: SchemaIR,
    target: SchemaIR,
    mapping: MappingIR,
  ): string;
  renderFinalHtmlReport(input: HtmlReportInput): string;
  renderSchemaMapSvg?(dsl: string): string;
  isFallback?: boolean;
}

function sanitizeLabel(text: string): string {
  return text.replace(/["\r\n]/g, ' ').trim();
}

function createFallbackExporter(): MermaidExporter {
  const serializeSchemaMapDsl = (
    source: SchemaIR,
    target: SchemaIR,
    mapping: MappingIR,
  ): string => {
    const lines: string[] = [
      'schemaMap',
      `  source "${sanitizeLabel(source.title)}"`,
      `  target "${sanitizeLabel(target.title)}"`,
    ];
    for (const m of mapping.mappings) {
      if (m.status === 'rejected') continue;
      const srcNames =
        m.sourceNodeIds
          .map((id) => source.nodes[id]?.name ?? id)
          .join(' + ') || 'const';
      const tgtNames = m.targetNodeIds
        .map((id) => target.nodes[id]?.name ?? id)
        .join(', ');
      lines.push(
        `  ${srcNames} -->|${m.transform.kind}| ${tgtNames} [${m.confidence}]`,
      );
    }
    return `${lines.join('\n')}\n`;
  };

  const serializeBlockBetaDsl = (
    source: SchemaIR,
    target: SchemaIR,
    mapping: MappingIR,
  ): string => {
    const lines: string[] = ['block-beta', '  columns 3'];
    const active = mapping.mappings.filter((m) => m.status !== 'rejected');
    if (active.length === 0) {
      lines.push(`  src["${sanitizeLabel(source.title)}"]`);
      lines.push('  tx["none"]');
      lines.push(`  tgt["${sanitizeLabel(target.title)}"]`);
      return `${lines.join('\n')}\n`;
    }
    active.forEach((m, idx) => {
      const sLabel =
        m.sourceNodeIds
          .map((id) => source.nodes[id]?.name ?? id)
          .join(', ') || 'const';
      const tLabel = m.targetNodeIds
        .map((id) => target.nodes[id]?.name ?? id)
        .join(', ');
      lines.push(`  s${idx}["${sanitizeLabel(sLabel)}"]`);
      lines.push(`  x${idx}["${m.transform.kind}"]`);
      lines.push(`  t${idx}["${sanitizeLabel(tLabel)}"]`);
      lines.push(`  s${idx} --> x${idx}`);
      lines.push(`  x${idx} --> t${idx}`);
    });
    return `${lines.join('\n')}\n`;
  };

  const renderFinalHtmlReport = (input: HtmlReportInput): string => {
    const title = sanitizeLabel(`${input.source.title} -> ${input.target.title}`);
    const overlayYaml = input.overlay?.yaml ?? '';
    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Mapping Report: ${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 2rem; color: #111827; }
    pre { background: #f3f4f6; padding: 1rem; overflow-x: auto; border-radius: 6px; }
  </style>
</head>
<body>
  <h1>Schema Mapping Report (${title})</h1>
  <p>Run ID: ${sanitizeLabel(input.runId)} | Revision: ${input.mapping.revision} | Mappings: ${input.mapping.mappings.length}</p>
  <h2>SchemaMap DSL</h2>
  <pre>${input.diagrams.schemaMapDsl.replace(/</g, '&lt;')}</pre>
  <h2>Block-Beta Fallback DSL</h2>
  <pre>${input.diagrams.blockBetaDsl.replace(/</g, '&lt;')}</pre>
  <h2>OpenAPI Overlay YAML</h2>
  <pre>${overlayYaml.replace(/</g, '&lt;')}</pre>
</body>
</html>
`;
  };

  return {
    serializeSchemaMapDsl,
    serializeBlockBetaDsl,
    renderFinalHtmlReport,
    isFallback: true,
  };
}

/**
 * Dynamically imports `@icm-mapper/mermaid-schemamap` at runtime with a clean fallback if not yet built.
 */
export async function loadMermaidExporter(
  options: { allowFallback?: boolean } = {},
): Promise<MermaidExporter> {
  const pkgName = '@icm-mapper/mermaid-schemamap';
  try {
    const mod = (await import(pkgName)) as Partial<MermaidExporter>;
    if (
      typeof mod.serializeSchemaMapDsl === 'function' &&
      typeof mod.serializeBlockBetaDsl === 'function' &&
      typeof mod.renderFinalHtmlReport === 'function'
    ) {
      return {
        serializeSchemaMapDsl: mod.serializeSchemaMapDsl,
        serializeBlockBetaDsl: mod.serializeBlockBetaDsl,
        renderFinalHtmlReport: mod.renderFinalHtmlReport,
        renderSchemaMapSvg:
          typeof mod.renderSchemaMapSvg === 'function'
            ? mod.renderSchemaMapSvg
            : undefined,
        isFallback: false,
      };
    }
    if (options.allowFallback) {
      return createFallbackExporter();
    }
    throw new Error(
      'Package @icm-mapper/mermaid-schemamap is missing required Contract D exports.',
    );
  } catch (err) {
    if (options.allowFallback) {
      return createFallbackExporter();
    }
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Failed to load @icm-mapper/mermaid-schemamap (${detail}).`,
    );
  }
}
