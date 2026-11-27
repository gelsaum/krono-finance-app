/* ==========================================================================
   NATURAL LANGUAGE PARSER & VOICE AI ENGINE (NLP.JS)
   Section 3 of Architecture: Real-time intent and entity extraction
   ========================================================================== */

import { store } from './store.js';
import { parseFlexibleNumber } from './utils/formatters.js';

export class NLPParser {
  /**
   * Parse a natural language command into structured transaction data
   * Example: "Almoço 45 mil guaranis banco Atlas"
   * Example: "Gasolina 50 dólares no Itaú #viagem"
   * Example: "Comprei 200 USDT com 202 USD na Binance"
   * @param {string} text
   * @returns {Object} Structured transaction draft
   */
  static parse(text) {
    if (!text || typeof text !== 'string') return null;

    const lower = text.toLowerCase().trim();
    const result = {
      tx_type: 'EXPENSE',
      amount_from: null,
      asset_from: null,
      account_from_id: null,
      account_to_id: null,
      category_id: null,
      tags: [],
      note: text
    };

    // 1. Detect Action / Type
    if (/\b(comprei|swap|troquei|converter)\b/.test(lower)) {
      result.tx_type = 'SWAP';
    } else if (/\b(recebi|sal[aá]rio|dep[oó]sito|pix recebido|ganhei)\b/.test(lower)) {
      result.tx_type = 'INCOME';
    } else {
      result.tx_type = 'EXPENSE';
    }

    // 2. Extract Currency / Asset using word boundaries to avoid substring false positives
    if (/\b(guaranis?|pyg|gs\.?)\b/.test(lower)) {
      result.asset_from = 'PYG';
    } else if (/\b(d[oó]lares?|usd|dollars?)\b/.test(lower)) {
      result.asset_from = 'USD';
    } else if (/\b(euros?|eur)\b/.test(lower)) {
      result.asset_from = 'EUR';
    } else if (/\b(usdt|tether)\b/.test(lower)) {
      result.asset_from = 'USDT';
    } else if (/\b(btc|bitcoin|sats)\b/.test(lower)) {
      result.asset_from = 'BTC';
    } else if (/\b(eth|ethereum)\b/.test(lower)) {
      result.asset_from = 'ETH';
    } else if (/\b(sol|solana)\b/.test(lower)) {
      result.asset_from = 'SOL';
    } else if (/\b(reais|real|brl)\b|r\$/.test(lower)) {
      result.asset_from = 'BRL';
    }

    // 3. Match Active Account / Bank (before parsing amount so currency context helps disambiguate)
    for (const acc of store.accounts) {
      if (acc.archived) continue;
      const accNameLower = acc.name.toLowerCase();
      const keywords = accNameLower.split(/\s+/).concat(accNameLower);
      for (const kw of keywords) {
        if (kw.length >= 3 && lower.includes(kw)) {
          result.account_from_id = acc.id;
          if (!result.asset_from) {
            result.asset_from = acc.default_currency;
          }
          break;
        }
      }
      if (result.account_from_id) break;
    }

    // 4. Extract Amount (handles "45 mil", "45.000", "1.500,50", "45k", "0.005")
    let amount = null;
    const milMatch = lower.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(mil|k)\b/i);
    if (milMatch) {
      const baseNum = parseFlexibleNumber(milMatch[1], result.asset_from || 'PYG');
      amount = Number.isFinite(baseNum) ? baseNum * 1000 : null;
    } else {
      const numMatches = lower.match(/\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?\b|\b\d+(?:[.,]\d+)?\b/g);
      if (numMatches && numMatches.length > 0) {
        const parsed = parseFlexibleNumber(numMatches[0], result.asset_from || store.settings?.baseCurrency || 'PYG');
        amount = Number.isFinite(parsed) ? parsed : null;
      }
    }
    result.amount_from = amount;

    // 5. Match Category
    if (result.tx_type === 'INCOME') {
      result.category_id = 'cat-salary';
    } else {
      if (lower.includes('almoço') || lower.includes('jantar') || lower.includes('comida') || lower.includes('restaurante') || lower.includes('mercado') || lower.includes('ifood') || lower.includes('lanche')) {
        result.category_id = 'cat-food';
      } else if (lower.includes('uber') || lower.includes('gasolina') || lower.includes('combustivel') || lower.includes('estacionamento') || lower.includes('pedagio') || lower.includes('transporte')) {
        result.category_id = 'cat-transport';
      } else if (lower.includes('aluguel') || lower.includes('condominio') || lower.includes('luz') || lower.includes('agua') || lower.includes('internet') || lower.includes('moradia')) {
        result.category_id = 'cat-housing';
      } else if (lower.includes('cinema') || lower.includes('show') || lower.includes('bar') || lower.includes('cafe') || lower.includes('café') || lower.includes('viagem') || lower.includes('lazer')) {
        result.category_id = 'cat-leisure';
      } else if (lower.includes('farmacia') || lower.includes('remedio') || lower.includes('medico') || lower.includes('hospital') || lower.includes('saude')) {
        result.category_id = 'cat-health';
      } else if (lower.includes('netflix') || lower.includes('spotify') || lower.includes('vpn') || lower.includes('assinatura') || lower.includes('chatgpt')) {
        result.category_id = 'cat-subs';
      } else if (lower.includes('cripto') || lower.includes('usdt') || lower.includes('btc') || lower.includes('defi')) {
        result.category_id = 'cat-crypto';
      }
    }

    // 6. Extract Tags (#tag)
    const tagsMatches = text.match(/#[\wÀ-ÿ]+/g);
    if (tagsMatches) {
      result.tags = tagsMatches;
    }

    return result;
  }
}
