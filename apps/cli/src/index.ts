#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runCli } from './commands.js';

export type { ICMRunPaths, MappingIR, SchemaIR, ValidationReport } from '@icm-mapper/core';
export { createCliProgram, parseInputSpec, runCli, type CliIo } from './commands.js';
export { loadMermaidExporter, type MermaidExporter } from './mermaid-adapter.js';
export {
  startCliReviewServer,
  type CliServeHandle,
  type CliServeOptions,
} from './serve-http.js';
export {
  runWalkTest,
  type WalkTestCheck,
  type WalkTestResult,
} from './walk-test.js';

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
  runCli(process.argv).catch((err) => {
    process.stderr.write(
      `[icm-mapper] Fatal error: ${err instanceof Error ? err.message : String(err)}\n`,
    );
    process.exit(1);
  });
}
