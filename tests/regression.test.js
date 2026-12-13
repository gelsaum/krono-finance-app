import test from 'node:test';
import assert from 'node:assert/strict';
const memory = new Map();
globalThis.localStorage = {getItem:k=>memory.get(k)??null,setItem:(k,v)=>memory.set(k,String(v))};
Object.defineProperty(globalThis,'navigator',{value:{onLine:false},configurable:true});
const {store} = await import('../js/store.js');
const {ratesEngine} = await import('../js/rates.js');
const {parseFlexibleNumber, monthKey} = await import('../js/utils/formatters.js');
const {FastPadController} = await import('../js/components/fastPad.js');
const {DashboardView} = await import('../js/components/dashboardView.js');
const {TimelineView} = await import('../js/components/timelineView.js');
const {isEncryptedEnvelope} = await import('../js/utils/vaultCrypto.js');
function reset() {
  store.listeners=[];
  store.clearAllData('BRL');store.settings.baseCurrency='BRL';store.customCurrencies=[];
  ratesEngine.rates={USD:1,BRL:5,PYG:7500,USDT:1,BTC:0.00002};
  store.accounts[0].balances.BRL=1000;
}
function dom() {
 const els=new Map();
 globalThis.document={getElementById:id=>{if(!els.has(id))els.set(id,{textContent:'',innerHTML:'',querySelector:()=>null,classList:{toggle(){}}});return els.get(id)}};
 return els;
}

test('Fast Pad distinguishes exact and automatic thousands, and prefills a draft without posting it', t => {
  reset();
  store.accounts[0].name = 'Carteira QA';
  store.accounts[0].default_currency = 'PYG';
  store.accounts[0].balances.PYG = 5000;
  store.settings.baseCurrency = 'PYG';
  const category = store.addCategory({ name: 'Café', icon: '☕', color: '#123456', budget: 0 });
  const elements = new Map();
  const element = id => {
    if (!elements.has(id)) {
      const classes = new Set();
      elements.set(id, {
        addEventListener: t.mock.fn(),
        classList: { add: name => classes.add(name), remove: name => classes.delete(name), toggle: (name, active) => active ? classes.add(name) : classes.delete(name) }
      });
    }
    return elements.get(id);
  };
  const keys = new Set(['visor-amount-text', 'visor-currency-label', 'visor-sub-conversion', 'fastpad-account-name',
    'fastpad-note-input', 'fastpad-submit-btn', 'fastpad-submit-label', 'installment-control', 'fastpad-installments']);
  const categoryRow = element('category-carousel');
  globalThis.window = { addEventListener: t.mock.fn() };
  globalThis.document = {
    getElementById: id => keys.has(id) || id === 'category-carousel' ? element(id) : null,
    querySelector: () => null,
    querySelectorAll: () => []
  };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  const app = { showToast: t.mock.fn(), openSwapModal: t.mock.fn(), openAddAccountModal: t.mock.fn() };
  const fastPad = new FastPadController(app);
  assert.match(categoryRow.innerHTML, /Café/);

  fastPad.handleKeyPress('5');
  assert.equal(fastPad.getNumericAmount(), 5000);
  assert.match(element('visor-amount-text').innerHTML, /visor-ghost-zeros/);
  const toggleClick = element('visor-sub-conversion').addEventListener.mock.calls.find(call => call.arguments[0] === 'click');
  toggleClick.arguments[1]({ target: { closest: () => ({}) } });
  assert.equal(fastPad.getNumericAmount(), 5);
  fastPad.submitTransaction();
  assert.equal(store.accounts[0].balances.PYG, 4995);
  assert.equal(store.transactions[0].category_id, category.id);
  assert.equal(element('visor-amount-text').textContent, '0');

  fastPad.processNLP('Recebi 40 guaranis Carteira QA');
  assert.equal(fastPad.getNumericAmount(), 40);
  assert.equal(store.transactions.length, 1);
  assert.match(element('fastpad-note-input').value, /Recebi/);
  fastPad.submitTransaction();
  assert.equal(store.transactions[0].tx_type, 'INCOME');
  assert.equal(store.accounts[0].balances.PYG, 5035);
  fastPad.submitTransaction();
  assert.equal(app.showToast.mock.calls.at(-1).arguments[1], 'error');
  assert.equal(store.transactions.length, 2);

  fastPad.processNLP('Recebi 20 euros Carteira QA');
  assert.equal(fastPad.selectedCurrency, 'PYG');
  assert.equal(fastPad.getNumericAmount(), 0);
  assert.deepEqual(store.accounts[0].balances, { BRL: 1000, PYG: 5035 });
  assert.match(app.showToast.mock.calls.at(-1).arguments[0], /EUR/);

  fastPad.selectedCurrency = 'BRL';
  for (const key of ['2', '.', '5', '000']) fastPad.handleKeyPress(key);
  assert.equal(fastPad.getNumericAmount(), 2500);
  fastPad.handleKeyPress('BACKSPACE');
  assert.equal(fastPad.getNumericAmount(), 250);
  fastPad.handleKeyPress('CLEAR');
  assert.equal(fastPad.getNumericAmount(), 0);
  fastPad.setTxType('SWAP');
  assert.equal(app.openSwapModal.mock.callCount(), 1);
});
test('Parsing thousands, decimal currencies and malformed input',()=>{
 for(const [input,curr,want] of [['1.500.000','PYG',1500000],['1.500.000,50','BRL',1500000.5],['1,500,000.50','USD',1500000.5],['1500.50','BRL',1500.5],['0,0058','BTC',0.0058],['1.234','BTC',1.234],['1.500','PYG',1500]]) assert.equal(parseFlexibleNumber(input,curr),want,input);
 for(const value of ['1.2.3','42abc','Infinity','NaN']) assert.ok(Number.isNaN(parseFlexibleNumber(value)));
});

test('protects existing local recovery copies when enabling a PIN and preserves PIN on sync import', async () => {
  memory.clear();
  const localStore = new store.constructor();
  localStorage.removeItem = key => memory.delete(key);
  localStore.clearAllData('BRL');
  const backup = localStore.createLocalBackup('Recovery copy');
  await localStore.setPin('4938');
  assert.equal(isEncryptedEnvelope(memory.get('krono_state_v2')), true);
  assert.equal(memory.has('krono_local_backups'), false);

  const restarted = new store.constructor();
  assert.equal(restarted.isAuthRequired(), true);
  assert.equal(await restarted.verifyPin('0000'), false);
  assert.equal(await restarted.verifyPin('4938'), true);
  assert.equal(restarted.getLocalBackups().some(item => item.id === backup.id), true);
  const remote = JSON.parse(restarted.exportJSON());
  remote.settings = { baseCurrency: 'BRL', authEnabled: false, pinHash: null };
  assert.equal(restarted.importJSON(JSON.stringify(remote), { preserveLocalPin: true }), true);
  await restarted._saveChain;
  assert.equal(isEncryptedEnvelope(memory.get('krono_state_v2')), true);
  await restarted.setPin(null);
  assert.equal(JSON.parse(memory.get('krono_local_backups')).some(item => item.id === backup.id), true);
});
test('Expense, income, transfer and deletion preserve balances',()=>{
 reset();
 const second=store.addAccount({name:'USD',default_currency:'USD',initial_balance:0});
 const expense=store.addTransaction({tx_type:'EXPENSE',account_from_id:'acc-main',asset_from:'BRL',amount_from:50});
 assert.equal(store.accounts[0].balances.BRL,950);store.deleteTransaction(expense.id);assert.equal(store.accounts[0].balances.BRL,1000);
 const income=store.addTransaction({tx_type:'INCOME',account_to_id:second.id,asset_to:'USD',amount_to:100});
 assert.equal(store.getTransactionValue(income),500);store.deleteTransaction(income.id);assert.equal(second.balances.USD,0);
 const swap=store.addTransaction({tx_type:'SWAP',account_from_id:'acc-main',account_to_id:second.id,asset_from:'BRL',asset_to:'USD',amount_from:100,amount_to:20});
 assert.equal(store.accounts[0].balances.BRL,900);assert.equal(second.balances.USD,20);store.deleteTransaction(swap.id);assert.equal(store.accounts[0].balances.BRL,1000);assert.equal(second.balances.USD,0);
});
test('Invalid transactions never change balances',()=>{
 reset();
 for(const amount of [-1,0,NaN,Infinity]) assert.throws(()=>store.addTransaction({tx_type:'EXPENSE',account_from_id:'acc-main',asset_from:'BRL',amount_from:amount}));
 assert.throws(()=>store.addTransaction({tx_type:'SWAP',account_from_id:'acc-main',asset_from:'BRL',amount_from:100}));
 assert.equal(store.transactions.length,0);assert.equal(store.accounts[0].balances.BRL,1000);
});

test('expenses and income require a currency already held by the selected account', () => {
  reset();
  const guarani = store.addAccount({ name: 'Conta PYG', default_currency: 'PYG', initial_balance: 1000 });
  const euro = store.addAccount({ name: 'Conta EUR', default_currency: 'EUR', initial_balance: 0 });
  assert.throws(() => store.addTransaction({ tx_type: 'EXPENSE', account_from_id: guarani.id, asset_from: 'EUR', amount_from: 25 }), /EUR/);
  assert.throws(() => store.addTransaction({ tx_type: 'INCOME', account_to_id: guarani.id, asset_to: 'EUR', amount_to: 25 }), /EUR/);
  assert.deepEqual(guarani.balances, { PYG: 1000 });
  assert.equal(store.transactions.length, 0);
  store.addTransaction({ tx_type: 'INCOME', account_to_id: euro.id, asset_to: 'EUR', amount_to: 25 });
  assert.equal(euro.balances.EUR, 25);
  guarani.balances.USD = 0;
  store.addTransaction({ tx_type: 'INCOME', account_to_id: guarani.id, asset_to: 'USD', amount_to: 3 });
  assert.deepEqual(guarani.balances, { PYG: 1000, USD: 3 });
});
test('Legacy and new credit cards retain opening debt after reload',()=>{
 reset();store.accounts=[{id:'old',name:'Old',type:'CREDIT_CARD',default_currency:'BRL',invoice_amount:1480,balances:{BRL:-1480}}];
 const tx=store.addTransaction({tx_type:'EXPENSE',account_from_id:'old',asset_from:'BRL',amount_from:100});
 store.loadState();assert.equal(store.accounts[0].invoice_amount,1580);
 store.deleteTransaction(tx.id);store.loadState();assert.equal(store.accounts[0].invoice_amount,1480);
 const card=store.addAccount({name:'New',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:200});
 store.loadState();assert.equal(store.accounts.find(a=>a.id===card.id).invoice_amount,200);
});
test('Fast Pad swap opens transfer form instead of debiting money',()=>{
 reset();let opened=false;
 const pad=Object.create(FastPadController.prototype);Object.assign(pad,{txType:'SWAP',app:{openSwapModal(){opened=true}}});pad.submitTransaction();assert.equal(opened,true);assert.equal(store.transactions.length,0);
});
test('Fixed payments require account, debit once, undo and recur next month',()=>{
 reset();const fixed=store.addFixedExpense({name:'Rent',amount:100,currency:'BRL'});
 assert.throws(()=>store.toggleFixedExpensePaid(fixed.id));
 store.toggleFixedExpensePaid(fixed.id,'acc-main');assert.equal(store.accounts[0].balances.BRL,900);assert.equal(store.getPendingFixedExpensesTotal('BRL'),0);assert.equal(store.transactions.length,1);
 store.loadState();assert.equal(store.fixedExpenses[0].paid,true);
 store.toggleFixedExpensePaid(fixed.id);assert.equal(store.accounts[0].balances.BRL,1000);assert.equal(store.transactions.length,0);
 store.toggleFixedExpensePaid(fixed.id,'acc-main');
 const next=new Date();next.setMonth(next.getMonth()+1,1);store.rollFixedExpenses(next);
 assert.equal(store.fixedExpenses[0].paid,false);assert.equal(store.accounts[0].balances.BRL,900);assert.equal(store.transactions.length,1);
});
test('Deleting payment marks fixed expense pending; duplicate is independent',()=>{
 reset();const f=store.addFixedExpense({name:'Rent',amount:100,currency:'BRL'});store.toggleFixedExpensePaid(f.id,'acc-main');
 const copy=store.duplicateTransaction(f.payment_tx_id);store.deleteTransaction(copy.id);assert.equal(f.paid,true);
 store.deleteTransaction(f.payment_tx_id);assert.equal(f.paid,false);assert.equal(store.accounts[0].balances.BRL,1000);
});
test('Backup round trip restores custom currency and rejects malformed data atomically',()=>{
 reset();store.addCustomCurrency({symbol:'TESTCOIN',name:'Test',priceUsd:25});
 const backup=store.exportJSON();store.customCurrencies=[];ratesEngine.rates.TESTCOIN=1;
 assert.equal(store.importJSON(backup),true);assert.equal(store.customCurrencies[0].symbol,'TESTCOIN');assert.equal(ratesEngine.convert(2,'TESTCOIN','USD'),50);
 const before=JSON.parse(store.exportJSON()); delete before.exportedAt;assert.equal(store.importJSON('{"accounts":{},"transactions":[]}'),false);const after=JSON.parse(store.exportJSON()); delete after.exportedAt; assert.deepEqual(after,before);
 const bad=JSON.parse(backup);bad.accounts[0].balances.BRL='NaN';assert.equal(store.importJSON(JSON.stringify(bad)),false);assert.equal(store.accounts[0].balances.BRL,1000);
});
test('Monthly categories exclude past years and use saved exchange value',()=>{
 reset();const els=dom();store.categories=[{id:'food',name:'Food',icon:'X',budget:100,currency:'BRL'}];
 store.transactions=[{tx_type:'EXPENSE',category_id:'food',amount_from:50,asset_from:'BRL',tx_date:'2000-01-01T12:00:00Z'}];
 const view=Object.create(DashboardView.prototype);view.renderTopCategories('BRL');assert.equal(els.get('dashboard-categories-list').innerHTML.includes('R$ 50,00'),false);
 const dollarAccount=store.addAccount({name:'Conta USD',default_currency:'USD',initial_balance:100});
 const tx=store.addTransaction({tx_type:'EXPENSE',account_from_id:dollarAccount.id,asset_from:'USD',amount_from:10,category_id:'food'});ratesEngine.rates.BRL=10;
 assert.equal(store.getTransactionValue(tx),50);view.renderTopCategories('BRL');assert.ok(els.get('dashboard-categories-list').innerHTML.includes('R$ 50,00'));
 const copy=store.duplicateTransaction(tx.id);assert.equal(store.getTransactionValue(copy),100);
});
test('Timeline escapes notes, tags, account names and stored snapshots',()=>{
 reset();const els=dom();const payload='<img src=x onerror="alert(1)">';store.accounts[0].name=payload;
 store.transactions=[{id:'x',tx_type:'EXPENSE',account_from_id:'acc-main',note:payload,tags:[payload],exchange_rate_snapshot:payload,asset_from:'BRL',amount_from:10,tx_date:new Date().toISOString()}];
 const view=Object.create(TimelineView.prototype);Object.assign(view,{activeFilter:'ALL',searchQuery:''});view.render();
 const html=els.get('timeline-groups-list').innerHTML;assert.equal(html.includes('<img'),false);assert.ok(html.includes('&lt;img'));
});
test('Safe-to-spend reserves card debt and counts today',()=>{
 reset();const els=dom();store.addAccount({name:'Card',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:300});
 const view=Object.create(DashboardView.prototype);view.renderFixedExpenses=()=>{};view.renderTopCategories=()=>{};view.renderMarketTicker=()=>{};view.render();
 assert.equal(els.get('safe-spend-amount-val').textContent,'R$ 700,00');
 const now=new Date();const days=new Date(now.getFullYear(),now.getMonth()+1,0).getDate()-now.getDate()+1;
 assert.ok(els.get('daily-allowance-val').textContent.includes('('+days+'d)'));
});
test('USDT conversions are reversible',()=>{
 reset();ratesEngine.rates.USDT=1.0002;assert.ok(Math.abs(ratesEngine.convert(ratesEngine.convert(100,'USD','USDT'),'USDT','USD')-100)<1e-8);
});

test('Legacy recurring status migration persists its period',()=>{
 reset();store.fixedExpenses=[{id:'legacy',name:'Paid',amount:10,currency:'BRL',paid:true}];store.rollFixedExpenses();
 assert.equal(JSON.parse(memory.get('krono_fixed_expenses'))[0].period,monthKey());
});
test('Card foreign currency posting cannot silently bypass invoice',()=>{
 reset();const card=store.addAccount({name:'Card',type:'CREDIT_CARD',default_currency:'BRL',initial_balance:0});
 assert.throws(()=>store.addTransaction({tx_type:'EXPENSE',account_from_id:card.id,asset_from:'USD',amount_from:100}));
 assert.equal(card.invoice_amount,0);
});

test('Dashboard and MCP value USD liquidity at the same purchase rate', async t => {
  const { getFinancialSummary } = await import('../mcp/kronoService.js');
  const { formatCurrency } = await import('../js/utils/formatters.js');
  reset();
  const els = dom();
  const original = ratesEngine.fiatSpreads;
  t.after(() => { ratesEngine.fiatSpreads = original; });
  ratesEngine.fiatSpreads = { USD_PYG: { buy: 7400, sell: 7600, mid: 7500 } };
  store.settings.baseCurrency = 'PYG';
  store.accounts[0].balances = { USD: 100 };
  const view = Object.create(DashboardView.prototype);
  Object.assign(view, { renderFixedExpenses() {}, renderTopCategories() {}, renderMarketTicker() {} });
  view.render();
  assert.equal(els.get('safe-spend-amount-val').textContent, formatCurrency(740000, 'PYG'));
  const summary = getFinancialSummary({ store, ratesEngine });
  assert.equal(summary.safeToSpend.amount, 740000);
});
