import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createSyncMiddleware } from '../mcp/syncServer.js';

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
