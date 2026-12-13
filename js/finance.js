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
  const precision = currency === 'PYG' ? 0 : ['BRL','USD','EUR','USDT'].includes(currency) ? 2 : 8;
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

// Each conversion rounds in the target currency. Keep the daily quotient
// unrounded until display. Fixed bills retain the billing module's mid rate.
export function calculateSafeToSpend({ accounts, occurrences, includeCryptoHold, currency, ratesEngine, now }) {
  const buy = currency === 'PYG' ? 'buy' : 'mid';
  const sell = currency === 'PYG' ? 'sell' : 'mid';
  let fiatLiquid = 0;
  let stablecoinsLiquid = 0;
  let creditCardDebt = 0;
  for (const account of accounts) {
    if (account.type === 'FIAT_BANK' || account.type === 'CASH') {
      if (account.include_in_daily_balance === false) continue;
      for (const [asset, balance] of Object.entries(account.balances || {})) {
        fiatLiquid += ratesEngine.convert(balance, asset, currency, balance >= 0 ? buy : sell);
      }
    } else if (account.type === 'CRYPTO_WALLET' && includeCryptoHold && account.balances?.USDT) {
      const balance = account.balances.USDT;
      stablecoinsLiquid += ratesEngine.convert(balance, 'USDT', currency, balance >= 0 ? buy : sell);
    } else if (account.type === 'CREDIT_CARD') {
      creditCardDebt += ratesEngine.convert(account.invoice_amount || 0, account.default_currency, currency, sell);
    }
  }
  const fixedExpensesPending = occurrences.reduce(
    (sum, bill) => sum + ratesEngine.convert(bill.remaining, bill.currency, currency, 'mid'), 0
  );
  const net = fiatLiquid + stablecoinsLiquid - fixedExpensesPending - creditCardDebt;
  const amount = Math.max(0, net);
  const daysRemaining = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1;
  return {
    period: monthKey(now),
    amount,
    shortfall: Math.max(0, -net),
    dailyAllowance: amount / daysRemaining,
    daysRemaining,
    breakdown: { fiatLiquid, stablecoinsLiquid, fixedExpensesPending, creditCardDebt }
  };
}
