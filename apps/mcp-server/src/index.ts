#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startStdioMcpServer } from './server.js';

export type { ICMRunPaths, MappingIR, SchemaIR, ValidationReport } from '@icm-mapper/core';
export {
  createReviewHttpServer,
  type ReviewHttpServerHandle,
  type ReviewHttpServerOptions,
} from './http-server.js';
export {
  loadMermaidExporter,
  type LoadMermaidExporterOptions,
  type MermaidExporter,
} from './mermaid-adapter.js';
export {
  createMapperMcpServer,
  startStdioMcpServer,
  UI_MIME_TYPE,
  UI_RESOURCE_URI,
  type MapperMcpServerHandle,
  type MapperMcpServerOptions,
} from './server.js';

function isDirectCliExecution(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return import.meta.url === pathToFileURL(entry).href;
  }
}

if (isDirectCliExecution()) {
  const workspaceIdx = process.argv.indexOf('--workspace');
  const workspaceRoot =
    workspaceIdx !== -1 && process.argv[workspaceIdx + 1]
      ? process.argv[workspaceIdx + 1]
      : process.env.ICM_WORKSPACE_ROOT ?? process.cwd();

  startStdioMcpServer({ workspaceRoot }).catch((err) => {
    process.stderr.write(
      `[icm-mapper-mcp] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
