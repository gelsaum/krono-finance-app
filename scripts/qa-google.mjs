import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { preview } from 'vite';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const url = server.resolvedUrls.local[0];
  let binding = 'first';
  const states = new Map();
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (!path.startsWith('/api/krono/')) return route.continue();
    const json = data => route.fulfill({ json: data });
    if (path.endsWith('/google/session')) return json({ enabled: true, binding, expires: Date.now() + 60000 });
    const authenticated = binding && req.headers()['x-krono-session'] === binding;
    if (path.endsWith('/health')) return json({ ok: true, mode: 'multi', authenticated: Boolean(authenticated) });
    if (!authenticated) return route.fulfill({ status: 401 });
    if (path.endsWith('/google/logout')) {
      binding = null;
      return json({ ok: true });
    }
    if (!path.endsWith('/state')) return route.abort();
    if (req.method() === 'PUT') {
      states.set(binding, req.postDataJSON().state);
      return json({ revision: '1' });
    }
    return json({ exists: states.has(binding), state: states.get(binding), revision: '1' });
  });
  await page.goto(url);
  await page.waitForFunction(() => window.app && !document.querySelector('#google-account').hidden);
  await page.evaluate(() => localStorage.setItem('krono_local_backups', '["offline-marker"]'));
  const open = async () => {
    await page.goto(url + '?cloud=1');
    await page.waitForFunction(() => window.app?.localSync?.status === 'synced' && !document.querySelector('dialog[open]'), null, { timeout: 5000 });
    assert.equal(await page.evaluate(() => localStorage.getItem('krono_local_backups')), '["offline-marker"]');
  };
  await open();
  assert.ok(states.has('first'));
  states.get('first').accounts.push({ id: 'first-only', name: 'Teste', type: 'CASH', default_currency: 'PYG', balances: { PYG: 12345 } });
  await page.reload();
  await page.waitForFunction(() => window.app?.localSync?.knownSyncedTxIds && window.app.localSync.status === 'synced');
  await page.locator('[data-tab="dashboard"]').first().click({ timeout: 3000 });
  assert.match(await page.locator('#safe-spend-amount-val').textContent(), /12.345/);
  await page.evaluate(() => document.querySelector('#google-end').click());
  await page.waitForURL(url);
  assert.equal(binding, null);
  binding = 'second';
  await open();
  assert.ok(states.has('second'));
  assert.ok(!JSON.stringify(states.get('second')).includes('first-only'));
  assert.deepEqual(errors, []);
  console.log('OK • local, cloud, reload, logout, second account');
} finally {
  await browser.close();
  await server.close();
}
