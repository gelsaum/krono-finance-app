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
      if (pathname.startsWith('/api/krono/notifications')) {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        if (pathname === '/api/krono/notifications/settings' && req.method === 'GET') {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          sendJson(res, 200, { settings: rt.store.getNotificationSettings() });
          return;
        }
        if (pathname === '/api/krono/notifications' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const unreadOnly = url.searchParams.get('unread') === '1';
          const rt = await createKronoRuntime({ dataFile: targetFile });
          rt.store.evaluateNotifications(new Date());
          const notifications = rt.store.getNotifications({ unreadOnly });
          sendJson(res, 200, {
            unread_count: rt.store.getNotifications({ unreadOnly: true, limit: 100 }).length,
            notifications
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/notifications/settings' && (req.method === 'PUT' || req.method === 'PATCH')) {
            const settings = rt.store.updateNotificationSettings(body);
            return { status: 200, payload: { ok: true, settings } };
          }
          if (pathname === '/api/krono/notifications' && req.method === 'PATCH') {
            if (body.id) {
              return { status: 200, payload: { ok: rt.store.markNotificationRead(body.id) } };
            }
            return { status: 200, payload: { ok: true, marked: rt.store.markAllNotificationsRead() } };
          }
          if (pathname === '/api/krono/notifications/test' && req.method === 'POST') {
            const notif = rt.store.addNotification({
              type: 'test',
              title: 'Teste de Notificação KRONO',
              body: 'Seu dispositivo e cofre estão configurados para receber lembretes.',
              idempotency_key: null
            });
            return { status: 201, payload: { ok: true, notification: notif } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/notifications:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar notificações.' });
      }
      return;
    }

    if (pathname === '/api/krono/subscriptions' || pathname === '/api/krono/subscriptions/confirm') {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        if (pathname === '/api/krono/subscriptions' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          const rt = await createKronoRuntime({ dataFile: targetFile });
          sendJson(res, 200, {
            summary: rt.store.getSubscriptionsSummary(),
            subscriptions: rt.store.getSubscriptions({ status })
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/subscriptions/confirm' && req.method === 'POST') {
            const out = rt.store.confirmSubscriptionCharge(body.subscription_id, {
              accountId: body.account_id || null,
              date: body.date || null,
              amount: body.amount ?? null
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const subscription = rt.store.addSubscription(body);
            return { status: 201, payload: { ok: true, subscription } };
          }
          if (req.method === 'PATCH') {
            const subscription = body.action === 'toggle_status'
              ? rt.store.toggleSubscriptionStatus(body.id)
              : rt.store.updateSubscription(body.id, body);
            return { status: 200, payload: { ok: true, subscription } };
          }
          if (req.method === 'DELETE') {
            return { status: 200, payload: { ok: rt.store.deleteSubscription(body.id) } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/subscriptions:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar assinatura.' });
      }
      return;
    }

    if (pathname === '/api/krono/receivables' || pathname === '/api/krono/receivables/receive') {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        if (pathname === '/api/krono/receivables' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          const rt = await createKronoRuntime({ dataFile: targetFile });
          sendJson(res, 200, {
            summary: rt.store.getReceivablesSummary(),
            receivables: rt.store.getReceivables({ status })
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/receivables/receive' && req.method === 'POST') {
            const out = rt.store.receiveReceivable(body.receivable_id, {
              accountId: body.account_id,
              amount: body.amount ?? null,
              date: body.date || null,
              categoryId: body.category_id || null,
              note: body.note || ''
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const receivable = rt.store.createReceivable(body);
            return { status: 201, payload: { ok: true, receivable } };
          }
          if (req.method === 'PATCH') {
            const receivable = rt.store.updateReceivable(body.id, body);
            return { status: 200, payload: { ok: true, receivable } };
          }
          if (req.method === 'DELETE') {
            const receivable = rt.store.cancelReceivable(body.id);
            return { status: 200, payload: { ok: true, receivable } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/receivables:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar conta a receber.' });
      }
      return;
    }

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

    if (pathname === '/api/krono/institution-groups') {
      try {
        if (req.method === 'GET') {
          const disk = readStateFile(targetFile);
          const state = disk.exists && disk.state ? disk.state : { accounts: [], institutionGroups: [] };
          const groups = Array.isArray(state.institutionGroups) ? state.institutionGroups : [];
          const accounts = Array.isArray(state.accounts) ? state.accounts : [];
          const enriched = groups.map(g => ({
            ...g,
            accounts: accounts.filter(a => a.institution_group_id === g.id)
          }));
          sendJson(res, 200, { groups: enriched });
          return;
        }

        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const disk = readStateFile(targetFile);
          if (!disk.exists || !disk.state) {
            return { status: 404, payload: { error: 'Cofre ainda não inicializado.' } };
          }
          const state = structuredClone(disk.state);
          if (!Array.isArray(state.institutionGroups)) state.institutionGroups = [];
          const now = new Date().toISOString();

          if (req.method === 'POST') {
            const name = String(body.name || '').trim();
            const category = body.category || 'FIAT';
            if (!name || !['FIAT', 'CRYPTO', 'CREDIT_CARD'].includes(category)) {
              return { status: 400, payload: { error: 'Nome ou categoria inválidos.' } };
            }
            const group = {
              id: body.id || `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
              name,
              category,
              sort_order: Number.isFinite(Number(body.sort_order))
                ? Number(body.sort_order)
                : state.institutionGroups.filter(g => g.category === category).length,
              created_at: now,
              updated_at: now
            };
            state.institutionGroups.push(group);
            const written = await writeStateFileAtomic(targetFile, state);
            return { status: 201, payload: { ok: true, group, revision: written.revision } };
          }

          if (req.method === 'PATCH') {
            if (Array.isArray(body.ordered_ids)) {
              body.ordered_ids.forEach((id, idx) => {
                const g = state.institutionGroups.find(x => x.id === id);
                if (g) { g.sort_order = idx; g.updated_at = now; }
              });
            } else if (body.account_id) {
              const acc = (state.accounts || []).find(a => a.id === body.account_id);
              if (!acc) return { status: 404, payload: { error: 'Conta não encontrada.' } };
              acc.institution_group_id = body.group_id || null;
            } else if (body.id) {
              const g = state.institutionGroups.find(x => x.id === body.id);
              if (!g) return { status: 404, payload: { error: 'Instituição não encontrada.' } };
              if (body.name !== undefined) g.name = String(body.name).trim();
              if (body.category !== undefined && ['FIAT', 'CRYPTO', 'CREDIT_CARD'].includes(body.category)) g.category = body.category;
              if (body.sort_order !== undefined && Number.isFinite(Number(body.sort_order))) g.sort_order = Number(body.sort_order);
              g.updated_at = now;
            } else {
              return { status: 400, payload: { error: 'Parâmetros insuficientes para atualização.' } };
            }
            const written = await writeStateFileAtomic(targetFile, state);
            return { status: 200, payload: { ok: true, revision: written.revision } };
          }

          if (req.method === 'DELETE') {
            const id = body.id;
            if (!id) return { status: 400, payload: { error: 'Informe o id da instituição.' } };
            state.institutionGroups = state.institutionGroups.filter(g => g.id !== id);
            for (const acc of (state.accounts || [])) {
              if (acc.institution_group_id === id) acc.institution_group_id = null;
            }
            const written = await writeStateFileAtomic(targetFile, state);
            return { status: 200, payload: { ok: true, revision: written.revision } };
          }

          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/institution-groups:', err);
        sendJson(res, err.statusCode || 500, { error: err.message || 'Erro interno.' });
      }
      return;
    }

    if (pathname === '/api/krono/payables' || pathname === '/api/krono/payables/pay') {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        const rt = await createKronoRuntime({ dataFile: targetFile });
        if (pathname === '/api/krono/payables' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          const type = url.searchParams.get('type') || null;
          const summary = rt.store.getPayablesSummary();
          const payables = rt.store.getPayables({ status, type });
          sendJson(res, 200, { summary, payables });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const lockedRt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/payables/pay' && req.method === 'POST') {
            const out = lockedRt.store.payPayable(body.payable_id, {
              accountId: body.account_id,
              amount: body.amount,
              installmentId: body.installment_id,
              date: body.date,
              categoryId: body.category_id,
              note: body.note
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const payable = lockedRt.store.createPayable(body);
            return { status: 201, payload: { ok: true, payable } };
          }
          if (req.method === 'PATCH') {
            const payable = body.action === 'add_charge'
              ? lockedRt.store.addPayableCharge(body.id, { amount: body.amount, note: body.note })
              : lockedRt.store.updatePayable(body.id, body);
            return { status: 200, payload: { ok: true, payable } };
          }
          if (req.method === 'DELETE') {
            const payable = lockedRt.store.cancelPayable(body.id);
            return { status: 200, payload: { ok: true, payable } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/payables:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar conta a pagar.' });
      }
      return;
    }

    if (pathname.startsWith('/api/krono/notifications')) {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        if (pathname === '/api/krono/notifications/settings' && req.method === 'GET') {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          sendJson(res, 200, { settings: rt.store.getNotificationSettings() });
          return;
        }
        if (pathname === '/api/krono/notifications' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const unreadOnly = url.searchParams.get('unread') === '1';
          const rt = await createKronoRuntime({ dataFile: targetFile });
          rt.store.evaluateNotifications(new Date());
          const notifications = rt.store.getNotifications({ unreadOnly });
          sendJson(res, 200, {
            unread_count: rt.store.getNotifications({ unreadOnly: true, limit: 100 }).length,
            notifications
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/notifications/settings' && (req.method === 'PUT' || req.method === 'PATCH')) {
            const settings = rt.store.updateNotificationSettings(body);
            return { status: 200, payload: { ok: true, settings } };
          }
          if (pathname === '/api/krono/notifications' && req.method === 'PATCH') {
            if (body.id) {
              return { status: 200, payload: { ok: rt.store.markNotificationRead(body.id) } };
            }
            return { status: 200, payload: { ok: true, marked: rt.store.markAllNotificationsRead() } };
          }
          if (pathname === '/api/krono/notifications/test' && req.method === 'POST') {
            const notif = rt.store.addNotification({
              type: 'test',
              title: 'Teste de Notificação KRONO',
              body: 'Seu dispositivo e cofre estão configurados para receber lembretes.',
              idempotency_key: null
            });
            return { status: 201, payload: { ok: true, notification: notif } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/notifications:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar notificações.' });
      }
      return;
    }

    if (pathname === '/api/krono/subscriptions' || pathname === '/api/krono/subscriptions/confirm') {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        if (pathname === '/api/krono/subscriptions' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          const rt = await createKronoRuntime({ dataFile: targetFile });
          sendJson(res, 200, {
            summary: rt.store.getSubscriptionsSummary(),
            subscriptions: rt.store.getSubscriptions({ status })
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/subscriptions/confirm' && req.method === 'POST') {
            const out = rt.store.confirmSubscriptionCharge(body.subscription_id, {
              accountId: body.account_id || null,
              date: body.date || null,
              amount: body.amount ?? null
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const subscription = rt.store.addSubscription(body);
            return { status: 201, payload: { ok: true, subscription } };
          }
          if (req.method === 'PATCH') {
            const subscription = body.action === 'toggle_status'
              ? rt.store.toggleSubscriptionStatus(body.id)
              : rt.store.updateSubscription(body.id, body);
            return { status: 200, payload: { ok: true, subscription } };
          }
          if (req.method === 'DELETE') {
            return { status: 200, payload: { ok: rt.store.deleteSubscription(body.id) } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/subscriptions:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar assinatura.' });
      }
      return;
    }

    if (pathname === '/api/krono/receivables' || pathname === '/api/krono/receivables/receive') {
      try {
        const { createKronoRuntime } = await import('./storage.js');
        if (pathname === '/api/krono/receivables' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          const rt = await createKronoRuntime({ dataFile: targetFile });
          sendJson(res, 200, {
            summary: rt.store.getReceivablesSummary(),
            receivables: rt.store.getReceivables({ status })
          });
          return;
        }
        const body = await readJsonBody(req);
        const result = await withFileLock(targetFile, async () => {
          const rt = await createKronoRuntime({ dataFile: targetFile });
          if (pathname === '/api/krono/receivables/receive' && req.method === 'POST') {
            const out = rt.store.receiveReceivable(body.receivable_id, {
              accountId: body.account_id,
              amount: body.amount ?? null,
              date: body.date || null,
              categoryId: body.category_id || null,
              note: body.note || ''
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const receivable = rt.store.createReceivable(body);
            return { status: 201, payload: { ok: true, receivable } };
          }
          if (req.method === 'PATCH') {
            const receivable = rt.store.updateReceivable(body.id, body);
            return { status: 200, payload: { ok: true, receivable } };
          }
          if (req.method === 'DELETE') {
            const receivable = rt.store.cancelReceivable(body.id);
            return { status: 200, payload: { ok: true, receivable } };
          }
          return { status: 405, payload: { error: 'Method Not Allowed' } };
        });
        sendJson(res, result.status, result.payload);
      } catch (err) {
        console.error('[krono-sync] Erro em /api/krono/receivables:', err);
        sendJson(res, err.statusCode || 400, { error: err.message || 'Erro ao processar conta a receber.' });
      }
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };
}
