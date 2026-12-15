import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {changeDevice,dispatch,pushKeys,validDevice} from '../mcp/push.js';
import {agenda,reserves,simulate,suggestRecurring} from '../js/planning.js';

const memory=new Map();
globalThis.localStorage={getItem:key=>memory.get(key)??null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)};
const {store}=await import('../js/store.js');
function setup(t){
  const d=new Date('2026-12-15T13:00:00-03:00');
  t.mock.timers.enable({apis:['Date'],now:d});
  memory.clear();
  const ledger=new store.constructor();
  ledger.clearAllData('BRL',{empty:true});
  ledger.settings.baseCurrency='BRL';
  const account=ledger.addAccount({name:'Banco',type:'FIAT_BANK',default_currency:'BRL',initial_balance:1000});
  const card=ledger.addAccount({name:'Cartao',type:'CREDIT_CARD',default_currency:'BRL',credit_limit:3500,initial_balance:0,closing_day:18,due_day:25});
  return {ledger,account,card,d};
}
test('monthly and full card reservations include outstanding debts, not receivables',t=>{
  const {ledger,account,card,d}=setup(t);
  const bill=ledger.createPayable({title:'Conserto',currency:'BRL',total_amount:200,due_date:'2026-12-15'});
  ledger.createReceivable({title:'Cliente',currency:'BRL',total_amount:750,due_date:'2026-12-15'});
  ledger.addSubscription({name:'Academia',amount:50,currency:'BRL',account_id:account.id,next_due_date:'2026-12-16'});
  ledger.addInstallments({tx_type:'EXPENSE',account_from_id:card.id,asset_from:'BRL',amount_from:300,asset_to:'BRL',amount_to:300,tx_date:d.toISOString(),note:'Compra'},3);
  assert.deepEqual(reserves(ledger,d),{fixed:0,bill:200,card:100,sub:50});
  assert.equal(reserves(ledger,d,true).card,300);
  assert.equal(agenda(ledger,d,'2026-12-31').length,4);
  ledger.payPayable(bill.id,{accountId:account.id,amount:80});
  assert.equal(reserves(ledger,d).bill,120);
});
test('installment simulation respects closing day and remainder without posting',t=>{
  const {ledger,account,card,d}=setup(t);
  ledger.addSubscription({name:'Gym',amount:40,currency:'BRL',account_id:account.id,next_due_date:'2027-01-04'});
  card.closing_day=15;
  const rows=simulate(ledger,d,1000,100,3,card);
  assert.deepEqual(rows.map(r=>r.amount),[0,33.34,33.33,33.33]);
  assert.equal(Math.round(rows.at(-1).balance),780);
  assert.equal(ledger.transactions.length,0);
  assert.equal(account.balances.BRL,1000);
  assert.throws(()=>simulate(ledger,d,1000,0,3,card));
});
test('recurring suggestions require three similar expenses and avoid existing subscriptions',t=>{
  const {ledger,account}=setup(t);
  ledger.transactions=[10,11,12].map(m=>({tx_type:'EXPENSE',asset_from:'BRL',amount_from:80,account_from_id:account.id,note:'Academia',tx_date:'2026-'+m+'-05T12:00:00'}));
  assert.equal(suggestRecurring(ledger)[0].next,'2027-01-05');
  ledger.subscriptions=[{name:'ACADEMIA'}];
  assert.equal(suggestRecurring(ledger).length,0);
});
test('local day, reminders, dismissal and payment agree',t=>{
  const {ledger,account}=setup(t);
  t.mock.timers.setTime(new Date('2026-12-15T22:00:00-03:00').getTime());
  ledger.updateNotificationSettings({timezone:'America/Sao_Paulo',due_reminder_enabled:true,due_days_before:[0]});
  const bill=ledger.createPayable({title:'Bill',currency:'BRL',total_amount:200,due_date:'2026-12-15'});
  assert.equal(ledger.getPayablesSummary().overdueTotal,0);
  assert.equal(ledger.evaluateNotifications()[0].type,'due_soon');
  t.mock.timers.tick(3*3600000);
  assert.equal(ledger.getPayablesSummary().overdueTotal,200);
  assert.equal(ledger.evaluateNotifications()[0].type,'overdue');
  assert.equal(ledger.getNotifications().length,1);
  ledger.payPayable(bill.id,{accountId:account.id,amount:200});
  assert.equal(ledger.getNotifications().length,0);
});
test('web push delivery isolates ledgers, groups retries and prunes expired registrations',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krono-reminder-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'demo.json');
  const keys={p256dh:pushKeys(dir).publicKey,auth:crypto.randomBytes(16).toString('base64url')};
  const sub={endpoint:'https://fcm.googleapis.com/fcm/send/demo',keys};
  assert.equal(validDevice({...sub,endpoint:'https://example.org/test'}),false);
  changeDevice(file,sub,false,'pt-BR');
  const items=[{id:'1',created_at:new Date().toISOString(),body:'private'}];
  let sent=0;
  const send=async (target,msg)=>{assert.equal(target.endpoint,sub.endpoint);assert.ok(!msg.includes('private'));sent++;};
  await dispatch(file+'2',dir,items,send);
  await dispatch(file,dir,items,send);
  await dispatch(file,dir,items,send);
  assert.equal(sent,1);
  items[0].id='2';
  await dispatch(file,dir,items,async()=>{throw {statusCode:410};});
  await dispatch(file,dir,items,send);
  assert.equal(sent,1);
});
