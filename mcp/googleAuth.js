import { createSpaces } from './spaces.js';
/* ==========================================================================
   GOOGLE OAUTH 2.0 LOGIN (GMAIL) & VAULT SESSION BINDING
   Zero external dependencies — uses Node crypto + native fetch
   ========================================================================== */

import { familyHandler } from './family.js';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { resolveDataFilePath } from './storage.js';
import { isValidVaultKey } from './vaultManager.js';

const SESSION_COOKIE = 'krono_session';
const OAUTH_STATE_COOKIE = 'krono_oauth_state';
const LINK_VAULT_COOKIE = 'krono_link_vault';
const SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60; // 30 days
const STATE_MAX_AGE_SEC = 10 * 60; // 10 minutes

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders
  });
  res.end(JSON.stringify(payload));
}

function redirect(res, location, cookies = []) {
  const headers = {
    Location: location,
    'Cache-Control': 'no-store'
  };
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(302, headers);
  res.end();
}

function parseCookies(req) {
  const header = String(req?.headers?.cookie || '');
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function isHttpsRequest(req) {
  const xfProto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  if (xfProto) return xfProto === 'https';
  return Boolean(req?.socket?.encrypted);
}

function buildCookie(name, value, { maxAge = SESSION_MAX_AGE_SEC, httpOnly = true, secure = false } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'SameSite=Lax',
    `Max-Age=${maxAge}`
  ];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function getBaseUrl(req) {
  const configured = process.env.KRONO_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/+$/, '');
  const proto = isHttpsRequest(req) ? 'https' : 'http';
  const host = req?.headers?.['x-forwarded-host'] || req?.headers?.host || 'localhost:3000';
  return `${proto}://${String(host).split(',')[0].trim()}`;
}

function constantTimeStrEquals(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function createGoogleAuthMiddleware({ vaultsDir, resolver, fetchImpl = globalThis.fetch } = {}) {
  const baseVaultsDir = vaultsDir ? resolveDataFilePath(vaultsDir) : resolveDataFilePath('~/.krono/vaults');
  const usersFile = path.join(baseVaultsDir, '_google_users.json');
  const secretFile = path.join(baseVaultsDir, '_session.secret');

  let cachedSecret = null;
  function getSessionSecret() {
    if (process.env.KRONO_SESSION_SECRET?.trim()) return process.env.KRONO_SESSION_SECRET.trim();
    if (cachedSecret) return cachedSecret;
    try {
      fs.mkdirSync(baseVaultsDir, { recursive: true });
      if (fs.existsSync(secretFile)) {
        const read = fs.readFileSync(secretFile, 'utf8').trim();
        if (read.length >= 32) {
          cachedSecret = read;
          return cachedSecret;
        }
      }
      cachedSecret = randomBytes(32).toString('hex');
      fs.writeFileSync(secretFile, cachedSecret, { mode: 0o600 });
      return cachedSecret;
    } catch {
      cachedSecret = randomBytes(32).toString('hex');
      return cachedSecret;
    }
  }

  function signToken(payloadObj) {
    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sig = createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
    return `${payloadB64}.${sig}`;
  }

  function verifyToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) return null;
    const [payloadB64, sig] = token.split('.');
    if (!payloadB64 || !sig) return null;
    const expected = createHmac('sha256', getSessionSecret()).update(payloadB64).digest('base64url');
    if (!constantTimeStrEquals(sig, expected)) return null;
    try {
      const data = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
      if (!data || !data.exp || Date.now() > data.exp) return null;
      if ((data.epoch||0)!==(readUsersMap()[data.sub]?.sessionEpoch||0)) return null;
      return data;
    } catch {
      return null;
    }
  }

  function readUsersMap() {
    try {
      if (!fs.existsSync(usersFile)) return {};
      const parsed = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeUsersMapAtomic(map) {
    fs.mkdirSync(baseVaultsDir, { recursive: true });
    const tmp = `${usersFile}.${randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(map, null, 2), 'utf8');
    fs.renameSync(tmp, usersFile);
  }

  function getClientConfig() {
    const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || '';
    const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
    return {
      clientId,
      clientSecret,
      enabled: Boolean(clientId && clientSecret)
    };
  }

  const spaces = createSpaces({dir:baseVaultsDir,resolver,readUsers:readUsersMap,sendJson});
  const family = familyHandler({dir:baseVaultsDir, resolver, readUsers:readUsersMap, sendJson});
  return async function googleAuthMiddleware(req, res, next) {
    const rawUrl = req.url || '/';
    const url = new URL(rawUrl, 'http://localhost');
    const pathname = url.pathname;

    if (pathname === '/api/auth/integrations' || pathname === '/api/auth/spaces' || (req.headers['x-krono-space'] && pathname.startsWith('/api/krono/'))) {
      return spaces(req,res,verifyToken(parseCookies(req)[SESSION_COOKIE]),next);
    }
    if (pathname==='/api/krono/state' && req.method==='PUT') {
      const session=verifyToken(parseCookies(req)[SESSION_COOKIE]);
      const me=session?.sub && readUsersMap()[session.sub];
      if(me && me.vaultKey && me.vaultKey===req.headers['x-krono-vault']) req.kronoActor=me.name||me.email;
    }
    if (!pathname.startsWith('/api/auth/')) {
      return typeof next === 'function' ? await next() : undefined;
    }

    if (pathname === '/api/auth/family') {
      return family(req,res,verifyToken(parseCookies(req)[SESSION_COOKIE]));
    }
    const cfg = getClientConfig();
    const secure = isHttpsRequest(req);

    if (pathname === '/api/auth/me' && req.method === 'GET') {
      const cookies = parseCookies(req);
      const session = verifyToken(cookies[SESSION_COOKIE]);
      if (!session?.sub) {
        sendJson(res, 200, { googleEnabled: cfg.enabled, authenticated: false, user: null, vaultKey: null });
        return;
      }
      const users = readUsersMap();
      const userRecord = users[session.sub];
      if (!userRecord) {
        sendJson(res, 200, { googleEnabled: cfg.enabled, authenticated: false, user: null, vaultKey: null });
        return;
      }
      sendJson(res, 200, {
        googleEnabled: cfg.enabled,
        authenticated: true,
        user: {
          sub: userRecord.sub,
          email: userRecord.email,
          name: userRecord.name,
          picture: userRecord.picture || null
        },
        vaultKey: userRecord.vaultKey
      });
      return;
    }

    if (pathname === '/api/auth/google' && req.method === 'GET') {
      if (!cfg.enabled) {
        redirect(res, '/?auth=google_unconfigured');
        return;
      }
      const state = randomBytes(24).toString('hex');
      const callbackUrl = `${getBaseUrl(req)}/api/auth/google/callback`;
      const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
      authUrl.searchParams.set('client_id', cfg.clientId);
      authUrl.searchParams.set('redirect_uri', callbackUrl);
      authUrl.searchParams.set('response_type', 'code');
      authUrl.searchParams.set('scope', 'openid email profile');
      authUrl.searchParams.set('prompt', 'select_account');
      authUrl.searchParams.set('state', state);

      redirect(res, authUrl.toString(), [
        buildCookie(OAUTH_STATE_COOKIE, state, { maxAge: STATE_MAX_AGE_SEC, httpOnly: true, secure })
      ]);
      return;
    }

    if (pathname === '/api/auth/google/callback' && req.method === 'GET') {
      if (!cfg.enabled) {
        redirect(res, '/?auth=google_unconfigured');
        return;
      }
      const cookies = parseCookies(req);
      const stateParam = url.searchParams.get('state') || '';
      const code = url.searchParams.get('code') || '';
      const clearOAuthCookies = [
        buildCookie(OAUTH_STATE_COOKIE, '', { maxAge: 0, httpOnly: true, secure }),
        buildCookie(LINK_VAULT_COOKIE, '', { maxAge: 0, httpOnly: false, secure })
      ];

      if (!code || !constantTimeStrEquals(stateParam, cookies[OAUTH_STATE_COOKIE] || '')) {
        redirect(res, '/?auth=google_error', clearOAuthCookies);
        return;
      }

      try {
        const callbackUrl = `${getBaseUrl(req)}/api/auth/google/callback`;
        const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            code,
            client_id: cfg.clientId,
            client_secret: cfg.clientSecret,
            redirect_uri: callbackUrl,
            grant_type: 'authorization_code'
          }).toString()
        });
        if (!tokenRes.ok) throw new Error(`Token exchange failed: ${tokenRes.status}`);
        const tokenData = await tokenRes.json();
        if (!tokenData?.access_token) throw new Error('Missing access_token');

        const userRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` }
        });
        if (!userRes.ok) throw new Error(`Userinfo failed: ${userRes.status}`);
        const profile = await userRes.json();
        if (!profile?.sub || !profile?.email) throw new Error('Invalid Google profile');

        const users = readUsersMap();
        const existing = users[profile.sub];
        const linkVault = cookies[LINK_VAULT_COOKIE];
        const vaultKey = existing?.vaultKey
          || (isValidVaultKey(linkVault) ? linkVault.trim() : `krono_${randomBytes(16).toString('hex')}`);

        const now = new Date().toISOString();
        users[profile.sub] = {
          sub: profile.sub,
          email: profile.email,
          name: profile.name || profile.email.split('@')[0],
          picture: profile.picture || null,
          vaultKey,
          sessionEpoch:existing?.sessionEpoch||0,
          createdAt: existing?.createdAt || now,
          updatedAt: now
        };
        writeUsersMapAtomic(users);

        const sessionToken = signToken({
          sub: profile.sub,
          verifiedEmail: profile.email_verified === true ? profile.email.trim().toLowerCase() : null,
          epoch:users[profile.sub].sessionEpoch,
          exp: Date.now() + SESSION_MAX_AGE_SEC * 1000
        });
        redirect(res, '/?auth=google_ok', [
          ...clearOAuthCookies,
          buildCookie(SESSION_COOKIE, sessionToken, { maxAge: SESSION_MAX_AGE_SEC, httpOnly: true, secure })
        ]);
      } catch (err) {
        console.error('[krono-google-auth] Erro no callback OAuth:', err);
        redirect(res, '/?auth=google_error', clearOAuthCookies);
      }
      return;
    }

    if(pathname==='/api/auth/revoke-others' && req.method==='POST'){
      const session=verifyToken(parseCookies(req)[SESSION_COOKIE]);
      const users=readUsersMap();
      if(!session?.sub||!users[session.sub]||req.headers['x-krono-session']!=='1'||
        (req.headers['sec-fetch-site']&&req.headers['sec-fetch-site']!=='same-origin')){
        return sendJson(res,403,{error:'Entre novamente com o Google.'});
      }
      const epoch=randomBytes(16).toString('hex');
      users[session.sub].sessionEpoch=epoch;
      writeUsersMapAtomic(users);
      return sendJson(res,200,{ok:true},{
        'Set-Cookie':buildCookie(SESSION_COOKIE,signToken({...session,epoch}),{secure})
      });
    }

    if (pathname === '/api/auth/logout' && req.method === 'POST') {
      sendJson(res, 200, { ok: true }, {
        'Set-Cookie': buildCookie(SESSION_COOKIE, '', { maxAge: 0, httpOnly: true, secure })
      });
      return;
    }

    sendJson(res, 404, { error: 'Not found' });
  };
}
