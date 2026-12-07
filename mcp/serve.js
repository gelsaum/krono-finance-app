import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHttpMcpMiddleware } from './httpMcp.js';
import { createIngestMiddleware } from './ingestServer.js';
import { createKronoRuntime, resolveDataFilePath } from './storage.js';
import { createSyncMiddleware } from './syncServer.js';
import { createVaultResolver } from './vaultManager.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, '..', 'dist');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 180;
const rateBuckets = new Map();

function safeDecodeURIComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), geolocation=()');
}

function isRateLimited(req, pathname) {
  if (!pathname.startsWith('/api/krono') && pathname !== '/mcp' && !pathname.startsWith('/mcp/')) {
    return false;
  }
  const forwarded = req.headers?.['x-forwarded-for'];
  const ip = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') || req.socket?.remoteAddress || 'local';
  const now = Date.now();
  let bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start > RATE_WINDOW_MS) {
    bucket = { start: now, count: 0 };
    if (rateBuckets.size > 2000) rateBuckets.clear();
    rateBuckets.set(ip, bucket);
  }
  bucket.count++;
  return bucket.count > RATE_MAX_REQUESTS;
}

function serveStaticFile(req, res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const relPosix = path.relative(DIST_DIR, filePath).replace(/\\/g, '/');
  const cacheControl = ext === '.html' || path.basename(filePath) === 'sw.js'
    ? 'no-cache'
    : relPosix.startsWith('assets/')
      ? 'public, max-age=31536000, immutable'
      : 'public, max-age=3600';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', err => {
    console.error('[krono-serve] Erro ao ler arquivo estático:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Internal Server Error');
  });
  res.on('close', () => stream.destroy());
  stream.pipe(res);
}

async function startServer() {
  if (!fs.existsSync(DIST_DIR)) {
    console.error('Diretório dist/ não encontrado. Execute "npm run build" antes de "npm run serve".');
    process.exit(1);
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const args = process.argv.slice(2);
  const mode = args.includes('--single')
    ? 'single'
    : args.includes('--multi')
      ? 'multi'
      : ((process.env.KRONO_MODE || 'multi').toLowerCase() === 'single' ? 'single' : 'multi');
  const dataFile = resolveDataFilePath();
  const vaultResolver = createVaultResolver({
    mode,
    dataFile,
    vaultsDir: process.env.KRONO_VAULTS_DIR,
    ownerKey: process.env.KRONO_OWNER_KEY
  });
  const runtime = mode === 'single' ? await createKronoRuntime({ dataFile }) : null;
  const httpMcpMiddleware = createHttpMcpMiddleware({ runtime, mode, vaultResolver });
  const ingestMiddleware = createIngestMiddleware({ runtime, mode, vaultResolver });
  const syncMiddleware = createSyncMiddleware({ dataFile, mode, vaultResolver });

  const server = http.createServer(async (req, res) => {
    try {
      applySecurityHeaders(res);
      const rawUrlPath = (req.url || '/').split('?')[0];
      if (isRateLimited(req, rawUrlPath)) {
        res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Muitas requisições. Aguarde um minuto.' }));
        return;
      }

      await httpMcpMiddleware(req, res, async () => {
        await ingestMiddleware(req, res, async () => {
          await syncMiddleware(req, res, async () => {
            if (req.method !== 'GET' && req.method !== 'HEAD') {
              res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('Method Not Allowed');
              return;
            }

            const rawPathname = safeDecodeURIComponent(rawUrlPath);
            if (rawPathname === null) {
              res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('Bad Request');
              return;
            }
            const safeRel = rawPathname === '/' ? 'index.html' : rawPathname.replace(/^\/+/, '');
            const candidate = path.resolve(DIST_DIR, safeRel);

            if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) {
              res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
              res.end('Forbidden');
              return;
            }

            if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
              serveStaticFile(req, res, candidate);
              return;
            }

            const indexFile = path.join(DIST_DIR, 'index.html');
            if (!path.extname(safeRel) && fs.existsSync(indexFile)) {
              serveStaticFile(req, res, indexFile);
              return;
            }

            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
          });
        });
      });
    } catch (err) {
      console.error('[krono-serve] Erro inesperado na requisição:', err);
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      } else {
        res.end();
      }
    }
  });

  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;
  server.keepAliveTimeout = 15_000;
  server.on('clientError', (err, socket) => {
    if (err?.code === 'ECONNRESET' || !socket.writable) return;
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });

  server.listen(port, host, () => {
    console.error(`[krono-serve] PWA + Sync ativo em http://localhost:${port}`);
    console.error(`[krono-serve] MCP Streamable HTTP ativo em http://localhost:${port}/mcp`);
    if (mode === 'multi') {
      console.error(`[krono-serve] Modo: MULTI-USUÁRIO (VPS) — dados isolados por chave pessoal em ${vaultResolver.vaultsDir}`);
    } else {
      console.error(`[krono-serve] Modo: SINGLE-USER (Local) — arquivo compartilhado: ${dataFile}`);
    }
  });
}

startServer().catch(err => {
  console.error('[krono-serve] Falha fatal ao iniciar servidor:', err);
  process.exit(1);
});
