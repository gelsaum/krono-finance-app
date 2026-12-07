import { validateBackup } from '../js/utils/backup.js';
import { constantTimeEquals, createVaultResolver } from './vaultManager.js';
import {
  computeRevision,
  listDailyBackups,
  readStateFile,
  saveDailyBackup,
  withFileLock,
  writeStateFileAtomic
} from './storage.js';

const MAX_BODY_BYTES = 10 * 1024 * 1024;

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(body);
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
        const err = new Error('Payload excede o limite de 10 MB.');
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
        const err = new Error('Corpo da requisição não é um JSON válido.');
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

function normalizeEtag(headerValue) {
  if (!headerValue) return null;
  return String(headerValue).trim().replace(/^W\//, '').replace(/^"|"$/g, '');
}

function isSingleAuthorized(req, authToken) {
  if (!authToken) return true;
  const authHeader = req.headers?.authorization || '';
  const bearerVal = typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')
    ? authHeader.slice(7).trim()
    : '';
  return constantTimeEquals(bearerVal, authToken);
}

/**
 * Connect/Node HTTP middleware exposing `/api/krono/health`, `/api/krono/state`, and `/api/krono/backups`.
 */
export function createSyncMiddleware({ dataFile, token, mode = 'single', vaultsDir, ownerKey, vaultResolver } = {}) {
  const resolver = vaultResolver || createVaultResolver({ mode, dataFile, vaultsDir, ownerKey });
  const resolvedMode = resolver.mode;
  const authToken = token !== undefined ? token : process.env.KRONO_SYNC_TOKEN || null;

  return async function kronoSyncMiddleware(req, res, next) {
    const rawUrl = req.url || '/';
    const pathname = rawUrl.split('?')[0];

    if (!pathname.startsWith('/api/krono')) {
      if (typeof next === 'function') return await next();
      sendJson(res, 404, { error: 'Not found' });
      return;
    }

    if (pathname === '/api/krono/health' && req.method === 'GET') {
      try {
        if (resolvedMode === 'single' && !isSingleAuthorized(req, authToken)) {
          sendJson(res, 200, {
            ok: true,
            mode: resolvedMode,
            authenticated: false,
            exists: false,
            revision: null,
            dailyBackupsCount: 0,
            lastDailyBackup: null
          });
          return;
        }
        const resolved = resolver.resolveFileForRequest(req);
        if (!resolved.ok) {
          sendJson(res, 200, {
            ok: true,
            mode: resolvedMode,
            authenticated: false,
            exists: false,
            revision: null,
            dailyBackupsCount: 0,
            lastDailyBackup: null
          });
          return;
        }
        const disk = readStateFile(resolved.filePath);
        const backups = listDailyBackups(resolved.filePath);
        const payload = {
          ok: true,
          mode: resolvedMode,
          authenticated: true,
          exists: disk.exists,
          revision: disk.revision,
          dailyBackupsCount: backups.length,
          lastDailyBackup: backups[0]?.dateKey || null
        };
        if (resolvedMode === 'single') {
          payload.dataFile = resolved.filePath;
        }
        sendJson(res, 200, payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/health:', err);
        sendJson(res, 500, { ok: false, error: 'Erro interno ao consultar status.' });
      }
      return;
    }

    if (resolvedMode === 'single' && !isSingleAuthorized(req, authToken)) {
      sendJson(res, 401, { error: 'Unauthorized' });
      return;
    }

    const resolved = resolver.resolveFileForRequest(req);
    if (!resolved.ok) {
      sendJson(res, resolved.status, { error: resolved.error });
      return;
    }
    const targetFile = resolved.filePath;

    if (pathname === '/api/krono/state' && req.method === 'GET') {
      try {
        const disk = readStateFile(targetFile);
        if (!disk.exists) {
          sendJson(res, 200, { exists: false, revision: null, state: null });
          return;
        }
        const clientTag = normalizeEtag(req.headers?.['if-none-match']);
        if (clientTag && clientTag === disk.revision) {
          res.writeHead(304, {
            ETag: `"${disk.revision}"`,
            'Cache-Control': 'no-store'
          });
          res.end();
          return;
        }
        sendJson(
          res,
          200,
          { exists: true, revision: disk.revision, state: disk.state },
          { ETag: `"${disk.revision}"` }
        );
      } catch (err) {
        console.error('[krono-sync] Erro ao ler estado:', err);
        sendJson(res, 500, { error: 'Erro interno ao ler estado.' });
      }
      return;
    }

    if (pathname === '/api/krono/state' && req.method === 'PUT') {
      const contentType = String(req.headers?.['content-type'] || '').toLowerCase();
      if (resolvedMode === 'single' && !authToken && contentType && !contentType.includes('application/json')) {
        sendJson(res, 415, { error: 'Content-Type application/json obrigatório.' });
        return;
      }
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, err.statusCode || 400, { error: err.message });
        return;
      }

      const incomingState = body?.state;
      const baseRevision = body?.baseRevision ?? null;
      const force = Boolean(body?.force);

      if (!validateBackup(incomingState)) {
        sendJson(res, 400, { error: 'Estado inválido pelo schema validateBackup().' });
        return;
      }

      try {
        const result = await withFileLock(targetFile, async () => {
          const current = readStateFile(targetFile);
          const incomingRevision = computeRevision(incomingState);

          if (current.exists && !force && baseRevision !== current.revision) {
            if (incomingRevision === current.revision) {
              return { status: 200, payload: { ok: true, revision: current.revision, unchanged: true } };
            }
            return {
              status: 409,
              payload: {
                error: 'Conflict',
                currentRevision: current.revision,
                currentState: current.state
              }
            };
          }

          const written = await writeStateFileAtomic(targetFile, incomingState);
          return {
            status: 200,
            payload: { ok: true, revision: written.revision }
          };
        });

        sendJson(res, result.status, result.payload, result.payload.revision ? { ETag: `"${result.payload.revision}"` } : {});
      } catch (err) {
        console.error('[krono-sync] Erro ao salvar estado:', err);
        sendJson(res, 500, { error: 'Erro interno ao salvar estado.' });
      }
      return;
    }

    if (pathname === '/api/krono/backups' && req.method === 'GET') {
      try {
        const backups = listDailyBackups(targetFile);
        sendJson(res, 200, { backups });
      } catch (err) {
        console.error('[krono-sync] Erro ao listar backups:', err);
        sendJson(res, 500, { error: 'Erro interno ao listar backups.' });
      }
      return;
    }

    if (pathname === '/api/krono/backups' && req.method === 'POST') {
      try {
        const result = await withFileLock(targetFile, async () => {
          const disk = readStateFile(targetFile);
          if (!disk.exists || !disk.state) {
            return { status: 404, payload: { error: 'Nenhum estado salvo em disco para gerar backup.' } };
          }
          const backup = await saveDailyBackup(targetFile, disk.state);
          const backups = listDailyBackups(targetFile);
          return { status: 200, payload: { ok: true, backup, backups } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro ao gerar backup diário:', err);
        sendJson(res, 500, { error: 'Erro interno ao gerar backup diário.' });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };
}
