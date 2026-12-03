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

export interface ReviewHttpServerOptions {
  workspaceRoot: string;
  runId: string;
  port?: number;
  host?: string;
}

export interface ReviewHttpServerHandle {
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
  '.ico': 'image/x-icon',
};

function setCorsHeaders(res: ServerResponse): void {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  setCorsHeaders(res);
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
  if (!raw) {
    return {};
  }
  return JSON.parse(raw) as unknown;
}

async function serveStaticWebUi(
  res: ServerResponse,
  webDistDir: string,
  reqPath: string,
): Promise<void> {
  const safePath = reqPath === '/' ? '/index.html' : reqPath;
  const normalizedRel = path.normalize(safePath).replace(/^(\.\.(\/|\\|$))+/, '');
  const candidate = path.join(webDistDir, normalizedRel);

  // Prevent path traversal outside webDistDir
  if (!candidate.startsWith(webDistDir)) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  let targetFile = candidate;
  try {
    const info = await stat(targetFile);
    if (info.isDirectory()) {
      targetFile = path.join(targetFile, 'index.html');
    }
  } catch {
    // Fallback to SPA index.html if present
    targetFile = path.join(webDistDir, 'index.html');
  }

  try {
    const content = await readFile(targetFile);
    const ext = path.extname(targetFile).toLowerCase();
    setCorsHeaders(res);
    res.statusCode = 200;
    res.setHeader(
      'Content-Type',
      MIME_TYPES[ext] ?? 'application/octet-stream',
    );
    res.end(content);
  } catch {
    setCorsHeaders(res);
    res.statusCode = 200;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(`<!doctype html>
<html lang="en">
<head><meta charset="utf-8" /><title>ICM Visual Schema Mapper</title></head>
<body style="font-family: system-ui, sans-serif; margin: 2rem;">
  <h1>ICM Visual Schema Mapper (Web Bridge Ready)</h1>
  <p>The review REST API is running at <code>/api/session</code>, <code>/api/draft</code>, <code>/api/revision</code>, <code>/api/approve</code>, and <code>/api/preview</code>.</p>
  <p>Static web UI assets were not found at <code>${webDistDir}</code>. Run <code>npm run build -w @icm-mapper/mapper-ui</code> to build the web bundle.</p>
</body>
</html>`);
  }
}

/**
 * Starts the Contract C HTTP review bridge server for Claude Code, Codex, OpenCode, and CLI `serve`.
 */
export async function createReviewHttpServer(
  options: ReviewHttpServerOptions,
): Promise<ReviewHttpServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 0;
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const store = createRunStore(workspaceRoot, options.runId);
  const webDistDir = path.join(workspaceRoot, 'apps', 'mapper-ui', 'dist', 'web');

  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        setCorsHeaders(res);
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
        const session: MapperSessionState = {
          source,
          target,
          mapping,
          mode: 'web',
        };
        sendJson(res, 200, session);
        return;
      }

      if (req.method === 'PUT' && pathname === '/api/draft') {
        const body = await readJsonBody(req);
        const validation = validateMappingIR(body);
        if (!validation.valid) {
          sendJson(res, 400, {
            error: 'Invalid MappingIR payload',
            issues: validation.errors,
          });
          return;
        }
        await store.writeReviewState(body as MappingIR);
        sendJson(res, 200, { savedAt: new Date().toISOString() });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/revision') {
        const body = await readJsonBody(req);
        const normalizedPayload: RequestRevisionPayload =
          typeof body === 'object' &&
          body !== null &&
          !('action' in body)
            ? ({
                action: 'request_revision',
                ...(body as Omit<RequestRevisionPayload, 'action'>),
              } as RequestRevisionPayload)
            : (body as RequestRevisionPayload);

        const validation = validateReviewAction(normalizedPayload);
        if (!validation.valid || normalizedPayload.action !== 'request_revision') {
          sendJson(res, 400, {
            error: 'Invalid request_revision payload',
            issues: validation.errors,
          });
          return;
        }

        await store.writeReviewState(normalizedPayload.updatedMapping);
        await store.writeRevisionRequest(normalizedPayload);
        sendJson(res, 200, {
          ok: true,
          revisionFile: ICM_RUN_PATHS.visualReview.revisionRequestJson,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/approve') {
        const body = await readJsonBody(req);
        const normalizedPayload: ApproveMappingPayload =
          typeof body === 'object' &&
          body !== null &&
          !('action' in body)
            ? ({
                action: 'approve',
                ...(body as Omit<ApproveMappingPayload, 'action'>),
              } as ApproveMappingPayload)
            : (body as ApproveMappingPayload);

        const validation = validateReviewAction(normalizedPayload);
        if (!validation.valid || normalizedPayload.action !== 'approve') {
          sendJson(res, 400, {
            error: 'Invalid approve payload',
            issues: validation.errors,
          });
          return;
        }

        await store.writeReviewState(normalizedPayload.approvedMapping);
        await store.writeApprovedMapping(normalizedPayload.approvedMapping);
        sendJson(res, 200, {
          ok: true,
          approvedFile: ICM_RUN_PATHS.visualReview.approvedMappingJson,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/preview') {
        const body = await readJsonBody(req);
        const candidateMapping =
          typeof body === 'object' && body !== null && 'mapping' in body
            ? (body as { mapping: unknown }).mapping
            : body;
        const validation = validateMappingIR(candidateMapping);
        if (!validation.valid) {
          sendJson(res, 400, {
            error: 'Invalid MappingIR for diagram preview',
            issues: validation.errors,
          });
          return;
        }
        const [source, target] = await Promise.all([
          store.readSourceIR(),
          store.readTargetIR(),
        ]);
        if (!source || !target) {
          sendJson(res, 404, {
            error: `Run "${options.runId}" is missing source-ir or target-ir.`,
          });
          return;
        }
        const exporter = await loadMermaidExporter({ allowFallback: true });
        const mapping = candidateMapping as MappingIR;
        sendJson(res, 200, {
          schemaMapDsl: exporter.serializeSchemaMapDsl(source, target, mapping),
          blockBetaDsl: exporter.serializeBlockBetaDsl(source, target, mapping),
        });
        return;
      }

      if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStaticWebUi(res, webDistDir, pathname);
        return;
      }

      sendJson(res, 404, { error: `Route not found: ${req.method} ${pathname}` });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      sendJson(res, 500, { error: message });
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
