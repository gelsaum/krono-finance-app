import test from 'node:test';
import assert from 'node:assert/strict';
import {cashPlan,dayKey,today} from '../js/cashPlan.js';
import {getFinancialSummary} from '../mcp/kronoService.js';
import {sameLedger,forServer,forDevice} from '../js/utils/syncPolicy.js';
const ratesEngine={convert:v=>v};
const a={id:'a',type:'CASH',name:'Cash',default_currency:'PYG',balances:{PYG:1000000}};
const fixture=()=>({accounts:[a,{...a,id:'b',archived:true}],transactions:[],goals:[{id:'g',name:'Carro',account:'a',target:300000,saved:200000,currency:'PYG'}],
 settings:{baseCurrency:'PYG'},categories:[],getNotificationSettings:()=>({timezone:'America/Asuncion'}),
 monthSummary:()=>({income:0,expense:0,categories:{}}),getFixedOccurrences:()=>[],
 getReceivables:()=>[],getPayables:()=>[{remaining_amount:150000,due_date:'2026-12-25',currency:'PYG'},{remaining_amount:1200,currency:'PYG'}],
 getSubscriptions:()=>[{next_due_date:'2026-12-28',amount:50000,currency:'PYG',frequency:'monthly'}]});
test('cash horizon across year, due dates and no early credit',()=>{
 const s=fixture(), d=new Date('2026-12-22T12:00:00');
 const p=cashPlan(s,ratesEngine,d);
 assert.equal(p.amount,600000);assert.equal(p.dailyAllowance,60000);assert.equal(p.undated.length,1);
 s.settings.incomeForecast={amount:300000,date:'2027-01-05'};
 const next=cashPlan(s,ratesEngine,d,'PYG','payday');
 assert.equal(next.daysRemaining,14);assert.equal(next.amount,600000);assert.equal(next.end,'2027-01-04');
 s.settings.incomeForecast.date='2026-12-25';
 assert.equal(cashPlan(s,ratesEngine,d,'PYG','payday').amount,800000);
 s.settings.incomeForecast.date='2026-12-22';
 assert.equal(cashPlan(s,ratesEngine,d,'PYG','payday').mode,'month');
});
test('MCP and dashboard reserve the same amounts, including cards',()=>{
 const s=fixture(),d=new Date(today(s)+'T12:00:00');
 s.getPayables=()=>[{remaining_amount:150000,due_date:dayKey(d),currency:'PYG'}];
 s.getSubscriptions=()=>[{next_due_date:dayKey(d),amount:50000,currency:'PYG',frequency:'monthly'}];
 s.accounts.push({id:'c',type:'CREDIT_CARD',invoice_amount:75000,default_currency:'PYG'});
 s.getCardInvoices=()=>[];
 for(const mode of ['month','all']){
  const m=getFinancialSummary({store:s,ratesEngine},{mode}).safeToSpend;
  assert.equal(m.amount,cashPlan(s,ratesEngine,d,'PYG',mode).amount);
  assert.equal(m.amount,mode==='all'?525000:600000);
 }
});
test('same balances are insufficient to discard a financial edit',()=>{
 const local={accounts:[a],transactions:[{id:'x',tx_type:'EXPENSE',amount_from:12,account_from_id:'a',asset_from:'PYG',tx_date:'2026-12-20'}],
 settings:{baseCurrency:'PYG',privacyMode:true,language:'pt-BR',savedSearches:['Casa']},
 customCurrencies:[{name:'BNB',symbol:'BNB',priceUsd:500}],notifications:[]};
 const remote=structuredClone(local);
 remote.settings.language='es';remote.settings.privacyMode=false;
 remote.customCurrencies[0].priceUsd=501;
 remote.notifications=[{id:'2',type:'test',title:'A',body:'B',created_at:'2026-12-20'}];
 assert.ok(sameLedger(forServer(local),remote));
 assert.equal(forDevice(remote,local,true).settings.privacyMode,true);
 assert.equal(forServer(local).settings.savedSearches,undefined);
 remote.transactions[0].note='mudou';
 assert.equal(sameLedger(forServer(local),remote),false);
 delete remote.transactions[0].note;
 remote.settings.incomeForecast={amount:25000,date:'2026-12-31',currency:'PYG'};
 assert.equal(sameLedger(forServer(local),remote),false);
});
