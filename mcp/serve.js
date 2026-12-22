import {usePG,ledgerFiles,fetchLedger} from './postgres.js';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { createHttpMcpMiddleware } from './httpMcp.js';
import { createIngestMiddleware } from './ingestServer.js';
import { createKronoRuntime, resolveDataFilePath } from './storage.js';
import { sweep } from './push.js';
import { createSyncMiddleware } from './syncServer.js';
import { createVaultResolver } from './vaultManager.js';
import { createRatesProxyMiddleware } from './ratesProxy.js';
import { createGoogleAuthMiddleware } from './googleAuth.js';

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
const COMPRESSIBLE_EXTS = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.webmanifest']);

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
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https://lh3.googleusercontent.com; connect-src 'self' https://open.er-api.com https://api.coingecko.com https://api.binance.com; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'self'"
  );
}

function isRateLimited(req, pathname) {
  if (!pathname.startsWith('/api/krono') && !pathname.startsWith('/api/auth') && pathname !== '/mcp' && !pathname.startsWith('/mcp/')) {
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

  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  let encoding = null;
  if (COMPRESSIBLE_EXTS.has(ext)) {
    if (/\bbr\b/i.test(acceptEncoding)) encoding = 'br';
    else if (/\bgzip\b/i.test(acceptEncoding)) encoding = 'gzip';
  }

  const headers = {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  };
  if (encoding) {
    headers['Content-Encoding'] = encoding;
    headers['Vary'] = 'Accept-Encoding';
  }

  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  const stream = fs.createReadStream(filePath);
  const compressor = encoding === 'br'
    ? zlib.createBrotliCompress()
    : encoding === 'gzip'
      ? zlib.createGzip()
      : null;

  const onReadError = err => {
    console.error('[krono-serve] Erro ao ler arquivo estático:', err);
    if (!res.headersSent) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    }
    res.end('Internal Server Error');
  };

  stream.on('error', onReadError);
  if (compressor) {
    compressor.on('error', onReadError);
    res.on('close', () => {
      stream.destroy();
      compressor.destroy();
    });
    stream.pipe(compressor).pipe(res);
  } else {
    res.on('close', () => stream.destroy());
    stream.pipe(res);
  }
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
  if(usePG){
    await fetchLedger(dataFile);
    for(const file of ledgerFiles(dataFile,vaultResolver.vaultsDir)){
      if(!await fetchLedger(file))throw Error('Conclua a migração de todos os cofres antes de iniciar.');
    }
  }
  const runtime = mode === 'single' ? await createKronoRuntime({ dataFile }) : null;
  const httpMcpMiddleware = createHttpMcpMiddleware({ runtime, mode, vaultResolver });
  const ingestMiddleware = createIngestMiddleware({ runtime, mode, vaultResolver });
  const syncMiddleware = createSyncMiddleware({ dataFile, mode, vaultResolver });
  const ratesProxyMiddleware = createRatesProxyMiddleware();
  const googleAuthMiddleware = createGoogleAuthMiddleware({ vaultsDir: vaultResolver.vaultsDir, resolver: vaultResolver });

  const server = http.createServer(async (req, res) => {
    try {
      applySecurityHeaders(res);
      const rawUrlPath = (req.url || '/').split('?')[0];
      if (isRateLimited(req, rawUrlPath)) {
        res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Muitas requisições. Aguarde um minuto.' }));
        return;
      }

      await googleAuthMiddleware(req, res, async () => {
        await httpMcpMiddleware(req, res, async () => {
          await ingestMiddleware(req, res, async () => {
            await syncMiddleware(req, res, async () => {
              await ratesProxyMiddleware(req, res, async () => {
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

  // Periodic background reminder evaluator (idempotent per day/rule)
  let running=false;
  const runReminderSweep = async () => {
    if(running)return;
    running=true;
    try {
      if (runtime && (usePG||fs.existsSync(dataFile))) {
        await sweep(runtime,dataFile,path.dirname(dataFile));
      } else if (mode === 'multi' && fs.existsSync(vaultResolver.vaultsDir)) {
        const entries = fs.readdirSync(vaultResolver.vaultsDir, { withFileTypes: true });
        for (const ent of entries) {
          if (!ent.isDirectory()) continue;
          const vaultFile = path.join(vaultResolver.vaultsDir, ent.name, 'krono-data.json');
          if (usePG?!/^[0-9a-f]{32}$/.test(ent.name)||!await fetchLedger(vaultFile):!fs.existsSync(vaultFile)) continue;
          try {
            const rt = await createKronoRuntime({ dataFile: vaultFile });
            await sweep(rt,vaultFile,vaultResolver.vaultsDir);
          } catch {}
        }
      }
    } catch (err) {
      console.error('[krono-reminders] Erro na varredura periódica:', err);
    } finally {running=false;}
  };
  const timer = setInterval(runReminderSweep, 60_000);
  if (typeof timer.unref === 'function') timer.unref();
}

startServer().catch(err => {
  console.error('[krono-serve] Falha fatal ao iniciar servidor:', err);
  process.exit(1);
});
