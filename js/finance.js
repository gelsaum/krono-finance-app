import { monthKey } from './utils/formatters.js';
export function addMonthsClamped(value, count) {
  const date = new Date(value); const day = date.getDate();
  date.setDate(1); date.setMonth(date.getMonth() + count);
  date.setDate(Math.min(day, new Date(date.getFullYear(), date.getMonth()+1, 0).getDate()));
  return date;
}

export function addMonthsToDateOnly(isoDate, count) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + count);
  const monthEnd = new Date(date);
  monthEnd.setUTCMonth(date.getUTCMonth() + 1, 0);
  date.setUTCDate(Math.min(day, monthEnd.getUTCDate()));
  return date.toISOString().slice(0, 10);
}
export function invoicePeriod(account, value) {
  const date = new Date(value); const close = Number(account.closing_day) || 18;
  const due = Number(account.due_day) || 25;
  const closingMonth = new Date(date.getFullYear(), date.getMonth() + (date.getDate() >= close ? 1 : 0), 1);
  if (due <= close) closingMonth.setMonth(closingMonth.getMonth()+1);
  return monthKey(closingMonth);
}
export function periodDate(period, day=1) {
  const [year,month]=period.split('-').map(Number);
  return new Date(year,month-1,Math.min(day,new Date(year,month,0).getDate()),12);
}
export function splitAmount(total,count,currency) {
  const precision = currency === 'PYG' ? 0 : ['BRL','USD','EUR','USDT','USDC'].includes(currency) ? 2 : 8;
  const factor=10**precision; const units=Math.round(total*factor);
  if(!Number.isSafeInteger(units) || units < count) throw new Error('Valor insuficiente ou muito grande para parcelar.');
  const each=Math.floor(units/count);const remainder=units%count;
  return Array.from({length:count},(_,i)=>(each+(i<remainder?1:0))/factor);
}

export function roundForAsset(amount, asset = 'PYG') {
  const num = Number(amount);
  if (!Number.isFinite(num)) return 0;
  if (asset === 'PYG') return Math.round(num);
  if (['USD', 'BRL', 'EUR', 'USDT', 'USDC'].includes(asset)) {
    return Math.round(num * 100) / 100;
  }
  return Math.round(num * 1e8) / 1e8;
}

export function calculateSavingsRate(income, expense) {
  if (!(income > 0)) return 0;
  return Math.max(-999, Math.min(100, Math.round(((income - expense) / income) * 100)));
}

// Keep each institution's native balances separate from portfolio valuation.
export function institutionTotals(accounts, invoices = false) {
  const sums = new Map();
  function add(currency, value) {
    sums.set(currency, (sums.get(currency) || 0) + Number(value || 0));
  }
  for (const account of accounts) {
    const currency = account.default_currency;
    if (invoices) {
      add(currency, account.invoice ?? account.invoice_amount);
      continue;
    }
    add(currency, account.balances?.[currency]);
    for (const [other, value] of Object.entries(account.balances || {})) {
      if (other !== currency && Math.abs(value) > 1e-8) add(other, value);
    }
  }
  return [...sums].map(([currency, value]) => [currency, roundForAsset(value, currency)]);
}
