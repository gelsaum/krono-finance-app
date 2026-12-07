import { ratesEngine } from './rates.js';
import { monthKey } from './utils/formatters.js';
import { addMonthsClamped, periodDate } from './finance.js';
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
      if(futureDays>0&&!item.archived){let next=monthKey(addMonthsClamped(periodDate(current),1));for(let guard=0;next<=nextMonthEnd&&guard<24;guard++,next=monthKey(addMonthsClamped(periodDate(next),1)))rows.push({...item,period:next,template_id:item.id,paid:false,paidAmount:0,remaining:item.amount,virtual:true});}
    }
    return rows.map(row=>({...row,due:periodDate(row.period,row.due_day)})).sort((a,b)=>a.due-b.due);
  },
  deleteFixedExpense(id){const item=this.fixedExpenses.find(f=>f.id===id);if(item){this.rollFixedExpenses();item.archived=true;this.save();}},
  getPendingFixedExpensesTotal(currency='PYG'){
    return this.getFixedOccurrences().reduce((sum,o)=>sum+ratesEngine.convert(o.remaining,o.currency,currency),0);
  },
  payFixedExpense(id,period,accountId,amount){
    this.rollFixedExpenses();const item=this.fixedExpenses.find(f=>f.id===id),o=item?.occurrences.find(o=>o.period===period);
    const account=this.accounts.find(a=>a.id===accountId&&!a.archived&&a.type!=='CREDIT_CARD');
    if(!o||!account||!Number.isFinite(amount)||amount<=0||amount>this.occurrenceState(item,o).remaining+EPS)throw new Error('Confira a conta e o valor pendente desta despesa.');
    return this.addTransaction({tx_type:'EXPENSE',account_from_id:account.id,asset_from:account.default_currency,amount_from:ratesEngine.convert(amount,o.currency,account.default_currency),category_id:item.category_id,note:item.name+' • '+period,fixed_expense_id:id,fixed_period:period,fixed_paid_value:amount,fixed_paid_currency:o.currency});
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
    const name=String(data.name||'').trim();if(!name)throw new Error('Informe um nome.');
    if(account.type==='CREDIT_CARD'&&(!Number.isFinite(data.credit_limit)||data.credit_limit<=0))throw new Error('Informe um limite maior que zero.');
    account.name=name;
    if(account.type==='CREDIT_CARD')account.credit_limit=data.credit_limit;
    this.save();return account;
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
      const candidates=this.accounts.filter(a=>!a.archived&&a.type!=='CREDIT_CARD');
      const isFiatCurrency=['PYG','BRL','USD','EUR'].includes(o.currency);
      const preferred=preferredAccountId&&candidates.find(a=>a.id===preferredAccountId&&(!isFiatCurrency||a.type==='FIAT_BANK'||a.type==='CASH'));
      const account=preferred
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
