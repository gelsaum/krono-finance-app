import { validateBackup } from './backup.js';

const collections = ['accounts', 'transactions', 'fixedExpenses', 'categories', 'institutionGroups',
  'payables', 'receivables', 'notifications', 'subscriptions', 'customCurrencies'];
const settings = ['baseCurrency', 'language', 'privacyMode', 'bankProfiles', 'incomeForecast', 'includeCryptoHold'];

export function hasRecords(state) {
  return collections.some(key => key !== 'customCurrencies' && state?.[key]?.length) ||
    state?.customCurrencies?.some(c => !['BNB', 'ADA', 'XRP', 'DOGE'].includes(c.symbol)) ||
    Boolean(state?.settings?.bankProfiles?.length || state?.settings?.incomeForecast || state?.activityLog?.length);
}

export function migrationState(source) {
  if (!source?.settings?.baseCurrency || !validateBackup(source)) {
    throw new Error('Selecione um backup JSON completo exportado pelo Krono.');
  }
  const data = { settings: {} };
  for (const key of [...collections, 'version', 'exportedAt', 'notificationSettings']) {
    if (Object.hasOwn(source, key)) data[key] = source[key];
  }
  for (const key of settings) {
    if (Object.hasOwn(source.settings, key)) data.settings[key] = source.settings[key];
  }
  if (!hasRecords(data)) throw new Error('O arquivo não contém dados para copiar.');
  return data;
}

export function migrationSummary(state) {
  const balances = new Map();
  for (const account of state.accounts) {
    for (const [currency, value] of Object.entries(account.balances)) {
      balances.set(currency, (balances.get(currency) || 0) + value);
    }
  }
  return {
    accounts: state.accounts.length, transactions: state.transactions.length,
    bills: (state.fixedExpenses?.length || 0) + (state.payables?.length || 0),
    balances: [...balances].sort(([a], [b]) => a.localeCompare(b))
  };
}
