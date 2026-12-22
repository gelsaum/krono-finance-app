import {deviceLabel} from './utils/authorship.js';
import { ledgerStorage as localStorage } from './storage/space.js';
import { peopleMethods } from './people.js';
/* ==========================================================================
   STORE & OFFLINE-FIRST PERSISTENCE (STORE.JS)
   Implements Database Schema from Section 5 of the Architecture Document
   ========================================================================== */

import { generateUUID, monthKey } from './utils/formatters.js';
import { ratesEngine } from './rates.js';
import { validateBackup } from './utils/backup.js';
import { enhancedMethods } from './financialStore.js';
import { billingMethods } from './billing.js';
import { payableMethods } from './payables.js';
import { DEFAULT_NOTIFICATION_SETTINGS, notificationMethods } from './notifications.js';
import { subscriptionMethods } from './subscriptions.js';
import { receivableMethods } from './receivables.js';
import { invoicePeriod, roundForAsset } from './finance.js';
import { normalizeBankProfile } from './utils/bankProfiles.js';
import { getLanguage, normalizeLanguage, setLanguage as setI18nLanguage, t } from './utils/i18n.js';
import {
  isEncryptedEnvelope,
  generateSaltB64,
  hashPinSalted,
  encryptVaultPayload,
  decryptVaultPayload
} from './utils/vaultCrypto.js';
import {
  isIdbAvailable,
  idbGetState,
  idbPutState,
  idbGetBackups,
  idbReplaceBackups
} from './storage/idbStore.js';

const liveTrash = data => (data.trash||[]).filter(d=>d.deletedAt>Date.now()-30*86400000);
const PIN_LOCKOUT_KEY = 'krono_pin_lockout';

// Predefined Categories
export const DEFAULT_CATEGORIES = [
  { id: 'cat-food', name: 'Alimentação', icon: '🍔', color: '#ff7849', budget: 1800000 },
  { id: 'cat-transport', name: 'Transporte', icon: '🚗', color: '#38bdf8', budget: 750000 },
  { id: 'cat-housing', name: 'Moradia & Contas', icon: '🏠', color: '#a855f7', budget: 3200000 },
  { id: 'cat-leisure', name: 'Lazer & Café', icon: '🎉', color: '#f43f5e', budget: 600000 },
  { id: 'cat-health', name: 'Saúde & Farma', icon: '💊', color: '#10b981', budget: 450000 },
  { id: 'cat-subs', name: 'Assinaturas', icon: '⚡', color: '#eab308', budget: 250000 },
  { id: 'cat-crypto', name: 'Cripto & Web3', icon: '🪙', color: '#06b6d4', budget: 1500000 },
  { id: 'cat-salary', name: 'Salário & Renda', icon: '💼', color: '#22c55e', budget: 0 }
];

// Seed Despesas Fixas (Fixed Expenses)
export const SEED_FIXED_EXPENSES = [
  {
    id: 'fix-1',
    name: 'Aluguel & Condomínio',
    amount: 2500000,
    currency: 'PYG',
    due_day: 5,
    paid: false,
    category_id: 'cat-housing'
  },
  {
    id: 'fix-2',
    name: 'Energia Elétrica (ANDE)',
    amount: 380000,
    currency: 'PYG',
    due_day: 10,
    paid: false,
    category_id: 'cat-housing'
  },
  {
    id: 'fix-3',
    name: 'Internet Fibra Óptica',
    amount: 190000,
    currency: 'PYG',
    due_day: 15,
    paid: true, // Já paga este mês
    category_id: 'cat-subs'
  },
  {
    id: 'fix-4',
    name: 'Plano de Saúde Familiar',
    amount: 450000,
    currency: 'PYG',
    due_day: 20,
    paid: false,
    category_id: 'cat-health'
  },
  {
    id: 'fix-5',
    name: 'Assinaturas Digitais (Netflix/Spotify)',
    amount: 140000,
    currency: 'PYG',
    due_day: 25,
    paid: false,
    category_id: 'cat-subs'
  }
];

// Seed Accounts adhering to Section 5
export const SEED_ACCOUNTS = [
  {
    id: 'acc-itau',
    name: 'Itaú Unibanco',
    type: 'FIAT_BANK',
    default_currency: 'BRL',
    include_in_daily_balance: true,
    balances: { BRL: 4320.50 }
  },
  {
    id: 'acc-atlas',
    name: 'Banco Atlas (PYG)',
    type: 'FIAT_BANK',
    default_currency: 'PYG',
    include_in_daily_balance: true,
    balances: { PYG: 3450000 }
  },
  {
    id: 'acc-cash',
    name: 'Carteira Física (Cash)',
    type: 'CASH',
    default_currency: 'BRL',
    include_in_daily_balance: true,
    balances: { BRL: 420.00, USD: 250.00 }
  },
  {
    id: 'acc-binance',
    name: 'Binance Exchange',
    type: 'CRYPTO_WALLET',
    default_currency: 'USDT',
    include_in_daily_balance: true, // Liquid crypto
    balances: { USDT: 1450.00, BTC: 0.042, ETH: 0.85 }
  },
  {
    id: 'acc-ledger',
    name: 'Ledger Cold Vault',
    type: 'CRYPTO_WALLET',
    default_currency: 'BTC',
    include_in_daily_balance: false, // Long-term HOLD (excluded if liquidity switch is active)
    balances: { BTC: 0.420 }
  },
  {
    id: 'acc-nubank-card',
    name: 'Nubank Ultravioleta',
    type: 'CREDIT_CARD',
    default_currency: 'BRL',
    include_in_daily_balance: true,
    invoice_amount: 1480.00,
    credit_limit: 15000.00,
    due_day: 25,
    closing_day: 18,
    due_date: '25/Out',
    balances: { BRL: -1480.00 }
  }
];

// Seed Transactions with Historical Exchange Rate Snapshots (Section 4)
export const SEED_TRANSACTIONS = [
  {
    id: generateUUID(),
    tx_type: 'EXPENSE',
    account_from_id: 'acc-itau',
    asset_from: 'BRL',
    amount_from: 48.90,
    category_id: 'cat-food',
    tags: ['#almoço', '#trabalho'],
    note: 'Almoço Executivo Paulista',
    base_currency_value: 48.90,
    exchange_rate_snapshot: null,
    tx_date: new Date().toISOString(),
    sync_status: 'SYNCED'
  },
  {
    id: generateUUID(),
    tx_type: 'EXPENSE',
    account_from_id: 'acc-itau',
    asset_from: 'BRL',
    amount_from: 32.50,
    category_id: 'cat-transport',
    tags: ['#uber'],
    note: 'Uber até Reunião',
    base_currency_value: 32.50,
    exchange_rate_snapshot: null,
    tx_date: new Date(Date.now() - 3600000 * 3).toISOString(),
    sync_status: 'SYNCED'
  },
  {
    id: generateUUID(),
    tx_type: 'SWAP',
    account_from_id: 'acc-cash',
    account_to_id: 'acc-binance',
    asset_from: 'USD',
    amount_from: 200.00,
    asset_to: 'USDT',
    amount_to: 199.50,
    category_id: null,
    tags: ['#swap', '#binance'],
    note: 'Depósito e Swap P2P em USDT',
    base_currency_value: 1130.00,
    exchange_rate_snapshot: '1 USD = 5.65 BRL (Fee 0.50 USDT)',
    tx_date: new Date(Date.now() - 3600000 * 18).toISOString(),
    sync_status: 'SYNCED'
  },
  {
    id: generateUUID(),
    tx_type: 'EXPENSE',
    account_from_id: 'acc-binance',
    asset_from: 'BTC',
    amount_from: 0.0012,
    category_id: 'cat-subs',
    tags: ['#vpn', '#cripto'],
    note: 'Assinatura VPN Proton (Lightning)',
    base_currency_value: 435.50,
    exchange_rate_snapshot: '1 BTC = $64,250 USD (@ 5.65 BRL)',
    tx_date: new Date(Date.now() - 3600000 * 26).toISOString(),
    sync_status: 'SYNCED'
  },
  {
    id: generateUUID(),
    tx_type: 'EXPENSE',
    account_from_id: 'acc-atlas',
    asset_from: 'PYG',
    amount_from: 145000,
    category_id: 'cat-food',
    tags: ['#mercado', '#asuncion'],
    note: 'Supermercado Los Jardines',
    base_currency_value: 104.30,
    exchange_rate_snapshot: '1 USD = 7850 PYG',
    tx_date: new Date(Date.now() - 3600000 * 48).toISOString(),
    sync_status: 'SYNCED'
  },
  {
    id: generateUUID(),
    tx_type: 'INCOME',
    account_to_id: 'acc-itau',
    asset_to: 'BRL',
    amount_to: 8400.00,
    category_id: 'cat-salary',
    tags: ['#salario'],
    note: 'Pro-labore Mensal',
    base_currency_value: 8400.00,
    exchange_rate_snapshot: null,
    tx_date: new Date(Date.now() - 3600000 * 72).toISOString(),
    sync_status: 'SYNCED'
  }
];

const DEFAULT_CUSTOM_CURRENCIES = [
  { symbol: 'BNB', name: 'Binance Coin', type: 'CRYPTO', priceUsd: 580 },
  { symbol: 'ADA', name: 'Cardano', type: 'CRYPTO', priceUsd: 0.55 },
  { symbol: 'XRP', name: 'Ripple', type: 'CRYPTO', priceUsd: 0.54 },
  { symbol: 'DOGE', name: 'Dogecoin', type: 'CRYPTO', priceUsd: 0.12 }
];

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function sha256HexFallback(input) {
  const bytes = new TextEncoder().encode(String(input));
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      hh = g; g = f; f = e; e = (d + temp1) >>> 0;
      d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0; h[1] = (h[1] + b) >>> 0; h[2] = (h[2] + c) >>> 0; h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0; h[5] = (h[5] + f) >>> 0; h[6] = (h[6] + g) >>> 0; h[7] = (h[7] + hh) >>> 0;
  }
  return Array.from(h, v => v.toString(16).padStart(8, '0')).join('');
}

class Store {
  constructor() {
    this.listeners = [];
    this._lastBackupsRaw = null;
    this._lastBackupDay = null;
    this._lastSavedSnapshot = null;
    this._activePin = null;
    this._isEncryptedLocked = false;
    this._encryptedEnvelope = null;
    this._saveChain = Promise.resolve();
    this._idbBackupsCache = null;
    this.init();
  }

  init() {
    this.loadState();
  }

  loadState() {
    const defaultSettings = {
      baseCurrency: 'PYG',
      language: getLanguage(),
      includeCryptoHold: false,
      privacyMode: false,
      authEnabled: false,
      pinHash: null
    };
    const complete = localStorage.getItem('krono_state_v2');
    this._restoreIdbOnInit = !complete;
    let loadedFromComplete = false;
    if (complete && isEncryptedEnvelope(complete)) {
      this._encryptedEnvelope = JSON.parse(complete);
      this._isEncryptedLocked = true;
      this.accounts = [];
      this.transactions = [];
      this.fixedExpenses = [];
      this.categories = [];
      this.institutionGroups = [];
      this.payables = [];
      this.notificationSettings = structuredClone(DEFAULT_NOTIFICATION_SETTINGS);
      this.notifications = [];
      this.subscriptions = [];
      this.trash = []; this.goals = [];
      this.properties = [];
      this.activity = [];
      this.people = [];
      this.receivables = [];
      this.customCurrencies = structuredClone(DEFAULT_CUSTOM_CURRENCIES);
      this.settings = { ...defaultSettings, authEnabled: true };
      return;
    }
    if (complete) {
      try {
        const data = JSON.parse(complete);
        if (validateBackup(data)) {
          this.accounts = data.accounts;
          this.transactions = data.transactions;
          this.fixedExpenses = data.fixedExpenses || [];
          this.categories = data.categories || [];
          this.institutionGroups = data.institutionGroups || [];
          this.payables = data.payables || [];
          this.notificationSettings = { ...structuredClone(DEFAULT_NOTIFICATION_SETTINGS), ...(data.notificationSettings || {}) };
          this.notifications = data.notifications || [];
          this.subscriptions = data.subscriptions || [];
          this.trash = liveTrash(data); this.goals = data.goals || [];
          this.properties = data.properties || [];
          this.activity = data.activity || [];
          this.people = data.people || [];
          this.receivables = data.receivables || [];
          this.settings = { ...defaultSettings, ...(data.settings || {}) };
          this.customCurrencies = data.customCurrencies || structuredClone(DEFAULT_CUSTOM_CURRENCIES);
          loadedFromComplete = true;
        }
      } catch (error) {
        console.warn('Usando dados anteriores; estado completo inválido.', error);
      }
    }

    if (!loadedFromComplete) {
      try {
        this.trash = []; this.goals = [];
        this.properties = [];
        this.activity = [];
        this.people = [];
        this.receivables = [];
        this.subscriptions = [];
        this.payables = [];
        this.institutionGroups = [];
        const accountsJson = localStorage.getItem('krono_accounts');
        const txsJson = localStorage.getItem('krono_transactions');
        const fixedJson = localStorage.getItem('krono_fixed_expenses');
        const catsJson = localStorage.getItem('krono_categories');
        const settingsJson = localStorage.getItem('krono_settings');
        const customCurrenciesJson = localStorage.getItem('krono_custom_cryptos');

        this.customCurrencies = customCurrenciesJson ? JSON.parse(customCurrenciesJson) : structuredClone(DEFAULT_CUSTOM_CURRENCIES);
        this.accounts = accountsJson ? JSON.parse(accountsJson) : [];
        this.transactions = txsJson ? JSON.parse(txsJson) : [];
        this.fixedExpenses = fixedJson ? JSON.parse(fixedJson) : [];
        this.categories = catsJson ? JSON.parse(catsJson) : [];
        this.settings = settingsJson ? { ...defaultSettings, ...JSON.parse(settingsJson) } : defaultSettings;

        // Ensure PYG is set as primary base currency as requested by the user
        if (!localStorage.getItem('krono_pyg_primary_v1')) {
          this.settings.baseCurrency = 'PYG';
          localStorage.setItem('krono_pyg_primary_v1', 'true');
        }
      } catch (e) {
        console.error('Error loading state from localStorage:', e);
        this.customCurrencies = structuredClone(DEFAULT_CUSTOM_CURRENCIES);
        this.accounts = [];
        this.transactions = [];
        this.fixedExpenses = [];
        this.categories = [];
        this.settings = defaultSettings;
      }
    }

    // Preserve saved card balances, including legacy opening debt.
    this.reconcileCreditCards();
    this.rollFixedExpenses();
    this.initCardCycles();
    if (this.settings?.language) {
      setI18nLanguage(this.settings.language);
    }
    for (const c of this.customCurrencies) {
      if (!ratesEngine.rates[c.symbol] && c.priceUsd > 0) {
        ratesEngine.rates[c.symbol] = 1 / c.priceUsd;
        ratesEngine.cryptoAssets.add(c.symbol);
      }
    }
    const snapshot = this.serializeState(false);
    this._lastSavedSnapshot = snapshot;
    if (!loadedFromComplete) {
      try { localStorage.setItem('krono_state_v2', snapshot); } catch (error) { console.warn('Armazenamento indisponível.', error); }
    }
  }

  save(options = {}) {
    if (this._isEncryptedLocked) return;
    const notify = options.notify !== false;
    const json = this.serializeState(false);

    if (this.settings?.authEnabled && this._activePin && globalThis.crypto?.subtle) {
      this._lastSavedSnapshot = json;
      this._queueEncryptedSave(json);
      if (notify) this.notify(options);
      return;
    }

    const previous = localStorage.getItem('krono_state_v2') || this._lastSavedSnapshot || null;
    if (previous && !isEncryptedEnvelope(previous)) {
      try {
        const rawBackups = localStorage.getItem('krono_local_backups') || '';
        if (rawBackups !== this._lastBackupsRaw) {
          this._lastBackupsRaw = rawBackups;
          const parsed = rawBackups ? JSON.parse(rawBackups) : [];
          this._lastBackupDay = parsed[0]?.at ? new Date(parsed[0].at).toDateString() : null;
        }
        if (this._lastBackupDay !== new Date().toDateString()) {
          this.createLocalBackup('Cópia automática', previous);
        }
      } catch (error) {
        console.warn('Não foi possível guardar a cópia local.', error);
      }
    }
    try {
      for (;;) {
        try {
          localStorage.setItem('krono_state_v2', json);
          this._lastSavedSnapshot = json;
          if (isIdbAvailable()) {
            idbPutState(json).catch(err => {
              console.warn('Falha ao espelhar estado no IndexedDB:', err);
              if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('krono-storage-error'));
            });
          }
          break;
        } catch (error) {
          const backups = this.getLocalBackups();
          if (!backups.length) throw error;
          backups.pop();
          const serializedBackups = JSON.stringify(backups);
          localStorage.setItem('krono_local_backups', serializedBackups);
          this._lastBackupsRaw = serializedBackups;
          this._lastBackupDay = backups[0]?.at ? new Date(backups[0].at).toDateString() : null;
        }
      }
    } catch (error) {
      const candidates = [previous, this._lastSavedSnapshot].filter(Boolean);
      for (const candidate of candidates) {
        try {
          const data = JSON.parse(candidate);
          if (validateBackup(data)) {
            this._hydrateUnlockedState(data);
            break;
          }
        } catch (rollbackError) {
          console.error('Erro ao reverter estado em memória:', rollbackError);
        }
      }
      if (notify) this.notify(options);
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('krono-storage-error'));
      throw new Error('Não foi possível salvar. Libere espaço e exporte um backup.');
    }
    if (notify) this.notify(options);
  }

  subscribe(listener) {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter(l => l !== listener);
    };
  }

  notify(options) {
    this.listeners.forEach(fn => fn(this,options));
  }

  // --- Transactions API ---
  createTransaction(txData, ignoreId = null) {
    if (txData.asset_id && !this.properties.some(a=>a.id===txData.asset_id)) throw Error('Bem não encontrado.');
    const type = txData.tx_type || 'EXPENSE';
    const validSide = (side) => this.accounts.some(a => a.id === txData['account_' + side + '_id'])
      && /^[A-Z0-9]{2,20}$/.test(txData['asset_' + side] || '')
      && Number.isFinite(Number(txData['amount_' + side])) && Number(txData['amount_' + side]) > 0;
    if (!['EXPENSE', 'INCOME', 'SWAP'].includes(type)
      || (type !== 'INCOME' && !validSide('from'))
      || (type !== 'EXPENSE' && !validSide('to'))
      || (type === 'SWAP' && txData.account_from_id === txData.account_to_id)) {
      throw new Error('Lançamento inválido: confira contas, moedas e valores.');
    }
    for (const side of ['from', 'to']) {
      if ((type === 'EXPENSE' && side === 'to') || (type === 'INCOME' && side === 'from')) continue;
      const account = this.accounts.find(a => a.id === txData['account_' + side + '_id']);
      const asset = txData['asset_' + side];
      if(account?.archived && !ignoreId)throw new Error('Esta conta está arquivada. Reative-a para novos lançamentos.');
      if (account.type === 'CREDIT_CARD' && account.default_currency !== asset) {
        throw new Error('Registre o valor convertido na moeda do cartão: ' + account.default_currency);
      }
      if (type !== 'SWAP' && !this.getAccountCurrencies(account).includes(asset)) {
        throw new Error(t('fastpad.currency_unavailable', { currency: asset, account: account.name }));
      }
    }
    if (txData.fee_amount != null && (!Number.isFinite(Number(txData.fee_amount)) || Number(txData.fee_amount) < 0 || (Number(txData.fee_amount)>0 && type !== 'SWAP'))) throw new Error('Tarifa inválida.');
    const primaryAsset = type === 'INCOME' ? txData.asset_to : txData.asset_from;
    const primaryAmount = type === 'INCOME' ? txData.amount_to : txData.amount_from;
    const newTx = {
      id: generateUUID(),
      tx_type: txData.tx_type || 'EXPENSE',
      account_from_id: txData.account_from_id || null,
      account_to_id: txData.account_to_id || null,
      asset_from: txData.asset_from || null,
      amount_from: Number(txData.amount_from) || 0,
      asset_to: txData.asset_to || null,
      amount_to: Number(txData.amount_to) || 0,
      category_id: txData.category_id || null,
      tags: txData.tags || [],
      note: txData.note || '',
      tx_date: txData.tx_date || new Date().toISOString(),
      sync_status: 'SYNCED',
      fixed_expense_id: txData.fixed_expense_id || null,
      fixed_period: txData.fixed_period || null,
      fixed_paid_value: txData.fixed_paid_value ?? null,
      fixed_paid_currency: txData.fixed_paid_currency || null,
      fee_amount: Number(txData.fee_amount) || 0,
      fee_base_value: ratesEngine.convert(Number(txData.fee_amount)||0,txData.asset_from,this.settings.baseCurrency),
      card_payment_period: txData.card_payment_period || null,
      installment_group: txData.installment_group || null,
      installment_number: txData.installment_number || null,
      installment_count: txData.installment_count || null,
      payable_id: txData.payable_id || null,
      payable_installment_id: txData.payable_installment_id || null,
      subscription_id: txData.subscription_id || null,
      subscription_cycle: txData.subscription_cycle || null,
      receivable_id: txData.receivable_id || null,
      adjustment: Boolean(txData.adjustment),
      ...(type==='EXPENSE'&&txData.asset_id&&txData.litres>0&&txData.mileage>0?{litres:Number(txData.litres),mileage:Number(txData.mileage),partial:!!txData.partial}:{}),
      ...(type==='EXPENSE'&&txData.asset_id&&txData.maintenance?{maintenance:true}:{}),
      asset_id: txData.asset_id || null,
      responsible: String(txData.responsible || '').trim().slice(0,80) || null,
      ...(typeof window!=='undefined'?{registered_via:'App · '+deviceLabel()}:{}),
      ...(this.googleActor ? {created_by_name:this.googleActor} : {}),
      source: txData.source || null,
      external_id: txData.external_id || null,
      base_currency: this.settings.baseCurrency,
      base_currency_value: ratesEngine.convert(
        primaryAmount,
        primaryAsset,
        this.settings.baseCurrency
      ),
      exchange_rate_snapshot: ratesEngine.getSnapshotString(
        primaryAsset,
        this.settings.baseCurrency
      )
    };

    if (!Number.isFinite(Date.parse(newTx.tx_date))) throw new Error('Data inválida.');
    this.validateTransactionRelations(newTx,ignoreId);
    return newTx;
  }

  addTransaction(txData) {
    this.initCardCycles();
    const newTx = this.createTransaction(txData);
    this.applyBalanceChange(newTx);

    // Prepend transaction (chronological order)
    this.transactions.unshift(newTx);
    this.syncFixedExpenses();
    this.save();
    return newTx;
  }

  deleteTransaction(id) {
    let deleted = null;
    const idx = this.transactions.findIndex(t => t.id === id);
    if (idx !== -1) {
      const tx = this.transactions[idx];
      deleted = { tx: structuredClone(tx), index: idx };
      const subscription = this.subscriptions?.find(item => item.id === tx.subscription_id);
      const occurrence = subscription?.occurrences?.find(item => item.transaction_id === id);
      if (occurrence && subscription.occurrences.at(-1) !== occurrence) {
        throw new Error('Estorne primeiro a cobrança mais recente desta assinatura.');
      }
      const shares = this.receivables.filter(r => r.charge_transaction_id === id);
      if (shares.some(r => r.payments?.length)) {
        throw new Error('Estorne os recebimentos do rateio antes de excluir a cobrança.');
      }
      const related = [
        ...shares.map(r => ['receivables', r]),
        ['payables', this.payables?.find(item => item.id === tx.payable_id && item.payments?.some(payment => payment.transaction_id === id))],
        ['receivables', this.receivables?.find(item => item.id === tx.receivable_id && item.payments?.some(payment => payment.transaction_id === id))],
        ['subscriptions', occurrence ? subscription : null]
      ].filter(([, item]) => item);
      deleted.related = related.map(([field, item]) => ({ field, before: structuredClone(item) }));
      // Revert balance change
      this.revertBalanceChange(tx);
      for (const share of shares) share.status = 'cancelled';
      this.transactions.splice(idx, 1);
      this.revertPayablePaymentByTransactionId(id);
      this.revertReceivablePaymentByTransactionId(id);
      if (occurrence) {
        subscription.occurrences.pop();
        subscription.next_due_date = occurrence.due_date;
        subscription.updated_at = new Date().toISOString();
      }
      deleted.related.forEach((record, index) => { record.after = JSON.stringify(related[index][1]); });
      this.syncFixedExpenses();
      deleted.deletedAt=Date.now();
      this.trash=[deleted,...liveTrash(this).filter(d=>d.tx.id!==id)];
      this.save();
    }
    return deleted;
  }

  duplicateTransaction(id) {
    const orig = this.transactions.find(t => t.id === id);
    if (!orig) return null;
    if(orig.card_payment_period)throw new Error('Registre o pagamento pela tela da fatura para conferir seu saldo pendente.');
    const { payable_id, payable_installment_id, receivable_id, subscription_id, subscription_cycle, ...copy } = orig;
    return this.addTransaction({ ...copy, source: null, external_id: null, fixed_expense_id: null, fixed_period: null, fixed_paid_value: null, fixed_paid_currency: null, installment_group: null, installment_number: null, installment_count: null, card_payment_period: null, tx_date: new Date().toISOString() });
  }

  reconcileCreditCards() {
    for (const acc of this.accounts) {
      if (acc.type !== 'CREDIT_CARD') continue;
      const curr = acc.default_currency || 'BRL';
      acc.balances ||= {};
      // Existing balances are authoritative, including opening debt from old backups.
      // Rebuilding from an incomplete transaction history loses that opening debt.
      if (!Number.isFinite(acc.balances[curr])) {
        acc.balances[curr] = -(Number(acc.invoice_amount) || 0);
      }
      this.syncAccountInvoice(acc);
    }
  }

  syncAccountInvoice(acc) {
    if (!acc || acc.type !== 'CREDIT_CARD') return;
    const curr = acc.default_currency || this.settings.baseCurrency || 'PYG';
    if (!acc.balances) acc.balances = {};
    const bal = acc.balances[curr] || 0;
    acc.invoice_amount = Math.max(0, roundForAsset(-bal, curr));
  }

  applyBalanceChange(tx) {
    if(tx.tx_type==='SWAP' && tx.fee_amount>0) { const acc=this.accounts.find(a=>a.id===tx.account_from_id); if(acc?.balances)acc.balances[tx.asset_from]=roundForAsset((acc.balances[tx.asset_from]||0)-tx.fee_amount, tx.asset_from); }
    if (tx.tx_type === 'EXPENSE' && tx.account_from_id) {
      const acc = this.accounts.find(a => a.id === tx.account_from_id);
      if (acc && acc.balances) {
        acc.balances[tx.asset_from] = roundForAsset((acc.balances[tx.asset_from] || 0) - tx.amount_from, tx.asset_from);
        if (acc.type === 'CREDIT_CARD') {
          this.syncAccountInvoice(acc);
        }
      }
    } else if (tx.tx_type === 'INCOME' && tx.account_to_id) {
      const acc = this.accounts.find(a => a.id === tx.account_to_id);
      if (acc && acc.balances) {
        acc.balances[tx.asset_to] = roundForAsset((acc.balances[tx.asset_to] || 0) + tx.amount_to, tx.asset_to);
        if (acc.type === 'CREDIT_CARD') {
          this.syncAccountInvoice(acc);
        }
      }
    } else if (tx.tx_type === 'SWAP') {
      if (tx.account_from_id) {
        const fromAcc = this.accounts.find(a => a.id === tx.account_from_id);
        if (fromAcc && fromAcc.balances) {
          fromAcc.balances[tx.asset_from] = roundForAsset((fromAcc.balances[tx.asset_from] || 0) - tx.amount_from, tx.asset_from);
          if (fromAcc.type === 'CREDIT_CARD') {
            this.syncAccountInvoice(fromAcc);
          }
        }
      }
      if (tx.account_to_id) {
        const toAcc = this.accounts.find(a => a.id === tx.account_to_id);
        if (toAcc && toAcc.balances) {
          toAcc.balances[tx.asset_to] = roundForAsset((toAcc.balances[tx.asset_to] || 0) + tx.amount_to, tx.asset_to);
          if (toAcc.type === 'CREDIT_CARD') {
            this.syncAccountInvoice(toAcc);
          }
        }
      }
    }
  }

  revertBalanceChange(tx) {
    if(tx.tx_type==='SWAP' && tx.fee_amount>0) { const acc=this.accounts.find(a=>a.id===tx.account_from_id); if(acc?.balances)acc.balances[tx.asset_from]=roundForAsset((acc.balances[tx.asset_from]||0)+tx.fee_amount, tx.asset_from); }
    if (tx.tx_type === 'EXPENSE' && tx.account_from_id) {
      const acc = this.accounts.find(a => a.id === tx.account_from_id);
      if (acc && acc.balances) {
        acc.balances[tx.asset_from] = roundForAsset((acc.balances[tx.asset_from] || 0) + tx.amount_from, tx.asset_from);
        if (acc.type === 'CREDIT_CARD') {
          this.syncAccountInvoice(acc);
        }
      }
    } else if (tx.tx_type === 'INCOME' && tx.account_to_id) {
      const acc = this.accounts.find(a => a.id === tx.account_to_id);
      if (acc && acc.balances) {
        acc.balances[tx.asset_to] = roundForAsset((acc.balances[tx.asset_to] || 0) - tx.amount_to, tx.asset_to);
        if (acc.type === 'CREDIT_CARD') {
          this.syncAccountInvoice(acc);
        }
      }
    } else if (tx.tx_type === 'SWAP') {
      if (tx.account_from_id) {
        const fromAcc = this.accounts.find(a => a.id === tx.account_from_id);
        if (fromAcc && fromAcc.balances) {
          fromAcc.balances[tx.asset_from] = (fromAcc.balances[tx.asset_from] || 0) + tx.amount_from;
          if (fromAcc.type === 'CREDIT_CARD') {
            this.syncAccountInvoice(fromAcc);
          }
        }
      }
      if (tx.account_to_id) {
        const toAcc = this.accounts.find(a => a.id === tx.account_to_id);
        if (toAcc && toAcc.balances) {
          toAcc.balances[tx.asset_to] = (toAcc.balances[tx.asset_to] || 0) - tx.amount_to;
          if (toAcc.type === 'CREDIT_CARD') {
            this.syncAccountInvoice(toAcc);
          }
        }
      }
    }
  }

  getTransactionValue(tx, currency = this.settings.baseCurrency) {
    if (tx.base_currency === currency && Number.isFinite(tx.base_currency_value)) return tx.base_currency_value;
    const income = tx.tx_type === 'INCOME';
    return ratesEngine.convert(income ? tx.amount_to : tx.amount_from, income ? tx.asset_to : tx.asset_from, currency);
  }

  // --- Institution Groups API ---
  getInstitutionGroups(category = null) {
    const groups = Array.isArray(this.institutionGroups) ? [...this.institutionGroups] : [];
    const filtered = category ? groups.filter(g => g.category === category) : groups;
    return filtered.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.name).localeCompare(String(b.name)));
  }

  addInstitutionGroup({ name, category = 'FIAT', sort_order = null }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Informe o nome da instituição.');
    if (!['FIAT', 'CRYPTO', 'CREDIT_CARD'].includes(category)) {
      throw new Error('Categoria de instituição inválida.');
    }
    if (!Array.isArray(this.institutionGroups)) this.institutionGroups = [];
    const nextOrder = sort_order != null && Number.isFinite(Number(sort_order))
      ? Number(sort_order)
      : this.institutionGroups.filter(g => g.category === category).length;
    const now = new Date().toISOString();
    const group = {
      id: generateUUID(),
      name: cleanName,
      category,
      sort_order: nextOrder,
      created_at: now,
      updated_at: now
    };
    this.institutionGroups.push(group);
    this.save();
    return group;
  }

  updateInstitutionGroup(id, patch = {}) {
    if (!Array.isArray(this.institutionGroups)) return null;
    const group = this.institutionGroups.find(g => g.id === id);
    if (!group) throw new Error('Instituição não encontrada.');
    if (patch.name !== undefined) {
      const cleanName = String(patch.name || '').trim();
      if (!cleanName) throw new Error('Informe o nome da instituição.');
      group.name = cleanName;
    }
    if (patch.category !== undefined && ['FIAT', 'CRYPTO', 'CREDIT_CARD'].includes(patch.category)) {
      group.category = patch.category;
    }
    if (patch.sort_order !== undefined && Number.isFinite(Number(patch.sort_order))) {
      group.sort_order = Number(patch.sort_order);
    }
    group.updated_at = new Date().toISOString();
    this.save();
    return group;
  }

  reorderInstitutionGroups(orderedIds = []) {
    if (!Array.isArray(this.institutionGroups) || !Array.isArray(orderedIds)) return;
    orderedIds.forEach((id, idx) => {
      const g = this.institutionGroups.find(item => item.id === id);
      if (g) {
        g.sort_order = idx;
        g.updated_at = new Date().toISOString();
      }
    });
    this.save();
  }

  deleteInstitutionGroup(id) {
    if (!Array.isArray(this.institutionGroups)) return false;
    const exists = this.institutionGroups.some(g => g.id === id);
    if (!exists) return false;
    this.institutionGroups = this.institutionGroups.filter(g => g.id !== id);
    for (const acc of this.accounts) {
      if (acc.institution_group_id === id) {
        acc.institution_group_id = null;
      }
    }
    this.save();
    return true;
  }

  assignAccountToGroup(accountId, groupId = null) {
    const acc = this.accounts.find(a => a.id === accountId);
    if (!acc) throw new Error('Conta não encontrada.');
    if (groupId) {
      const group = (this.institutionGroups || []).find(g => g.id === groupId);
      if (!group) throw new Error('Instituição não encontrada.');
      acc.institution_group_id = group.id;
    } else {
      acc.institution_group_id = null;
    }
    this.save();
    return acc;
  }

  // --- Accounts API ---
  addAccount(accData) {
    const curr = accData.default_currency || this.settings.baseCurrency || 'PYG';
    const newAcc = {
      id: generateUUID(),
      name: accData.name,
      type: accData.type || 'FIAT_BANK',
      default_currency: curr,
      include_in_daily_balance: accData.include_in_daily_balance ?? true,
      institution_group_id: accData.institution_group_id || null,
      balances: { [curr]: roundForAsset(Number(accData.initial_balance) || 0, curr) }
    };
    if (accData.type === 'CREDIT_CARD') {
      const dueDay = parseInt(accData.due_day, 10) || 15;
      const closingDay = parseInt(accData.closing_day, 10) || (dueDay > 7 ? dueDay - 7 : 28);
      newAcc.credit_limit = Number(accData.credit_limit) || 5000000;
      newAcc.due_day = dueDay;
      newAcc.closing_day = closingDay;
      newAcc.due_date = `Dia ${dueDay}`;
      newAcc.initial_invoice = Number(accData.initial_balance) || 0;
      newAcc.invoice_amount = newAcc.initial_invoice;
      newAcc.balances = { [accData.default_currency || 'BRL']: -newAcc.invoice_amount };
    }
    this.accounts.push(newAcc);
    this.save();
    return newAcc;
  }

  // --- Currencies & Custom Cryptos API ---
  getAccountCurrencies(account) {
    if (!account) return [];
    const currencies = [account.default_currency];
    if (account.type !== 'CREDIT_CARD') currencies.push(...Object.keys(account.balances || {}));
    return [...new Set(currencies.filter(code => /^[A-Z0-9]{2,20}$/.test(code || '')))];
  }

  getAvailableCurrencies(accountType = 'FIAT_BANK') {
    if (accountType === 'CRYPTO_WALLET') {
      const baseCryptos = [
        { symbol: 'BTC', name: 'Bitcoin (BTC)' },
        { symbol: 'ETH', name: 'Ethereum (ETH)' },
        { symbol: 'SOL', name: 'Solana (SOL)' },
        { symbol: 'USDT', name: 'Tether (USDT)' }
      ];
      const customList = this.customCurrencies.map(c => ({
        symbol: c.symbol,
        name: `${c.name || c.symbol} (${c.symbol})`
      }));
      return [...baseCryptos, ...customList];
    }

    // Default Fiat Currencies
    return [
      { symbol: 'PYG', name: 'Guarani (PYG)' },
      { symbol: 'BRL', name: 'Real (BRL)' },
      { symbol: 'USD', name: 'Dólar (USD)' },
      { symbol: 'EUR', name: 'Euro (EUR)' }
    ];
  }

  addCustomCurrency(crypto) {
    const sym = (crypto.symbol || '').toUpperCase().trim();
    if (!/^[A-Z0-9]{2,20}$/.test(sym) || ['USD', 'BRL', 'PYG', 'EUR'].includes(sym)) return null;

    const existing = this.customCurrencies.find(c => c.symbol === sym);
    const priceUsd = Number(crypto.priceUsd);
    if (!Number.isFinite(priceUsd) || priceUsd <= 0) return null;

    if (existing) {
      existing.name = crypto.name || existing.name;
      existing.priceUsd = priceUsd;
    } else {
      this.customCurrencies.push({
        symbol: sym,
        name: crypto.name || sym,
        type: 'CRYPTO',
        priceUsd: priceUsd
      });
    }

    ratesEngine.registerCryptoAsset(sym, priceUsd);
    try { localStorage.setItem('krono_custom_cryptos', JSON.stringify(this.customCurrencies)); } catch {}
    this.save();
    return sym;
  }

  // --- Settings API ---
  setBaseCurrency(curr) {
    if (!/^[A-Z0-9]{2,20}$/.test(String(curr || ''))) throw new Error('Moeda inválida.');
    this.settings.baseCurrency = curr;
    this.save();
  }

  setLanguage(lang) {
    const normalized = normalizeLanguage(lang);
    this.settings.language = normalized;
    setI18nLanguage(normalized);
    this.save({deviceOnly:true});
    return normalized;
  }

  // --- Fixed Expenses API ---
  addFixedExpense(item) {
    const rawDay = parseInt(item.due_day, 10);
    const dueDay = Number.isFinite(rawDay) ? Math.min(31, Math.max(1, rawDay)) : 10;
    const currency = /^[A-Z0-9]{2,20}$/.test(String(item.currency || '')) ? item.currency : 'PYG';
    const currentPeriod = monthKey();
    const newItem = {
      id: generateUUID(),
      asset_id: item.asset_id || null,
      name: item.name || 'Nova Despesa Fixa',
      amount: Number(item.amount) || 0,
      currency,
      due_day: dueDay,
      paid: false,
      payment_tx_id: null,
      payment_account_id: item.payment_account_id ? this.validateFixedPaymentAccount(item.payment_account_id).id : null,
      period: currentPeriod,
      category_id: item.category_id || 'cat-housing',
      occurrences: [{ period: currentPeriod, amount: Number(item.amount) || 0, currency, due_day: dueDay, legacy_paid_amount: 0 }]
    };
    this.fixedExpenses.push(newItem);
    this.save();
    return newItem;
  }

  getTotalFixedExpensesBudget(targetCurrency = 'PYG') {
    return this.fixedExpenses.filter(f=>!f.archived)
      .reduce((acc, f) => {
        return acc + ratesEngine.convert(f.amount, f.currency, targetCurrency);
      }, 0);
  }

  // --- Categories API ---
  addCategory(catData) {
    const newCat = {
      id: 'cat-' + generateUUID().slice(0, 8),
      name: catData.name || 'Nova Categoria',
      icon: catData.icon || '🏷️',
      color: catData.color || '#00f296',
      budget: catData.budget===0?0:Number(catData.budget) || 1000000,
      currency: this.settings.baseCurrency
    };
    this.categories.push(newCat);
    this.save();
    return newCat;
  }

  deleteCategory(id) {
    this.categories = this.categories.filter(c => c.id !== id);
    this.save();
  }

  toggleCryptoHoldLiquidity(include) {
    this.settings.includeCryptoHold = include;
    this.save();
  }

  togglePrivacyMode() {
    this.settings.privacyMode = !this.settings.privacyMode;
    this.save({ notify: false });
    return this.settings.privacyMode;
  }

  resetData() {
    const authEnabled = Boolean(this.settings?.authEnabled);
    const pinHash = this.settings?.pinHash || null;
    const pinSalt = this.settings?.pinSalt || null;
    const bankProfiles = this.getBankProfiles();
    this.accounts = structuredClone(SEED_ACCOUNTS);
    this.transactions = structuredClone(SEED_TRANSACTIONS);
    this.fixedExpenses = structuredClone(SEED_FIXED_EXPENSES);
    this.categories = structuredClone(DEFAULT_CATEGORIES);
    this.institutionGroups = [];
    this.payables = [];
    this.trash = []; this.goals = [];
    this.properties = [];
    this.activity = [];
    this.people = [];
    this.receivables = [];
    this.subscriptions = [];
    this.notifications = [];
    this.notificationSettings = structuredClone(DEFAULT_NOTIFICATION_SETTINGS);
    this.settings = {
      baseCurrency: 'PYG',
      includeCryptoHold: false,
      privacyMode: false,
      authEnabled,
      pinHash,
      pinSalt,
      bankProfiles
    };
    this.reconcileCreditCards();
    this.initCardCycles();
    this.rollFixedExpenses();
    this.save();
  }

  getBankProfiles() {
    return Array.isArray(this.settings?.bankProfiles) ? this.settings.bankProfiles : [];
  }

  saveBankProfile(profileInput) {
    const normalized = normalizeBankProfile(profileInput);
    const current = this.getBankProfiles().filter(p => p.id !== normalized.id);
    this.settings.bankProfiles = [normalized, ...current];
    this.save();
    return normalized;
  }

  deleteBankProfile(id) {
    this.settings.bankProfiles = this.getBankProfiles().filter(p => p.id !== id);
    this.save();
  }

  serializeState(pretty = false) {
    return JSON.stringify({
      version: '1.5',
      customCurrencies: this.customCurrencies.map(c => ({ ...c, priceUsd: ratesEngine.getAssetPriceInUSD(c.symbol) ?? c.priceUsd ?? null })),
      exportedAt: new Date().toISOString(),
      accounts: this.accounts,
      transactions: this.transactions,
      fixedExpenses: this.fixedExpenses,
      categories: this.categories,
      institutionGroups: this.institutionGroups || [],
      payables: this.payables || [],
      notificationSettings: this.notificationSettings || structuredClone(DEFAULT_NOTIFICATION_SETTINGS),
      notifications: this.notifications || [],
      subscriptions: this.subscriptions || [],
      trash: liveTrash(this),
      goals: this.goals || [],
      properties: this.properties || [],
      activity: this.activity || [],
      people: this.people || [],
      receivables: this.receivables || [],
      settings: this.settings
    }, null, pretty ? 2 : undefined);
  }

  exportJSON() {
    return this.serializeState(true);
  }

  clearAllData(initialCurrency = null, { empty = false, preserveLocalPin = false } = {}) {
    const curr = initialCurrency || this.settings.baseCurrency || 'PYG';
    if (this._isEncryptedLocked) return;
    if (this.settings && !preserveLocalPin) {
      this._activePin = null;
      this._encryptedEnvelope = null;
      this.settings.authEnabled = false;
      this.settings.pinHash = null;
      this.settings.pinSalt = null;
    }
    this.transactions = [];
    this.fixedExpenses = [];
    this.institutionGroups = [];
    this.payables = [];
    this.notifications = [];
    this.notificationSettings = structuredClone(DEFAULT_NOTIFICATION_SETTINGS);
    this.subscriptions = [];
    this.trash = []; this.goals = [];
    this.properties = [];
    this.activity = [];
    this.people = [];
    this.receivables = [];
    if (empty) {
      this.accounts = [];
      this.categories = [];
    } else {
      this.accounts = [
        {
          id: 'acc-main',
          name: 'Carteira Principal',
          type: 'FIAT_BANK',
          default_currency: curr,
          balances: { [curr]: 0 },
          include_in_daily_balance: true
        }
      ];
    }
    this.save();
    try {
      localStorage.setItem('krono_clean_initialized', 'true');
    } catch (e) {
      console.warn(e);
    }
  }

  getPinLockoutStatus() {
    try {
      const raw = localStorage.getItem(PIN_LOCKOUT_KEY);
      if (!raw) return { locked: false, remainingSec: 0, fails: 0 };
      const parsed = JSON.parse(raw);
      const fails = Number(parsed.fails) || 0;
      const lockedUntil = Number(parsed.lockedUntil) || 0;
      const remainingMs = lockedUntil - Date.now();
      if (remainingMs > 0) {
        return { locked: true, remainingSec: Math.ceil(remainingMs / 1000), fails };
      }
      return { locked: false, remainingSec: 0, fails };
    } catch {
      return { locked: false, remainingSec: 0, fails: 0 };
    }
  }

  recordPinFailure() {
    const current = this.getPinLockoutStatus();
    const fails = current.fails + 1;
    let lockMs = 0;
    if (fails === 5) lockMs = 30_000;
    else if (fails === 6) lockMs = 120_000;
    else if (fails >= 7) lockMs = 300_000;
    const lockedUntil = lockMs > 0 ? Date.now() + lockMs : 0;
    try {
      localStorage.setItem(PIN_LOCKOUT_KEY, JSON.stringify({ fails, lockedUntil }));
    } catch (e) {
      console.warn('Falha ao gravar lockout do PIN:', e);
    }
    return this.getPinLockoutStatus();
  }

  clearPinLockout() {
    try {
      localStorage.removeItem?.(PIN_LOCKOUT_KEY);
    } catch (e) {
      console.warn('Falha ao limpar lockout do PIN:', e);
    }
  }

  _queueEncryptedSave(json) {
    const pin = this._activePin;
    const salt = this.settings.pinSalt || generateSaltB64();
    this.settings.pinSalt = salt;
    const payload = JSON.stringify({ ...JSON.parse(json), localRecoveryCopies: this.getLocalBackups() });
    this._saveChain = this._saveChain
      .catch(() => {})
      .then(async () => {
        if (!pin || this._isEncryptedLocked) return;
        const envelope = await encryptVaultPayload(payload, pin, salt);
        const envelopeJson = JSON.stringify(envelope);
        localStorage.setItem('krono_state_v2', envelopeJson);
        if (isIdbAvailable()) {
          await idbPutState(envelopeJson);
          await idbReplaceBackups([]);
        }
        for (const key of ['krono_local_backups', 'krono_accounts', 'krono_transactions', 'krono_fixed_expenses', 'krono_categories', 'krono_settings']) {
          localStorage.removeItem?.(key);
        }
        return true;
      })
      .catch(err => {
        console.error('Erro ao salvar cofre criptografado:', err);
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('krono-storage-error'));
        return false;
      });
    return this._saveChain;
  }

  _hydrateUnlockedState(data) {
    const defaultSettings = {
      baseCurrency: 'PYG',
      language: getLanguage(),
      includeCryptoHold: false,
      privacyMode: false,
      authEnabled: false,
      pinHash: null,
      pinSalt: null
    };
    this.accounts = data.accounts || [];
    this.transactions = data.transactions || [];
    this.fixedExpenses = data.fixedExpenses || [];
    this.categories = data.categories || [];
    this.institutionGroups = data.institutionGroups || [];
    this.payables = data.payables || [];
    this.notificationSettings = { ...structuredClone(DEFAULT_NOTIFICATION_SETTINGS), ...(data.notificationSettings || {}) };
    this.notifications = data.notifications || [];
    this.subscriptions = data.subscriptions || [];
    this.trash = liveTrash(data); this.goals = data.goals || [];
    this.properties = data.properties || [];
    this.activity = data.activity || [];
    this.people = data.people || [];
    this.receivables = data.receivables || [];
    this.settings = { ...defaultSettings, ...(data.settings || {}) };
    this.customCurrencies = data.customCurrencies || structuredClone(DEFAULT_CUSTOM_CURRENCIES);
    this.reconcileCreditCards();
    this.rollFixedExpenses();
    this.initCardCycles();
    if (this.settings?.language) {
      setI18nLanguage(this.settings.language);
    }
    for (const c of this.customCurrencies) {
      if (!ratesEngine.rates[c.symbol] && c.priceUsd > 0) {
        ratesEngine.rates[c.symbol] = 1 / c.priceUsd;
        ratesEngine.cryptoAssets.add(c.symbol);
      }
    }
    this._lastSavedSnapshot = this.serializeState(false);
  }

  async hashPin(pin) {
    if (globalThis.crypto?.subtle?.digest) {
      const encoder = new TextEncoder();
      const data = encoder.encode(String(pin));
      const hashBuffer = await globalThis.crypto.subtle.digest('SHA-256', data);
      const hashArray = Array.from(new Uint8Array(hashBuffer));
      return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
    }
    return sha256HexFallback(pin);
  }

  async setPin(pin) {
    if (this._isEncryptedLocked) throw new Error('Desbloqueie o cofre para alterar o PIN.');
    if (!pin) {
      await this._saveChain;
      const backups = this.getLocalBackups();
      this._activePin = null;
      this._isEncryptedLocked = false;
      this._encryptedEnvelope = null;
      this.settings.pinHash = null;
      this.settings.pinSalt = null;
      this.settings.authEnabled = false;
      this.clearPinLockout();
      this.save();
      if (isIdbAvailable()) await idbReplaceBackups(backups);
      if (backups.length) localStorage.setItem('krono_local_backups', JSON.stringify(backups.slice(0, isIdbAvailable() ? 2 : 10)));
      return;
    }
    const salt = generateSaltB64();
    this.settings.pinSalt = salt;
    this.settings.pinHash = globalThis.crypto?.subtle
      ? await hashPinSalted(pin, salt)
      : await this.hashPin(pin);
    this.settings.authEnabled = true;
    this._activePin = String(pin);
    this._isEncryptedLocked = false;
    this._encryptedEnvelope = null;
    this.clearPinLockout();

    if (globalThis.crypto?.subtle) {
      this._idbBackupsCache = this.getLocalBackups();
      const json = this.serializeState(false);
      this._lastSavedSnapshot = json;
      if (!await this._queueEncryptedSave(json)) throw new Error('Não foi possível gravar o cofre local completo.');
      this.notify();
    } else {
      this.save();
    }
  }

  async verifyPin(pin) {
    if (this.getPinLockoutStatus().locked) return false;

    if (this._isEncryptedLocked && this._encryptedEnvelope) {
      try {
        const plaintext = await decryptVaultPayload(this._encryptedEnvelope, pin);
        const data = JSON.parse(plaintext);
        if (!validateBackup(data)) throw new Error('Estado decifrado inválido');
        this._activePin = String(pin);
        this._isEncryptedLocked = false;
        this._encryptedEnvelope = null;
        this.clearPinLockout();
        this._hydrateUnlockedState(data);
        this._idbBackupsCache = Array.isArray(data.localRecoveryCopies) ? data.localRecoveryCopies : this.getLocalBackups();
        if (!Array.isArray(data.localRecoveryCopies)) await this._queueEncryptedSave(this.serializeState(false));
        this.notify();
        return true;
      } catch {
        this.recordPinFailure();
        return false;
      }
    }

    if (!this.settings.authEnabled || !this.settings.pinHash) return true;

    let valid = false;
    if (String(this.settings.pinHash).startsWith('pbkdf2$') && this.settings.pinSalt && globalThis.crypto?.subtle) {
      const derived = await hashPinSalted(pin, this.settings.pinSalt);
      valid = derived === this.settings.pinHash;
    } else {
      const legacyHash = await this.hashPin(pin);
      valid = legacyHash === this.settings.pinHash;
    }

    if (!valid) {
      this.recordPinFailure();
      return false;
    }

    this.clearPinLockout();
    this._activePin = String(pin);
    // Transparent migration from legacy/unencrypted PIN to PBKDF2 + AES-GCM
    if (globalThis.crypto?.subtle && !String(this.settings.pinHash).startsWith('pbkdf2$')) {
      this._idbBackupsCache = this.getLocalBackups();
      const salt = generateSaltB64();
      this.settings.pinSalt = salt;
      this.settings.pinHash = await hashPinSalted(pin, salt);
      const json = this.serializeState(false);
      this._lastSavedSnapshot = json;
      await this._queueEncryptedSave(json);
    }
    return true;
  }

  isAuthRequired() {
    return Boolean(this._isEncryptedLocked || (this.settings.authEnabled && this.settings.pinHash));
  }

  async initIndexedDB() {
    if (!isIdbAvailable()) return;
    try {
      const migrated = localStorage.getItem('krono_idb_migrated') === '1';
      const lsState = localStorage.getItem('krono_state_v2');
      if (!migrated) {
        if (lsState) {
          await idbPutState(lsState);
        }
        try {
          const lsBackups = JSON.parse(localStorage.getItem('krono_local_backups') || '[]');
          if (Array.isArray(lsBackups) && lsBackups.length) {
            await idbReplaceBackups(lsBackups);
          }
        } catch (err) {
          console.warn('Migração de backups para IndexedDB ignorada:', err);
        }
        localStorage.setItem('krono_idb_migrated', '1');
      } else if (!lsState || this._restoreIdbOnInit) {
        const idbState = await idbGetState();
        if (idbState) {
          localStorage.setItem('krono_state_v2', idbState);
          this.loadState();
          this.notify();
        }
      }
      const backups = await idbGetBackups();
      if (!this._activePin && Array.isArray(backups) && backups.length) {
        this._idbBackupsCache = backups;
      }
    } catch (err) {
      console.warn('IndexedDB indisponível, mantendo localStorage:', err);
    }
  }

  importJSON(jsonString, { preserveLocalPin = Boolean(this._activePin) } = {}) {
    if (this._isEncryptedLocked) return false;
    const prevRates = { ...ratesEngine.rates };
    const prevCustom = { ...ratesEngine.customCryptoPrices };
    const prevAssets = new Set(ratesEngine.cryptoAssets);
    try {
      const data = JSON.parse(jsonString);
      if (validateBackup(data)) {
        this.accounts = data.accounts;
        this.transactions = data.transactions;
        this.fixedExpenses = data.fixedExpenses ? data.fixedExpenses : [];
        this.categories = data.categories ? data.categories : structuredClone(DEFAULT_CATEGORIES);
        this.institutionGroups = Array.isArray(data.institutionGroups) ? data.institutionGroups : [];
        this.payables = Array.isArray(data.payables) ? data.payables : [];
        this.notificationSettings = { ...structuredClone(DEFAULT_NOTIFICATION_SETTINGS), ...(data.notificationSettings || {}) };
        this.notifications = Array.isArray(data.notifications) ? data.notifications : [];
        this.subscriptions = Array.isArray(data.subscriptions) ? data.subscriptions : [];
        this.trash = liveTrash(data); this.goals = Array.isArray(data.goals) ? data.goals : [];
        this.properties = Array.isArray(data.properties) ? data.properties : [];
        this.activity = Array.isArray(data.activity) ? data.activity : [];
        this.people = Array.isArray(data.people) ? data.people : [];
        this.receivables = Array.isArray(data.receivables) ? data.receivables : [];
        this.customCurrencies = [];
        ratesEngine.customCryptoPrices = {};
        const defaultImportedSettings = {
          baseCurrency: 'PYG',
          language: getLanguage(),
          includeCryptoHold: false,
          privacyMode: false,
          authEnabled: false,
          pinHash: null,
          bankProfiles: []
        };
        const localPin = preserveLocalPin ? {
          authEnabled: this.settings.authEnabled,
          pinHash: this.settings.pinHash,
          pinSalt: this.settings.pinSalt
        } : {};
        this.settings = { ...defaultImportedSettings, ...(data.settings || {}), ...localPin };
        setI18nLanguage(this.settings.language);
        if (data.customCurrencies) {
          this.customCurrencies = data.customCurrencies;
          for (const c of this.customCurrencies) {
            ratesEngine.cryptoAssets.add(c.symbol);
            ratesEngine.rates[c.symbol] = 1 / c.priceUsd;
            ratesEngine.customCryptoPrices[c.symbol] = c.priceUsd;
          }
        }
        this.reconcileCreditCards();
        this.initCardCycles();
        this.rollFixedExpenses();
        this.save();
        if (data.customCurrencies) {
          ratesEngine.saveRates();
          try { localStorage.setItem('krono_custom_cryptos', JSON.stringify(this.customCurrencies)); } catch {}
        }
        return true;
      }
      console.warn('KRONO importJSON: backup rejeitado por validateBackup');
    } catch (e) {
      ratesEngine.rates = prevRates;
      ratesEngine.customCryptoPrices = prevCustom;
      ratesEngine.cryptoAssets = prevAssets;
      console.error('Import error:', e);
    }
    return false;
  }
}

Object.assign(Store.prototype, enhancedMethods, billingMethods, payableMethods, notificationMethods, subscriptionMethods, peopleMethods, receivableMethods);
export const store = new Store();
