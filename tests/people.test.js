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
  assert.deepEqual({...JSON.parse(ledger.exportJSON()),exportedAt:null}, {...JSON.parse(before),exportedAt:null});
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

test('variable charges keep fixed terms across cycles and use actual bank credit', () => {
  const {ledger, account, ids, input}=fixture();
  ids.push(...['Duda','Fer','Kevin'].map(name=>ledger.createPerson({name}).id));
  const agreements=ids.map((person_id,i)=>({person_id,currency:i===2?'BRL':'PYG',total_amount:[30000,30000,30,0,0][i]}));
  const sub=ledger.addSubscription({...input,shared_members:[],agreements});
  assert.throws(()=>ledger.confirmSubscriptionCharge(sub.id,{amount:151641,iva:-1}));
  const cycle=ledger.confirmSubscriptionCharge(sub.id,{amount:151641,iva:10000,foreignFee:2500});
  assert.equal(account.balances.PYG,35859);
  assert.deepEqual(cycle.receivables.map(r=>[r.total_amount,r.currency]),[[30000,'PYG'],[30000,'PYG'],[30,'BRL']]);
  ledger.receiveReceivable(cycle.receivables[2].id,{accountId:account.id,actualCredit:40000});
  assert.equal(account.balances.PYG,75859);
  const next=ledger.confirmSubscriptionCharge(sub.id,{amount:152154});
  assert.equal(next.transaction.amount_from,152154);
  assert.deepEqual(next.occurrence.agreements,agreements);
  assert.ok(validateBackup(JSON.parse(ledger.exportJSON())));
});

test('institution balances and card invoices keep their native currencies', async () => {
  const { institutionTotals } = await import('../js/finance.js');
  const brl = [{default_currency:'BRL',balances:{BRL:2.59,PYG:0}},
               {default_currency:'BRL',balances:{BRL:148.34}}];
  assert.deepEqual(institutionTotals(brl), [['BRL',150.93]]);
  assert.deepEqual(institutionTotals([...brl,{default_currency:'PYG',balances:{PYG:2500,USD:8}}]),
    [['BRL',150.93],['PYG',2500],['USD',8]]);
  assert.deepEqual(institutionTotals([{default_currency:'BRL',invoice:9},{default_currency:'PYG',invoice_amount:4500}],true),
    [['BRL',9],['PYG',4500]]);
});

test('a BRL agreement keeps its chosen bank and credits only that account', () => {
  const {ledger,account,input,ids}=fixture();
  const bank=ledger.addAccount({name:'Bank',type:'FIAT_BANK',default_currency:'BRL',initial_balance:2.59});
  const sub=ledger.addSubscription({...input,shared_members:[],agreements:[
    {person_id:ids[0],total_amount:30,currency:'BRL',destination_id:bank.id}
  ]});
  const {receivables:[r]}=ledger.confirmSubscriptionCharge(sub.id);
  assert.equal(r.destination_id,bank.id);
  const before=account.balances.PYG;
  const result=ledger.receiveReceivable(r.id,{accountId:r.destination_id});
  assert.equal(result.transaction.asset_to,'BRL');
  assert.equal(result.transaction.amount_to,30);
  assert.equal(account.balances.PYG,before);
  assert.equal(bank.balances.BRL,32.59);
  assert.ok(validateBackup(JSON.parse(ledger.exportJSON())));
});
