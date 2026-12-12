import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {
  listDailyBackups,
  saveDailyBackup,
  writeStateFileAtomic
} from '../mcp/storage.js';
import { createSyncMiddleware } from '../mcp/syncServer.js';

const mem = new Map();
globalThis.localStorage = {
  getItem: k => mem.get(k) ?? null,
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: k => mem.delete(k),
  clear: () => mem.clear()
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });

const { store } = await import('../js/store.js');
const { ratesEngine } = await import('../js/rates.js');

function resetStore() {
  mem.clear();
  store.listeners = [];
  store.clearAllData('PYG');
  store.settings.baseCurrency = 'PYG';
  store.accounts[0].balances.PYG = 1000000;
  ratesEngine.rates = { USD: 1, BRL: 5, PYG: 7500, USDT: 1 };
  store.save();
}

test('removeFixedExpense deletes active and archived duplicates permanently and supports restore', () => {
  resetStore();
  const f1 = store.addFixedExpense({ name: 'Internet', amount: 150000, currency: 'PYG', due_day: 10 });
  const f2 = store.addFixedExpense({ name: 'Internet', amount: 150000, currency: 'PYG', due_day: 10 });
  store.deleteFixedExpense(f2.id); // legacy archive leaves it in fixedExpenses

  const payTx = store.payFixedExpense(f1.id, f1.period, 'acc-main', 150000);
  const removedArchived = store.removeFixedExpense(f2.id);
  assert.ok(removedArchived);
  assert.equal(store.fixedExpenses.some(f => f.id === f2.id), false);

  const removedActive = store.removeFixedExpense(f1.id);
  assert.ok(removedActive);
  assert.equal(store.fixedExpenses.length, 0);
  assert.equal(store.getPendingFixedExpensesTotal('PYG'), 0);

  // Payment transaction stays in history, detached from deleted fixed expense
  const preservedTx = store.transactions.find(t => t.id === payTx.id);
  assert.ok(preservedTx);
  assert.equal(preservedTx.fixed_expense_id, null);

  // Restore brings back template and re-links payment
  store.restoreFixedExpense(removedActive);
  assert.equal(store.fixedExpenses.length, 1);
  assert.equal(store.fixedExpenses[0].paid, true);
  assert.equal(store.transactions.find(t => t.id === payTx.id).fixed_expense_id, f1.id);
});

test('quickToggleFixedOccurrence marks paid in 1 click and reverses cleanly', () => {
  resetStore();
  const f = store.addFixedExpense({ name: 'Energia', amount: 200000, currency: 'PYG', due_day: 12 });

  const paidRes = store.quickToggleFixedOccurrence(f.id, f.period);
  assert.equal(paidRes.paid, true);
  assert.equal(paidRes.accountName, 'Carteira Principal');
  assert.equal(store.accounts[0].balances.PYG, 800000);
  assert.equal(f.paid, true);
  assert.equal(store.getPendingFixedExpensesTotal('PYG'), 0);

  const unpaidRes = store.quickToggleFixedOccurrence(f.id, f.period);
  assert.equal(unpaidRes.paid, false);
  assert.equal(store.accounts[0].balances.PYG, 1000000);
  assert.equal(f.paid, false);
  assert.equal(store.transactions.length, 0);
  assert.equal(store.getPendingFixedExpensesTotal('PYG'), 200000);
});

test('fixed expenses use the saved payment account after reload and never substitute an unavailable account', () => {
  resetStore();
  const firstId = store.accounts[0].id;
  const bank = store.addAccount({ name: 'Banco da despesa', default_currency: 'PYG', initial_balance: 500000 });
  const expense = store.addFixedExpense({
    name: 'Energia',
    amount: 200000,
    currency: 'PYG',
    payment_account_id: bank.id
  });
  store.loadState();

  const paid = store.quickToggleFixedOccurrence(expense.id, expense.period, firstId);
  assert.equal(paid.transaction.account_from_id, bank.id);
  assert.equal(store.accounts.find(account => account.id === firstId).balances.PYG, 1000000);
  assert.equal(store.accounts.find(account => account.id === bank.id).balances.PYG, 300000);

  store.setFixedExpensePaymentAccount(expense.id, firstId);
  store.quickToggleFixedOccurrence(expense.id, expense.period, firstId);
  assert.equal(store.accounts.find(account => account.id === bank.id).balances.PYG, 500000);
  assert.equal(store.accounts.find(account => account.id === firstId).balances.PYG, 1000000);

  store.setFixedExpensePaymentAccount(expense.id, bank.id);
  store.archiveAccount(bank.id);
  assert.throws(() => store.quickToggleFixedOccurrence(expense.id, expense.period, firstId), /indisponível/);
  assert.equal(store.transactions.length, 0);
  store.setFixedExpensePaymentAccount(expense.id, null);
  assert.equal(store.quickToggleFixedOccurrence(expense.id, expense.period, firstId).transaction.account_from_id, firstId);
});

test('writeStateFileAtomic saves daily backup and prunes beyond maxDays', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-daily-bkp-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const state = {
    version: '1.5',
    exportedAt: new Date().toISOString(),
    accounts: [{ id: 'acc-main', name: 'Main', type: 'FIAT_BANK', default_currency: 'PYG', balances: { PYG: 1000 } }],
    transactions: [],
    fixedExpenses: [],
    categories: [],
    customCurrencies: [],
    settings: { baseCurrency: 'PYG', includeCryptoHold: false, privacyMode: false, authEnabled: false, pinHash: null }
  };

  try {
    await writeStateFileAtomic(dataFile, state);
    const list1 = listDailyBackups(dataFile);
    assert.equal(list1.length, 1);

    await saveDailyBackup(dataFile, state, { date: new Date('2099-01-01T12:00:00Z'), maxDays: 2 });
    await saveDailyBackup(dataFile, state, { date: new Date('2099-01-02T12:00:00Z'), maxDays: 2 });
    await saveDailyBackup(dataFile, state, { date: new Date('2099-01-03T12:00:00Z'), maxDays: 2 });
    const list2 = listDailyBackups(dataFile);
    assert.equal(list2.length, 2);
    assert.deepEqual(list2.map(b => b.dateKey), ['2099-01-03', '2099-01-02']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('sync API /api/krono/backups lists and creates daily PC backups', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'krono-sync-bkp-'));
  const dataFile = path.join(dir, 'krono-data.json');
  const middleware = createSyncMiddleware({ dataFile });
  const server = http.createServer((req, res) => {
    middleware(req, res, () => {
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const state = {
    version: '1.5',
    exportedAt: new Date().toISOString(),
    accounts: [{ id: 'acc-main', name: 'Main', type: 'FIAT_BANK', default_currency: 'PYG', balances: { PYG: 50000 } }],
    transactions: [],
    fixedExpenses: [],
    categories: [],
    customCurrencies: [],
    settings: { baseCurrency: 'PYG', includeCryptoHold: false, privacyMode: false, authEnabled: false, pinHash: null }
  };

  try {
    const emptyRes = await fetch(`${baseUrl}/api/krono/backups`);
    assert.equal(emptyRes.status, 200);
    assert.deepEqual((await emptyRes.json()).backups, []);

    const putRes = await fetch(`${baseUrl}/api/krono/state`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state, baseRevision: null })
    });
    assert.equal(putRes.status, 200);

    const postRes = await fetch(`${baseUrl}/api/krono/backups`, { method: 'POST' });
    assert.equal(postRes.status, 200);
    const postBody = await postRes.json();
    assert.equal(postBody.ok, true);
    assert.ok(postBody.backup.dateKey);
    assert.equal(postBody.backups.length, 1);

    const healthRes = await fetch(`${baseUrl}/api/krono/health`);
    const health = await healthRes.json();
    assert.equal(health.dailyBackupsCount, 1);
    assert.equal(health.lastDailyBackup, postBody.backup.dateKey);
  } finally {
    await new Promise(r => server.close(r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
