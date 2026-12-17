import test from 'node:test';
import assert from 'node:assert/strict';
import { validateBackup } from '../js/utils/backup.js';
import { manageSubscription, confirmSubscriptionCharge } from '../mcp/kronoService.js';

const memory = new Map();
globalThis.localStorage = {
  getItem: key => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key)
};
const { store } = await import('../js/store.js');

function fixture() {
  memory.clear();
  const ledger = new store.constructor();
  const account = ledger.addAccount({ name: 'Conta', type: 'CASH', default_currency: 'PYG', initial_balance: 200000 });
  const ids = ['João', 'Carlos'].map(name => ledger.createPerson({ name }).id);
  const input = { name: 'Netflix', amount: 90000, account_id: account.id, next_due_date: '2026-12-10', shared_members: ids };
  return { ledger, account, ids, input };
}

test('new install, homonyms, legacy backup, archive and currency totals', () => {
  const { ledger, ids } = fixture();
  const old = ledger.createReceivable({ title: 'Viagem', debtor: 'João', total_amount: 90, due_date: '2020-01-01' });
  const legacy = JSON.parse(ledger.exportJSON());
  delete legacy.people;
  delete legacy.receivables[0].person_id;
  const copy = new store.constructor();
  assert.ok(copy.importJSON(JSON.stringify(legacy)));
  assert.deepEqual(copy.getPeople(), []);
  assert.equal(copy.getReceivables()[0].debtor, 'João');
  const twin = ledger.createPerson({ name: 'João', alias: 'Clube' });
  assert.ok(ledger.getPeople().every(p => !p.totals.length));
  ledger.updateReceivable(old.id, { person_id: ids[0] });
  ledger.createReceivable({ title: 'Taxi', person_id: ids[0], currency: 'USD', total_amount: 10 });
  ledger.updatePerson(ids[0], { archived: true, name: 'João Silva' });
  assert.throws(() => ledger.updateReceivable(old.id, { person_id: ids[0] }));
  assert.ok(copy.importJSON(ledger.exportJSON()));
  assert.equal(copy.getPeople().find(p => p.id === twin.id).totals.length, 0);
  const p = copy.getPeople().find(p => p.id === ids[0]);
  assert.equal(p.totals.length, 2);
  assert.equal(p.totals.find(t => t.currency === 'PYG').overdue, 90);
  assert.equal(copy.getReceivables()[0].debtor, 'João Silva');
  copy.updatePerson(p.id, { archived: false });
  assert.equal(copy.activePerson(p.id).name, p.name);
});

test('one charge per due date, partial collection, reversal and undo', () => {
  const { ledger, account, ids, input } = fixture();
  const ctx = { store: ledger };
  const { subscription } = manageSubscription(ctx, { ...input, action: 'create' });
  const args = { subscription_id: subscription.id, expected_due_date: input.next_due_date };
  const { transaction, receivables } = confirmSubscriptionCharge(ctx, args);
  assert.throws(() => confirmSubscriptionCharge(ctx, args));
  assert.equal(ledger.transactions.length, 1);
  assert.equal(account.balances.PYG, 110000);
  assert.deepEqual(receivables.map(r => [r.person_id, r.remaining_amount]), ids.map(id => [id, 30000]));
  assert.equal(ledger.getReceivablesSummary().totalToReceive, 60000);
  assert.equal(ledger.getReceivablesSummary(null, ids[0]).totalToReceive, 30000);
  assert.throws(() => ledger.updateReceivable(receivables[0].id, { person_id: ids[1] }));
  const pay = ledger.receiveReceivable(receivables[0].id, { accountId: account.id, amount: 10000 });
  assert.equal(account.balances.PYG, 120000);
  assert.equal(ledger.getPeople().find(p => p.id === ids[0]).totals[0].received, 10000);
  assert.throws(() => ledger.deleteTransaction(transaction.id));
  ledger.deleteTransaction(pay.transaction.id);
  const deleted = ledger.deleteTransaction(transaction.id);
  assert.equal(account.balances.PYG, 200000);
  assert.equal(ledger.getReceivablesSummary().totalToReceive, 0);
  ledger.restoreTransaction(deleted);
  assert.equal(ledger.getReceivablesSummary().totalToReceive, 60000);
  assert.equal(account.balances.PYG, 110000);
  const copy = new store.constructor();
  assert.ok(copy.importJSON(ledger.exportJSON()));
  assert.deepEqual(copy.subscriptions[0].shared_members, ids);
  assert.equal(copy.getReceivables()[0].charge_transaction_id, transaction.id);
});

test('invalid splits leave the ledger unchanged, future edits preserve earlier cycles', () => {
  const { ledger, ids, input } = fixture();
  const sub = ledger.addSubscription(input);
  const before = ledger.exportJSON();
  assert.throws(() => ledger.updatePerson(ids[0], { archived: true }));
  assert.throws(() => ledger.updateSubscription(sub.id, { shared_members: [ids[0], ids[0]] }));
  assert.throws(() => ledger.updateSubscription(sub.id, { shared_members: ['missing'] }));
  assert.throws(() => ledger.confirmSubscriptionCharge(sub.id, { amount: 2 }));
  assert.equal(ledger.exportJSON(), before);
  const broken = JSON.parse(before);
  broken.people = [];
  assert.equal(validateBackup(broken), false);
  const first = ledger.confirmSubscriptionCharge(sub.id, { amount: 100 });
  assert.deepEqual(first.receivables.map(r => r.total_amount), [33,33]);
  ledger.updateSubscription(sub.id, { shared_members: [ids[1]] });
  const second = ledger.confirmSubscriptionCharge(sub.id);
  assert.equal(second.receivables[0].total_amount, 45000);
  assert.equal(ledger.getReceivables().length, 3);
});
