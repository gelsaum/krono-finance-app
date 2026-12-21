import { ledgerStorage as localStorage } from './storage/space.js';
import { ratesEngine } from './rates.js';
import { monthKey } from './utils/formatters.js';
import { addMonthsClamped, invoicePeriod, periodDate } from './finance.js';
import { t } from './utils/i18n.js';
const EPS=1e-7;
function indexFixedPayments(transactions,ignoreId=null){
  const map=new Map();
  for(const t of transactions){
    if(t.id===ignoreId||t.tx_type!=='EXPENSE'||!t.fixed_expense_id)continue;
    const key=t.fixed_expense_id+'|'+t.fixed_period;
    let list=map.get(key);
    if(!list){list=[];map.set(key,list);}
    list.push(t);
  }
  return map;
}
export const billingMethods={
  rollFixedExpenses(date=new Date()) {
    const period=monthKey(date);
    let changed=false;
    const unvaluedByItem=new Map();
    const txById=new Map();
    for(const t of this.transactions){
      if(t.id)txById.set(t.id,t);
      if(t.fixed_expense_id&&t.fixed_paid_value==null){
        let list=unvaluedByItem.get(t.fixed_expense_id);
        if(!list){list=[];unvaluedByItem.set(t.fixed_expense_id,list);}
        list.push(t);
      }
    }
    for(const item of this.fixedExpenses){
      const original=item.period||period;
      if(!Array.isArray(item.occurrences)){
        item.occurrences=[{period:original,amount:item.amount,currency:item.currency,due_day:item.due_day,legacy_paid_amount:item.paid&&!item.payment_tx_id?item.amount:0}];
        changed=true;
        const old=item.payment_tx_id?txById.get(item.payment_tx_id):null;
        if(old&&!old.fixed_expense_id){
          old.fixed_expense_id=item.id;
          old.fixed_period=original;
          let list=unvaluedByItem.get(item.id);
          if(!list){list=[];unvaluedByItem.set(item.id,list);}
          if(old.fixed_paid_value==null)list.push(old);
        }
      }
      let cursor=original;
      if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(cursor))cursor=period;
      const seenPeriods=new Set(item.occurrences.map(o=>o.period));
      const occByPeriod=new Map(item.occurrences.map(o=>[o.period,o]));
      for(let guard=0;!item.archived&&cursor<=period&&guard<1200;guard++,cursor=monthKey(addMonthsClamped(periodDate(cursor),1))){
        if(!seenPeriods.has(cursor)){
          const occ={period:cursor,amount:item.amount,currency:item.currency,due_day:item.due_day,legacy_paid_amount:0};
          item.occurrences.push(occ);
          seenPeriods.add(cursor);
          occByPeriod.set(cursor,occ);
          changed=true;
        }
      }
      const unvalued=unvaluedByItem.get(item.id);
      if(unvalued){
        for(const tx of unvalued){
          const occurrence=occByPeriod.get(tx.fixed_period);
          if(occurrence){
            tx.fixed_paid_currency=occurrence.currency;
            tx.fixed_paid_value=tx.base_currency===occurrence.currency&&Number.isFinite(tx.base_currency_value)?tx.base_currency_value:ratesEngine.convert(tx.amount_from,tx.asset_from,occurrence.currency);
            changed=true;
          }
        }
      }
      if(item.period!==period){item.period=period;changed=true;}
    }
    if(this.syncFixedExpenses())changed=true;
    if(changed){
      try{localStorage.setItem('krono_fixed_expenses',JSON.stringify(this.fixedExpenses));}catch{}
    }
  },
  fixedPaymentValue(tx,occurrence){
    if(tx.fixed_paid_currency===occurrence.currency && Number.isFinite(tx.fixed_paid_value))return tx.fixed_paid_value;
    return ratesEngine.convert(tx.amount_from,tx.asset_from,occurrence.currency);
  },
  occurrenceState(item,occurrence,ignoreId=null,paymentMap=null){
    const rows=paymentMap?(paymentMap.get(item.id+'|'+occurrence.period)||[]):this.transactions.filter(t=>t.id!==ignoreId&&t.tx_type==='EXPENSE'&&t.fixed_expense_id===item.id&&t.fixed_period===occurrence.period);
    const paidAmount=(occurrence.legacy_paid_amount||0)+rows.reduce((total,t)=>total+this.fixedPaymentValue(t,occurrence),0);
    const paid=paidAmount+EPS>=occurrence.amount;
    return {...occurrence,template_id:item.id,name:item.name,category_id:item.category_id,paidAmount,remaining:paid?0:Math.max(0,occurrence.amount-paidAmount),paid,paymentIds:rows.map(t=>t.id),virtual:false};
  },
  syncFixedExpenses(paymentMap=null){
    const map=paymentMap||indexFixedPayments(this.transactions);
    let changed=false;
    for(const item of this.fixedExpenses){
      const cycle=item.occurrences?.find(o=>o.period===item.period);if(!cycle)continue;
      const state=this.occurrenceState(item,cycle,null,map);
      const nextTxId=state.paymentIds.at(-1)||null;
      if(item.paid!==state.paid||(item.payment_tx_id||null)!==nextTxId){
        item.paid=state.paid;
        item.payment_tx_id=nextTxId;
        changed=true;
      }
    }
    return changed;
  },
  getFixedOccurrences(now=new Date(),futureDays=0){
    this.rollFixedExpenses(now);
    const current=monthKey(now),until=new Date(now);until.setDate(until.getDate()+futureDays);
    const nextMonthEnd=monthKey(until);
    const paymentMap=indexFixedPayments(this.transactions);
    const rows=[];
    for(const item of this.fixedExpenses){
      for(const o of item.occurrences||[])if(o.period<=current)rows.push(this.occurrenceState(item,o,null,paymentMap));
      if(futureDays>0&&!item.archived){let next=monthKey(addMonthsClamped(periodDate(current),1));for(let guard=0;next<=nextMonthEnd&&guard<48;guard++,next=monthKey(addMonthsClamped(periodDate(next),1)))rows.push({...item,period:next,template_id:item.id,paid:false,paidAmount:0,remaining:item.amount,virtual:true});}
    }
    return rows.map(row=>({...row,due:periodDate(row.period,row.due_day)})).sort((a,b)=>a.due-b.due);
  },
  deleteFixedExpense(id){const item=this.fixedExpenses.find(f=>f.id===id);if(item){this.rollFixedExpenses();item.archived=true;this.save();}},
  getPendingFixedExpensesTotal(currency='PYG'){
    return this.getFixedOccurrences().reduce((sum,o)=>sum+ratesEngine.convert(o.remaining,o.currency,currency),0);
  },
  getFixedPaymentAccounts() {
    return this.accounts.filter(account => !account.archived && account.type !== 'CREDIT_CARD');
  },
  validateFixedPaymentAccount(accountId) {
    const account = this.getFixedPaymentAccounts().find(candidate => candidate.id === accountId);
    if (!account) throw new Error(t('fixed.account_unavailable_error'));
    return account;
  },
  setFixedExpensePaymentAccount(id, accountId) {
    const item = this.fixedExpenses.find(expense => expense.id === id);
    if (!item) throw new Error('Despesa fixa não encontrada.');
    item.payment_account_id = accountId ? this.validateFixedPaymentAccount(accountId).id : null;
    this.save();
  },
  payFixedExpense(id,period,accountId,amount){
    this.rollFixedExpenses();const item=this.fixedExpenses.find(f=>f.id===id),o=item?.occurrences.find(o=>o.period===period);
    const account=this.getFixedPaymentAccounts().find(a=>a.id===accountId);
    if(!o||!account||!Number.isFinite(amount)||amount<=0||amount>this.occurrenceState(item,o).remaining+EPS)throw new Error('Confira a conta e o valor pendente desta despesa.');
    return this.addTransaction({tx_type:'EXPENSE',account_from_id:account.id,asset_from:account.default_currency,amount_from:ratesEngine.convert(amount,o.currency,account.default_currency),asset_id:item.asset_id,category_id:item.category_id,note:item.name+' • '+period,fixed_expense_id:id,fixed_period:period,fixed_paid_value:amount,fixed_paid_currency:o.currency});
  },
  toggleFixedExpensePaid(id,accountId=null){
    this.rollFixedExpenses();const item=this.fixedExpenses.find(f=>f.id===id);if(!item)return;
    const o=item.occurrences.find(o=>o.period===item.period),state=this.occurrenceState(item,o);
    if(!state.paid)return this.payFixedExpense(id,item.period,accountId,state.remaining);
    for(const txId of state.paymentIds){const tx=this.transactions.find(t=>t.id===txId);this.revertBalanceChange(tx);this.transactions=this.transactions.filter(t=>t.id!==txId);}
    o.legacy_paid_amount=0;this.syncFixedExpenses();this.save();
  },
  validateTransactionRelations(tx,ignoreId=null){
    if(tx.card_payment_period){
      const card=this.accounts.find(a=>a.id===tx.account_to_id&&a.type==='CREDIT_CARD');
      if(!card||tx.tx_type!=='SWAP')throw new Error('Pagamento de fatura inválido.');
      const pending=this.getCardInvoices(card.id).find(i=>i.period===tx.card_payment_period)?.amount||0;
      const old=this.transactions.find(t=>t.id===ignoreId&&t.card_payment_period===tx.card_payment_period&&t.account_to_id===card.id);
      if(tx.amount_to>pending+(old?.amount_to||0)+EPS)throw new Error('O pagamento ultrapassa o valor pendente da fatura.');
    }
    if(tx.fixed_expense_id){
      this.rollFixedExpenses();const item=this.fixedExpenses.find(f=>f.id===tx.fixed_expense_id),o=item?.occurrences.find(o=>o.period===tx.fixed_period);
      if(!o||tx.tx_type!=='EXPENSE')throw new Error('Vencimento de despesa fixa não encontrado.');
      if(this.fixedPaymentValue(tx,o)>this.occurrenceState(item,o,ignoreId).remaining+EPS)throw new Error('O pagamento ultrapassa o saldo desta despesa.');
    }
  },
  editInstallmentGroup(groupId,changes,now=new Date()){
    const today=new Date(now);today.setHours(0,0,0,0);
    const future=this.transactions.filter(t=>t.installment_group===groupId&&new Date(t.tx_date)>=today).sort((a,b)=>new Date(a.tx_date)-new Date(b.tx_date));
    if(!future.length)throw new Error('Não há parcelas de hoje ou futuras para alterar.');
    const rows=future.map((old,index)=>{
      const amount=changes.amount==null?old.amount_from:Number(changes.amount);
      const date=changes.firstDate?addMonthsClamped(changes.firstDate,index):new Date(old.tx_date);
      if(date<today)throw new Error('As parcelas alteradas devem ser de hoje ou futuras.');
      const row=this.createTransaction({...old,note:changes.note??old.note,amount_from:amount,amount_to:amount,tx_date:date.toISOString()},old.id);row.id=old.id;
      if(old.base_currency&&Number.isFinite(old.base_currency_value)&&old.amount_from>0){row.base_currency=old.base_currency;row.base_currency_value=old.base_currency_value*amount/old.amount_from;row.exchange_rate_snapshot=old.exchange_rate_snapshot;}
      return row;
    });
    future.forEach(t=>this.revertBalanceChange(t));rows.forEach(t=>this.applyBalanceChange(t));
    const replacements=new Map(rows.map(t=>[t.id,t]));this.transactions=this.transactions.map(t=>replacements.get(t.id)||t);this.save();return rows.length;
  },
  cancelInstallmentGroup(groupId,now=new Date()){
    const today=new Date(now);today.setHours(0,0,0,0);
    const rows=this.transactions.filter(t=>t.installment_group===groupId&&new Date(t.tx_date)>=today);
    if(!rows.length)throw new Error('Não há parcelas de hoje ou futuras para cancelar.');
    const ids=new Set(rows.map(t=>t.id));rows.forEach(t=>this.revertBalanceChange(t));this.transactions=this.transactions.filter(t=>!ids.has(t.id));this.save();return rows.length;
  },
  updateAccount(id,data){
    const account=this.accounts.find(a=>a.id===id);if(!account)throw new Error('Conta não encontrada.');
    const name=String(data.name??account.name??'').trim();if(!name)throw new Error('Informe um nome.');
    const validTypes=['FIAT_BANK','CASH','CRYPTO_WALLET','CREDIT_CARD'];
    const nextType=data.type||account.type;
    if(!validTypes.includes(nextType))throw new Error('Tipo de conta inválido.');
    const nextCurr=String(data.default_currency||account.default_currency||'').trim().toUpperCase();
    if(!/^[A-Z0-9]{2,20}$/.test(nextCurr))throw new Error('Moeda inválida.');
    const linked=this.transactions.filter(t=>t.account_from_id===id||t.account_to_id===id);
    const typeChanged=nextType!==account.type;
    const currChanged=nextCurr!==account.default_currency;
    if(currChanged&&linked.length>0)throw new Error('Não é possível mudar a moeda de uma conta que já possui lançamentos.');
    if(typeChanged&&linked.length>0)throw new Error('Não é possível mudar o tipo de uma conta que já possui lançamentos.');

    let validatedCard=null;
    if(nextType==='CREDIT_CARD'){
      const mismatch=linked.some(t=>(t.account_from_id===id&&t.asset_from!==nextCurr)||(t.account_to_id===id&&t.asset_to!==nextCurr));
      if(mismatch)throw new Error('Esta conta possui lançamentos em outra moeda; ajuste-os antes de converter para Cartão de Crédito.');
      const limit=Number(data.credit_limit??account.credit_limit);
      if(!Number.isFinite(limit)||limit<=0)throw new Error('Informe um limite maior que zero.');
      const rawDue=data.due_day??account.due_day??15;
      const dueDay=Number(rawDue);
      if(!Number.isInteger(dueDay)||dueDay<1||dueDay>31)throw new Error('Informe um dia de vencimento entre 1 e 31.');
      const fallbackClose=dueDay>7?dueDay-7:28;
      const rawClose=data.closing_day??account.closing_day??fallbackClose;
      const closingDay=Number(rawClose);
      if(!Number.isInteger(closingDay)||closingDay<1||closingDay>31)throw new Error('Informe um dia de fechamento entre 1 e 31.');
      if(account.type!=='CREDIT_CARD'){
        const hasOtherBalance=Object.entries(account.balances||{}).some(([asset,val])=>asset!==nextCurr&&asset!==account.default_currency&&Math.abs(Number(val)||0)>EPS);
        if(hasOtherBalance)throw new Error('Transfira ou zere os saldos em outras moedas antes de converter para Cartão de Crédito.');
      }
      validatedCard={limit,dueDay,closingDay};
    }

    if(currChanged){
      const prevBal=account.balances?.[account.default_currency]||0;
      account.balances={[nextCurr]:prevBal};
      account.default_currency=nextCurr;
    }

    if(nextType==='CREDIT_CARD'){
      const wasCard=account.type==='CREDIT_CARD';
      const baseBal=Number(account.balances?.[nextCurr])||0;
      account.balances={[nextCurr]:(!wasCard&&data.invert_balance_to_debt&&baseBal>0)?-Math.abs(baseBal):baseBal};
      account.type='CREDIT_CARD';
      account.credit_limit=validatedCard.limit;
      account.due_day=validatedCard.dueDay;
      account.closing_day=validatedCard.closingDay;
      account.due_date='Dia '+validatedCard.dueDay;
      account.include_in_daily_balance=true;
      if(!wasCard){
        delete account.invoice_opening;
        delete account.invoice_opening_period;
        account.initial_invoice=Math.max(0,-(account.balances[nextCurr]||0));
      }else if(account.invoice_opening===0){
        account.invoice_opening_period=invoicePeriod(account,new Date());
      }
      this.syncAccountInvoice(account);
      this.initCardCycles();
    }else{
      if(account.type==='CREDIT_CARD'){
        for(const t of linked){
          if(t.account_to_id===id&&t.card_payment_period)t.card_payment_period=null;
        }
        delete account.credit_limit;
        delete account.due_day;
        delete account.closing_day;
        delete account.due_date;
        delete account.invoice_amount;
        delete account.initial_invoice;
        delete account.invoice_opening;
        delete account.invoice_opening_period;
      }
      account.type=nextType;
      if(nextType==='CRYPTO_WALLET'&&typeof data.include_in_daily_balance==='boolean'){
        account.include_in_daily_balance=data.include_in_daily_balance;
      }else if(nextType!=='CRYPTO_WALLET'){
        account.include_in_daily_balance=true;
      }
      if(!account.balances||typeof account.balances!=='object')account.balances={};
      if(account.balances[nextCurr]==null)account.balances[nextCurr]=0;
    }

    account.name=name;
    if('institution_group_id' in data){
      account.institution_group_id=data.institution_group_id||null;
    }
    this.save();
    return account;
  },
  deleteAccount(id,{deleteTransactions=false}={}){
    const idx=this.accounts.findIndex(a=>a.id===id);
    if(idx===-1)throw new Error('Conta não encontrada.');
    if(!this.accounts.some(a=>a.id!==id&&!a.archived))throw new Error('Mantenha pelo menos uma conta ativa.');
    const linked=this.transactions.filter(t=>t.account_from_id===id||t.account_to_id===id);
    if(linked.length>0&&!deleteTransactions){
      throw new Error(`Esta conta possui ${linked.length} lançamento(s). Confirme a exclusão com lançamentos ou arquive a conta para preservar o histórico.`);
    }
    if (linked.some(tx => tx.payable_id || tx.receivable_id || tx.subscription_id)) {
      throw new Error('Arquive a conta ou estorne primeiro os lançamentos vinculados a compromissos e assinaturas.');
    }
    if(linked.length>0){
      try{this.createLocalBackup('Antes de excluir '+this.accounts[idx].name);}catch{}
      for(const t of linked)this.revertBalanceChange(t);
      const linkedIds=new Set(linked.map(t=>t.id));
      this.transactions=this.transactions.filter(t=>!linkedIds.has(t.id));
      this.syncFixedExpenses();
    }
    if(Array.isArray(this.settings?.bankProfiles)){
      this.settings.bankProfiles=this.settings.bankProfiles.map(p=>p&&p.accountId===id?{...p,accountId:''}:p);
    }
    const [deletedAccount]=this.accounts.splice(idx,1);
    this.save();
    return {deletedAccount,removedTransactionsCount:linked.length};
  },
  archiveAccount(id,archived=true){
    const account=this.accounts.find(a=>a.id===id);if(!account)throw new Error('Conta não encontrada.');
    if(archived&&!this.accounts.some(a=>a.id!==id&&!a.archived))throw new Error('Mantenha pelo menos uma conta ativa.');
    account.archived=Boolean(archived);this.save();
  },
  removeFixedExpense(id,{revertPayments=false}={}){
    const idx=this.fixedExpenses.findIndex(f=>f.id===id);
    if(idx===-1)return null;
    const item=this.fixedExpenses[idx];
    const snapshot={item:structuredClone(item),index:idx,detached:[],reverted:[]};
    const linked=this.transactions.filter(t=>t.fixed_expense_id===id);
    if(revertPayments){
      for(let i=this.transactions.length-1;i>=0;i--){
        const t=this.transactions[i];
        if(t.fixed_expense_id!==id)continue;
        this.revertBalanceChange(t);
        snapshot.reverted.unshift({tx:structuredClone(t),index:i});
        this.transactions.splice(i,1);
      }
    }else{
      for(const t of linked){
        snapshot.detached.push({
          txId:t.id,
          fixed_expense_id:t.fixed_expense_id,
          fixed_period:t.fixed_period,
          fixed_paid_value:t.fixed_paid_value??null,
          fixed_paid_currency:t.fixed_paid_currency||null
        });
        t.fixed_expense_id=null;
        t.fixed_period=null;
        t.fixed_paid_value=null;
        t.fixed_paid_currency=null;
      }
    }
    this.fixedExpenses.splice(idx,1);
    this.save();
    return snapshot;
  },
  restoreFixedExpense(snapshot){
    if(!snapshot?.item)return;
    if(!this.fixedExpenses.some(f=>f.id===snapshot.item.id)){
      this.fixedExpenses.splice(Math.min(snapshot.index??this.fixedExpenses.length,this.fixedExpenses.length),0,structuredClone(snapshot.item));
    }
    for(const d of snapshot.detached||[]){
      const tx=this.transactions.find(t=>t.id===d.txId);
      if(tx){
        tx.fixed_expense_id=d.fixed_expense_id;
        tx.fixed_period=d.fixed_period;
        tx.fixed_paid_value=d.fixed_paid_value;
        tx.fixed_paid_currency=d.fixed_paid_currency;
      }
    }
    for(const r of snapshot.reverted||[]){
      if(r?.tx&&!this.transactions.some(t=>t.id===r.tx.id)){
        this.applyBalanceChange(r.tx);
        this.transactions.splice(Math.min(r.index??0,this.transactions.length),0,structuredClone(r.tx));
      }
    }
    this.syncFixedExpenses();
    this.save();
  },
  quickToggleFixedOccurrence(id,period,preferredAccountId=null){
    this.rollFixedExpenses();
    const item=this.fixedExpenses.find(f=>f.id===id);
    const o=item?.occurrences?.find(occ=>occ.period===period);
    if(!o)throw new Error('Despesa fixa não encontrada.');
    const state=this.occurrenceState(item,o);
    if(!state.paid){
      const candidates=this.getFixedPaymentAccounts();
      const isFiatCurrency=['PYG','BRL','USD','EUR'].includes(o.currency);
      const preferred=preferredAccountId&&candidates.find(a=>a.id===preferredAccountId&&(!isFiatCurrency||a.type==='FIAT_BANK'||a.type==='CASH'));
      const savedAccount = item.payment_account_id ? this.validateFixedPaymentAccount(item.payment_account_id) : null;
      const account=savedAccount || preferred
        ||candidates.find(a=>a.default_currency===o.currency)
        ||candidates.find(a=>a.type==='FIAT_BANK'||a.type==='CASH')
        ||candidates[0];
      if(!account)throw new Error('Cadastre uma conta ativa para registrar o pagamento.');
      const transaction=this.payFixedExpense(id,period,account.id,state.remaining);
      return {paid:true,accountName:account.name,transaction};
    }
    const idSet=new Set(state.paymentIds);
    for(const txId of state.paymentIds){
      const tx=this.transactions.find(t=>t.id===txId);
      if(tx)this.revertBalanceChange(tx);
    }
    this.transactions=this.transactions.filter(t=>!idSet.has(t.id));
    o.legacy_paid_amount=0;
    this.syncFixedExpenses();
    this.save();
    return {paid:false};
  }
};
