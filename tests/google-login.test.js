import test from 'node:test';
import assert from 'node:assert/strict';
import { createGoogleLogin } from '../mcp/googleLogin.js';
import { createVaultResolver } from '../mcp/vaultManager.js';

const origin = 'https://app.example.org';
const env = { KRONO_PUBLIC_ORIGIN: origin, KRONO_GOOGLE_CLIENT_ID: 'test-client',
  KRONO_GOOGLE_CLIENT_SECRET: 'fake', KRONO_GOOGLE_VAULT_SECRET: 'v'.repeat(48) };

function fixture(mode = 'multi') {
  let now = Date.now();
  let auth;
  const provider = {
    generateAuthUrl(opts) { auth = opts; return 'https://accounts.google.com/'; },
    async getToken(code) { return { tokens: { id_token: code } }; },
    async verifyIdToken({ idToken, audience }) {
      assert.equal(audience, env.KRONO_GOOGLE_CLIENT_ID);
      if (idToken === 'invalid') throw Error('rejected');
      return { getPayload: () => ({ sub: idToken, nonce: idToken === 'badnonce' ? '' : auth.nonce }) };
    }
  };
  const handle = createGoogleLogin({ mode, env, provider, clock: () => now });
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
  return { request, login, expire: () => { now += 9 * 3600000; } };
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
