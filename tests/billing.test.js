import test from 'node:test';import assert from 'node:assert/strict';
const mem=new Map();globalThis.localStorage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,String(v))};Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
const {store}=await import('../js/store.js');const {ratesEngine}=await import('../js/rates.js');const {Enhancements}=await import('../js/components/enhancements.js');const {validateBackup}=await import('../js/utils/backup.js');
const RealDate=Date;
function fakeDate(iso){globalThis.Date=class extends RealDate{constructor(...args){super(...(args.length?args:[iso]))}static now(){return new RealDate(iso).getTime()}}}
function reset(){globalThis.Date=RealDate;mem.clear();store.listeners=[];store.clearAllData('BRL');store.settings.baseCurrency='BRL';store.accounts[0].balances.BRL=1000;ratesEngine.rates={USD:1,BRL:5,PYG:7500,USDT:1};store.save();}
function rent(){return store.addFixedExpense({name:'Rent',amount:100,currency:'BRL',due_day:5})}
test('Unpaid occurrences survive rollover and months without opening the app',()=>{reset();try{fakeDate('2026-10-15T12:00:00Z');const f=rent();fakeDate('2027-01-01T12:00:00Z');store.rollFixedExpenses();assert.deepEqual(f.occurrences.map(o=>o.period),['2026-10','2026-11','2026-12','2027-01']);assert.equal(store.getPendingFixedExpensesTotal('BRL'),400);store.save();store.loadState();assert.equal(store.getPendingFixedExpensesTotal('BRL'),400)}finally{globalThis.Date=RealDate}});
test('Partial fixed payments remain partial after edit and cannot exceed obligation',()=>{reset();const f=rent();const tx=store.payFixedExpense(f.id,f.period,'acc-main',100);store.updateTransaction(tx.id,{amount_from:50});assert.equal(f.paid,false);assert.equal(store.getPendingFixedExpensesTotal('BRL'),50);assert.equal(store.accounts[0].balances.BRL,950);assert.throws(()=>store.updateTransaction(tx.id,{amount_from:101}),/ultrapassa/);assert.equal(store.accounts[0].balances.BRL,950);store.payFixedExpense(f.id,f.period,'acc-main',50);assert.equal(f.paid,true);assert.equal(store.getPendingFixedExpensesTotal('BRL'),0);store.deleteTransaction(tx.id);assert.equal(f.paid,false);assert.equal(store.getPendingFixedExpensesTotal('BRL'),50)});
test('Foreign-currency partial fixed payments retain the original paid conversion on edit',()=>{reset();const f=rent(),usd=store.addAccount({name:'USD',default_currency:'USD',initial_balance:100});const tx=store.payFixedExpense(f.id,f.period,usd.id,50);assert.equal(tx.amount_from,10);ratesEngine.rates.BRL=10;store.updateTransaction(tx.id,{amount_from:5});assert.equal(store.getPendingFixedExpensesTotal('BRL'),75);assert.equal(usd.balances.USD,95)});
test('Paying overdue month does not mark the current month paid',()=>{reset();try{fakeDate('2026-10-15T12:00:00Z');const f=rent();fakeDate('2026-11-03T12:00:00Z');store.rollFixedExpenses();store.payFixedExpense(f.id,'2026-10','acc-main',100);assert.equal(f.period,'2026-11');assert.equal(f.paid,false);assert.equal(store.getPendingFixedExpensesTotal('BRL'),100);assert.equal(store.getFixedOccurrences().find(o=>o.period==='2026-10').paid,true)}finally{globalThis.Date=RealDate}});
test('Legacy paid flag migrates without inventing or losing linked payment balance',()=>{reset();store.fixedExpenses=[{id:'legacy',name:'Old',amount:100,currency:'BRL',due_day:5,paid:true,period:'2026-10',payment_tx_id:'payment'}];store.transactions=[{id:'payment',tx_type:'EXPENSE',amount_from:50,asset_from:'BRL',account_from_id:'acc-main',tx_date:new Date().toISOString()}];store.rollFixedExpenses();assert.equal(store.fixedExpenses[0].occurrences[0].legacy_paid_amount,0);assert.equal(store.occurrenceState(store.fixedExpenses[0],store.fixedExpenses[0].occurrences[0]).remaining,50);assert.equal(store.accounts[0].balances.BRL,1000)});
test('Editing invoice payment cannot exceed invoice; rejected edit changes nothing',()=>{reset();const c=store.addAccount({name:'Card',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:100});const period=store.getCardInvoices(c.id).find(i=>i.amount>0).period;const tx=store.payCardInvoice(c.id,'acc-main',period,50);assert.throws(()=>store.updateTransaction(tx.id,{amount_from:150,amount_to:150}),/ultrapassa/);assert.equal(c.invoice_amount,50);assert.equal(store.accounts[0].balances.BRL,950);store.updateTransaction(tx.id,{amount_from:100,amount_to:100});assert.equal(c.invoice_amount,0);assert.throws(()=>store.duplicateTransaction(tx.id),/fatura/)});
test('Upcoming obligations include next month even if current month is paid',()=>{reset();try{fakeDate('2026-10-28T12:00:00Z');store.fixedExpenses=[{id:'rent',name:'November rent',amount:100,currency:'BRL',due_day:5,paid:true,period:'2026-10'}];const els=new Map();globalThis.document={activeElement:null,getElementById:id=>{if(!els.has(id))els.set(id,{value:'',innerHTML:'',textContent:'',classList:{toggle(){}}});return els.get(id)}};els.set('report-month',{value:'2026-10'});Object.create(Enhancements.prototype).renderReports();assert.ok(els.get('upcoming-bills').innerHTML.includes('November rent'));assert.equal(store.getPendingFixedExpensesTotal('BRL'),0)}finally{globalThis.Date=RealDate}});
test('Bulk installment edit and cancellation preserve past installments and totals',()=>{reset();const card=store.addAccount({name:'Card',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:0});const rows=store.addInstallments({tx_type:'EXPENSE',account_from_id:card.id,asset_from:'BRL',amount_from:300,tx_date:new Date(2026,8,10,12).toISOString(),note:'Purchase'},3),group=rows[0].installment_group;assert.equal(store.editInstallmentGroup(group,{amount:120,note:'Updated'},new Date(2026,9,1)),2);assert.equal(rows[0].amount_from,100);assert.equal(card.invoice_amount,340);assert.throws(()=>store.editInstallmentGroup(group,{amount:-1},new Date(2026,9,1)));assert.equal(card.invoice_amount,340);assert.equal(store.cancelInstallmentGroup(group,new Date(2026,9,1)),2);assert.equal(card.invoice_amount,100);assert.equal(store.transactions.length,1)});
test('Archive preserves account balance/history, blocks new posts and can be reversed',()=>{reset();const other=store.addAccount({name:'Other',default_currency:'BRL',initial_balance:500});store.archiveAccount(other.id);assert.equal(other.balances.BRL,500);assert.throws(()=>store.addTransaction({tx_type:'EXPENSE',account_from_id:other.id,asset_from:'BRL',amount_from:20}),/arquivada/);store.updateAccount(other.id,{name:'Renamed'});assert.equal(other.name,'Renamed');assert.throws(()=>store.archiveAccount('acc-main'),/ativa/);store.archiveAccount(other.id,false);store.addTransaction({tx_type:'EXPENSE',account_from_id:other.id,asset_from:'BRL',amount_from:20});assert.equal(other.balances.BRL,480)});
test('Backup roundtrip keeps monthly occurrences and rejects malformed monthly rows',()=>{reset();const f=rent();store.payFixedExpense(f.id,f.period,'acc-main',40);const data=store.exportJSON();assert.equal(store.importJSON(data),true);assert.equal(store.getPendingFixedExpensesTotal('BRL'),60);const broken=JSON.parse(data);broken.fixedExpenses[0].occurrences[0].amount=-1;assert.equal(store.importJSON(JSON.stringify(broken)),false);assert.equal(store.getPendingFixedExpensesTotal('BRL'),60)});
test('Stopping recurrence preserves unpaid history without generating future bills',()=>{reset();try{fakeDate('2026-10-15T12:00:00Z');const f=rent();store.deleteFixedExpense(f.id);fakeDate('2026-12-01T12:00:00Z');const rows=store.getFixedOccurrences(new Date(),14);assert.equal(rows.length,1);assert.equal(rows[0].period,'2026-10');assert.equal(store.getPendingFixedExpensesTotal('BRL'),100)}finally{globalThis.Date=RealDate}});
test('Converting FIAT_BANK to CREDIT_CARD succeeds when empty, with or without inverting positive balance',()=>{
  reset();
  const a=store.addAccount({name:'Banco Vazio',type:'FIAT_BANK',default_currency:'BRL',initial_balance:0});
  store.updateAccount(a.id,{name:'Cartao Corrigido',type:'CREDIT_CARD',default_currency:'BRL',credit_limit:5000,due_day:10,closing_day:3});
  assert.equal(a.name,'Cartao Corrigido');
  assert.equal(a.type,'CREDIT_CARD');
  assert.equal(a.credit_limit,5000);
  assert.equal(a.due_day,10);
  assert.equal(a.closing_day,3);
  assert.equal(a.invoice_amount,0);
  assert.equal(validateBackup(JSON.parse(store.exportJSON())),true);

  const b=store.addAccount({name:'Saldo Invertido',type:'FIAT_BANK',default_currency:'BRL',initial_balance:350});
  store.updateAccount(b.id,{type:'CREDIT_CARD',credit_limit:4000,due_day:15,closing_day:8,invert_balance_to_debt:true});
  assert.equal(b.type,'CREDIT_CARD');
  assert.equal(b.invoice_amount,350);
  assert.ok(store.getCardInvoices(b.id).some(i=>i.amount===350));
  assert.equal(validateBackup(JSON.parse(store.exportJSON())),true);
});
test('Converting CREDIT_CARD to FIAT_BANK clears card metadata when account has no movements',()=>{
  reset();
  const c=store.addAccount({name:'Card Convert',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:0,due_day:20,closing_day:13});
  store.updateAccount(c.id,{type:'FIAT_BANK',name:'Conta Convertida'});
  assert.equal(c.type,'FIAT_BANK');
  assert.equal(c.credit_limit,undefined);
  assert.equal(c.due_day,undefined);
  assert.equal(c.closing_day,undefined);
  assert.equal(c.invoice_amount,undefined);
  assert.equal(validateBackup(JSON.parse(store.exportJSON())),true);
});
test('updateAccount blocks type and currency changes when movements exist, while still allowing name/limit/dates and empty currency changes',()=>{
  reset();
  const acc=store.addAccount({name:'Banco Com Movimento',type:'FIAT_BANK',default_currency:'BRL',initial_balance:500});
  store.addTransaction({tx_type:'EXPENSE',account_from_id:acc.id,asset_from:'BRL',amount_from:50,note:'Gasto'});
  assert.throws(()=>store.updateAccount(acc.id,{type:'CREDIT_CARD',credit_limit:1000,due_day:10,closing_day:3}),/lançamentos/);
  assert.equal(acc.type,'FIAT_BANK');
  assert.throws(()=>store.updateAccount(acc.id,{default_currency:'PYG'}),/lançamentos/);
  assert.equal(acc.default_currency,'BRL');
  store.updateAccount(acc.id,{name:'Banco Renomeado'});
  assert.equal(acc.name,'Banco Renomeado');

  const card=store.addAccount({name:'Cartao Com Movimento',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:0,credit_limit:2000,due_day:15,closing_day:8});
  store.addTransaction({tx_type:'EXPENSE',account_from_id:card.id,asset_from:'BRL',amount_from:100,note:'Compra'});
  assert.throws(()=>store.updateAccount(card.id,{type:'FIAT_BANK'}),/lançamentos/);
  store.updateAccount(card.id,{name:'Cartao Atualizado',credit_limit:3500,due_day:20,closing_day:12});
  assert.equal(card.name,'Cartao Atualizado');
  assert.equal(card.credit_limit,3500);
  assert.equal(card.due_day,20);
  assert.equal(card.closing_day,12);

  const empty=store.addAccount({name:'Vazia',type:'FIAT_BANK',default_currency:'BRL',initial_balance:100});
  store.updateAccount(empty.id,{default_currency:'PYG'});
  assert.equal(empty.default_currency,'PYG');
  assert.equal(empty.balances.PYG,100);
  assert.equal(empty.balances.BRL,undefined);
});
test('deleteAccount deletes safely, reverts swaps, clears profile refs and protects last active account',()=>{
  reset();
  const empty=store.addAccount({name:'Vazia',default_currency:'BRL',initial_balance:50});
  const emptyRes=store.deleteAccount(empty.id);
  assert.equal(emptyRes.removedTransactionsCount,0);
  assert.equal(store.accounts.some(a=>a.id===empty.id),false);

  const other=store.addAccount({name:'Destino',default_currency:'BRL',initial_balance:0});
  store.settings.bankProfiles=[{id:'bp-test',name:'Test Bank',accountId:other.id,statementKind:'BANK_ACCOUNT',defaultCurrency:'BRL'}];
  store.addTransaction({tx_type:'SWAP',account_from_id:'acc-main',account_to_id:other.id,asset_from:'BRL',amount_from:200,asset_to:'BRL',amount_to:200,note:'Transfer'});
  assert.equal(store.accounts[0].balances.BRL,800);
  assert.throws(()=>store.deleteAccount(other.id),/lançamento/);
  const delRes=store.deleteAccount(other.id,{deleteTransactions:true});
  assert.equal(delRes.removedTransactionsCount,1);
  assert.equal(store.accounts[0].balances.BRL,1000);
  assert.equal(store.transactions.length,0);
  assert.equal(store.settings.bankProfiles[0].accountId,'');
  assert.equal(validateBackup(JSON.parse(store.exportJSON())),true);

  assert.throws(()=>store.deleteAccount('acc-main',{deleteTransactions:true}),/ativa/);
});
