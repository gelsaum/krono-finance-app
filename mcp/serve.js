import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSyncMiddleware } from './syncServer.js';
import { resolveDataFilePath } from './storage.js';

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

function serveStaticFile(res, filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';
  const cacheControl = ext === '.html' || path.basename(filePath) === 'sw.js' ? 'no-cache' : 'public, max-age=31536000, immutable';
  res.writeHead(200, {
    'Content-Type': contentType,
    'Cache-Control': cacheControl
  });
  fs.createReadStream(filePath).pipe(res);
}

function startServer() {
  if (!fs.existsSync(DIST_DIR)) {
    console.error('Diretório dist/ não encontrado. Execute "npm run build" antes de "npm run serve".');
    process.exit(1);
  }

  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '0.0.0.0';
  const dataFile = resolveDataFilePath();
  const syncMiddleware = createSyncMiddleware({ dataFile });

  const server = http.createServer((req, res) => {
    syncMiddleware(req, res, () => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Method Not Allowed');
        return;
      }

      const rawPathname = decodeURIComponent((req.url || '/').split('?')[0]);
      const safeRel = rawPathname === '/' ? 'index.html' : rawPathname.replace(/^\/+/, '');
      const candidate = path.resolve(DIST_DIR, safeRel);

      if (candidate !== DIST_DIR && !candidate.startsWith(DIST_DIR + path.sep)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        serveStaticFile(res, candidate);
        return;
      }

      const indexFile = path.join(DIST_DIR, 'index.html');
      if (!path.extname(safeRel) && fs.existsSync(indexFile)) {
        serveStaticFile(res, indexFile);
        return;
      }

      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
    });
  });

  server.listen(port, host, () => {
    console.error(`[krono-serve] PWA + Sync local ativo em http://localhost:${port}`);
    console.error(`[krono-serve] Arquivo compartilhado: ${dataFile}`);
  });
}

startServer();
