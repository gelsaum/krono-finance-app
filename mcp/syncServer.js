import { validateBackup } from '../js/utils/backup.js';
import {
  computeRevision,
  listDailyBackups,
  readStateFile,
  resolveDataFilePath,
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
        const err = new Error('Payload excede o limite de 10 MB.');
        err.statusCode = 413;
        reject(err);
        req.destroy();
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

/**
 * Connect/Node HTTP middleware exposing `/api/krono/health` and `/api/krono/state`.
 */
export function createSyncMiddleware({ dataFile, token } = {}) {
  const resolvedFile = resolveDataFilePath(dataFile);
  const authToken = token !== undefined ? token : process.env.KRONO_SYNC_TOKEN || null;

  return async function kronoSyncMiddleware(req, res, next) {
    const rawUrl = req.url || '/';
    const pathname = rawUrl.split('?')[0];

    if (!pathname.startsWith('/api/krono')) {
      if (typeof next === 'function') return next();
      if (pathname === '/api/krono/backups' && req.method === 'GET') {
      try {
        const backups = listDailyBackups(resolvedFile);
        sendJson(res, 200, { backups });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    if (pathname === '/api/krono/backups' && req.method === 'POST') {
      try {
        const disk = readStateFile(resolvedFile);
        if (!disk.exists || !disk.state) {
          sendJson(res, 404, { error: 'Nenhum estado salvo em disco para gerar backup.' });
          return;
        }
        const backup = await saveDailyBackup(resolvedFile, disk.state);
        const backups = listDailyBackups(resolvedFile);
        sendJson(res, 200, { ok: true, backup, backups });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
      return;
    }

    if (pathname === '/api/krono/health' && req.method === 'GET') {
      try {
        const disk = readStateFile(resolvedFile);
        const backups = listDailyBackups(resolvedFile);
        sendJson(res, 200, {
          ok: true,
          exists: disk.exists,
          revision: disk.revision,
          dataFile: resolvedFile,
          dailyBackupsCount: backups.length,
          lastDailyBackup: backups[0]?.dateKey || null
        });
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err.message });
      }
      return;
    }

    if (authToken) {
      const authHeader = req.headers?.authorization || '';
      if (authHeader !== `Bearer ${authToken}`) {
        sendJson(res, 401, { error: 'Unauthorized' });
        return;
      }
    }

    if (pathname === '/api/krono/state' && req.method === 'GET') {
      try {
        const disk = readStateFile(resolvedFile);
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
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    if (pathname === '/api/krono/state' && req.method === 'PUT') {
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
        const result = await withFileLock(resolvedFile, async () => {
          const current = readStateFile(resolvedFile);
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

          const written = await writeStateFileAtomic(resolvedFile, incomingState);
          return {
            status: 200,
            payload: { ok: true, revision: written.revision }
          };
        });

        sendJson(res, result.status, result.payload, result.payload.revision ? { ETag: `"${result.payload.revision}"` } : {});
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    if (pathname === '/api/krono/backups' && req.method === 'GET') {
      try {
        const backups = listDailyBackups(resolvedFile);
        sendJson(res, 200, { backups });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    if (pathname === '/api/krono/backups' && req.method === 'POST') {
      try {
        const disk = readStateFile(resolvedFile);
        if (!disk.exists || !disk.state) {
          sendJson(res, 404, { error: 'Nenhum estado salvo em disco para gerar backup.' });
          return;
        }
        const backup = await saveDailyBackup(resolvedFile, disk.state);
        const backups = listDailyBackups(resolvedFile);
        sendJson(res, 200, { ok: true, backup, backups });
      } catch (err) {
        sendJson(res, 500, { error: err.message });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };
}
