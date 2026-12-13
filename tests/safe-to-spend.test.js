import test from 'node:test';
import assert from 'node:assert/strict';
import { getFinancialSummary } from '../mcp/kronoService.js';

Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
const { ratesEngine } = await import('../js/rates.js');
const engine = Object.create(ratesEngine);
engine.rates = { PYG: 7500, BRL: 5, USDT: 1, USD: 1 };
engine.fiatSpreads = {
  USD_PYG: { buy: 7400, sell: 7600, mid: 7500 },
  BRL_PYG: { buy: 1450, sell: 1550, mid: 1500 }
};
const cash = balances => ({ type: 'CASH', balances });
const card = { type: 'CREDIT_CARD', default_currency: 'USD', invoice_amount: 100 };
const crypto = { type: 'CRYPTO_WALLET', balances: { USDT: 100 } };
const cases = [
  ['USD asset', [cash({ USD: 100 })], [], 740000],
  ['USD card', [cash({ PYG: 1000000 }), card], [], 240000],
  ['fixed deficit', [cash({ PYG: 100000 })], [{ currency: 'PYG', remaining: 150000 }], 0, 50000],
  ['fixed mid', [cash({ PYG: 800000 })], [{ currency: 'USD', remaining: 100 }], 50000],
  ['month end', [cash({ PYG: 90000 })], [], 90000],
  ['excluded account', [{ ...cash({ USD: 10 }), include_in_daily_balance: false }], [], 0],
  ['BRL asset and USD overdraft', [cash({ BRL: 100, USD: -10 })], [], 69000],
  ['USDT excluded', [crypto], [], 0],
  ['USDT included', [crypto], [], 740000, 0, true],
  ['USD base', [cash({ BRL: 100 })], [], 20, 0, false, 'USD']
];
for (const [name, accounts, bills, amount, deficit = 0, includeCryptoHold = false, currency = 'PYG'] of cases) {
  test('Safe-to-Spend • ' + name, t => {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 31, 12) });
    const store = {
      accounts, categories: [], settings: { baseCurrency: currency, includeCryptoHold },
      getFixedOccurrences(date) {
        assert.equal(date.getMonth(), 11);
        return bills;
      },
      monthSummary(period) {
        assert.equal(period, '2026-11');
        return { income: 0, expense: 0, net: 0 };
      }
    };
    const result = getFinancialSummary({ store, ratesEngine: engine }, { period: '2026-11' });
    const safe = result.safeToSpend;
    assert.equal(result.monthlySummary.period, '2026-11');
    assert.equal(safe.period, '2026-12');
    assert.equal(safe.amount, amount);
    assert.equal(safe.shortfall, deficit);
    assert.equal(safe.daysRemaining, 1);
    assert.equal(safe.dailyAllowance, amount);
    if (accounts.includes(card)) {
      assert.equal(safe.breakdown.creditCardDebt, 760000);
      assert.equal(result.netWorth.creditCardDebt, 750000);
    }
  });
}

test('Fiat update age is independent of crypto updates', () => {
  const now = new Date(2026, 11, 31, 12);
  const rates = Object.create(engine);
  rates.lastFiatUpdated = 0;
  assert.equal(rates.fiatRateStatus(now), 'unknown');
  rates.lastFiatUpdated = now.getTime() - 3600000;
  rates.lastCryptoUpdated = now.getTime();
  assert.equal(rates.fiatRateStatus(now), 'stale');
  rates.lastFiatUpdated++;
  assert.equal(rates.fiatRateStatus(now), 'recent');
});

test('Reload does not substitute a newer crypto timestamp for fiat', t => {
  const data = new Map();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) }
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else delete globalThis.localStorage;
  });
  const rates = Object.create(engine);
  rates.lastUpdated = new Date();
  rates.lastCryptoUpdated = rates.lastUpdated.getTime();
  rates.lastFiatUpdated = rates.lastCryptoUpdated - 7200000;
  rates.saveRates();
  const restored = Object.create(engine);
  restored.loadCachedRates();
  assert.equal(restored.lastFiatUpdated, rates.lastFiatUpdated);
  assert.equal(restored.lastCryptoUpdated, rates.lastCryptoUpdated);
  data.delete('krono_rates_lastFiatUpdated');
  restored.loadCachedRates();
  assert.equal(restored.fiatRateStatus(new Date()), 'unknown');
});
