import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHttpMcpMiddleware } from '../mcp/httpMcp.js';
import { createIngestMiddleware } from '../mcp/ingestServer.js';
import { createSyncMiddleware } from '../mcp/syncServer.js';
import { createVaultResolver } from '../mcp/vaultManager.js';

function startMultiServer(options) {
  const vaultResolver = createVaultResolver({ mode: 'multi', ...options });
  const httpMcpMiddleware = createHttpMcpMiddleware({ mode: 'multi', vaultResolver });
  const syncMiddleware = createSyncMiddleware({ mode: 'multi', vaultResolver });
  const ingestMiddleware = createIngestMiddleware({ mode: 'multi', vaultResolver });

  const server = http.createServer(async (req, res) => {
    try {
      await httpMcpMiddleware(req, res, async () => {
        await ingestMiddleware(req, res, async () => {
          await syncMiddleware(req, res, async () => {
            res.writeHead(404);
            res.end('Not found');
          });
        });
      });
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500);
        res.end(err.message);
      }
    }
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        vaultResolver,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

function validState(accountName, balance) {
  return {
    version: '1.7',
    exportedAt: new Date().toISOString(),
    accounts: [
      {
        id: 'acc-main',
        name: accountName,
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

test('new REST writes persist financial records and stay within the selected vault', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-ledger-rest-'));
  const srv = await startMultiServer({ dataFile: path.join(dir, 'owner.json'), vaultsDir: path.join(dir, 'vaults') });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const firstKey = 'test_vault_owner_123';
  const secondKey = 'test_vault_other_456';
  const request = (endpoint, { method = 'GET', body, key = firstKey } = {}) => fetch(`${srv.baseUrl}/api/krono/${endpoint}`, {
    method,
    headers: { ...(key ? { 'X-Krono-Vault': key } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  assert.equal((await request('state', { method: 'PUT', body: { state: validState('Test', 1000) } })).status, 200);
  for (const endpoint of ['payables', 'receivables', 'subscriptions', 'notifications']) {
    assert.equal((await request(endpoint, { key: null })).status, 401);
  }
  const payable = (await (await request('payables', { method: 'POST', body: { title: 'Bill', total_amount: 100 } })).json()).payable;
  const receivable = (await (await request('receivables', { method: 'POST', body: { title: 'Refund', total_amount: 50 } })).json()).receivable;
  const subscription = (await (await request('subscriptions', { method: 'POST', body: {
    name: 'Plan', amount: 25, account_id: 'acc-main', next_due_date: '2026-12-10'
  } })).json()).subscription;
  assert.equal((await request('payables/pay', { method: 'POST', body: { payable_id: payable.id, account_id: 'acc-main' } })).status, 200);
  assert.equal((await request('receivables/receive', { method: 'POST', body: { receivable_id: receivable.id, account_id: 'acc-main' } })).status, 200);
  const charge = { method: 'POST', body: { subscription_id: subscription.id, expected_due_date: subscription.next_due_date } };
  assert.equal((await request('subscriptions/confirm', charge)).status, 200);
  assert.equal((await request('subscriptions/confirm', charge)).status, 400);
  assert.equal((await request('notifications/test', { method: 'POST', body: {} })).status, 201);

  const { state } = await (await request('state')).json();
  assert.equal(state.accounts[0].balances.PYG, 925);
  assert.equal(state.transactions.length, 3);
  assert.equal(state.payables[0].status, 'paid');
  assert.equal(state.receivables[0].status, 'received');
  assert.equal(state.subscriptions[0].occurrences.length, 1);
  assert.equal((await (await request('payables', { key: secondKey })).json()).payables.length, 0);
  assert.equal((await (await request('notifications', { key: secondKey })).json()).unread_count, 0);
  assert.equal((await (await request('notifications')).json()).unread_count, 1);
});

test('multi-user mode enforces auth, isolates user vaults/backups and maps ownerKey', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-multi-test-'));
  const dataFile = path.join(dir, 'owner-krono-data.json');
  const vaultsDir = path.join(dir, 'vaults');
  const ownerKey = 'krono_owner_secret_key_2026';
  const srv = await startMultiServer({ dataFile, vaultsDir, ownerKey });

  try {
    // 1. Anonymous health check never leaks dataFile or other users' existence
    const anonHealthRes = await fetch(`${srv.baseUrl}/api/krono/health`);
    assert.equal(anonHealthRes.status, 200);
    const anonHealth = await anonHealthRes.json();
    assert.equal(anonHealth.ok, true);
    assert.equal(anonHealth.mode, 'multi');
    assert.equal(anonHealth.authenticated, false);
    assert.equal('dataFile' in anonHealth, false);

    // 2. Anonymous requests to protected routes return 401
    for (const [method, endpoint] of [
      ['GET', '/api/krono/state'],
      ['PUT', '/api/krono/state'],
      ['GET', '/api/krono/backups'],
      ['POST', '/api/krono/backups'],
      ['POST', '/api/krono/ingest']
    ]) {
      const res = await fetch(`${srv.baseUrl}${endpoint}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method === 'GET' ? undefined : JSON.stringify({})
      });
      assert.equal(res.status, 401, `${method} ${endpoint} should reject anonymous requests`);
    }

    // 3. Invalid or path-traversal keys are rejected
    for (const badKey of ['short', '../escape_secret_key', 'bad key with spaces!!']) {
      const res = await fetch(`${srv.baseUrl}/api/krono/state`, {
        headers: { 'X-Krono-Vault': badKey }
      });
      assert.equal(res.status, 401);
    }

    // 4. User A and User B have completely isolated states & backups
    const keyA = 'krono_user_alpha_111122223333';
    const keyB = 'krono_user_bravo_444455556666';

    const putARes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Krono-Vault': keyA },
      body: JSON.stringify({ state: validState('Conta Alpha', 150000), baseRevision: null })
    });
    assert.equal(putARes.status, 200);

    // User B initially sees no state yet
    const getBInitRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      headers: { 'X-Krono-Vault': keyB }
    });
    assert.equal(getBInitRes.status, 200);
    const getBInit = await getBInitRes.json();
    assert.equal(getBInit.exists, false);

    // User B saves its own state and a daily backup
    const putBRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Krono-Vault': keyB },
      body: JSON.stringify({ state: validState('Conta Bravo', 980000), baseRevision: null })
    });
    assert.equal(putBRes.status, 200);

    const bkpBRes = await fetch(`${srv.baseUrl}/api/krono/backups`, {
      method: 'POST',
      headers: { 'X-Krono-Vault': keyB }
    });
    assert.equal(bkpBRes.status, 200);

    // Verify User A reads Conta Alpha and its automatic daily backup stays isolated from User B
    const getARes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      headers: { 'X-Krono-Vault': keyA }
    });
    const getA = await getARes.json();
    assert.equal(getA.exists, true);
    assert.equal(getA.state.accounts[0].name, 'Conta Alpha');
    assert.equal(getA.state.accounts[0].balances.PYG, 150000);

    const keyC = 'krono_user_charlie_777788889999';
    const bkpListCRes = await fetch(`${srv.baseUrl}/api/krono/backups`, {
      headers: { 'X-Krono-Vault': keyC }
    });
    const bkpListC = await bkpListCRes.json();
    assert.equal(bkpListC.backups.length, 0);

    const bkpListARes = await fetch(`${srv.baseUrl}/api/krono/backups`, {
      headers: { 'X-Krono-Vault': keyA }
    });
    const bkpListA = await bkpListARes.json();
    assert.equal(bkpListA.backups.length, 1);
    const vaultFileA = srv.vaultResolver.resolveFileForRequest({ headers: { 'x-krono-vault': keyA } }).filePath;
    const backupTextA = fs.readFileSync(path.join(path.dirname(vaultFileA), 'backups', bkpListA.backups[0].fileName), 'utf8');
    assert.equal(backupTextA.includes('Conta Alpha'), true);
    assert.equal(backupTextA.includes('Conta Bravo'), false);

    // Verify User B reads Conta Bravo and has 1 backup, plus isolated ingest works
    const getBRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      headers: { 'X-Krono-Vault': keyB }
    });
    const getB = await getBRes.json();
    assert.equal(getB.state.accounts[0].name, 'Conta Bravo');
    assert.equal(getB.state.accounts[0].balances.PYG, 980000);

    const ingestBRes = await fetch(`${srv.baseUrl}/api/krono/ingest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${keyB}` },
      body: JSON.stringify({
        app: 'Google Wallet',
        title: 'Pagaste Gs. 25.000',
        text: 'Compra en Cafe Bravo con Google Pay'
      })
    });
    assert.equal(ingestBRes.status, 200);

    // Confirm Alpha did not receive Bravo's ingested transaction
    const getAAfterIngest = await (await fetch(`${srv.baseUrl}/api/krono/state`, {
      headers: { 'X-Krono-Vault': keyA }
    })).json();
    assert.equal(getAAfterIngest.state.transactions.length, 0);

    // 5. ownerKey maps directly to primary dataFile
    const putOwnerRes = await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Krono-Vault': ownerKey },
      body: JSON.stringify({ state: validState('Conta Owner', 5000000), baseRevision: null })
    });
    assert.equal(putOwnerRes.status, 200);
    assert.equal(fs.existsSync(dataFile), true);
    const ownerDisk = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
    assert.equal(ownerDisk.accounts[0].name, 'Conta Owner');

    // 6. Secret MCP path URLs (/mcp/<key>) for Claude Mobile / Web Custom Connectors
    const mcpAnon = await fetch(`${srv.baseUrl}/mcp`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    assert.equal(mcpAnon.status, 401);

    const mcpBad = await fetch(`${srv.baseUrl}/mcp/bad`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    });
    assert.equal(mcpBad.status, 401);

    const callRpc = async (url, method, params = {}) => {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      assert.equal(res.status, 200);
      return await res.text();
    };

    const mcpAlphaText = await callRpc(`${srv.baseUrl}/mcp/${keyA}`, 'tools/call', {
      name: 'krono_list_accounts',
      arguments: {}
    });
    assert.equal(mcpAlphaText.includes('Conta Alpha'), true);
    assert.equal(mcpAlphaText.includes('Conta Bravo'), false);

    const mcpBravoText = await callRpc(`${srv.baseUrl}/mcp/${keyB}`, 'tools/call', {
      name: 'krono_list_accounts',
      arguments: {}
    });
    assert.equal(mcpBravoText.includes('Conta Bravo'), true);
    assert.equal(mcpBravoText.includes('Conta Alpha'), false);

    // 7. Malformed percent-encoding returns 400 without crashing server
    const badPctRes = await fetch(`${srv.baseUrl}/mcp/%ZZ`, { method: 'POST' });
    assert.equal(badPctRes.status, 400);

    // 8. Concurrent Promise.all reads & sequential empty-vault pin/profile zero-bleed
    const stateWithSecrets = validState('Conta Alpha Secreta', 300000);
    stateWithSecrets.settings.authEnabled = true;
    stateWithSecrets.settings.pinHash = 'a'.repeat(64);
    stateWithSecrets.settings.bankProfiles = [{ id: 'custom-alpha', name: 'Perfil Alpha', statementKind: 'BANK_ACCOUNT', defaultCurrency: 'PYG' }];
    await fetch(`${srv.baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Krono-Vault': keyA },
      body: JSON.stringify({ state: stateWithSecrets, force: true })
    });

    const concurrent = await Promise.all([
      callRpc(`${srv.baseUrl}/mcp/${keyA}`, 'tools/call', { name: 'krono_list_accounts', arguments: {} }),
      callRpc(`${srv.baseUrl}/mcp/${keyB}`, 'tools/call', { name: 'krono_list_accounts', arguments: {} }),
      callRpc(`${srv.baseUrl}/mcp/${keyA}`, 'tools/call', { name: 'krono_get_summary', arguments: {} }),
      callRpc(`${srv.baseUrl}/mcp/krono_brand_new_vault_99990000`, 'tools/call', { name: 'krono_list_accounts', arguments: {} })
    ]);
    assert.equal(concurrent[0].includes('Conta Alpha Secreta'), true);
    assert.equal(concurrent[0].includes('Conta Bravo'), false);
    assert.equal(concurrent[1].includes('Conta Bravo'), true);
    assert.equal(concurrent[1].includes('Conta Alpha Secreta'), false);
    // Brand-new vault sees only clean starter account and never inherits Alpha's bankProfiles/pinHash
    const newVaultDataLine = concurrent[3].split(/\r?\n/).find(line => line.startsWith('data: '));
    const newVaultRpc = JSON.parse(newVaultDataLine ? newVaultDataLine.slice(6) : concurrent[3]);
    const newVaultList = newVaultRpc.result?.content?.[0]?.text || concurrent[3];
    assert.equal(newVaultList.includes('Conta Alpha'), false);
    assert.equal(newVaultList.includes('Conta Bravo'), false);
    assert.equal(newVaultList.includes('Carteira Principal'), true);
    const rtNew = await srv.vaultResolver.getRuntimeForRequest({ headers: { 'x-krono-vault': 'krono_brand_new_vault_99990000' } });
    await rtNew.read(({ store }) => {
      assert.equal(store.settings.authEnabled, false);
      assert.equal(store.settings.pinHash, null);
      assert.deepEqual(store.getBankProfiles(), []);
    });
  } finally {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('CTA-02: isolated concurrent MCP writes, exports, custom rates and daily snapshots', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-pair-'));
  const srv = await startMultiServer({ dataFile: path.join(dir, 'main.json'), vaultsDir: path.join(dir, 'vaults') });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const users = [
    { key: 'test_krono_personal_a', label: 'Carteira Azul', asset: 'AZUL', debit: 120 },
    { key: 'test_krono_personal_b', label: 'Carteira Verde', asset: 'VERDE', debit: 275 }
  ];
  async function api(user, route, method = 'GET', data) {
    const response = await fetch(srv.baseUrl + '/api/krono/' + route, {
      method, headers: { 'X-Krono-Vault': user.key, 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  async function tool(user, name, args = {}) {
    const response = await fetch(srv.baseUrl + '/mcp', {
      method: 'POST', headers: { Authorization: 'Bearer ' + user.key,
        'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
    });
    assert.equal(response.status, 200);
    const text = await response.text();
    const rpc = JSON.parse(text.split(/\r?\n/).find(line => line.startsWith('data: '))?.slice(6) || text);
    assert.ok(!rpc.error && !rpc.result.isError, text);
    return JSON.parse(rpc.result.content[0].text);
  }
  await Promise.all(users.map(user => {
    const state = validState(user.label, 1000);
    state.customCurrencies.push({ symbol: user.asset, type: 'CRYPTO', name: user.label, priceUsd: 2 });
    return api(user, 'state', 'PUT', { state });
  }));
  await Promise.all(users.map(user => tool(user, 'krono_add_transaction', {
    tx_type: 'EXPENSE', account_from_id: 'acc-main', asset_from: 'PYG', amount_from: user.debit, note: user.label
  })));
  for (const user of users) {
    const other = users.find(item => item !== user);
    const exported = await tool(user, 'krono_backup', { action: 'export' });
    const server = await api(user, 'state');
    const daily = await api(user, 'backups', 'POST');
    const file = srv.vaultResolver.resolveFileForRequest({ headers: { 'x-krono-vault': user.key } }).filePath;
    const copy = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'backups', daily.backup.fileName)));
    for (const state of [exported, server.state, copy]) {
      assert.equal(state.accounts[0].balances.PYG, 1000 - user.debit);
      assert.deepEqual(state.transactions.map(tx => tx.note), [user.label]);
      assert.equal(JSON.stringify(state).includes(other.label), false);
    }
    const { rates } = await tool(user, 'krono_get_rates');
    assert.equal(rates[user.asset], 0.5);
    assert.equal(Object.hasOwn(rates, other.asset), false, 'foreign rate: ' + other.asset);
    const fresh = await tool({ key: 'brand_new_isolated_vault' }, 'krono_backup', { action: 'export' });
    assert.deepEqual(fresh.customCurrencies, []);
  }
});

test('multi-user requests with inconsistent vault credentials never select a vault', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-credentials-'));
  const srv = await startMultiServer({ vaultsDir: dir });
  t.after(async () => {
    await srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const a = 'krono_test_account_alpha';
  const b = 'krono_test_account_bravo';
  const headers = { Authorization: 'Bearer ' + a };
  const api = await fetch(srv.baseUrl + '/api/krono/state', {
    headers: { ...headers, 'X-Krono-Vault': b }
  });
  assert.equal(api.status, 401);
  const mcp = await fetch(srv.baseUrl + '/mcp/' + b, { method: 'POST', headers });
  assert.equal(mcp.status, 401);
  assert.deepEqual(fs.readdirSync(dir), []);
  const same = await fetch(srv.baseUrl + '/api/krono/state', {
    headers: { ...headers, 'X-Krono-Vault': a }
  });
  assert.equal(same.status, 200);
});
