import {expandPatch} from '../js/utils/delta.js';
import { randomUUID } from 'node:crypto';
import { recordChanges } from '../js/utils/ledgerInsights.js';
import path from 'node:path';
import {changeDevice,pushKeys} from './push.js';
import { validateBackup } from '../js/utils/backup.js';
import { constantTimeEquals, createVaultResolver } from './vaultManager.js';
import {
  computeRevision,
  createKronoRuntime,
  listDailyBackups,
  readLedger,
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

    if (pathname === '/api/krono/rates/yrendague' || !pathname.startsWith('/api/krono')) {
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
        const disk = await readLedger(resolved.filePath);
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

    if (pathname === '/api/krono/push') {
      try {
        if (req.method === 'GET') {
          const dir = resolvedMode==='multi'?resolver.vaultsDir:path.dirname(targetFile);
          return sendJson(res,200,{publicKey:pushKeys(dir).publicKey});
        }
        if (!['POST','DELETE'].includes(req.method) || !req.headers['content-type']?.startsWith('application/json'))
          return sendJson(res,400,{error:'Invalid request'});
        const {subscription,lang}=await readJsonBody(req,8192);
        changeDevice(targetFile,subscription,req.method==='DELETE',lang);
        return sendJson(res,200,{ok:true});
      }catch{return sendJson(res,400,{error:'Cannot configure device'});}
    }

    if (pathname === '/api/krono/state' && req.method === 'GET') {
      try {
        const disk = await readLedger(targetFile);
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

      let incomingState = body?.state;
      const baseRevision = body?.baseRevision ?? null;
      const force = !req.kronoSpace && Boolean(body?.force);

      if (!body?.patch && !validateBackup(incomingState)) {
        sendJson(res, 400, { error: 'Estado inválido pelo schema validateBackup().' });
        return;
      }

      try {
        const result = await withFileLock(targetFile, async () => {
          const current = await readLedger(targetFile);
          if(body.patch){
            if(req.kronoSpace&&!req.kronoSpace.authorized())return {status:403,payload:{error:'Acesso revogado.'}};
            if(!current.exists||current.revision!==baseRevision)
              return {status:409,payload:{error:'Conflict',currentRevision:current.revision,currentState:current.state}};
            incomingState=expandPatch(current.state,body.patch);
            if(!validateBackup(incomingState))return {status:400,payload:{error:'Alterações inválidas.'}};
          }
          if (req.kronoSpace) {
            if (!req.kronoSpace.authorized()) return {status:403,payload:{error:'Acesso revogado.'}};
            if (req.kronoSpace.permission==='admin' && current.state?.accounts?.length && !incomingState.accounts.length) {
              return {status:422,payload:{error:'Apenas o titular pode limpar o espaço.'}};
            }
          }
          if(body.devicePreferences===true){
            // New clients keep read/dismissed flags per device. Server push
            // generation owns the shared reminder feed.
            incomingState.notifications=current.state?.notifications||[];
          }
          delete incomingState.mcpReceipts;
          if(current.state?.mcpReceipts)incomingState.mcpReceipts=current.state.mcpReceipts;
          const supplied=new Map(incomingState.transactions.map(t=>[t.id,[t.created_by_name,t.registered_via]]));
          const attribution=state=>state.transactions.filter(t=>{
            const original=supplied.get(t.id);
            return original && (original[0]!==t.created_by_name || original[1]!==t.registered_via);
          }).map(({id,created_by_name,registered_via})=>({id,created_by_name,registered_via}));
          const incomingRevision = computeRevision(incomingState);

          if (current.exists && !force && baseRevision !== current.revision) {
            // A lost PUT response leaves the device without the server's audit fields.
            // Compare a copy only. Never write a stale revision over newer changes.
            const replay = structuredClone(incomingState);
            replay.activity = current.state.activity;
            const versions=new Map(current.state.transactions.map(t=>[t.id,t.record_rev]));
            const origins=new Map(current.state.transactions.map(t=>[t.id,t.registered_via]));
            const authors = new Map(current.state.transactions.map(t=>[t.id,t.created_by_name]));
            for (const t of replay.transactions) {
              if(origins.has(t.id))t.registered_via=origins.get(t.id);
              if(versions.has(t.id))t.record_rev=versions.get(t.id);
              if (authors.get(t.id)) t.created_by_name = authors.get(t.id);
              else delete t.created_by_name;
            }
            if (incomingRevision === current.revision || computeRevision(replay) === current.revision) {
              return { status: 200, payload: { ok: true, revision: current.revision,
                activity: current.state.activity, attribution:attribution(current.state), unchanged: true } };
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

          if (current.state?.goals?.length && !Array.isArray(incomingState.goals)) {
            return {status:422,payload:{error:'Atualize o KRONO para preservar suas caixinhas.'}};
          }
          if (current.state?.properties?.length && !Array.isArray(incomingState.properties)) {
            return {status:422,payload:{error:'Atualize o KRONO para preservar os bens cadastrados.'}};
          }
          if(current.state?.trash?.length && incomingState.trash==null){
            incomingState.trash=current.state.trash.filter(x=>!incomingState.transactions.some(t=>t.id===x.tx.id));
          }
          const actor=req.kronoSpace?.actor || req.kronoActor || 'Acesso por chave';
          const device=typeof body.device==='string'?body.device.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,32):'';
          const via=body.devicePreferences===true?(device?'App · '+device:'App'):'API';
          const activity=recordChanges(current.state,incomingState,actor,randomUUID,via);
          const written = await writeStateFileAtomic(targetFile, incomingState);
          return {
            status: 200,
            payload: { ok: true, revision: written.revision, activity,attribution:attribution(incomingState) }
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
          const disk = await readLedger(targetFile);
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
          const disk = await readLedger(targetFile);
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
          const disk = await readLedger(targetFile);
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
            if (!validateBackup(state)) return { status: 400, payload: { error: 'Instituição inválida ou duplicada.' } };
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
              if (body.group_id && !state.institutionGroups.some(group => group.id === body.group_id)) {
                return { status: 404, payload: { error: 'Instituição não encontrada.' } };
              }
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
            if (!validateBackup(state)) return { status: 400, payload: { error: 'Dados da instituição inválidos.' } };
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
      if (pathname === '/api/krono/payables/pay' && req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      try {
        const runtime = await createKronoRuntime({ dataFile: targetFile });
        if (pathname === '/api/krono/payables' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          const type = url.searchParams.get('type') || null;
          sendJson(res, 200, await runtime.read(({ store }) => ({
            summary: store.getPayablesSummary(),
            payables: store.getPayables({ status, type })
          })));
          return;
        }
        const body = await readJsonBody(req);
        const result = await runtime.write(({ store }) => {
          if (pathname === '/api/krono/payables/pay' && req.method === 'POST') {
            const out = store.payPayable(body.payable_id, {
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
            const payable = store.createPayable(body);
            return { status: 201, payload: { ok: true, payable } };
          }
          if (req.method === 'PATCH') {
            const payable = body.action === 'add_charge'
              ? store.addPayableCharge(body.id, { amount: body.amount, note: body.note })
              : store.updatePayable(body.id, body);
            return { status: 200, payload: { ok: true, payable } };
          }
          if (req.method === 'DELETE') {
            const payable = store.cancelPayable(body.id);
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
        const runtime = await createKronoRuntime({ dataFile: targetFile });
        if (pathname === '/api/krono/notifications/settings' && req.method === 'GET') {
          sendJson(res, 200, await runtime.read(({ store }) => ({ settings: store.getNotificationSettings() })));
          return;
        }
        if (pathname === '/api/krono/notifications' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const unreadOnly = url.searchParams.get('unread') === '1';
          sendJson(res, 200, await runtime.read(({ store }) => ({
            unread_count: store.getNotifications({ unreadOnly: true, limit: 100 }).length,
            notifications: store.getNotifications({ unreadOnly })
          })));
          return;
        }
        const body = await readJsonBody(req);
        const result = await runtime.write(({ store }) => {
          if (pathname === '/api/krono/notifications/settings' && (req.method === 'PUT' || req.method === 'PATCH')) {
            const settings = store.updateNotificationSettings(body);
            return { status: 200, payload: { ok: true, settings } };
          }
          if (pathname === '/api/krono/notifications' && req.method === 'PATCH') {
            if (body.id) {
              return { status: 200, payload: { ok: store.markNotificationRead(body.id) } };
            }
            return { status: 200, payload: { ok: true, marked: store.markAllNotificationsRead() } };
          }
          if (pathname === '/api/krono/notifications/test' && req.method === 'POST') {
            const notif = store.addNotification({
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
      if (pathname === '/api/krono/subscriptions/confirm' && req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      try {
        const runtime = await createKronoRuntime({ dataFile: targetFile });
        if (pathname === '/api/krono/subscriptions' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          sendJson(res, 200, await runtime.read(({ store }) => ({
            summary: store.getSubscriptionsSummary(),
            subscriptions: store.getSubscriptions({ status })
          })));
          return;
        }
        const body = await readJsonBody(req);
        const result = await runtime.write(({ store }) => {
          if (pathname === '/api/krono/subscriptions/confirm' && req.method === 'POST') {
            if (typeof body.expected_due_date !== 'string' || !body.expected_due_date) {
              return { status: 400, payload: { error: 'Informe o vencimento da cobrança.' } };
            }
            const out = store.confirmSubscriptionCharge(body.subscription_id, {
              accountId: body.account_id || null,
              date: body.date || null,
              amount: body.amount ?? null,
              iva: body.iva, foreignFee: body.foreign_fee,
              expectedDueDate: body.expected_due_date
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const subscription = store.addSubscription(body);
            return { status: 201, payload: { ok: true, subscription } };
          }
          if (req.method === 'PATCH') {
            const subscription = body.action === 'toggle_status'
              ? store.toggleSubscriptionStatus(body.id)
              : store.updateSubscription(body.id, body);
            return { status: 200, payload: { ok: true, subscription } };
          }
          if (req.method === 'DELETE') {
            return { status: 200, payload: { ok: store.deleteSubscription(body.id) } };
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
      if (pathname === '/api/krono/receivables/receive' && req.method !== 'POST') {
        sendJson(res, 405, { error: 'Method Not Allowed' });
        return;
      }
      try {
        const runtime = await createKronoRuntime({ dataFile: targetFile });
        if (pathname === '/api/krono/receivables' && req.method === 'GET') {
          const url = new URL(req.url || '/', 'http://localhost');
          const status = url.searchParams.get('status') || null;
          sendJson(res, 200, await runtime.read(({ store }) => ({
            summary: store.getReceivablesSummary(),
            receivables: store.getReceivables({ status })
          })));
          return;
        }
        const body = await readJsonBody(req);
        const result = await runtime.write(({ store }) => {
          if (pathname === '/api/krono/receivables/receive' && req.method === 'POST') {
            const out = store.receiveReceivable(body.receivable_id, {
              accountId: body.account_id,
              amount: body.amount ?? null,
              date: body.date || null,
              categoryId: body.category_id || null,
              note: body.note || ''
            });
            return { status: 200, payload: { ok: true, ...out } };
          }
          if (req.method === 'POST') {
            const receivable = store.createReceivable(body);
            return { status: 201, payload: { ok: true, receivable } };
          }
          if (req.method === 'PATCH') {
            const receivable = store.updateReceivable(body.id, body);
            return { status: 200, payload: { ok: true, receivable } };
          }
          if (req.method === 'DELETE') {
            const receivable = store.cancelReceivable(body.id);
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
