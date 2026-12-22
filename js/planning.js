import {monthKey} from './utils/formatters.js';
import {splitAmount, invoicePeriod, periodDate, addMonthsClamped} from './finance.js';

import {ratesEngine} from './rates.js';

import {agenda,dayKey} from './cashPlan.js';
export {agenda,dayKey,today} from './cashPlan.js';

export function suggestRecurring(ledger){
  const groups=new Map(), results=[];
  const key=s=>String(s||'').toLowerCase().trim().replace(/\s+/g,' ');
  const known=new Set([...ledger.subscriptions,...ledger.fixedExpenses].map(s=>key(s.name)));
  for(const x of ledger.transactions){
    const name=key(x.note);
    if(x.tx_type!=='EXPENSE'||x.adjustment||x.installment_group||x.subscription_id||x.fixed_expense_id||
      !name||name==='despesa'||known.has(name)||!['USD','BRL','PYG'].includes(x.asset_from)||
      !ledger.accounts.some(a=>a.id===x.account_from_id&&!a.archived))continue;
    const k=JSON.stringify([name,x.account_from_id,x.asset_from]);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(x);
  }
  for(const rows of groups.values()){
    if(rows.length<3)continue;
    rows.sort((a,b)=>Date.parse(b.tx_date)-Date.parse(a.tx_date));
    const [x,y,z]=rows;
    const gap=(a,b)=>(Date.parse(a.tx_date)-Date.parse(b.tx_date))/86400000;
    if(![gap(x,y),gap(y,z)].every(d=>d>=25&&d<=35)||![y,z].every(r=>Math.abs(r.amount_from/x.amount_from-1)<=.1))continue;
    const next=dayKey(addMonthsClamped(new Date(x.tx_date),1));
    if(next>=dayKey(addMonthsClamped(new Date(),-1)))results.push({...x,next});
  }
  return results;
}

export function simulate(ledger,now,available,total,count,card){
  const base=ledger.settings.baseCurrency, currency=card?.default_currency||base;
  if(!Number.isInteger(count)||count<1||count>36||!Number.isFinite(total)||total<=0)throw new Error('Invalid simulation');
  const amounts=splitAmount(total,count,currency);
  const start=card?invoicePeriod(card,now):monthKey(now);
  const last=addMonthsClamped(periodDate(start),count-1);
  const end=dayKey(new Date(last.getFullYear(),last.getMonth()+1,0));
  const costs=new Map(),rows=[];
  const cost=(v,c)=>ratesEngine.convert(v,c,base,base==='PYG'?'sell':'mid');
  for(const r of agenda(ledger,now,end)){
    const m=r.date.slice(0,7);
    if(m>monthKey(now)&&r.kind!=='income')costs.set(m,(costs.get(m)||0)+cost(r.amount,r.currency));
  }
  let balance=available;
  for(let d=periodDate(monthKey(now)),i=0;d<=last;d=addMonthsClamped(d,1)){
    const m=monthKey(d);
    const amount=m<start?0:amounts[i++];
    const existing=costs.get(m)||0;
    balance-=existing+cost(amount,currency);
    rows.push({period:m,amount,existing,balance});
  }
  return rows;
}
