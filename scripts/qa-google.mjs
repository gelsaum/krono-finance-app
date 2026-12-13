import { createHash } from 'node:crypto';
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
  let imports = 0;
  const states = new Map();
  const events = [];
  const actor = { id: 'first', name: 'Ana' };
  const partner = { id: 'partner', name: 'Bruno' };
  await page.route('**/*', async route => {
    const req = route.request();
    if (!req.url().startsWith(url)) return route.abort();
    const path = new URL(req.url()).pathname;
    if (!path.startsWith('/api/krono/')) return route.continue();
    const json = data => route.fulfill({ json: data });
    if (path.endsWith('/google/session')) return json({ enabled: true, binding, expires: Date.now() + 60000 });
    const authenticated = binding && req.headers()['x-krono-session'] === binding;
    if (path.endsWith('/google/family')) return json({ actor: binding === 'first' ? actor : partner, family: binding === 'first' ? { id: 'pair', partner: 'Bruno' } : null });
    if (path.endsWith('/activity')) return json({ revision: '1', events: req.headers()['x-krono-family'] === 'pair' ? events : [] });
    if (path.endsWith('/health')) return json({ ok: true, mode: 'multi', authenticated: Boolean(authenticated) });
    if (!authenticated) return route.fulfill({ status: 401 });
    if (path.endsWith('/google/logout')) {
      binding = null;
      return json({ ok: true });
    }
    if (path.endsWith('/migrate')) {
      imports++;
      states.set(binding, req.postDataJSON().state);
      return json({ revision: '2' });
    }
    if (!path.endsWith('/state')) return route.abort();
    const vault = req.headers()['x-krono-family'] || binding;
    if (req.method() === 'PUT') {
      states.set(vault, req.postDataJSON().state);
      return json({ revision: '1' });
    }
    return json({ exists: states.has(vault), state: states.get(vault), revision: '1' });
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
  const original = structuredClone(states.get('first'));
  const backup = structuredClone(original);
  backup.accounts.push({ id: 'first-only', name: 'Teste', type: 'CASH', default_currency: 'PYG', balances: { PYG: 12345 } });
  const chooseBackup = () => page.setInputFiles('#import-json-input', {
    name: 'local.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup))
  });
  await chooseBackup();
  const preview = page.locator('.migration-preview');
  await preview.waitFor({ timeout: 3000 });
  assert.match(await preview.textContent(), /PYG 12.345/);
  await preview.getByText('Cancelar').click();
  assert.equal(imports, 0);
  assert.deepEqual(states.get('first'), original);
  backup.settings.authEnabled = true;
  backup.settings.pinHash = createHash('sha256').update('1234').digest('hex');
  await chooseBackup();
  await preview.locator('input').fill('0000');
  await preview.getByText('Verificar PIN').click();
  await preview.getByText('PIN incorreto.').waitFor({ timeout: 3000 });
  assert.equal(imports, 0);
  await preview.locator('input').fill('1234');
  await preview.getByText('Verificar PIN').click();
  await Promise.all([page.waitForEvent('load'), preview.getByText('Confirmar cópia').click()]);
  assert.equal(imports, 1);
  assert.equal(states.get('first').settings.pinHash, undefined);
  backup.settings.authEnabled = false;
  await page.waitForFunction(() => window.app?.localSync?.knownSyncedTxIds && window.app.localSync.status === 'synced');
  await page.locator('[data-tab="dashboard"]').first().click({ timeout: 3000 });
  assert.match(await page.locator('#safe-spend-amount-val').textContent(), /12.345/);
  await chooseBackup();
  await preview.waitFor({ timeout: 3000 });
  assert.equal(await preview.getByText('Confirmar cópia').isDisabled(), true);
  await preview.getByText('Cancelar').click();
  assert.equal(imports, 1);
  const shared = structuredClone(states.get('first'));
  const at = new Date().toISOString();
  shared.transactions.push({ id: 't1', tx_date: at, note: 'Feira', tx_type: 'EXPENSE',
    account_from_id: 'first-only', amount_from: 100, asset_from: 'PYG' });
  states.set('pair', shared);
  const after = { type: 'EXPENSE', note: 'Feira', asset: 'PYG', amount: 100 };
  events.push({ id: 't1', action: 'create', at, actor, after },
    { id: 't1', action: 'edit', at, actor: partner, before: after, after: { ...after, amount: 150 } });
  await page.evaluate(() => document.querySelector('#family-switch').click());
  await page.waitForURL('**/?cloud=1&family=pair');
  await page.waitForFunction(() => document.querySelector('#activity-list article'));
  await page.locator('[data-tab="timeline"]').first().click({ timeout: 3000 });
  assert.match(await page.locator('.tx-creator').first().textContent({ timeout: 3000 }), /Ana.*você/);
  await page.locator('#activity summary').click({ timeout: 3000 });
  await page.selectOption('#activity-person', 'partner', { timeout: 3000 });
  assert.equal(await page.locator('#activity-list article').count(), 1);
  assert.match(await page.locator('#activity-list').textContent(), /Bruno · Editou/);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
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
