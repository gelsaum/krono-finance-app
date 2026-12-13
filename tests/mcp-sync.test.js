import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createSyncMiddleware } from '../mcp/syncServer.js';
import { captureMergeBaseline, mergeConflictingStates } from '../js/utils/syncMerge.js';

function startTestServer(options) {
  const middleware = createSyncMiddleware(options);
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.writeHead(404);
      res.end('Not found');
    });
  });
  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        server,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

function validState(balance = 1000) {
  return {
    version: '1.5',
    exportedAt: new Date().toISOString(),
    accounts: [
      {
        id: 'acc-main',
        name: 'Carteira Principal',
        type: 'FIAT_BANK',
        default_currency: 'PYG',
        include_in_daily_balance: true,
        balances: { PYG: balance }
      }
    ],
    transactions: [],
    fixedExpenses: [],
    categories: [],
    customCurrencies: [],
    settings: {
      baseCurrency: 'PYG',
      includeCryptoHold: false,
      privacyMode: false,
      authEnabled: false,
      pinHash: null
    }
  };
}

test('institution assignments and reminder read state survive requests without changing unrelated balances', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-groups-'));
  const srv = await startTestServer({ dataFile: path.join(dir, 'krono-data.json'), token: 'test-local-token' });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  async function request(endpoint, method = 'GET', body) {
    const res = await fetch(`${srv.baseUrl}/api/krono/${endpoint}`, {
      method,
      headers: { Authorization: 'Bearer test-local-token', 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    return { status: res.status, body: await res.json() };
  }
  assert.equal((await request('institution-groups', 'POST', { name: 'Banco' })).status, 404);
  assert.equal((await request('state', 'PUT', { state: validState() })).status, 200);
  assert.equal((await request('institution-groups', 'POST', { name: ' ' })).status, 400);
  const first = await request('institution-groups', 'POST', { name: 'Banco' });
  const second = await request('institution-groups', 'POST', { name: 'Cooperativa', sort_order: 4 });
  assert.equal(first.status, 201);
  assert.equal(second.status, 201);
  const firstId = first.body.group.id;
  const secondId = second.body.group.id;
  assert.equal((await request('institution-groups', 'POST', { id: firstId, name: 'Duplicado' })).status, 400);
  assert.equal((await request('institution-groups', 'PATCH', { account_id: 'acc-main', group_id: 'missing' })).status, 404);
  assert.equal((await request('institution-groups', 'PATCH', { account_id: 'acc-main', group_id: firstId })).status, 200);
  assert.equal((await request('institution-groups', 'PATCH', { ordered_ids: [secondId, firstId] })).status, 200);
  assert.equal((await request('institution-groups', 'PATCH', { id: firstId, name: 'Banco novo', sort_order: 2 })).status, 200);
  const { groups } = (await request('institution-groups')).body;
  assert.deepEqual(groups.map(group => [group.name, group.sort_order, group.accounts.length]), [
    ['Banco novo', 2, 1], ['Cooperativa', 0, 0]
  ]);
  assert.equal((await request('institution-groups', 'DELETE', { id: firstId })).status, 200);
  const { state } = (await request('state')).body;
  assert.equal(state.accounts[0].institution_group_id, null);
  assert.equal(state.accounts[0].balances.PYG, 1000);

  const changed = await request('notifications/settings', 'PATCH', { daily_log_times: ['08:00'] });
  assert.equal(changed.status, 200);
  assert.deepEqual((await request('notifications/settings')).body.settings.daily_log_times, ['08:00']);
  const notice = await request('notifications/test', 'POST', {});
  assert.equal(notice.status, 201);
  assert.equal((await request('notifications?unread=1')).body.unread_count, 1);
  assert.equal((await request('notifications', 'PATCH', { id: notice.body.notification.id })).body.ok, true);
  assert.equal((await request('notifications?unread=1')).body.notifications.length, 0);
  assert.equal((await request('notifications')).body.notifications.length, 1);
});

test('sync API lifecycle: health, missing state, seed PUT, 304 ETag, 409 conflict and validation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-sync-test-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const srv = await startTestServer({ dataFile });

  try {
    const healthRes = await fetch(`${srv.baseUrl}/api/krono/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.ok, true);
    assert.equal(health.exists, false);

    const initialRes = await fetch(`${srv.baseUrl}/api/krono/state`);
    assert.equal(initialRes.status, 200);
    const initial = await initialRes.json();
    assert.equal(initial.exists, false);

    // Invalid payload rejected with 400
    const badRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: { accounts: 'invalid' } })
    });
    assert.equal(badRes.status, 400);

    // Seed state
    const putRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: validState(250000), baseRevision: null })
    });
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.ok, true);
    assert.ok(putBody.revision);

    // Conditional GET returns 304 when ETag matches
    const cachedRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      headers: { 'If-None-Match': `"${putBody.revision}"` }
    });
    assert.equal(cachedRes.status, 304);

    // Stale baseRevision with different state returns 409 Conflict
    const conflictRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: validState(999999), baseRevision: 'stale-rev' })
    });
    assert.equal(conflictRes.status, 409);
    const conflictBody = await conflictRes.json();
    assert.equal(conflictBody.currentRevision, putBody.revision);

    // Idempotent PUT with exact same state succeeds with 200
    const idemRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state: validState(250000), baseRevision: 'stale-rev' })
    });
    assert.equal(idemRes.status, 200);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sync API enforces optional Bearer token', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-sync-auth-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const srv = await startTestServer({ dataFile, token: 'secret-token' });

  try {
    const unauth = await fetch(`${srv.baseUrl}/api/krono/state`);
    assert.equal(unauth.status, 401);

    const auth = await fetch(`${srv.baseUrl}/api/krono/state`, {
      headers: { Authorization: 'Bearer secret-token' }
    });
    assert.equal(auth.status, 200);
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('two offline devices reconnect in either order and replay without duplicate debits', async t => {
  for (const order of [[100, 200], [200, 100]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-offline-'));
    const srv = await startTestServer({ dataFile: path.join(dir, 'data.json') });
    t.after(async () => { await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });
    const url = srv.baseUrl + '/api/krono/state';
    const put = async (state, baseRevision, expected = 200) => {
      const res = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, baseRevision })
      });
      assert.equal(res.status, expected);
      return res.json();
    };
    const base = validState();
    const { revision } = await put(base, null);
    const [first, second] = order.map(amount => {
      const state = structuredClone(base);
      state.accounts[0].balances.PYG -= amount;
      state.transactions.push({
        id: 'tx-' + amount, tx_type: 'EXPENSE', account_from_id: 'acc-main',
        amount_from: amount, asset_from: 'PYG', tx_date: '2026-12-10T12:00:00Z'
      });
      return state;
    });
    await put(first, revision);
    const conflict = await put(second, revision, 409);
    const result = mergeConflictingStates(conflict.currentState, second, new Set(), captureMergeBaseline(base));
    assert.equal(result.ok, true);
    await put(result.merged, conflict.currentRevision);
    assert.equal((await put(result.merged, conflict.currentRevision)).unchanged, true);
    const { state } = await (await fetch(url)).json();
    assert.deepEqual(state.transactions.map(tx => tx.id).sort(), ['tx-100', 'tx-200']);
    assert.equal(state.accounts[0].balances.PYG, 700);
  }
});

test('client pauses on an ambiguous 409 and preserves pending changes after a restart', async t => {
  const { LocalSyncClient } = await import('../js/sync.js');
  const { store } = await import('../js/store.js');
  const local = validState(900);
  local.transactions.push({ id: 'offline', tx_type: 'EXPENSE', account_from_id: 'acc-main',
    amount_from: 100, asset_from: 'PYG', tx_date: '2026-12-10T12:00:00Z' });
  const notices = [];
  const client = new LocalSyncClient({ showToast: text => notices.push(text) });
  client.enabled = client.dirty = true;
  client.lastSyncedRevision = 'previous';
  const request = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ currentState: validState(), currentRevision: 'other' }, { status: 409 }));
  t.mock.method(store, 'exportJSON', () => JSON.stringify(local));
  const apply = t.mock.method(client, 'applyRemoteState', () => false);
  assert.deepEqual(await client.pushNow(), { ok: false, conflict: true });
  assert.equal(request.mock.callCount(), 1);
  assert.equal(apply.mock.callCount(), 0);
  assert.equal(client.dirty, true);
  assert.equal(client.hasConflict, true);
  assert.equal(client.lastSyncedRevision, 'previous');
  assert.match(notices[0], /backup local/);
});

test('client connects, pushes, pulls, backs up and disconnects a test vault', async t => {
  const { LocalSyncClient } = await import('../js/sync.js');
  const { store } = await import('../js/store.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-client-'));
  const srv = await startTestServer({ dataFile: path.join(dir, 'state.json') });
  const endpoint = srv.baseUrl + '/api/krono/state';
  const client = new LocalSyncClient({}, {
    endpoint, healthEndpoint: srv.baseUrl + '/api/krono/health',
    backupsEndpoint: srv.baseUrl + '/api/krono/backups'
  });
  t.after(async () => {
    client.destroy();
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  let local = validState(500);
  t.mock.method(store, 'exportJSON', () => JSON.stringify(local));
  t.mock.method(store, 'importJSON', json => { local = JSON.parse(json); return true; });
  await assert.rejects(client.connectVaultKey('bad'), /inválida/);
  const key = client.generateVaultKey();
  await client.connectVaultKey(key);
  assert.equal(client.status, 'synced');
  assert.equal(client.getAuthHeaders()['X-Krono-Vault'], key);
  await client.pullIfChanged();
  const response = await fetch(endpoint, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ state: validState(800), baseRevision: client.lastSyncedRevision })
  });
  assert.equal(response.status, 200);
  await client.pullIfChanged();
  assert.equal(local.accounts[0].balances.PYG, 800);
  client.dirty = true;
  local.accounts[0].balances.PYG = 750;
  await client.triggerDailyBackup();
  await client.refreshHealthInfo();
  assert.equal(client.dailyBackupsCount, 1);
  assert.equal((await (await fetch(endpoint)).json()).state.accounts[0].balances.PYG, 750);
  client.disconnectVaultKey();
  assert.equal(client.status, 'offline');
  assert.equal(client.mergeBaseline, null);
  assert.equal(client.lastSyncedRevision, null);
  await assert.rejects(client.triggerDailyBackup(), /indisponível/);
});

test('a delayed conflict response is discarded after the vault changes', async t => {
  const { LocalSyncClient } = await import('../js/sync.js');
  const { store } = await import('../js/store.js');
  const client = new LocalSyncClient({});
  client.enabled = client.dirty = true;
  t.mock.method(store, 'exportJSON', () => JSON.stringify(validState()));
  const apply = t.mock.method(client, 'applyRemoteState', () => true);
  t.mock.method(globalThis, 'fetch', async () => ({
    status: 409,
    async json() {
      client.disconnectVaultKey();
      return { currentState: validState(100), currentRevision: 'old' };
    }
  }));
  assert.deepEqual(await client.pushNow(), { ok: false });
  assert.equal(client.status, 'offline');
  assert.equal(client.hasConflict, false);
  assert.equal(apply.mock.callCount(), 0);
});
