import { households } from './households.js';
import { createHmac, randomBytes } from 'node:crypto';
import { OAuth2Client } from 'google-auth-library';

const root = '/api/krono/google';
const sessionCookie = '__Host-krono-session';
const flowCookie = '__Host-krono-flow';
const random = () => randomBytes(32).toString('base64url');
const lifetime = 8 * 3600;
const syncPaths = new Set(['/api/krono/health', '/api/krono/state', '/api/krono/backups', '/api/krono/activity', '/api/krono/migrate']);
const cookie = (name, value, seconds) =>
  name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + seconds;
function readCookie(req, name) {
  return req.headers.cookie?.split(/; */).find(v => v.startsWith(name + '='))?.slice(name.length + 1);
}

export function createGoogleLogin({ mode, env = process.env, provider, vaultsDir, clock = Date.now }) {
  const { KRONO_GOOGLE_CLIENT_ID: clientId, KRONO_GOOGLE_CLIENT_SECRET: clientSecret,
    KRONO_PUBLIC_ORIGIN: origin, KRONO_GOOGLE_VAULT_SECRET: secret } = env;
  const enabled = Boolean(mode === 'multi' && clientId && clientSecret && secret?.length >= 32
    && origin?.startsWith('https://') && new URL(origin).origin === origin);
  const redirectUri = origin + root + '/callback';
  const google = provider || new OAuth2Client({ clientId, clientSecret, redirectUri });
  const groups = enabled && vaultsDir ? households(vaultsDir, clock) : null;
  const flows = new Map();
  const sessions = new Map();

  // Only an explicit tab binding plus the HttpOnly cookie selects a Google vault.
  return async function handle(req, res) {
    const url = new URL(req.url, 'https://localhost');
    const path = url.pathname;
    const binding = req.headers['x-krono-session'];
    if (!path.startsWith(root + '/') && binding === undefined) return false;
    res.setHeader('Cache-Control', 'no-store');
    const reply = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
      return true;
    };
    const redirect = location => {
      res.writeHead(303, { Location: location });
      res.end();
      return true;
    };
    if (!enabled) return reply(path === root + '/session' ? 200 : 401, { enabled: false });
    const now = clock();
    for (const map of [flows, sessions]) {
      for (const [key, value] of map) if (value.expires <= now) map.delete(key);
    }
    const sid = readCookie(req, sessionCookie);
    const session = sessions.get(sid);
    if (path === root + '/session' && req.method === 'GET') {
      return reply(200, { enabled, binding: session?.binding, expires: session?.expires });
    }
    if (path === root + '/start' && req.method === 'POST' && req.headers.origin === origin) {
      if (flows.size >= 1000) return reply(429, {});
      const state = random();
      const nonce = random();
      const flow = random();
      flows.set(flow, { state, nonce, expires: now + 300000 });
      res.setHeader('Set-Cookie', cookie(flowCookie, flow, 300));
      return redirect(google.generateAuthUrl({ scope: ['openid', 'profile'], state, nonce, prompt: 'select_account' }));
    }
    if (path === root + '/callback' && req.method === 'GET') {
      const flow = readCookie(req, flowCookie);
      const pending = flows.get(flow);
      if (!pending || pending.state !== url.searchParams.get('state')) return reply(400, { error: 'Login expirado' });
      flows.delete(flow);
      const code = url.searchParams.get('code');
      if (!code) return redirect('/?login=cancelled');
      try {
        const { tokens } = await google.getToken(code);
        const ticket = await google.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
        const claims = ticket.getPayload();
        if (!claims?.sub || claims.nonce !== pending.nonce) return redirect('/?login=failed');
        const key = createHmac('sha256', secret).update('google:' + claims.sub).digest('base64url');
        const actor = {
          id: createHmac('sha256', secret).update('actor:' + claims.sub).digest('hex').slice(0, 24),
          name: claims.name?.trim().slice(0, 80) || 'Conta Google'
        };
        const next = random();
        sessions.delete(sid);
        sessions.set(next, { key, actor, binding: random(), expires: clock() + lifetime * 1000 });
        res.setHeader('Set-Cookie', [cookie(sessionCookie, next, lifetime), cookie(flowCookie, '', 0)]);
        return redirect('/?cloud=1');
      } catch {
        return redirect('/?login=failed');
      }
    }
    if (!session || session.binding !== binding) return reply(401, {});
    if (req.method !== 'GET' && req.headers.origin !== origin) return reply(403, {});
    if (path === root + '/logout' && req.method === 'POST') {
      sessions.delete(sid);
      res.setHeader('Set-Cookie', cookie(sessionCookie, '', 0));
      return reply(200, { ok: true });
    }
    if (groups && path === root + '/family') {
      if (req.method === 'GET') return reply(200, { actor: session.actor, family: groups.current(session.actor) || null });
      if (req.method !== 'POST') return reply(405, {});
      const result = await groups.change(req.headers['x-family-action'], session.actor, req.headers['x-family-code']);
      return result ? reply(200, result) : reply(409, {});
    }
    if (!syncPaths.has(path) || req.headers.authorization || req.headers['x-krono-vault']
      || req.headers['x-krono-token']) return reply(403, {});
    const familyId = req.headers['x-krono-family'];
    if (familyId !== undefined) {
      if (path === '/api/krono/migrate') return reply(403, {});
      if (!familyId || groups?.current(session.actor)?.id !== familyId) return reply(401, {});
      req.headers['x-krono-vault'] = createHmac('sha256', secret).update('family:' + familyId).digest('base64url');
    } else req.headers['x-krono-vault'] = session.key;
    req.kronoActor = session.actor;
    return false;
  };
}
