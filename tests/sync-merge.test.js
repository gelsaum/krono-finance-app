import test from 'node:test';
import assert from 'node:assert/strict';
import { captureMergeBaseline, mergeConflictingStates } from '../js/utils/syncMerge.js';
import { validateBackup } from '../js/utils/backup.js';

const atlas = balance => ({ id: 'acc-1', name: 'Banco Atlas', type: 'FIAT_BANK', default_currency: 'PYG', include_in_daily_balance: true, balances: { PYG: balance } });
const card = (debt) => ({ id: 'card-1', name: 'Visa Atlas', type: 'CREDIT_CARD', default_currency: 'PYG', include_in_daily_balance: true, credit_limit: 5000000, invoice_amount: debt, due_day: 15, closing_day: 8, balances: { PYG: -debt } });

function snapshot({ accounts, transactions }) {
  return {
    version: '1.8',
    exportedAt: '2026-12-10T12:00:00.000Z',
    accounts,
    transactions,
    fixedExpenses: [],
    categories: [{ id: 'cat-food', name: 'Alimentação', icon: '🍔', color: '#ff7849', budget: 1000000 }],
    customCurrencies: [],
    settings: { baseCurrency: 'PYG', language: 'pt-BR', includeCryptoHold: false, privacyMode: false, authEnabled: false, pinHash: null }
  };
}

const expense = (id, account, amount, date) => ({ id, tx_type: 'EXPENSE', account_from_id: account, asset_from: 'PYG', amount_from: amount, note: id, tx_date: date });

test('merges fixed expense account changes without overwriting a concurrent choice', () => {
  const base = snapshot({ accounts: [atlas(1000)], transactions: [] });
  base.fixedExpenses = [{ id: 'fixed-1', name: 'Internet', paid: false, amount: 100, currency: 'PYG', due_day: 10 }];
  const remote = structuredClone(base);
  const local = structuredClone(base);
  local.fixedExpenses[0].payment_account_id = 'acc-1';
  const baseline = captureMergeBaseline(base);
  const result = mergeConflictingStates(remote, local, new Set(), baseline);
  assert.equal(result.changed, true);
  assert.equal(result.merged.fixedExpenses[0].payment_account_id, 'acc-1');

  remote.fixedExpenses[0].payment_account_id = 'acc-2';
  assert.deepEqual(mergeConflictingStates(remote, local, new Set(), baseline), { ok: false, reason: 'concurrent_edits' });
});

test('keeps a local obligation and its payment together, and preserves both sides of an ambiguous conflict', () => {
  const base = snapshot({ accounts: [atlas(1000)], transactions: [] });
  const remote = structuredClone(base);
  const local = structuredClone(base);
  const payment = { ...expense('payment', 'acc-1', 100, '2026-12-10T12:00:00.000Z'), payable_id: 'bill' };
  local.payables = [{ id: 'bill', title: 'Bill', type: 'open_balance', currency: 'PYG', total_amount: 100, remaining_amount: 0, status: 'paid', payments: [{ transaction_id: payment.id }] }];
  local.transactions.push(payment);
  local.accounts[0].balances.PYG = 900;

  const baseline = captureMergeBaseline(base);
  const { ok, merged } = mergeConflictingStates(remote, local, new Set(), baseline);
  assert.equal(ok, true);
  assert.equal(merged.payables[0].payments[0].transaction_id, merged.transactions[0].id);
  assert.equal(merged.accounts[0].balances.PYG, 900);

  remote.payables = [{ ...local.payables[0], status: 'open', remaining_amount: 100, payments: [] }];
  assert.deepEqual(mergeConflictingStates(remote, local, new Set(), baseline), { ok: false, reason: 'concurrent_edits' });
});

test('merges simultaneous transactions from two devices without losing entries or corrupting balances', () => {
  const remote = snapshot({
    accounts: [atlas(950000), card(0)],
    transactions: [expense('tx-a', 'acc-1', 50000, '2026-12-10T12:01:00.000Z')]
  });
  const local = snapshot({
    accounts: [atlas(970000), card(100000)],
    transactions: [
      expense('tx-b1', 'acc-1', 30000, '2026-12-10T12:02:00.000Z'),
      expense('tx-b2', 'card-1', 100000, '2026-12-10T12:03:00.000Z')
    ]
  });

  const res = mergeConflictingStates(remote, local, new Set());
  assert.equal(res.ok, true);
  assert.equal(res.changed, true);
  assert.equal(res.mergedTransactionsCount, 2);
  assert.equal(res.merged.transactions.length, 3);
  assert.equal(res.merged.accounts.find(a => a.id === 'acc-1').balances.PYG, 920000);
  assert.equal(res.merged.accounts.find(a => a.id === 'card-1').invoice_amount, 100000);
  assert.equal(validateBackup(res.merged), true);
});

test('does not resurrect a transaction deleted on this device while preserving its new transaction', () => {
  const remote = snapshot({
    accounts: [atlas(900000), card(0)],
    transactions: [expense('tx-old', 'acc-1', 100000, '2026-12-09T10:00:00.000Z')]
  });
  const local = snapshot({
    accounts: [atlas(980000), card(0)],
    transactions: [expense('tx-new-b', 'acc-1', 20000, '2026-12-10T12:05:00.000Z')]
  });

  const res = mergeConflictingStates(remote, local, new Set(['tx-old']));
  assert.equal(res.ok, true);
  assert.deepEqual(res.merged.transactions.map(t => t.id), ['tx-new-b']);
  assert.equal(res.merged.accounts.find(a => a.id === 'acc-1').balances.PYG, 980000);
  assert.equal(validateBackup(res.merged), true);
});

test('merges a brand-new local account and its transaction without double-counting its balance', () => {
  const remote = snapshot({
    accounts: [atlas(900000)],
    transactions: [expense('tx-a', 'acc-1', 100000, '2026-12-10T12:00:00.000Z')]
  });
  const local = snapshot({
    accounts: [
      atlas(1000000),
      { id: 'acc-new', name: 'Carteira Nova', type: 'CASH', default_currency: 'PYG', include_in_daily_balance: true, balances: { PYG: 450000 } }
    ],
    transactions: [expense('tx-new-acc', 'acc-new', 50000, '2026-12-10T12:05:00.000Z')]
  });

  const res = mergeConflictingStates(remote, local, new Set());
  assert.equal(res.ok, true);
  assert.equal(res.mergedAccountsCount, 1);
  assert.equal(res.merged.accounts.find(a => a.id === 'acc-new').balances.PYG, 450000);
  assert.equal(res.merged.accounts.find(a => a.id === 'acc-1').balances.PYG, 900000);
  assert.equal(res.merged.transactions.length, 2);
  assert.equal(validateBackup(res.merged), true);
});

test('edits cannot be silently lost to deletion on either device', () => {
  const tx = expense('old', 'acc-1', 100, '2026-12-10T12:00:00Z');
  const base = snapshot({ accounts: [atlas(900)], transactions: [tx] });
  const edited = structuredClone(base);
  edited.transactions[0].note = 'corrigido';
  const deleted = snapshot({ accounts: [atlas(1000)], transactions: [] });
  const baseline = captureMergeBaseline(base);
  const merge = (a, b) => mergeConflictingStates(a, b, new Set(['old']), baseline);
  for (const [a,b] of [[edited,deleted], [deleted,edited], [base,edited]]) {
    assert.deepEqual(merge(a,b), { ok: false, reason: 'concurrent_edits' });
  }
  assert.equal(merge(edited, base).merged.transactions[0].note, 'corrigido');
  assert.equal(merge(base, deleted).merged.accounts[0].balances.PYG, 1000);
  assert.equal(merge(deleted, base).merged.transactions.length, 0);
});

test('different new records with the same ID cannot be merged', () => {
  const a = snapshot({ accounts: [atlas(900)], transactions: [expense('same', 'acc-1', 100, '2026-12-10T12:00:00Z')] });
  const b = structuredClone(a);
  b.transactions[0].note = 'outro';
  assert.equal(mergeConflictingStates(a, b).reason, 'concurrent_edits');
});
