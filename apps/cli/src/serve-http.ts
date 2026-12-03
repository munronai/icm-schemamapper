import { readFile, stat } from 'node:fs/promises';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import path from 'node:path';
import {
  createRunStore,
  ICM_RUN_PATHS,
  validateMappingIR,
  validateReviewAction,
  type ApproveMappingPayload,
  type MapperSessionState,
  type MappingIR,
  type RequestRevisionPayload,
} from '@icm-mapper/core';
import { loadMermaidExporter } from './mermaid-adapter.js';

export interface CliServeOptions {
  workspaceRoot: string;
  runId: string;
  port?: number;
  host?: string;
}

export interface CliServeHandle {
  server: Server;
  port: number;
  host: string;
  url: string;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  return raw ? (JSON.parse(raw) as unknown) : {};
}

export async function startCliReviewServer(
  options: CliServeOptions,
): Promise<CliServeHandle> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4173;
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const store = createRunStore(workspaceRoot, options.runId);
  const webDistDir = path.join(workspaceRoot, 'apps', 'mapper-ui', 'dist', 'web');

  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        res.statusCode = 204;
        res.end();
        return;
      }

      const urlObj = new URL(req.url ?? '/', `http://${host}`);
      const pathname = urlObj.pathname;

      if (req.method === 'GET' && pathname === '/api/session') {
        const [source, target, mapping] = await Promise.all([
          store.readSourceIR(),
          store.readTargetIR(),
          store.getLatestMapping(),
        ]);
        if (!source || !target || !mapping) {
          sendJson(res, 404, {
            error: `Run "${options.runId}" is missing source-ir, target-ir, or mapping artifacts.`,
          });
          return;
        }
        const state: MapperSessionState = { source, target, mapping, mode: 'web' };
        sendJson(res, 200, state);
        return;
      }

      if (req.method === 'PUT' && pathname === '/api/draft') {
        const body = await readJsonBody(req);
        const validation = validateMappingIR(body);
        if (!validation.valid) {
          sendJson(res, 400, { error: 'Invalid MappingIR', issues: validation.errors });
          return;
        }
        await store.writeReviewState(body as MappingIR);
        sendJson(res, 200, { savedAt: new Date().toISOString() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/revision') {
        const body = await readJsonBody(req);
        const payload = (
          typeof body === 'object' && body !== null && !('action' in body)
            ? { action: 'request_revision', ...(body as Record<string, unknown>) }
            : body
        ) as RequestRevisionPayload;
        const validation = validateReviewAction(payload);
        if (!validation.valid || payload.action !== 'request_revision') {
          sendJson(res, 400, { error: 'Invalid revision payload', issues: validation.errors });
          return;
        }
        await store.writeReviewState(payload.updatedMapping);
        await store.writeRevisionRequest(payload);
        sendJson(res, 200, {
          ok: true,
          revisionFile: ICM_RUN_PATHS.visualReview.revisionRequestJson,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/approve') {
        const body = await readJsonBody(req);
        const payload = (
          typeof body === 'object' && body !== null && !('action' in body)
            ? { action: 'approve', ...(body as Record<string, unknown>) }
            : body
        ) as ApproveMappingPayload;
        const validation = validateReviewAction(payload);
        if (!validation.valid || payload.action !== 'approve') {
          sendJson(res, 400, { error: 'Invalid approve payload', issues: validation.errors });
          return;
        }
        await store.writeReviewState(payload.approvedMapping);
        await store.writeApprovedMapping(payload.approvedMapping);
        sendJson(res, 200, {
          ok: true,
          approvedFile: ICM_RUN_PATHS.visualReview.approvedMappingJson,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/preview') {
        const body = await readJsonBody(req);
        const candidate =
          typeof body === 'object' && body !== null && 'mapping' in body
            ? (body as { mapping: unknown }).mapping
            : body;
        const validation = validateMappingIR(candidate);
        if (!validation.valid) {
          sendJson(res, 400, { error: 'Invalid MappingIR', issues: validation.errors });
          return;
        }
        const [source, target] = await Promise.all([
          store.readSourceIR(),
          store.readTargetIR(),
        ]);
        if (!source || !target) {
          sendJson(res, 404, { error: 'Missing source-ir or target-ir' });
          return;
        }
        const exporter = await loadMermaidExporter({ allowFallback: true });
        const mapping = candidate as MappingIR;
        sendJson(res, 200, {
          schemaMapDsl: exporter.serializeSchemaMapDsl(source, target, mapping),
          blockBetaDsl: exporter.serializeBlockBetaDsl(source, target, mapping),
        });
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        const rel = pathname === '/' ? '/index.html' : pathname;
        const normalized = path.normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
        let targetFile = path.join(webDistDir, normalized);
        if (!targetFile.startsWith(webDistDir)) {
          sendJson(res, 403, { error: 'Forbidden' });
          return;
        }
        try {
          const info = await stat(targetFile);
          if (info.isDirectory()) {
            targetFile = path.join(targetFile, 'index.html');
          }
        } catch {
          targetFile = path.join(webDistDir, 'index.html');
        }
        try {
          const content = await readFile(targetFile);
          const ext = path.extname(targetFile).toLowerCase();
          res.statusCode = 200;
          res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
          res.end(content);
          return;
        } catch {
          res.statusCode = 200;
          res.setHeader('Content-Type', 'text/html; charset=utf-8');
          res.end(`<!doctype html><html><body><h1>ICM Schema Mapper Web Bridge</h1><p>Run: ${options.runId}</p></body></html>`);
          return;
        }
      }

      sendJson(res, 404, { error: `Not found: ${req.method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const addr = server.address();
  const actualPort =
    typeof addr === 'object' && addr !== null ? addr.port : requestedPort;

  return {
    server,
    port: actualPort,
    host,
    url: `http://${host}:${actualPort}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      }),
  };
}
