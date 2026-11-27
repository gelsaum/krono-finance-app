import test from 'node:test';
import assert from 'node:assert/strict';

const memory = new Map();
let setItemCalls = [];
globalThis.localStorage = {
  getItem: k => memory.get(k) ?? null,
  setItem: (k, v) => {
    setItemCalls.push(k);
    memory.set(k, String(v));
  }
};
Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });

const { store } = await import('../js/store.js');
const { ratesEngine } = await import('../js/rates.js');
const { NLPParser } = await import('../js/nlp.js');

function reset() {
  memory.clear();
  setItemCalls = [];
  store.listeners = [];
  store._lastBackupsRaw = null;
  store._lastBackupDay = null;
  store.clearAllData('BRL');
  store.settings.baseCurrency = 'BRL';
  store.accounts[0].balances.BRL = 1000;
  store.save();
  ratesEngine.rates = { USD: 1, BRL: 5, PYG: 7500, USDT: 1, BTC: 0.00002, ETH: 0.0004 };
  setItemCalls = [];
}

test('rollFixedExpenses skips localStorage writes when nothing changed', () => {
  reset();
  store.addFixedExpense({ name: 'Internet', amount: 100, currency: 'BRL', due_day: 10 });
  setItemCalls = [];

  store.rollFixedExpenses();
  store.getFixedOccurrences();
  store.getPendingFixedExpensesTotal('BRL');

  assert.equal(setItemCalls.filter(k => k === 'krono_fixed_expenses').length, 0);
});

test('occurrenceState sets remaining to 0 when paid within EPS float drift', () => {
  reset();
  const f = store.addFixedExpense({ name: 'Cloud', amount: 100, currency: 'BRL', due_day: 5 });
  const occ = f.occurrences[0];
  store.transactions.push({
    id: 'tx-eps',
    tx_type: 'EXPENSE',
    account_from_id: 'acc-main',
    asset_from: 'BRL',
    amount_from: 100 - 5e-8,
    fixed_expense_id: f.id,
    fixed_period: occ.period,
    fixed_paid_value: 100 - 5e-8,
    fixed_paid_currency: 'BRL',
    tx_date: new Date().toISOString()
  });

  const state = store.occurrenceState(f, occ);
  assert.equal(state.paid, true);
  assert.equal(state.remaining, 0);
});

test('editInstallmentGroup never produces NaN when base_currency_value is missing', () => {
  reset();
  const card = store.addAccount({ name: 'Card', type: 'CREDIT_CARD', default_currency: 'BRL', initial_balance: 0 });
  const rows = store.addInstallments({
    tx_type: 'EXPENSE',
    account_from_id: card.id,
    asset_from: 'BRL',
    amount_from: 200,
    tx_date: new Date(2028, 4, 10, 12).toISOString(),
    note: 'Notebook'
  }, 2);
  for (const r of rows) {
    delete r.base_currency_value;
  }

  store.editInstallmentGroup(rows[0].installment_group, { amount: 150 }, new Date(2028, 4, 1));
  const updated = store.transactions.filter(t => t.installment_group === rows[0].installment_group);
  assert.equal(updated.length, 2);
  for (const t of updated) {
    assert.ok(Number.isFinite(t.base_currency_value));
    assert.equal(t.base_currency_value, 150);
  }
});

test('hashPin pure-JS fallback matches WebCrypto SHA-256 when crypto.subtle is unavailable', async () => {
  reset();
  const webHash = await store.hashPin('2580');
  assert.match(webHash, /^[a-f0-9]{64}$/);

  const originalCrypto = globalThis.crypto;
  Object.defineProperty(globalThis, 'crypto', {
    value: {},
    configurable: true
  });
  try {
    const fallbackHash = await store.hashPin('2580');
    assert.equal(fallbackHash, webHash);
    await store.setPin('2580');
    assert.equal(await store.verifyPin('2580'), true);
    assert.equal(await store.verifyPin('0000'), false);
  } finally {
    Object.defineProperty(globalThis, 'crypto', {
      value: originalCrypto,
      configurable: true
    });
  }
});

test('Store.save safely rolls back using in-memory snapshot even if krono_state_v2 is corrupted', () => {
  reset();
  memory.set('krono_state_v2', '{corrupted-json');
  const origSet = globalThis.localStorage.setItem;
  globalThis.localStorage.setItem = (key, val) => {
    if (key === 'krono_state_v2') throw new Error('quota');
    return origSet(key, val);
  };
  try {
    assert.throws(() => store.addTransaction({
      tx_type: 'EXPENSE',
      account_from_id: 'acc-main',
      asset_from: 'BRL',
      amount_from: 100
    }), /Não foi possível salvar/);
    assert.equal(store.accounts[0].balances.BRL, 1000);
    assert.equal(store.transactions.length, 0);
  } finally {
    globalThis.localStorage.setItem = origSet;
  }
});

test('fetchLiveRates recovers from Binance 400 batch rejection via per-symbol fallback', async () => {
  reset();
  const origFetch = globalThis.fetch;
  const origNavigator = globalThis.navigator;
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  ratesEngine.cryptoAssets = new Set(['BTC', 'UNKNOWNTOKEN']);
  ratesEngine.lastCryptoUpdated = 0;
  ratesEngine.lastFiatUpdated = 0;
  ratesEngine.lastFailedAt = 0;

  let notifyCount = 0;
  const unsub = ratesEngine.subscribe(() => { notifyCount++; });

  globalThis.fetch = async (url) => {
    const str = String(url);
    if (str.includes('ticker/price?symbols=')) {
      return { ok: false, status: 400, json: async () => ({ code: -1121, msg: 'Invalid symbol.' }) };
    }
    if (str.includes('symbol=BTCUSDT')) {
      return { ok: true, status: 200, json: async () => ({ symbol: 'BTCUSDT', price: '70000.00' }) };
    }
    if (str.includes('symbol=UNKNOWNTOKENUSDT')) {
      return { ok: false, status: 400, json: async () => ({ code: -1121 }) };
    }
    if (str.includes('open.er-api.com')) {
      return { ok: true, status: 200, json: async () => ({ rates: { BRL: 5.5, EUR: 0.91, PYG: 7900 } }) };
    }
    return { ok: false, status: 404 };
  };

  try {
    const updated = await ratesEngine.fetchLiveRates({ force: true });
    assert.equal(updated, true);
    assert.equal(Math.round(ratesEngine.getAssetPriceInUSD('BTC')), 70000);
    assert.equal(ratesEngine.rates.BRL, 5.5);
    assert.equal(notifyCount, 1);

    // Second immediate non-forced call respects TTL without hitting fetch or notifying
    const skipped = await ratesEngine.fetchLiveRates();
    assert.equal(skipped, false);
    assert.equal(notifyCount, 1);
  } finally {
    unsub();
    globalThis.fetch = origFetch;
    Object.defineProperty(globalThis, 'navigator', { value: origNavigator, configurable: true });
  }
});

test('NLPParser avoids substring currency false positives and parses formatted amounts', () => {
  reset();
  store.addAccount({ name: 'Atlas PYG', default_currency: 'PYG', initial_balance: 500000 });

  const gas = NLPParser.parse('Gasolina 45.000 guaranis no Atlas');
  assert.equal(gas.asset_from, 'PYG');
  assert.equal(gas.amount_from, 45000);
  assert.equal(gas.category_id, 'cat-transport');

  const cereal = NLPParser.parse('Cereal 1.500,50');
  assert.notEqual(cereal.asset_from, 'BRL');
  assert.equal(cereal.amount_from, 1500.5);
});

test('monthSummary safely aggregates prototype-colliding category IDs', () => {
  reset();
  store.transactions.push({
    id: 'proto-tx',
    tx_type: 'EXPENSE',
    account_from_id: 'acc-main',
    asset_from: 'BRL',
    amount_from: 75,
    category_id: 'toString',
    base_currency: 'BRL',
    base_currency_value: 75,
    tx_date: new Date().toISOString()
  });

  const summary = store.monthSummary();
  assert.equal(summary.expense, 75);
  assert.equal(summary.categories.toString, 75);
});
