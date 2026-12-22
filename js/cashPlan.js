import {monthKey} from './utils/formatters.js';
import {advanceDueDate} from './utils/dueDates.js';
import {getZonedDateTimeParts} from './utils/zonedDate.js';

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

// Inclusive budget horizon. Forecast income is never treated as available funds.
export function horizon(ledger,now,mode) {
  const last=new Date(now.getFullYear(),now.getMonth()+1,0,12);
  const forecast=ledger.settings.incomeForecast;
  const payday=new Date(forecast?.date+'T12:00:00');
  const span=Math.round((payday-now)/86400000);
  const valid=forecast?.amount>0 && span>0 && span<=366 && dayKey(payday)===forecast.date;
  if(mode==='payday' && valid){
    payday.setDate(payday.getDate()-1);
    return {end:dayKey(payday),daysRemaining:span,mode};
  }
  return {end:dayKey(last),daysRemaining:last.getDate()-now.getDate()+1,mode:mode==='all'?'all':'month'};
}

export function cashPlan(ledger,rates,now,base=ledger.settings.baseCurrency,mode='month'){
  const term=horizon(ledger,now,mode);
  const convert=(v,c,debt=false)=>rates.convert(v,c,base,base==='PYG'?(debt?'sell':'buy'):'mid');
  const sums={card:0,fixed:0,bill:0,sub:0};
  let fiat=0,stable=0,held=0,cardDebt=0,totalFiat=0,totalCrypto=0;
  const active=ledger.accounts.filter(a=>!a.archived);
  for(const a of ledger.accounts){
    if(a.type==='CREDIT_CARD'){
      cardDebt+=convert(a.invoice_amount||0,a.default_currency,true);
      continue;
    }
    for(const [c,value] of Object.entries(a.balances||{})){
      const v=convert(value,c,value<0);
      if(a.type==='CRYPTO_WALLET'){
        totalCrypto+=v;
        if(!a.archived && c==='USDT' && ledger.settings.includeCryptoHold) stable+=v;
      }else{
        totalFiat+=v;
        if(!a.archived && a.include_in_daily_balance!==false) fiat+=v;
      }
    }
  }
  for(const g of ledger.goals||[]){
    const a=active.find(x=>x.id===g.account);
    if(a && ['CASH','FIAT_BANK'].includes(a.type) && a.include_in_daily_balance!==false &&
        (a.default_currency===g.currency || Object.hasOwn(a.balances||{},g.currency))) held+=convert(g.saved,g.currency);
  }
  for(const r of agenda(ledger,now,term.end)){
    if(r.kind!=='income') sums[r.kind]+=convert(r.amount,r.currency,true);
  }
  if(term.mode==='all') sums.card=cardDebt;
  const undated=ledger.getPayables({status:'open'}).filter(p=>!p.due_date&&p.remaining_amount>0&&p.type!=='installment');
  const available=fiat+stable-held-sums.card-sums.fixed-sums.bill-sums.sub;
  const amount=Math.max(0,available);
  return {...term,fiat,stable,held,sums,cardDebt,totalFiat,totalCrypto,available,amount,
    shortfall:Math.max(0,-available),dailyAllowance:amount/term.daysRemaining,undated};
}
