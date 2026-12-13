import { accountStorage as localStorage } from './storage/account.js';
/* ==========================================================================
   EXCHANGE RATES ENGINE (RATES.JS)
   Fiat & Crypto Conversion, Real-time Ticker & Offline-First Cache
   ========================================================================== */

// Base rates pegged against USD (Offline Fallbacks)
import { roundForAsset } from './finance.js';

export const DEFAULT_RATES = {
  USD: 1.0,
  BRL: 5.65,       // 1 USD = 5.65 BRL
  EUR: 0.92,       // 1 USD = 0.92 EUR
  PYG: 7850.0,     // 1 USD = 7850 PYG
  USDT: 1.0002,    // 1 USDT ~ 1 USD
  BTC: 0.0000155,  // ~ $64,516 per BTC (1 / 64516)
  ETH: 0.000385,   // ~ $2,597 per ETH
  SOL: 0.0068      // ~ $147 per SOL
};

// Market 24h variation & prices
export let MARKET_TICKERS = [
  { asset: 'BTC', priceUsd: 64516.20, change24h: null },
  { asset: 'ETH', priceUsd: 2597.40, change24h: null },
  { asset: 'SOL', priceUsd: 147.10, change24h: null },
  { asset: 'USDT', priceUsd: 1.00, change24h: null },
  { asset: 'USD/BRL', priceUsd: 5.65, change24h: null },
  { asset: 'USD/PYG', priceUsd: 7850.00, change24h: null }
];

const CRYPTO_TTL_MS = 60 * 1000;
const FIAT_TTL_MS = 60 * 60 * 1000;
const FAILURE_BACKOFF_MS = 30 * 1000;

class RatesEngine {
  constructor() {
    this.rates = { ...DEFAULT_RATES };
    this.fiatSpreads = {
      USD_PYG: { buy: 7780, sell: 7920, mid: 7850, source: 'fallback', manual: false },
      BRL_PYG: { buy: 1360, sell: 1410, mid: 1385, source: 'fallback', manual: false }
    };
    this.cryptoAssets = new Set(['BTC', 'ETH', 'SOL', 'USDT', 'BNB', 'ADA', 'XRP', 'DOGE', 'AVAX', 'LINK', 'DOT', 'NEAR']);
    this.customCryptoPrices = {};
    this.lastUpdated = null;
    this.lastCryptoUpdated = 0;
    this.lastFiatUpdated = 0;
    this.lastFailedAt = 0;
    this.isLive = false;
    this.isFetching = false;
    this._fetchPromise = null;
    this.listeners = [];

    this.loadCachedRates();
    this.loadCustomCryptos();
    this.initNetworkListeners();
    this.fetchLiveRates();
  }

  fiatRateStatus(now) {
    if (!this.lastFiatUpdated) return 'unknown';
    return now.getTime() - this.lastFiatUpdated >= FIAT_TTL_MS ? 'stale' : 'recent';
  }

  loadCachedRates() {
    try {
      if (typeof localStorage === 'undefined') return;
      const cached = localStorage.getItem('krono_rates');
      if (cached) {
        this.rates = { ...this.rates, ...JSON.parse(cached) };
      }
      const cachedSpreads = localStorage.getItem('krono_fiat_spreads');
      if (cachedSpreads) {
        const parsedSpreads = JSON.parse(cachedSpreads);
        if (parsedSpreads && typeof parsedSpreads === 'object') {
          for (const key of ['USD_PYG', 'BRL_PYG']) {
            if (parsedSpreads[key]) {
              this.fiatSpreads[key] = { ...this.fiatSpreads[key], ...parsedSpreads[key] };
            }
          }
        }
      }
      // Legacy combined timestamps cannot establish the age of either feed.
      for (const key of ["lastFiatUpdated", "lastCryptoUpdated"]) {
        const stamp = Number(localStorage.getItem("krono_rates_" + key));
        this[key] = stamp > 0 && stamp <= Date.now() ? stamp : 0;
      }
      const cachedTime = localStorage.getItem('krono_rates_updated');
      if (cachedTime) {
        const parsed = new Date(cachedTime);
        if (Number.isFinite(parsed.getTime())) {
          this.lastUpdated = parsed;
        }
      }
      this.updateTickersFromRates();
    } catch (e) {
      console.warn('Failed to load cached rates', e);
    }
  }

  loadCustomCryptos() {
    try {
      if (typeof localStorage === 'undefined') return;
      const stored = localStorage.getItem('krono_custom_cryptos');
      if (stored) {
        const list = JSON.parse(stored);
        if (Array.isArray(list)) {
          list.forEach(c => {
            if (c.symbol) {
              const sym = c.symbol.toUpperCase().trim();
              this.cryptoAssets.add(sym);
              if (c.priceUsd && c.priceUsd > 0 && !this.rates[sym]) {
                this.rates[sym] = 1 / c.priceUsd;
                this.customCryptoPrices[sym] = c.priceUsd;
              }
            }
          });
        }
      }
    } catch (e) {
      console.warn('Failed to load custom cryptos', e);
    }
  }

  registerCryptoAsset(symbol, priceUsd = null) {
    const sym = symbol.toUpperCase().trim();
    if (!sym) return;
    this.cryptoAssets.add(sym);
    if (priceUsd && priceUsd > 0) {
      this.rates[sym] = 1 / priceUsd;
      this.customCryptoPrices[sym] = priceUsd;
      this.saveRates();
      this.notify();
    } else if (!this.rates[sym]) {
      this.rates[sym] = 1.0;
    }
  }

  async fetchSingleCryptoPrice(symbol, options = {}) {
    const sym = symbol.toUpperCase().trim();
    if (!sym) return null;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller ? setTimeout(() => controller.abort(), 4500) : null;
    try {
      const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(sym + 'USDT')}`, {
        signal: controller?.signal
      });
      if (res.ok) {
        const data = await res.json();
        const price = parseFloat(data.price);
        if (Number.isFinite(price) && price > 0) {
          this.rates[sym] = 1 / price;
          this.customCryptoPrices[sym] = price;
          this.cryptoAssets.add(sym);
          this.saveRates();
          if (!options.silent) this.notify();
          return price;
        }
      }
    } catch (e) {
      console.warn(`Could not fetch price for ${sym}USDT from Binance:`, e);
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }
    return null;
  }

  saveRates() {
    try {
      localStorage.setItem('krono_rates', JSON.stringify(this.rates));
      if (this.lastUpdated) {
        localStorage.setItem("krono_rates_lastFiatUpdated", String(this.lastFiatUpdated));
        localStorage.setItem("krono_rates_lastCryptoUpdated", String(this.lastCryptoUpdated));
        localStorage.setItem('krono_rates_updated', this.lastUpdated.toISOString());
      }
    } catch (e) {
      console.warn('Failed to save rates', e);
    }
  }

  initNetworkListeners() {
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        this.fetchLiveRates({ force: true });
      });
    }
  }

  subscribe(callback) {
    this.listeners.push(callback);
    return () => {
      this.listeners = this.listeners.filter(cb => cb !== callback);
    };
  }

  notify() {
    this.listeners.forEach(cb => {
      try { cb(this); } catch (e) { console.error(e); }
    });
  }

  updateTickersFromRates() {
    const btcPrice = this.rates.BTC > 0 ? 1 / this.rates.BTC : 64516;
    const ethPrice = this.rates.ETH > 0 ? 1 / this.rates.ETH : 2597;
    const solPrice = this.rates.SOL > 0 ? 1 / this.rates.SOL : 147;
    const usdBrl = this.rates.BRL || 5.65;
    const usdPyg = this.rates.PYG || 7850;

    MARKET_TICKERS = [
      { asset: 'BTC', priceUsd: btcPrice, change24h: null },
      { asset: 'ETH', priceUsd: ethPrice, change24h: null },
      { asset: 'SOL', priceUsd: solPrice, change24h: null },
      { asset: 'USDT', priceUsd: 1.00, change24h: null },
      { asset: 'USD/BRL', priceUsd: usdBrl, change24h: null },
      { asset: 'USD/PYG', priceUsd: usdPyg, change24h: null }
    ];
  }

  async _fetchCryptoChunk(chunk, signal) {
    const symbolsParam = encodeURIComponent(`[${chunk.map(s => `"${s}USDT"`).join(',')}]`);
    try {
      const res = await fetch(`https://api.binance.com/api/v3/ticker/price?symbols=${symbolsParam}`, { signal });
      if (res.ok) {
        const data = await res.json();
        return Array.isArray(data) ? data : [];
      }
      if (res.status !== 400 && res.status !== 422) return [];
    } catch (e) {
      if (e?.name === 'AbortError') return [];
    }

    // Fallback when a custom/unknown token breaks Binance's batch endpoint
    const results = await Promise.allSettled(
      chunk.map(async (sym) => {
        const r = await fetch(`https://api.binance.com/api/v3/ticker/price?symbol=${encodeURIComponent(sym + 'USDT')}`, { signal });
        if (!r.ok) return null;
        return r.json();
      })
    );
    return results
      .filter(r => r.status === 'fulfilled' && r.value)
      .map(r => r.value);
  }

  /**
   * Tenta buscar cotações em tempo real online (Binance + ExchangeRate API).
   */
  async fetchLiveRates(options = {}) {
    const force = Boolean(options.force);
    const now = Date.now();

    if (this._fetchPromise) {
      return this._fetchPromise;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const wasLive = this.isLive;
      this.isLive = false;
      if (wasLive) this.notify();
      return false;
    }

    if (!force) {
      if (this.lastFailedAt && (now - this.lastFailedAt < FAILURE_BACKOFF_MS)) {
        return false;
      }
      const needCrypto = !this.lastCryptoUpdated || (now - this.lastCryptoUpdated >= CRYPTO_TTL_MS);
      const needFiat = !this.lastFiatUpdated || (now - this.lastFiatUpdated >= FIAT_TTL_MS);
      if (!needCrypto && !needFiat) {
        return false;
      }
    }

    this._fetchPromise = this._performFetchLiveRates(force, now);
    try {
      return await this._fetchPromise;
    } finally {
      this._fetchPromise = null;
    }
  }

  async _performFetchLiveRates(force, now) {
    const needCrypto = force || !this.lastCryptoUpdated || (now - this.lastCryptoUpdated >= CRYPTO_TTL_MS);
    const needFiat = force || !this.lastFiatUpdated || (now - this.lastFiatUpdated >= FIAT_TTL_MS);

    this.isFetching = true;
    let shouldNotify = false;
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), 4500) : null;

      let cryptoPromise = Promise.resolve([]);
      if (needCrypto) {
        const symbols = Array.from(this.cryptoAssets).filter(s => s !== 'USDT' && s !== 'USD');
        const chunks = [];
        for (let i = 0; i < symbols.length; i += 15) {
          chunks.push(symbols.slice(i, i + 15));
        }
        cryptoPromise = Promise.all(chunks.map(chunk => this._fetchCryptoChunk(chunk, controller?.signal)))
          .then(parts => parts.flat());
      }

      const fiatPromise = needFiat
        ? fetch('https://open.er-api.com/v6/latest/USD', { signal: controller?.signal })
            .then(r => r.ok ? r.json() : null)
            .catch(() => null)
        : Promise.resolve(null);

      const chacoPromise = (needFiat && typeof window !== 'undefined')
        ? fetch('/api/krono/rates/chaco', { signal: controller?.signal })
            .then(r => r.ok ? r.json() : null)
            .catch(() => null)
        : Promise.resolve(null);

      const [cryptoItems, fiatData, chacoData] = await Promise.all([cryptoPromise, fiatPromise, chacoPromise]);
      if (timeoutId) clearTimeout(timeoutId);

      let cryptoUpdated = false;
      let fiatUpdated = false;

      if (Array.isArray(cryptoItems)) {
        for (const item of cryptoItems) {
          const price = parseFloat(item?.price);
          if (Number.isFinite(price) && price > 0 && item?.symbol?.endsWith('USDT')) {
            const sym = item.symbol.slice(0, -4);
            this.rates[sym] = 1 / price;
            this.customCryptoPrices[sym] = price;
            cryptoUpdated = true;
          }
        }
      }

      if (fiatData && fiatData.rates) {
        for (const code of ['BRL', 'EUR', 'PYG']) {
          const parsed = parseFloat(fiatData.rates[code]);
          if (Number.isFinite(parsed) && parsed > 0) {
            this.rates[code] = parsed;
            fiatUpdated = true;
          }
        }
      }

      if (chacoData?.pairs) {
        for (const key of ['USD_PYG', 'BRL_PYG']) {
          const pair = chacoData.pairs[key];
          if (pair && pair.buy > 0 && pair.sell > 0 && !this.fiatSpreads[key]?.manual) {
            this.fiatSpreads[key] = {
              buy: pair.buy,
              sell: pair.sell,
              mid: pair.mid || Math.round((pair.buy + pair.sell) / 2),
              source: chacoData.source || 'cambios_chaco',
              manual: false
            };
            if (key === 'USD_PYG') {
              this.rates.PYG = this.fiatSpreads[key].mid;
            }
            fiatUpdated = true;
          }
        }
        try { localStorage.setItem('krono_fiat_spreads', JSON.stringify(this.fiatSpreads)); } catch {}
      }

      if (cryptoUpdated) this.lastCryptoUpdated = Date.now();
      if (fiatUpdated) this.lastFiatUpdated = Date.now();

      if (cryptoUpdated || fiatUpdated) {
        this.lastUpdated = new Date();
        this.lastFailedAt = 0;
        this.isLive = true;
        this.updateTickersFromRates();
        this.saveRates();
        shouldNotify = true;
        return true;
      }

      this.lastFailedAt = Date.now();
      if (this.isLive) {
        this.isLive = false;
        shouldNotify = true;
      }
      return false;
    } catch (e) {
      console.warn('[KRONO Rates] Falha ao sincronizar cotações online:', e.message);
      this.lastFailedAt = Date.now();
      if (this.isLive) {
        this.isLive = false;
        shouldNotify = true;
      }
      return false;
    } finally {
      this.isFetching = false;
      if (shouldNotify) this.notify();
    }
  }

  /**
   * Get value of 1 unit of asset in USD
  /**
   * Get USD price for 1 unit of an asset
   * @param {string} asset
   * @returns {number|null}
   */
  getAssetPriceInUSD(asset) {
    if (asset === 'USD') return 1.0;
    if (asset === 'USDT') return 1 / (this.rates.USDT || 1);
    if (asset === 'BRL') return 1 / (this.rates.BRL || 5.65);
    if (asset === 'EUR') return 1 / (this.rates.EUR || 0.92);
    if (asset === 'PYG') return 1 / (this.rates.PYG || 7850);
    if (this.rates[asset] && this.rates[asset] > 0) {
      return 1 / this.rates[asset];
    }
    return null;
  }

  getPairQuote(pairKey) {
    return this.fiatSpreads?.[pairKey] || null;
  }

  setManualPairQuote(pairKey, { buy, sell }) {
    const b = Number(buy);
    const s = Number(sell);
    if (!['USD_PYG', 'BRL_PYG'].includes(pairKey) || !(b > 0) || !(s > 0)) return false;
    this.fiatSpreads[pairKey] = {
      buy: b,
      sell: s,
      mid: Math.round((b + s) / 2),
      source: 'manual',
      manual: true
    };
    if (pairKey === 'USD_PYG') this.rates.PYG = this.fiatSpreads[pairKey].mid;
    try { localStorage.setItem('krono_fiat_spreads', JSON.stringify(this.fiatSpreads)); } catch {}
    this.notify();
    return true;
  }

  clearManualPairQuote(pairKey) {
    if (!this.fiatSpreads?.[pairKey]) return;
    this.fiatSpreads[pairKey].manual = false;
    this.fiatSpreads[pairKey].source = 'fallback';
    try { localStorage.setItem('krono_fiat_spreads', JSON.stringify(this.fiatSpreads)); } catch {}
    this.fetchLiveRates(true);
  }

  /**
   * Convert an amount from one asset to target asset
   * @param {number} amount
   * @param {string} fromAsset
   * @param {string} toAsset
   * @param {'buy'|'sell'|'mid'} [side='mid']
   * @returns {number}
   */
  convert(amount, fromAsset, toAsset, side = 'mid') {
    const num = Number(amount);
    if (!Number.isFinite(num)) return 0;
    if (fromAsset === toAsset) return roundForAsset(num, toAsset);

    if (side === 'buy' || side === 'sell') {
      const usdSide = fromAsset === 'USD' || fromAsset === 'USDT' || toAsset === 'USD' || toAsset === 'USDT';
      const brlSide = fromAsset === 'BRL' || toAsset === 'BRL';
      if (toAsset === 'PYG' && usdSide && this.fiatSpreads?.USD_PYG?.[side] > 0) {
        const usdAmt = fromAsset === 'USDT' ? num * this.getAssetPriceInUSD('USDT') : num;
        return roundForAsset(usdAmt * this.fiatSpreads.USD_PYG[side], 'PYG');
      }
      if (fromAsset === 'PYG' && usdSide && this.fiatSpreads?.USD_PYG?.[side] > 0) {
        const usdAmt = num / this.fiatSpreads.USD_PYG[side];
        const res = toAsset === 'USDT' ? usdAmt * (this.rates.USDT || 1.0) : usdAmt;
        return roundForAsset(res, toAsset);
      }
      if (toAsset === 'PYG' && brlSide && this.fiatSpreads?.BRL_PYG?.[side] > 0) {
        return roundForAsset(num * this.fiatSpreads.BRL_PYG[side], 'PYG');
      }
      if (fromAsset === 'PYG' && brlSide && this.fiatSpreads?.BRL_PYG?.[side] > 0) {
        return roundForAsset(num / this.fiatSpreads.BRL_PYG[side], 'BRL');
      }
    }
    
    // 1. Convert fromAsset to USD
    const priceUsd = this.getAssetPriceInUSD(fromAsset);
    if (priceUsd === null) return NaN;
    const amountInUSD = num * priceUsd;

    // 2. Convert from USD to toAsset
    if (toAsset === 'USD') return roundForAsset(amountInUSD, toAsset);
    if (toAsset === 'USDT') return roundForAsset(amountInUSD * (this.rates.USDT || 1.0), toAsset);
    if (toAsset === 'BRL') return roundForAsset(amountInUSD * (this.rates.BRL || 5.65), toAsset);
    if (toAsset === 'EUR') return roundForAsset(amountInUSD * (this.rates.EUR || 0.92), toAsset);
    if (toAsset === 'PYG') return roundForAsset(amountInUSD * (this.rates.PYG || 7850), toAsset);
    if (this.rates[toAsset] && this.rates[toAsset] > 0) {
      return roundForAsset(amountInUSD * this.rates[toAsset], toAsset);
    }

    return NaN;
  }

  /**
   * Snapshot rate description for transactions
   */
  getSnapshotString(asset, baseCurrency = 'PYG') {
    if (asset === baseCurrency) return null;
    const rate = this.convert(1, asset, baseCurrency);
    if (!Number.isFinite(rate)) return null;
    if (['BTC', 'ETH', 'SOL'].includes(asset)) {
      return `1 ${asset} = ${rate.toLocaleString('es-PY', { maximumFractionDigits: 2 })} ${baseCurrency}`;
    }
    return `1 ${asset} = ${rate.toLocaleString('es-PY', { maximumFractionDigits: 2 })} ${baseCurrency}`;
  }
}

const market = new RatesEngine();
export let ratesEngine = market;

// Server only. The runtime mutex serializes store access, including activation.
// Keep the public feed separate from all per-vault imports and manual prices.
export function activateVaultRates(existing) {
  if (existing) {
    ratesEngine = existing;
    return existing;
  }
  const isolated = Object.create(RatesEngine.prototype);
  for (const [field, value] of Object.entries(market)) {
    if (!['listeners', '_fetchPromise', 'isFetching'].includes(field)) {
      isolated[field] = structuredClone(value);
    }
  }
  isolated.listeners = [];
  isolated._fetchPromise = null;
  isolated.isFetching = false;
  ratesEngine = isolated;
  return isolated;
}
