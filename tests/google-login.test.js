import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { createSyncMiddleware } from '../mcp/syncServer.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleLogin } from '../mcp/googleLogin.js';
import { createVaultResolver } from '../mcp/vaultManager.js';

const origin = 'https://app.example.org';
const env = { KRONO_PUBLIC_ORIGIN: origin, KRONO_GOOGLE_CLIENT_ID: 'test-client',
  KRONO_GOOGLE_CLIENT_SECRET: 'fake', KRONO_GOOGLE_VAULT_SECRET: 'v'.repeat(48) };

function fixture(mode = 'multi', vaultsDir) {
  let now = Date.now();
  let auth;
  const provider = {
    generateAuthUrl(opts) { auth = opts; return 'https://accounts.google.com/'; },
    async getToken(code) { return { tokens: { id_token: code } }; },
    async verifyIdToken({ idToken, audience }) {
      assert.equal(audience, env.KRONO_GOOGLE_CLIENT_ID);
      if (idToken === 'invalid') throw Error('rejected');
      return { getPayload: () => ({ sub: idToken, name: idToken, nonce: idToken === 'badnonce' ? '' : auth.nonce }) };
    }
  };
  const handle = createGoogleLogin({ mode, env, provider, vaultsDir, clock: () => now });
  const resolver = createVaultResolver({ mode });
  async function request(path, method = 'GET', headers = {}) {
    const req = { url: '/api/krono/' + path, method, headers: { origin, ...headers } };
    const res = {
      setHeader(key, value) { this[key] = value; },
      writeHead(status, info) { this.status = status; this.location = info.Location; },
      end(body) { this.data = body && JSON.parse(body); }
    };
    if (!await handle(req, res)) res.file = resolver.resolveFileForRequest(req).filePath;
    return res;
  }
  async function login(id, old = '') {
    const start = await request('google/start', 'POST');
    const cookie = start['Set-Cookie'].split(';')[0] + '; ' + old;
    const path = 'google/callback?code=' + id + '&state=' + auth.state;
    const result = await request(path, 'GET', { cookie });
    assert.equal((await request(path, 'GET', { cookie })).status, 400);
    if (result.location !== '/?cloud=1') return result.location;
    assert.match(result['Set-Cookie'][0], /Secure; HttpOnly/);
    const session = result['Set-Cookie'][0].split(';')[0];
    const info = await request('google/session', 'GET', { cookie: session });
    return { cookie: session, 'x-krono-session': info.data.binding };
  }
  return { request, login, handle, advance: ms => { now += ms; }, expire: () => { now += 9 * 3600000; } };
}

test('Google vault identity survives login, stays isolated and expires', async () => {
  const { login, request, expire } = fixture();
  const a = await login('a');
  const b = await login('b');
  const file = (await request('state', 'GET', a)).file;
  assert.ok(file);
  assert.notEqual((await request('state', 'GET', b)).file, file);
  assert.equal((await request('backups', 'GET', a)).file, file);
  assert.equal((await request('state', 'PUT', { ...a, cookie: b.cookie })).status, 401);
  assert.equal((await request('state', 'PUT', { ...a, origin: 'https://other.example' })).status, 403);
  assert.equal((await request('state', 'GET', { ...a, 'x-krono-vault': 'different' })).status, 403);
  assert.equal((await request('google/logout', 'POST', a)).status, 200);
  assert.equal((await request('state', 'GET', a)).status, 401);
  const again = await login('a', b.cookie);
  assert.equal((await request('state', 'GET', again)).file, file);
  assert.equal((await request('state', 'GET', b)).status, 401);
  expire();
  assert.equal((await request('state', 'GET', again)).status, 401);
});

test('Google login refuses invalid identity, nonce, origin or single-user mode', async () => {
  const { login, request } = fixture();
  assert.equal(await login('invalid'), '/?login=failed');
  assert.equal(await login('badnonce'), '/?login=failed');
  assert.equal(await login(''), '/?login=cancelled');
  assert.equal((await request('google/start', 'POST', { origin: 'https://other.example' })).status, 401);
  assert.equal((await fixture('single').request('google/session')).data.enabled, false);
});

test('paired accounts share a ledger with server-assigned history, separate from personal vaults', async t => {
  const vaultsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'family-'));
  const { login, handle, request, advance } = fixture('multi', vaultsDir);
  const sync = createSyncMiddleware({ mode: 'multi', vaultResolver: createVaultResolver({ mode: 'multi', vaultsDir }) });
  const server = http.createServer(async (req, res) => {
    if (!await handle(req, res)) await sync(req, res);
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => { server.close(); fs.rmSync(vaultsDir, { recursive: true, force: true }); });
  const a = await login('Ana');
  const b = await login('Bruno');
  const other = await login('Outra');
  const pair = (user, action, code) => request('google/family', 'POST',
    { ...user, 'x-family-action': action, 'x-family-code': code });
  const expired = (await pair(a, 'invite')).data.code;
  advance(601000);
  assert.equal((await pair(b, 'join', expired)).status, 409);
  const code = (await pair(a, 'invite')).data.code;
  assert.equal((await pair(a, 'join', code)).status, 409);
  const group = (await pair(b, 'join', code)).data.family;
  assert.equal(group.partner, 'Ana');
  assert.equal((await pair(other, 'join', code)).status, 409);
  assert.equal((await request('google/family', 'GET', a)).data.family.partner, 'Bruno');
  const shared = user => ({ ...user, 'x-krono-family': group.id });
  async function call(user, route, payload, expected = 200) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/krono/' + route, {
      method: route === 'migrate' ? 'POST' : payload ? 'PUT' : 'GET', headers: { ...user, origin, 'Content-Type': 'application/json' },
      body: payload ? JSON.stringify(payload) : undefined
    });
    assert.equal(res.status, expected);
    return res.json();
  }
  const state = {
    settings: { baseCurrency: 'PYG' },
    accounts: [{ id: 'a', name: 'Conta', type: 'CASH', default_currency: 'PYG', balances: { PYG: 900 } }],
    transactions: [{ id: 'tx1', tx_type: 'EXPENSE', account_from_id: 'a', amount_from: 100, asset_from: 'PYG',
      note: 'Mercado', tx_date: '2026-12-10T12:00:00Z' }],
    activityLog: [{ actor: { name: 'Falso' } }]
  };
  await call(shared(a), 'migrate', { state }, 403);
  const empty = { accounts: [], transactions: [], settings: { baseCurrency: 'PYG' } };
  const seed = await call(other, 'state', { state: empty });
  await call(other, 'migrate', { state: empty, baseRevision: seed.revision }, 400);
  await call(other, 'migrate', { state, baseRevision: 'old' }, 409);
  const copy = await call(other, 'migrate', { state, baseRevision: seed.revision });
  await call(other, 'migrate', { state, baseRevision: copy.revision }, 409);
  assert.deepEqual((await call(other, 'state')).state.transactions, state.transactions);
  const audit = await call(other, 'activity');
  assert.deepEqual(audit.events.map(e => [e.action, e.actor.name]), [['import', 'Outra']]);
  const snapshots = fs.readdirSync(vaultsDir, { recursive: true })
    .filter(file => file.endsWith('before-import-' + seed.revision + '.json'));
  assert.equal(snapshots.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(vaultsDir, snapshots[0]))).accounts, []);
  const first = await call(shared(a), 'state', { state });
  assert.equal((await call(shared(b), 'state', { state })).unchanged, true);
  assert.equal((await call(a, 'state')).exists, false);
  assert.equal((await call(b, 'state')).exists, false);
  assert.equal((await call(shared(b), 'state')).state.activityLog, undefined);
  await call(shared(other), 'activity', null, 401);
  state.transactions[0].note = 'Padaria';
  await call(shared(b), 'state', { state, force: true }, 409);
  const second = await call(shared(b), 'state', { state, baseRevision: first.revision });
  state.transactions = [];
  state.accounts[0].balances.PYG = 1000;
  await call(shared(b), 'state', { state, baseRevision: second.revision });
  const { events } = await call(shared(a), 'activity');
  assert.deepEqual(events.map(e => [e.actor.name, e.action]), [['Ana','create'], ['Bruno','edit'], ['Bruno','delete']]);
  assert.equal(events[1].before.note, 'Mercado');
  assert.equal(events[2].before.note, 'Padaria');
  assert.ok(events.every(event => Number.isFinite(Date.parse(event.at))));
  assert.equal((await pair(a, 'leave', group.id)).status, 200);
  await call(shared(b), 'activity', null, 401);
  await call(shared(a), 'state', null, 401);
});
