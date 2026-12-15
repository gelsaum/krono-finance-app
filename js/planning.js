import {monthKey} from './utils/formatters.js';
import {splitAmount, invoicePeriod, periodDate, addMonthsClamped} from './finance.js';
import {advanceDueDate} from './subscriptions.js';
import {getZonedDateTimeParts} from './utils/zonedDate.js';
import {ratesEngine} from './rates.js';

export const dayKey = d => monthKey(d)+'-'+String(d.getDate()).padStart(2,'0');
export const today = ledger => getZonedDateTimeParts(new Date(),ledger.getNotificationSettings().timezone).dateStr;
export function agenda(ledger, now, end) {
  const rows=[];
  const add=(kind,id,name,date,amount,currency,extra={})=>{
    if (amount>0 && date && date<=end) rows.push({kind,id,name,date,amount,currency,...extra});
  };
  const days=Math.max(0,Math.ceil((new Date(end+'T12:00:00')-now)/86400000)+1);
  for(const o of ledger.getFixedOccurrences(now,days))
    add('fixed',o.template_id,o.name,dayKey(o.due),o.remaining,o.currency,{virtual:o.virtual});
  for(const a of ledger.accounts.filter(a=>a.type==='CREDIT_CARD'))
    for(const i of ledger.getCardInvoices(a.id,now))
      add('card',a.id,a.name,dayKey(i.due),i.amount,a.default_currency);
  for(const p of ledger.getPayables({status:'open'})){
    if(p.type==='installment'){
      for(const i of p.installments.filter(i=>i.status==='pending'))
        add('bill',p.id,p.title+' · '+i.installment_number+'/'+p.installment_count,i.due_date,i.amount,p.currency,{part:i.id});
    }else add('bill',p.id,p.title,p.due_date,p.remaining_amount,p.currency);
  }
  for(const r of ledger.getReceivables({status:'open'})) add('income',r.id,r.title,r.due_date,r.remaining_amount,r.currency);
  for(const s of ledger.getSubscriptions({status:'active'})){
    let date=s.next_due_date;
    for(let n=0;date && date<=end && n<520;n++){
      add('sub',s.id,s.name,date,s.amount,s.currency,{virtual:n>0});
      date=advanceDueDate(date,s.frequency);
    }
  }
  return rows.sort((a,b)=>a.date.localeCompare(b.date));
}

export function reserves(ledger,now,allCards=false) {
  const base=ledger.settings.baseCurrency;
  const end=dayKey(new Date(now.getFullYear(),now.getMonth()+1,0));
  const sums={card:0,fixed:0,bill:0,sub:0};
  const cost=(amount,currency)=>ratesEngine.convert(amount,currency,base,base==='PYG'?'sell':'mid');
  for(const r of agenda(ledger,now,end)){
    if(r.kind!=='income') sums[r.kind]+=cost(r.amount,r.currency);
  }
  if(allCards) sums.card=ledger.accounts.filter(a=>a.type==='CREDIT_CARD').reduce((v,a)=>v+cost(a.invoice_amount||0,a.default_currency),0);
  return sums;
}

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
