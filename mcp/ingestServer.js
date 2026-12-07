import { importStatementBatch, ingestNotification } from './kronoService.js';
import { constantTimeEquals } from './vaultManager.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const MAX_BATCH_ITEMS = 1000;

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    req.on('data', chunk => {
      if (settled) return;
      total += chunk.length;
      if (total > maxBytes) {
        settled = true;
        req.pause();
        const err = new Error('Payload excede o limite de 5 MB.');
        err.statusCode = 413;
        reject(err);
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(text ? JSON.parse(text) : {});
      } catch {
        const err = new Error('JSON inválido no corpo da requisição.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('close', () => {
      if (settled) return;
      if (!req.complete) {
        settled = true;
        const err = new Error('Conexão encerrada antes de concluir o envio.');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', err => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function isAuthorized(req, expectedToken) {
  if (!expectedToken) return true;
  const auth = req.headers?.authorization || '';
  const bearerVal = typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')
    ? auth.slice(7).trim()
    : '';
  const customHeader = typeof req.headers?.['x-krono-token'] === 'string'
    ? req.headers['x-krono-token'].trim()
    : '';
  return constantTimeEquals(bearerVal, expectedToken) || constantTimeEquals(customHeader, expectedToken);
}

/**
 * HTTP middleware exposing `/api/krono/ingest` (MacroDroid/Google Pay) and `/api/krono/import-statement`.
 */
export function createIngestMiddleware({ getRuntime, runtime, token, mode = 'single', vaultResolver } = {}) {
  const isMulti = mode === 'multi' && Boolean(vaultResolver);
  const authToken = token !== undefined
    ? token
    : (process.env.KRONO_INGEST_TOKEN || process.env.KRONO_SYNC_TOKEN || null);

  const resolveRuntime = async (req) => {
    if (isMulti) return await vaultResolver.getRuntimeForRequest(req);
    if (runtime) return runtime;
    if (typeof getRuntime === 'function') return await getRuntime();
    throw new Error('Runtime KRONO não inicializado.');
  };

  return async function kronoIngestMiddleware(req, res, next) {
    const pathname = (req.url || '/').split('?')[0];
    if (pathname !== '/api/krono/ingest' && pathname !== '/api/krono/import-statement') {
      if (typeof next === 'function') return await next();
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }

    if (!isMulti && !isAuthorized(req, authToken)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
    if (!isMulti && !authToken && !contentType.includes('application/json')) {
      sendJson(res, 415, { ok: false, error: 'Content-Type application/json obrigatório.' });
      return;
    }

    let rt;
    try {
      rt = await resolveRuntime(req);
    } catch (err) {
      const status = err.statusCode || 500;
      if (status >= 500) {
        console.error('[krono-ingest] Erro ao resolver cofre:', err);
      }
      sendJson(res, status, { ok: false, error: status >= 500 ? 'Internal server error' : err.message });
      return;
    }

    let body;
    try {
      body = await readJsonBody(req);
    } catch (err) {
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
      return;
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJson(res, 400, { ok: false, error: 'Corpo JSON deve ser um objeto válido.' });
      return;
    }
    if (body.window_hours !== undefined && (!Number.isFinite(Number(body.window_hours)) || Number(body.window_hours) < 0)) {
      sendJson(res, 400, { ok: false, error: 'window_hours inválido.' });
      return;
    }
    if (Array.isArray(body.items) && body.items.length > MAX_BATCH_ITEMS) {
      sendJson(res, 400, { ok: false, error: `Lote excede o máximo de ${MAX_BATCH_ITEMS} itens.` });
      return;
    }

    try {
      const exec = body?.dry_run ? rt.read : rt.write;

      if (pathname === '/api/krono/ingest') {
        const result = await exec(ctx => ingestNotification(ctx, body));
        sendJson(res, 200, { ok: true, ...result });
        return;
      }

      const result = await exec(ctx => importStatementBatch(ctx, body));
      sendJson(res, 200, { ok: true, ...result });
    } catch (err) {
      console.error('[krono-ingest] Falha ao processar requisição:', err);
      sendJson(res, err.statusCode || 400, { ok: false, error: err.message });
    }
  };
}
