import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createKronoMcpServer } from '../mcp/mcpApp.js';
import { createKronoRuntime } from '../mcp/storage.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function parseToolJson(result) {
  assert.equal(result.isError, undefined, result.content?.[0]?.text);
  return JSON.parse(result.content[0].text);
}

test('MCP shares institution totals and settles obligations exactly once on disk', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-mcp-obligations-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const runtime = await createKronoRuntime({ dataFile, offline: true });
  const server = createKronoMcpServer(runtime);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'krono-obligations-test', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    await server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  const call = async (name, args = {}) => parseToolJson(await client.callTool({ name, arguments: args }));

  const account = await call('krono_manage_account', {
    action: 'create', name: 'Banco', type: 'FIAT_BANK', default_currency: 'PYG', initial_balance: 1000
  });
  const { group } = await call('manage_institution_group', { action: 'create', name: 'Banco e Cartão' });
  const { group: renamed } = await call('manage_institution_group', { action: 'update', id: group.id, name: 'Grupo' });
  assert.equal(renamed.name, 'Grupo');
  await call('manage_institution_group', { action: 'assign_account', account_id: account.id, group_id: group.id });
  const grouped = await call('list_institution_groups', { category: 'FIAT', currency: 'PYG' });
  assert.equal(grouped.groups[0].total_balance, 1000);
  assert.equal(grouped.groups[0].accounts[0].id, account.id);

  const { payable } = await call('create_payable', { title: 'Energia', type: 'open_balance', total_amount: 150, due_date: '2025-12-10' });
  assert.equal((await call('list_payables', { status: 'open' })).summary.totalOpen, 150);
  const outgoing = await call('pay_payable', { payable_id: payable.id, account_id: account.id, amount: 100 });
  assert.equal(outgoing.payable.remaining_amount, 50);
  const { receivable } = await call('create_receivable', { title: 'Reembolso', total_amount: 80 });
  assert.equal((await call('list_receivables', { status: 'open' })).summary.totalToReceive, 80);
  const incoming = await call('receive_receivable', { receivable_id: receivable.id, account_id: account.id });
  assert.equal(incoming.receivable.status, 'received');

  const { subscription } = await call('manage_subscription', {
    action: 'create', name: 'Plano', amount: 20, account_id: account.id, next_due_date: '2026-12-10'
  });
  const billing = await call('list_subscriptions', { status: 'active' });
  const charge = { subscription_id: subscription.id, expected_due_date: billing.subscriptions[0].next_due_date };
  assert.equal((await call('confirm_subscription_charge', charge)).occurrence.amount, 20);
  const duplicate = await client.callTool({ name: 'confirm_subscription_charge', arguments: charge });
  assert.equal(duplicate.isError, true);
  assert.equal((await call('manage_subscription', { action: 'toggle_status', id: subscription.id })).subscription.status, 'paused');
  assert.equal((await call('manage_subscription', { action: 'delete', id: subscription.id })).ok, true);
  assert.equal((await call('manage_notification_settings')).settings.due_reminder_enabled, false);
  assert.equal((await call('manage_notification_settings', { action: 'update', due_reminder_enabled: true })).ok, true);
  const alerts = await call('list_notifications', { unread_only: true, limit: 1 });
  assert.equal(alerts.notifications.length, 1);
  assert.equal(alerts.notifications[0].payable_id, payable.id);
  assert.equal(alerts.notifications[0].type, 'overdue');
  assert.equal((await call('manage_institution_group', { action: 'delete', id: group.id })).ok, true);

  const snapshot = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
  assert.equal(snapshot.accounts.find(row => row.id === account.id).balances.PYG, 960);
  assert.equal(snapshot.accounts.find(row => row.id === account.id).institution_group_id, null);
  assert.equal(snapshot.transactions.length, 3);
});

test('MCP protocol end-to-end: tools, resources, prompts, Safe-to-Spend, cards, fixed expenses and backup', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-mcp-test-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const runtime = await createKronoRuntime({ dataFile, offline: true });
  const mcpServer = createKronoMcpServer(runtime);

  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'krono-test-client', version: '1.0.0' });

  await Promise.all([
    mcpServer.connect(serverTransport),
    client.connect(clientTransport)
  ]);

  try {
    // 1. Capabilities discovery
    const { tools } = await client.listTools();
    assert.equal(tools.length, 34);
    assert.ok(tools.some(t => t.name === 'krono_get_summary'));
    assert.ok(tools.some(t => t.name === 'krono_add_transaction'));
    assert.ok(tools.some(t => t.name === 'krono_ingest_notification'));
    assert.ok(tools.some(t => t.name === 'krono_import_statement'));

    const { resources } = await client.listResources();
    assert.equal(resources.length, 4);

    const { prompts } = await client.listPrompts();
    assert.equal(prompts.length, 3);

    // 2. Create accounts (Bank PYG, Crypto USDT, Credit Card PYG)
    const bank = parseToolJson(await client.callTool({
      name: 'krono_manage_account',
      arguments: { action: 'create', name: 'Banco Atlas', type: 'FIAT_BANK', default_currency: 'PYG', initial_balance: 5000000 }
    }));
    const crypto = parseToolJson(await client.callTool({
      name: 'krono_manage_account',
      arguments: { action: 'create', name: 'Binance Giro', type: 'CRYPTO_WALLET', default_currency: 'USDT', initial_balance: 100, include_in_daily_balance: true }
    }));
    const card = parseToolJson(await client.callTool({
      name: 'krono_manage_account',
      arguments: { action: 'create', name: 'Cartão Itau', type: 'CREDIT_CARD', default_currency: 'PYG', initial_balance: 0, credit_limit: 10000000, due_day: 25, closing_day: 18 }
    }));

    // 3. Add expense, income, installments, fixed expense
    const expense = parseToolJson(await client.callTool({
      name: 'krono_add_transaction',
      arguments: {
        tx_type: 'EXPENSE',
        account_from_id: bank.id,
        amount_from: 500000,
        category_id: 'cat-food',
        tags: ['mercado'],
        note: 'Compras Supermercado'
      }
    }));
    assert.equal(expense.asset_from, 'PYG');

    const installments = parseToolJson(await client.callTool({
      name: 'krono_add_installments',
      arguments: {
        account_from_id: card.id,
        total_amount: 900000,
        installment_count: 3,
        note: 'Monitor'
      }
    }));
    assert.equal(installments.count, 3);

    const fixed = parseToolJson(await client.callTool({
      name: 'krono_add_fixed_expense',
      arguments: { name: 'Internet Fibra', amount: 200000, currency: 'PYG', due_day: 15 }
    }));

    // 4. Verify Safe-to-Spend math via summary
    const summary = parseToolJson(await client.callTool({
      name: 'krono_get_summary',
      arguments: { currency: 'PYG' }
    }));
    const expectedSafeToSpend = 4500000 - 200000 - 900000;
    assert.equal(summary.safeToSpend.breakdown.stablecoinsLiquid, 0);
    assert.ok(Math.abs(summary.safeToSpend.amount - expectedSafeToSpend) < 1e-6);

    await runtime.write(({ store }) => store.toggleCryptoHoldLiquidity(true));
    const withUsdt = parseToolJson(await client.callTool({
      name: 'krono_get_summary',
      arguments: { currency: 'PYG' }
    }));
    const rates = parseToolJson(await client.callTool({
      name: 'krono_get_rates',
      arguments: { from: 'USDT', to: 'PYG', amount: 100 }
    }));
    const purchaseValue = await runtime.read(({ ratesEngine }) =>
      ratesEngine.convert(100, 'USDT', 'PYG', 'buy'));
    assert.equal(rates.conversion.converted, Math.round(100 / rates.rates.USDT * rates.rates.PYG));
    assert.equal(withUsdt.safeToSpend.amount, expectedSafeToSpend + purchaseValue);

    // 5. Pay fixed expense and reconcile balance
    parseToolJson(await client.callTool({
      name: 'krono_pay_fixed_expense',
      arguments: { fixedExpenseId: fixed.id, accountId: bank.id }
    }));
    const fixedAfter = parseToolJson(await client.callTool({
      name: 'krono_list_fixed_expenses',
      arguments: { onlyPending: true }
    }));
    assert.equal(fixedAfter.occurrences.length, 0);

    const reconcile = parseToolJson(await client.callTool({
      name: 'krono_reconcile_balance',
      arguments: { accountId: bank.id, actualBalance: 4250000 }
    }));
    assert.equal(reconcile.reconciled, true);

    // 6. Pay card invoice partially
    const invoices = parseToolJson(await client.callTool({
      name: 'krono_get_card_invoices',
      arguments: { accountId: card.id }
    }));
    const openInvoice = invoices.invoices.find(i => i.amount > 0);
    assert.ok(openInvoice);
    parseToolJson(await client.callTool({
      name: 'krono_pay_card_invoice',
      arguments: { cardAccountId: card.id, sourceAccountId: bank.id, period: openInvoice.period, amount: openInvoice.amount }
    }));

    // 7. NLP parse & transaction search
    const parsed = parseToolJson(await client.callTool({
      name: 'krono_parse_text',
      arguments: { text: 'Almoço 45 mil guaranis Banco Atlas #trabalho' }
    }));
    assert.equal(parsed.draft.amount_from, 45000);
    assert.equal(parsed.draft.asset_from, 'PYG');
    assert.equal(parsed.draft.account_from_id, bank.id);

    const listed = parseToolJson(await client.callTool({
      name: 'krono_list_transactions',
      arguments: { search: 'Supermercado' }
    }));
    assert.equal(listed.total, 1);

    // 8. Resource & Prompt checks
    const resRead = await client.readResource({ uri: 'krono://accounts' });
    const accountsResource = JSON.parse(resRead.contents[0].text);
    assert.ok(accountsResource.some(a => a.id === crypto.id));

    const prompt = await client.getPrompt({ name: 'krono-quick-entry', arguments: { text: 'Café 20 mil guaranis' } });
    assert.ok(prompt.messages[0].content.text.includes('Café 20 mil guaranis'));

    // 9. Backup export & validation error handling
    const exported = parseToolJson(await client.callTool({
      name: 'krono_backup',
      arguments: { action: 'export' }
    }));
    assert.equal(exported.version, '1.5');

    const badErr = await client.callTool({
      name: 'krono_add_transaction',
      arguments: { tx_type: 'EXPENSE', account_from_id: 'nonexistent', amount_from: 100 }
    });
    assert.equal(badErr.isError, true);
  } finally {
    await client.close();
    await mcpServer.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('MCP stdio child process boots cleanly with zero stdout corruption', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-mcp-stdio-'));
  const dataFile = path.join(dir, 'stdio-data.json');
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [path.join(ROOT_DIR, 'mcp', 'server.js')],
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      KRONO_DATA_FILE: dataFile,
      KRONO_OFFLINE: '1'
    },
    stderr: 'pipe'
  });

  const client = new Client({ name: 'stdio-smoke-client', version: '1.0.0' });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.equal(tools.length, 34);

    const summaryRes = await client.callTool({
      name: 'krono_get_summary',
      arguments: {}
    });
    const summary = parseToolJson(summaryRes);
    assert.equal(summary.currency, 'PYG');
  } finally {
    await client.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
