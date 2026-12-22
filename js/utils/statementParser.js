import { parseFlexibleNumber } from './formatters.js';
import { ratesEngine } from '../rates.js';
import { BUILTIN_BANK_PROFILES, detectBankProfile, getAllBankProfiles } from './bankProfiles.js';

const FEE_PATTERNS = [
  /\bmanuten[çc][ãa]o\b/i,
  /\bmantenimiento\b/i,
  /\bmantenim\.?/i,
  /\banuidade\b/i,
  /\banualidad\b/i,
  /\btarifa\b/i,
  /\biof\b/i,
  /\bjuros\b/i,
  /\bmora\b/i,
  /\bseguro\b/i,
  /\bseg\.?\s*de\s*canc/i,
  /\bcanc\.?\s*deuda/i,
  /\binter[eé]s\s+cuota/i,
  /\biva\s+ley\s+6380/i,
  /\bcompras?\s+exterior/i,
  /\bcomiss[ãa]o\b/i,
  /\bcomisi[oó]n\b/i,
  /\bcosto\s+(?:tarjeta|mensual|cuenta)\b/i,
  /\btaxa\b/i,
  /\bcargo\s+fijo\b/i,
  /\bfee\b/i
];

const INCOME_RE = /\b(recebi|recebeu|recibiste|recibido|dep[oó]sito|deposit[oó]|pix recebido|transfer[êe]ncia recebida|sal[aá]rio|reembolso|estorno|cashback|abono|credito|cr[eé]dito)\b/i;

export function isBankFeeDescription(text) {
  const value = String(text || '');
  return FEE_PATTERNS.some(re => re.test(value));
}

export function guessCategoryId(text, txType = 'EXPENSE', categories = []) {
  if (txType === 'INCOME') return 'cat-salary';
  const lower = String(text || '').toLowerCase();
  if (isBankFeeDescription(lower)) {
    const subs = categories.find(c => c.id === 'cat-subs') || categories.find(c => /tarifa|taxa|assinatura/i.test(c.name));
    return subs ? subs.id : 'cat-subs';
  }
  if (/(almo[çc]o|jantar|comida|restaurante|mercado|supermercado|ifood|lanche|padaria|caf[eé]|starbucks|burger|pizza)/.test(lower)) return 'cat-food';
  if (/(uber|bolt|99|gasolina|combust[ií]vel|estacionamento|ped[aá]gio|posto|diesel|oficina|manuten[çc][ãa]o)/.test(lower)) return 'cat-transport';
  if (/(aluguel|condom[ií]nio|luz|ande|essap|[aá]gua|internet|moradia|copaco)/.test(lower)) return 'cat-housing';
  if (/(farm[aá]cia|rem[eé]dio|m[eé]dico|hospital|sa[uú]de|cl[ií]nica)/.test(lower)) return 'cat-health';
  if (/(netflix|spotify|vpn|assinatura|chatgpt|claude|openai|youtube|apple|google one)/.test(lower)) return 'cat-subs';
  if (/(cinema|show|bar|viagem|lazer|hotel|passagem)/.test(lower)) return 'cat-leisure';
  if (/(cripto|usdt|btc|eth|binance|bybit|defi)/.test(lower)) return 'cat-crypto';
  return 'cat-food';
}

function detectCurrencyFromText(text, fallback = 'PYG') {
  const raw = String(text || '');
  if (/\b(?:pyg|guaran[ií]s?)\b|\bgs\.?(?=\s*\d)/i.test(raw) || /\bgs\b/i.test(raw)) return 'PYG';
  if (/r\$\s*\d|\bbrl\b|\d+(?:[.,]\d+)?\s*(?:reais|real)\b/i.test(raw)) return 'BRL';
  if (/\busdt\b|\btether\b/i.test(raw)) return 'USDT';
  if (/u\$s|us\$|\busd\b|\bd[oó]lares?\b|\bdollars?\b/i.test(raw)) return 'USD';
  if (/€|\b(?:eur|euros?)\b/i.test(raw)) return 'EUR';
  if (/\bbtc\b|\bbitcoin\b/i.test(raw)) return 'BTC';
  if (/(?:^|\s)\$\s*\d/.test(raw)) return 'USD';
  return fallback;
}

function extractAmountFromText(text, currency) {
  const raw = String(text || '');
  const milMatch = raw.match(/\b(\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)\s*(mil|k)\b/i);
  if (milMatch) {
    const base = parseFlexibleNumber(milMatch[1], currency);
    if (Number.isFinite(base) && base > 0) return base * 1000;
  }

  const currNumMatch = raw.match(/(?:gs\.?|r\$|us\$|u\$s|usd|brl|pyg|eur|€|\$)\s*([0-9][0-9.,]*)/i);
  if (currNumMatch) {
    const parsed = parseFlexibleNumber(currNumMatch[1], currency);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }

  const allNums = raw.match(/\b\d{1,3}(?:[.,]\d{3})+(?:[.,]\d+)?\b|\b\d+(?:[.,]\d+)?\b/g) || [];
  for (const token of allNums) {
    // Skip 4-digit years or card last-4 fragments when preceded by "final"
    const idx = raw.indexOf(token);
    const prefix = raw.slice(Math.max(0, idx - 12), idx).toLowerCase();
    if (/(final|termina|ending|xxxx|\*{2,})/.test(prefix)) continue;
    const parsed = parseFlexibleNumber(token, currency);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
}

function cleanMerchantNote(title, text) {
  const combined = [title, text].filter(Boolean).join(' — ').replace(/\s+/g, ' ').trim();
  const emMatch = combined.match(/\b(?:em|en|at|no estabelecimento|comercio)\s+([^•|\n.]{2,60})/i);
  if (emMatch) {
    const merchant = emMatch[1]
      .replace(/\s+(?:com|con|via|usando|no cart[ãa]o|con tarjeta).*$/i, '')
      .trim();
    if (merchant.length >= 2) return merchant;
  }
  return combined.slice(0, 110) || 'Lançamento automático';
}

function resolveNotificationAccount({ combined, currency, accountId, accounts = [], isGpay = false }) {
  const active = accounts.filter(a => !a.archived);
  if (accountId != null && String(accountId).trim() !== '') {
    const explicit = active.find(a => a.id === accountId);
    if (!explicit) {
      throw new Error(`Conta ativa não encontrada: ${accountId}`);
    }
    return explicit;
  }
  const lower = combined.toLowerCase();
  for (const acc of active) {
    const words = acc.name.toLowerCase().split(/[\s()/-]+/).filter(w => w.length >= 3);
    if (words.some(w => lower.includes(w))) {
      return acc;
    }
  }
  if (isGpay) {
    const matchingCard = active.find(a => a.type === 'CREDIT_CARD' && a.default_currency === currency);
    if (matchingCard) return matchingCard;
  }
  return active.find(a => a.default_currency === currency && a.type !== 'CREDIT_CARD')
    || active.find(a => a.default_currency === currency)
    || (isGpay ? active.find(a => a.type === 'CREDIT_CARD') : null)
    || active.find(a => a.type === 'FIAT_BANK' || a.type === 'CASH')
    || active[0]
    || null;
}

export function parseNotificationPayload({
  app = '',
  title = '',
  text = '',
  date = null,
  account_id = null,
  default_currency = 'PYG',
  accounts = [],
  categories = [],
  source = 'macrodroid',
  external_id = null
} = {}) {
  const combined = [app, title, text].filter(Boolean).join(' ').trim();
  if (!combined) {
    throw new Error('Notificação vazia: informe título ou texto.');
  }

  const isGpay = /\b(wallet|gpay|google pay|carteira do google)\b/i.test(combined);
  const txType = INCOME_RE.test(combined) && !/\bcompra\b|\bpagaste\b|\bpagou\b/i.test(combined) ? 'INCOME' : 'EXPENSE';
  const currency = detectCurrencyFromText(combined, default_currency);
  const amount = extractAmountFromText(`${title} ${text}`, currency);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Não foi possível identificar um valor positivo na notificação.');
  }

  const account = resolveNotificationAccount({ combined, currency, accountId: account_id, accounts, isGpay });
  const finalCurrency = account?.type === 'CREDIT_CARD' ? account.default_currency : currency;
  const note = cleanMerchantNote(title, text);
  const isFee = isBankFeeDescription(combined);
  const categoryId = guessCategoryId(combined, txType, categories);

  const tags = [];
  if (isGpay) tags.push('#gpay');
  if (source === 'gmail') tags.push('#gmail');
  else if (source === 'macrodroid') tags.push('#auto');
  if (isFee) tags.push('#tarifa');

  const parsedDate = date && Number.isFinite(Date.parse(date)) ? new Date(date).toISOString() : new Date().toISOString();

  return {
    tx_type: txType,
    amount,
    currency: finalCurrency,
    account_id: account?.id || null,
    account_name: account?.name || null,
    category_id: categoryId,
    note,
    tags,
    tx_date: parsedDate,
    isFee,
    source,
    external_id: external_id || null
  };
}

const SPANISH_MONTHS = {
  ene: 1, jan: 1,
  feb: 2, fev: 2,
  mar: 3,
  abr: 4, apr: 4,
  may: 5, mai: 5,
  jun: 6,
  jul: 7,
  ago: 8, aug: 8,
  sep: 9, set: 9,
  oct: 10, out: 10,
  nov: 11,
  dic: 12, dez: 12, dec: 12
};

function isValidYMD(year, month, day) {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const probe = new Date(year, month - 1, day, 12, 0, 0);
  return Number.isFinite(probe.getTime())
    && probe.getFullYear() === year
    && probe.getMonth() === month - 1
    && probe.getDate() === day;
}

function parseFlexibleDate(raw, { defaultYear = null } = {}) {
  const str = String(raw || '').trim();
  if (!str) return null;

  // YYYYMMDD or YYYYMMDDHHMMSS (OFX)
  const ofxMatch = str.match(/^(\d{4})(\d{2})(\d{2})(?:(\d{2})(\d{2})(\d{2}))?(?:\[|$)/);
  if (ofxMatch) {
    const y = Number(ofxMatch[1]);
    const m = Number(ofxMatch[2]);
    const d = Number(ofxMatch[3]);
    const hh = ofxMatch[4] || '12';
    const mm = ofxMatch[5] || '00';
    const ss = ofxMatch[6] || '00';
    if (isValidYMD(y, m, d)) {
      const iso = `${ofxMatch[1]}-${ofxMatch[2]}-${ofxMatch[3]}T${hh}:${mm}:${ss}`;
      const dt = new Date(iso);
      if (Number.isFinite(dt.getTime())) return dt.toISOString();
    }
  }

  // ISO YYYY-MM-DD
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch && isValidYMD(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]))) {
    const normalized = str.length === 10 ? `${str}T12:00:00` : str;
    const dt = new Date(normalized);
    if (Number.isFinite(dt.getTime())) return dt.toISOString();
  }

  // DD MMM [YYYY] or DD/MMM/YYYY (e.g. 05 DIC 2026, 05-ENE-26, 05 DEZ)
  const textMonthMatch = str.match(/^(\d{1,2})[\s/.-]+([a-záéíóú]{3,4})(?:[\s/.-]+(\d{2,4}))?/i);
  if (textMonthMatch) {
    const d = Number(textMonthMatch[1]);
    const monthKey = textMonthMatch[2].slice(0, 3).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const m = SPANISH_MONTHS[monthKey];
    let y = textMonthMatch[3] ? Number(textMonthMatch[3]) : (defaultYear || new Date().getFullYear());
    if (y < 100) y += 2000;
    if (m && isValidYMD(y, m, d)) {
      return new Date(y, m - 1, d, 12, 0, 0).toISOString();
    }
  }

  // DD/MM/YYYY, DD.MM.YYYY, DD-MM-YYYY
  const brMatch = str.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})(?:\s+(\d{1,2}):(\d{2}))?/);
  if (brMatch) {
    const d = Number(brMatch[1]);
    const m = Number(brMatch[2]);
    let y = Number(brMatch[3]);
    if (y < 100) y += 2000;
    const hh = Number(brMatch[4] || 12);
    const mm = Number(brMatch[5] || 0);
    if (isValidYMD(y, m, d)) {
      const dt = new Date(y, m - 1, d, hh, mm, 0);
      if (Number.isFinite(dt.getTime())) return dt.toISOString();
    }
  }

  // DD/MM or DD-MM without year
  const shortBrMatch = str.match(/^(\d{1,2})[./-](\d{1,2})$/);
  if (shortBrMatch) {
    const d = Number(shortBrMatch[1]);
    const m = Number(shortBrMatch[2]);
    const y = defaultYear || new Date().getFullYear();
    if (isValidYMD(y, m, d)) {
      return new Date(y, m - 1, d, 12, 0, 0).toISOString();
    }
  }

  if (/^\d+$/.test(str)) return null;
  const fallback = Date.parse(str);
  return Number.isFinite(fallback) ? new Date(fallback).toISOString() : null;
}

export function parseOFX(rawText, { defaultCurrency = 'PYG' } = {}) {
  const text = String(rawText || '');
  const curMatch = text.match(/<CURDEF>\s*([A-Z0-9]{2,10})/i);
  const currency = curMatch ? curMatch[1].toUpperCase() : defaultCurrency;

  const blocks = text.match(/<STMTTRN>[\s\S]*?(?=<\/STMTTRN>|<STMTTRN>|<\/BANKTRANLIST>|$)/gi) || [];
  const items = [];

  const getTag = (block, tag) => {
    const re = new RegExp(`<${tag}>([^<\\r\\n]+)`, 'i');
    const m = block.match(re);
    return m ? m[1].trim() : '';
  };

  for (const block of blocks) {
    const rawAmt = getTag(block, 'TRNAMT');
    const amt = parseFlexibleNumber(rawAmt, currency);
    if (!Number.isFinite(amt) || amt === 0) continue;

    const dtPosted = getTag(block, 'DTPOSTED');
    const txDate = parseFlexibleDate(dtPosted) || new Date().toISOString();
    const fitid = getTag(block, 'FITID') || null;
    const name = getTag(block, 'NAME');
    const memo = getTag(block, 'MEMO');
    const note = [name, memo && memo !== name ? memo : ''].filter(Boolean).join(' — ') || 'Extrato OFX';

    items.push({
      tx_type: amt < 0 ? 'EXPENSE' : 'INCOME',
      amount: Math.abs(amt),
      currency,
      note,
      tx_date: txDate,
      external_id: fitid,
      isFee: isBankFeeDescription(note),
      source: 'statement'
    });
  }

  return items;
}

function splitDelimitedLine(line, delimiter) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseCSV(rawText, { defaultCurrency = 'PYG' } = {}) {
  const cleaned = String(rawText || '').replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];

  const headerLine = lines[0];
  const semiCount = (headerLine.match(/;/g) || []).length;
  const commaCount = (headerLine.match(/,/g) || []).length;
  const tabCount = (headerLine.match(/\t/g) || []).length;
  const delimiter = tabCount > semiCount && tabCount > commaCount ? '\t' : semiCount >= commaCount ? ';' : ',';

  const headers = splitDelimitedLine(headerLine, delimiter).map(h => h.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''));

  const findCol = patterns => headers.findIndex(h => patterns.some(p => p.test(h)));
  const dateCol = findCol([/^(data|date|fecha|dt)/]);
  const noteCol = findCol([/(descri|memo|title|titulo|historic|concepto|estabelecimento|detalle|nome|name)/]);
  const amountCol = findCol([/^(valor|amount|monto|importe)/]);
  const debitCol = findCol([/(debito|saida|cargo|debit|withdraw)/]);
  const creditCol = findCol([/(credito|entrada|abono|credit|deposit)/]);
  const currencyCol = findCol([/^(moeda|currency|moneda|divisa)/]);
  const idCol = findCol([/^(id|fitid|referencia|reference|comprobante)/]);

  if (dateCol === -1 || noteCol === -1 || (amountCol === -1 && debitCol === -1 && creditCol === -1)) {
    throw new Error('Cabeçalho CSV não reconhecido. Inclua colunas de Data, Descrição e Valor (ou Débito/Crédito).');
  }

  const items = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitDelimitedLine(lines[i], delimiter);
    const txDate = parseFlexibleDate(cols[dateCol]);
    if (!txDate) continue;

    const note = (cols[noteCol] || '').replace(/\s+/g, ' ').trim();
    if (!note) continue;

    const rowCurr = (currencyCol >= 0 && /^[A-Z0-9]{2,10}$/i.test(cols[currencyCol] || ''))
      ? cols[currencyCol].toUpperCase()
      : defaultCurrency;

    let signedAmount = NaN;
    if (amountCol >= 0 && cols[amountCol]) {
      const rawAmt = String(cols[amountCol]).trim();
      const isParenNeg = /^\(.*\)$/.test(rawAmt);
      const val = parseFlexibleNumber(rawAmt.replace(/[^\d.,+-]/g, ''), rowCurr);
      if (Number.isFinite(val) && val !== 0) {
        signedAmount = isParenNeg ? -Math.abs(val) : val;
      }
    } else {
      const deb = debitCol >= 0 && cols[debitCol] ? parseFlexibleNumber(cols[debitCol].replace(/[^\d.,+-]/g, ''), rowCurr) : 0;
      const cred = creditCol >= 0 && cols[creditCol] ? parseFlexibleNumber(cols[creditCol].replace(/[^\d.,+-]/g, ''), rowCurr) : 0;
      if (Number.isFinite(deb) && Math.abs(deb) > 0) signedAmount = -Math.abs(deb);
      else if (Number.isFinite(cred) && Math.abs(cred) > 0) signedAmount = Math.abs(cred);
    }

    if (!Number.isFinite(signedAmount) || signedAmount === 0) continue;

    items.push({
      tx_type: signedAmount < 0 ? 'EXPENSE' : 'INCOME',
      amount: Math.abs(signedAmount),
      currency: rowCurr,
      note,
      tx_date: txDate,
      external_id: idCol >= 0 && cols[idCol] ? cols[idCol] : null,
      isFee: isBankFeeDescription(note),
      source: 'statement'
    });
  }

  return items;
}

function stripNorm(text) {
  return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

const UNIVERSAL_IGNORE_RE = /\b(saldo anterior|saldo inicial|saldo final|saldo disponible|saldo actual|saldo contable|saldo promedio|total a pagar|total de movimientos|numero de movimientos|pago minimo|pago contado|limite de credito|linea de credito|linea de sobregiro|cuenta combinada|resumen del mes|pagina \d+|hoja \d+|fecha\s+descripci[oó]n)\b/i;
const CARD_PAYMENT_SKIP_RE = /\b(su pago|pago tarjeta|pago recibido|pago en efectivo|pagamento da fatura|pagamento efetuado|gracias por su pago)\b/i;
const BANK_REF_CODE_RE = /^(?:\d+|[A-Z]{4,}[A-Z0-9]{8,})$/i;

function inferStatementYear(text) {
  const matches = String(text || '').slice(0, 2500).match(/\b(20\d{2})\b/g);
  return matches?.length ? Number(matches[0]) : new Date().getFullYear();
}

function detectPdfColumnBounds(structuredLines) {
  if (!Array.isArray(structuredLines)) return null;
  for (let idx = 0; idx < Math.min(structuredLines.length, 80); idx++) {
    const line = structuredLines[idx];
    const cells = line?.cells || [];
    let descCol = null;
    let debitCol = null;
    let creditCol = null;
    let balanceCol = null;
    for (const c of cells) {
      const t = stripNorm(c.text);
      if (/(descri|concepto|detalle|transacc)/.test(t) && !descCol) descCol = c;
      if (/(debito|egreso|cargo|salida|gasto|debe)/.test(t)) debitCol = c;
      if (/(credito|ingreso|abono|entrada|haber)/.test(t)) creditCol = c;
      if (/(saldo|balance)/.test(t)) balanceCol = c;
    }
    if ((debitCol && creditCol) || (descCol && (debitCol || creditCol || balanceCol))) {
      const moneyCols = [
        debitCol ? { kind: 'DEBIT', col: debitCol } : null,
        creditCol ? { kind: 'CREDIT', col: creditCol } : null,
        balanceCol ? { kind: 'BALANCE', col: balanceCol } : null
      ].filter(Boolean).sort((a, b) => a.col.x - b.col.x);

      return {
        headerIndex: idx,
        descX: descCol ? descCol.x : null,
        debitX: debitCol ? debitCol.x : null,
        creditX: creditCol ? creditCol.x : null,
        balanceX: balanceCol ? balanceCol.x : null,
        firstMoneyX: moneyCols[0] ? moneyCols[0].col.x - 16 : null,
        moneyCols
      };
    }
  }
  return null;
}

function extractLeadingDate(lineText, defaultYear) {
  const trimmed = String(lineText || '').trim();
  const patterns = [
    /^(\d{4}-\d{2}-\d{2})/,
    /^(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})/,
    /^(\d{1,2}[\s/.-]+[a-zA-Záéíóú]{3,4}(?:[\s/.-]+\d{2,4})?)/i,
    /^(\d{1,2}[./-]\d{1,2})(?=\s|\t)/
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m) {
      const iso = parseFlexibleDate(m[1], { defaultYear });
      if (iso) {
        let rest = trimmed.slice(m[0].length).trim();
        let secondIso = null;
        for (const r2 of patterns) {
          const m2 = rest.match(r2);
          if (m2) {
            const cand = parseFlexibleDate(m2[1], { defaultYear });
            if (cand) {
              secondIso = cand;
              rest = rest.slice(m2[0].length).trim();
              break;
            }
          }
        }
        return { iso, secondIso, rest };
      }
    }
  }
  return null;
}

function parseStatementMoneyToken(token, currency) {
  const cleaned = String(token || '').replace(/\s+/g, '').replace(/(?:gs\.?|r\$|us\$|u\$s|\$|db|cr)/gi, '');
  return parseFlexibleNumber(cleaned, currency);
}

function extractMonetaryTokens(lineText, currency) {
  const regex = /(?:[+-]\s*)?(?:\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d{1,2})?)(?:\s*(?:DB|CR))?/gi;
  const matches = [];
  let m;
  while ((m = regex.exec(lineText)) !== null) {
    const raw = m[0].trim();
    const digitsOnly = raw.replace(/\D/g, '');
    if (!digitsOnly) continue;
    const hasSep = /[.,]/.test(raw);
    const trailing = lineText.slice(m.index + m[0].length).trim();
    const prefix = lineText.slice(Math.max(0, m.index - 10), m.index).toLowerCase();
    // Skip reference/invoice IDs or card digits mixed mid-description unless separated by tab or trailing columns
    if (!hasSep && digitsOnly.length >= 6 && trailing.length > 0 && !/^\s*(?:db|cr)?\s*$/i.test(trailing)) continue;
    if (/(cuota|nro|ref|comprob|doc|final|xxxx|\*{2,})/.test(prefix) && !hasSep) continue;
    const val = parseStatementMoneyToken(raw, currency);
    if (!Number.isFinite(val)) continue;
    matches.push({
      raw,
      value: Math.abs(val),
      signed: val,
      hasNegative: /^-\s*/.test(raw) || /\bDB$/i.test(raw),
      hasPositive: /^\+\s*/.test(raw) || /\bCR$/i.test(raw),
      isZero: val === 0,
      index: m.index,
      end: m.index + m[0].length
    });
  }
  return matches;
}

function classifyPdfCellColumn(cell, bounds) {
  if (!cell || !bounds?.moneyCols?.length) return null;
  const cellCenter = cell.x + (cell.width || 0) / 2;
  let best = null;
  let bestDist = Infinity;
  for (const entry of bounds.moneyCols) {
    const colCenter = entry.col.x + (entry.col.width || 36) / 2;
    const dist = Math.abs(cellCenter - colCenter);
    if (dist < bestDist) {
      bestDist = dist;
      best = entry.kind;
    }
  }
  return bestDist <= 70 ? best : null;
}

function parseCellAmount(cellText, currency) {
  const raw = String(cellText || '').trim();
  if (!raw || !/\d/.test(raw)) return null;
  const val = parseStatementMoneyToken(raw, currency);
  if (!Number.isFinite(val)) return null;
  return {
    raw,
    value: Math.abs(val),
    signed: val,
    hasNegative: /^-\s*/.test(raw) || /\bDB$/i.test(raw),
    hasPositive: /^\+\s*/.test(raw) || /\bCR$/i.test(raw),
    isZero: val === 0
  };
}

export function parseStructuredStatement(rawText, {
  profile = null,
  structuredLines = null,
  defaultCurrency = 'PYG',
  fileName = '',
  customProfiles = []
} = {}) {
  const text = String(rawText || '').trim();
  if (!text) return [];

  const resolvedProfile = profile || detectBankProfile(text, { fileName, customProfiles }).profile;
  const currency = resolvedProfile?.defaultCurrency || defaultCurrency || 'PYG';
  const defaultYear = inferStatementYear(text);
  const colBounds = detectPdfColumnBounds(structuredLines);
  const lines = Array.isArray(structuredLines) && structuredLines.length
    ? structuredLines
    : text.split(/\r?\n/).map(t => ({ text: t.trim(), cells: null })).filter(r => r.text);

  const ignoreCustom = (resolvedProfile?.ignoreLines || []).map(stripNorm).filter(Boolean);
  const expCustom = (resolvedProfile?.expenseKeywords || []).map(stripNorm).filter(Boolean);
  const incCustom = (resolvedProfile?.incomeKeywords || []).map(stripNorm).filter(Boolean);
  const isCard = resolvedProfile?.statementKind === 'CREDIT_CARD';
  const startIndex = colBounds?.headerIndex >= 0 ? colBounds.headerIndex + 1 : 0;

  let prevBalance = null;
  const items = [];

  for (let rowIdx = startIndex; rowIdx < lines.length; rowIdx++) {
    const row = lines[rowIdx];
    const line = String(row.text || '').trim();
    if (!line) continue;
    const normLine = stripNorm(line);

    if (/^\s*(saldo\s+anterior|saldo\s+inicial)\b/i.test(normLine)) {
      const toks = extractMonetaryTokens(line, currency);
      if (toks.length) prevBalance = toks[toks.length - 1].value;
      continue;
    }

    if (/^\s*db\s*:\s*\d+/i.test(normLine)) continue;
    if (UNIVERSAL_IGNORE_RE.test(normLine)) continue;
    if (ignoreCustom.some(ig => normLine.includes(ig))) continue;
    if (isCard && CARD_PAYMENT_SKIP_RE.test(normLine)) continue;

    let txDateIso = null;
    let note = '';
    let amountToken = null;
    let balanceToken = null;
    let colHint = null;
    let currencySourceText = line;

    // Structured multi-column PDF path (uses exact X/Y cell positions)
    if (colBounds && row.cells?.length) {
      const descMinX = colBounds.descX !== null ? colBounds.descX - 15 : 80;
      const dateCells = row.cells.filter(c => c.x < descMinX);
      const parsedDates = dateCells
        .map(c => parseFlexibleDate(c.text, { defaultYear }))
        .filter(Boolean);
      if (!parsedDates.length) continue;
      txDateIso = parsedDates[parsedDates.length - 1] || parsedDates[0];

      const moneyStartX = colBounds.firstMoneyX ?? 260;
      const moneyCells = row.cells.filter(c => c.x >= moneyStartX);
      let debTok = null;
      let credTok = null;
      let balTok = null;

      for (const mc of moneyCells) {
        const colKind = classifyPdfCellColumn(mc, colBounds);
        const parsedAmt = parseCellAmount(mc.text, currency);
        if (!parsedAmt) continue;
        if (colKind === 'DEBIT' && (!debTok || parsedAmt.value > 0)) debTok = parsedAmt;
        else if (colKind === 'CREDIT' && (!credTok || parsedAmt.value > 0)) credTok = parsedAmt;
        else if (colKind === 'BALANCE') balTok = parsedAmt;
      }

      balanceToken = balTok;
      if (debTok && !debTok.isZero && (!credTok || credTok.isZero)) {
        amountToken = debTok;
        colHint = 'EXPENSE';
      } else if (credTok && !credTok.isZero && (!debTok || debTok.isZero)) {
        amountToken = credTok;
        colHint = 'INCOME';
      } else if (debTok && !debTok.isZero) {
        amountToken = debTok;
        colHint = 'EXPENSE';
      } else if (credTok && !credTok.isZero) {
        amountToken = credTok;
        colHint = 'INCOME';
      }

      const descCells = row.cells
        .filter(c => c.x >= descMinX && c.x < moneyStartX)
        .map(c => c.text.trim())
        .filter(t => t && !BANK_REF_CODE_RE.test(t));
      note = descCells.join(' — ').replace(/\s+/g, ' ').trim();
      if (!note) continue;
      currencySourceText = descCells.join(' ');
    } else {
      const lead = extractLeadingDate(line, defaultYear);
      if (!lead || !/[a-zA-ZÀ-ÿ]/.test(lead.rest)) continue;
      txDateIso = lead.secondIso || lead.iso;
      currencySourceText = lead.rest;

      const tokens = extractMonetaryTokens(lead.rest, currency);
      if (!tokens.length) continue;

      const mode = resolvedProfile?.amountMode || 'AUTO';
      const nonZero = tokens.filter(t => !t.isZero);
      if (!nonZero.length) continue;

      if (!isCard && tokens.length >= 3 && (tokens[tokens.length - 3].value > 0 || tokens[tokens.length - 2].value > 0) && (tokens[tokens.length - 3].isZero || tokens[tokens.length - 2].isZero)) {
        const debTok = tokens[tokens.length - 3];
        const credTok = tokens[tokens.length - 2];
        balanceToken = tokens[tokens.length - 1];
        if (!debTok.isZero && credTok.isZero) {
          amountToken = debTok;
          colHint = 'EXPENSE';
        } else if (!credTok.isZero && debTok.isZero) {
          amountToken = credTok;
          colHint = 'INCOME';
        }
      } else if (mode === 'LAST_BEFORE_BALANCE' || (mode === 'AUTO' && !isCard && tokens.length >= 2)) {
        balanceToken = tokens[tokens.length - 1];
        const beforeBal = tokens.slice(0, -1).filter(t => !t.isZero);
        amountToken = beforeBal[beforeBal.length - 1] || nonZero[nonZero.length - 1];
      } else {
        amountToken = nonZero[nonZero.length - 1];
      }

      const firstAmtIdx = tokens[0].index;
      note = lead.rest
        .slice(0, firstAmtIdx)
        .replace(/[\t|]+/g, ' ')
        .replace(/\s+(?:\d{5,}|[A-Z]{4,}[A-Z0-9]{8,})\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!note) continue;
    }

    if (!amountToken || amountToken.value <= 0) continue;

    const normNote = stripNorm(note);
    if (UNIVERSAL_IGNORE_RE.test(normNote) || ignoreCustom.some(ig => normNote.includes(ig))) continue;
    if (isCard && CARD_PAYMENT_SKIP_RE.test(normNote)) continue;

    let txType = colHint;
    if (!txType && (amountToken.hasNegative || amountToken.hasPositive)) {
      if (isCard) {
        txType = amountToken.hasNegative ? 'INCOME' : 'EXPENSE';
      } else {
        txType = amountToken.hasNegative ? 'EXPENSE' : 'INCOME';
      }
    }

    if (!txType && prevBalance !== null && balanceToken) {
      const tol = currency === 'PYG' ? 5 : 0.05;
      if (Math.abs((prevBalance - amountToken.value) - balanceToken.value) <= tol) {
        txType = 'EXPENSE';
      } else if (Math.abs((prevBalance + amountToken.value) - balanceToken.value) <= tol) {
        txType = 'INCOME';
      }
    }

    if (!txType) {
      const hasIncKw = incCustom.some(k => normNote.includes(k)) || INCOME_RE.test(normNote);
      const hasExpKw = expCustom.some(k => normNote.includes(k)) || isBankFeeDescription(normNote);
      if (hasIncKw && !hasExpKw) txType = 'INCOME';
      else txType = 'EXPENSE';
    }

    if (balanceToken) {
      prevBalance = balanceToken.hasNegative ? -balanceToken.value : balanceToken.value;
    }

    const rowCurrency = detectCurrencyFromText(currencySourceText, currency);
    const bankSlug = resolvedProfile?.id && resolvedProfile.id !== 'generic-auto'
      ? '#' + resolvedProfile.id.split('-').slice(0, 2).join('-')
      : null;

    items.push({
      tx_type: txType,
      amount: amountToken.value,
      currency: rowCurrency,
      note,
      tx_date: txDateIso,
      external_id: null,
      isFee: isBankFeeDescription(note),
      source: 'statement',
      tags: bankSlug ? ['#extrato', bankSlug] : ['#extrato']
    });
  }

  return items;
}

export function isBancardCardStatement(rawText, profile = null) {
  if (profile?.parserFormat === 'STANDARD') return false;
  const text = String(rawText || '');
  const hasHeader = /\bfec\.?\s*operaci[oó]n\b/i.test(text)
    && /\bfec\.?\s*proceso\b|\bn[°º]?\s*cup[oó]n\b|\bresumen\s+estado\s+financiero\b/i.test(text);
  const hasTwoDateRows = /^[ \t]*\d{2}\/\d{2}\/\d{2,4}[ \t]+\d{2}\/\d{2}\/\d{2,4}[ \t]+\d{2,14}[ \t]+/m.test(text);
  return hasHeader || hasTwoDateRows;
}

export function parseBancardCardStatement(rawText, { profile = null, defaultCurrency = 'PYG' } = {}) {
  const currency = profile?.defaultCurrency || defaultCurrency || 'PYG';
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const rowRe = /^(\d{2}\/\d{2}\/\d{2,4})[\s\t]+(\d{2}\/\d{2}\/\d{2,4})[\s\t]+(\d{2,14})(?:[\s\t]+(.*))?$/;
  const foreignContRe = /^(?:LOC\.?\s*:|LIQ\.?\s*MARCA)/i;
  const trailingAmtRe = /(?:^|[\s\t])(-?(?:\d{1,3}(?:\.\d{3})+|\d{1,7})(?:,\d{1,2})?)\s*$/;
  const bankSlug = profile?.id && profile.id !== 'generic-auto'
    ? '#' + profile.id.split('-').slice(0, 2).join('-')
    : null;

  let section = 'HEADER';
  const items = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^PAGOS\b/i.test(line)) { section = 'PAGOS'; continue; }
    if (/^COMPRAS?\s+(?:EN\s+PARAGUAY|LOCAL)\b/i.test(line)) { section = 'COMPRAS'; continue; }
    if (/^COMPRAS?\s+EN\s+EL\s+EXTERIOR\b/i.test(line)) { section = 'EXTERIOR'; continue; }
    if (/^CARGOS\b/i.test(line)) { section = 'CARGOS'; continue; }

    const match = rowRe.exec(line);
    if (!match) continue;

    const [, opDateRaw, procDateRaw, coupon, restRaw = ''] = match;
    let detailRaw = restRaw.trim();
    let amtMatch = null;

    const nextLine = lines[i + 1] || '';
    if (foreignContRe.test(nextLine)) {
      i++;
      amtMatch = trailingAmtRe.exec(nextLine);
    } else {
      amtMatch = trailingAmtRe.exec(detailRaw);
      if (amtMatch) {
        detailRaw = detailRaw.slice(0, amtMatch.index).trim();
      }
    }

    if (!amtMatch) continue;
    const signedAmount = parseStatementMoneyToken(amtMatch[1], currency);
    if (!Number.isFinite(signedAmount) || signedAmount === 0) continue;

    // Strip FIN. (NO/SI) and I.V.A. (10%/5%) columns from DETALLE
    let detail = detailRaw
      .replace(/[\s\t]+(?:NO|SI)(?:[\s\t]+\d{1,2}%)?\s*$/i, '')
      .replace(/[\s\t]+\d{1,2}%\s*$/i, '')
      .replace(/[\s\t]+(?:NO|SI)\s*$/i, '')
      .trim();

    let installment = null;
    const instMatch = detail.match(/[\s\t]+(\d{2}\/\d{2})\s*$/);
    if (instMatch) {
      installment = instMatch[1];
      detail = detail.slice(0, instMatch.index).replace(/\s+/g, ' ').trim();
    } else {
      detail = detail.replace(/\s+/g, ' ').trim();
    }

    if (section === 'PAGOS' || CARD_PAYMENT_SKIP_RE.test(stripNorm(detail))) {
      continue;
    }

    const opIso = parseFlexibleDate(opDateRaw) || new Date().toISOString();
    const procIso = parseFlexibleDate(procDateRaw) || opIso;
    const diffDays = (Date.parse(procIso) - Date.parse(opIso)) / 86400000;
    const txDate = installment || diffDays > 35 ? procIso : opIso;

    const txType = signedAmount < 0 ? 'INCOME' : 'EXPENSE';
    const note = installment ? `${detail} (${installment})` : (detail || `Cupom ${coupon}`);
    const isFee = section === 'CARGOS' || isBankFeeDescription(note);
    const amount = Math.abs(signedAmount);

    const tags = ['#extrato'];
    if (bankSlug) tags.push(bankSlug);
    if (isFee) tags.push('#tarifa');
    if (txType === 'INCOME') tags.push('#reintegro');

    items.push({
      tx_type: txType,
      amount,
      currency,
      note,
      tx_date: txDate,
      external_id: `bancard:${coupon}:${opDateRaw}:${installment || procDateRaw}:${Math.round(amount)}`,
      isFee,
      source: 'statement',
      tags
    });
  }

  return items;
}

export function parseStatementWithProfile(content, {
  format = 'auto',
  defaultCurrency = 'PYG',
  profile = null,
  profileId = 'auto',
  customProfiles = [],
  accounts = [],
  structuredLines = null,
  fileName = ''
} = {}) {
  const raw = String(content || '').trim();
  if (!raw) throw new Error('Conteúdo de extrato vazio.');

  const allProfiles = getAllBankProfiles(customProfiles);
  let detection = detectBankProfile(raw, { fileName, customProfiles, accounts });

  let selectedProfile = profile;
  if (!selectedProfile && profileId && profileId !== 'auto') {
    selectedProfile = allProfiles.find(p => p.id === profileId) || detection.profile;
    detection = {
      ...detection,
      profile: selectedProfile,
      suggestedAccountId: selectedProfile.defaultAccountId || detection.suggestedAccountId
    };
  }
  const activeProfile = selectedProfile || detection.profile || BUILTIN_BANK_PROFILES[BUILTIN_BANK_PROFILES.length - 1];
  const fallbackCurr = activeProfile?.defaultCurrency || defaultCurrency;

  let fmt = format;
  if (fmt === 'auto') {
    if (/<OFX>|<STMTTRN>/i.test(raw)) fmt = 'ofx';
    else if (structuredLines?.length || isBancardCardStatement(raw, activeProfile)) fmt = 'pdf_text';
    else {
      const firstLine = raw.split(/\r?\n/).find(l => l.trim()) || '';
      const hasDelim = (firstLine.match(/;/g) || []).length >= 2 || (firstLine.match(/,/g) || []).length >= 2;
      const looksCsvHeader = /(data|date|fecha|valor|amount|monto|descri|concepto)/i.test(firstLine);
      fmt = hasDelim && looksCsvHeader ? 'csv' : 'pdf_text';
    }
  }

  let items = [];
  if (fmt === 'ofx') {
    items = parseOFX(raw, { defaultCurrency: fallbackCurr });
  } else if (fmt === 'csv') {
    items = parseCSV(raw, { defaultCurrency: fallbackCurr });
  } else if (isBancardCardStatement(raw, activeProfile)) {
    items = parseBancardCardStatement(raw, {
      profile: activeProfile,
      defaultCurrency: fallbackCurr
    });
    if (!items.length) {
      items = parseStructuredStatement(raw, {
        profile: activeProfile,
        structuredLines,
        defaultCurrency: fallbackCurr,
        fileName,
        customProfiles
      });
    }
  } else {
    items = parseStructuredStatement(raw, {
      profile: activeProfile,
      structuredLines,
      defaultCurrency: fallbackCurr,
      fileName,
      customProfiles
    });
  }

  items = items.map(enrichParaguayStatementItem);

  return {
    items,
    format: fmt,
    detectedProfile: activeProfile,
    confidence: detection.confidence,
    suggestedAccountId: detection.suggestedAccountId
  };
}

export function enrichParaguayStatementItem(item) {
  if (!item || typeof item !== 'object') return item;
  const note = String(item.note || '');
  const upper = note.toUpperCase();
  const next = { ...item };

  const instMatch = note.match(/\b(\d{2})\/(\d{2})\b/);
  if (instMatch) {
    const num = parseInt(instMatch[1], 10);
    const count = parseInt(instMatch[2], 10);
    if (num >= 1 && count >= 2 && count <= 36 && num <= count && next.installment_count == null) {
      next.installment_number = num;
      next.installment_count = count;
    }
  }

  if (/\bIVA\s+LEY\s*6380\b|COMPRAS\s+EXTERIOR|MANTENIM\.?\s*MENSUAL|SEG\.?\s*DE\s*CANC|INTERES\s+CUOTA/.test(upper)) {
    next.isFee = true;
    next.feeType = /IVA\s+LEY\s*6380/.test(upper)
      ? 'IVA_LEY_6380'
      : /MANTENIM/.test(upper)
        ? 'MAINTENANCE'
        : /SEG\.?\s*DE\s*CANC/.test(upper)
          ? 'INSURANCE'
          : 'BANK_FEE';
  }
  return next;
}

export function parseStatementText(content, { format = 'auto', defaultCurrency = 'PYG', ...rest } = {}) {
  return parseStatementWithProfile(content, { format, defaultCurrency, ...rest }).items;
}

function amountsMatch(a, b, currency) {
  const tol = currency === 'PYG' ? 1 : 0.01;
  return Math.abs(Number(a) - Number(b)) <= tol;
}

export function findDuplicateTransaction(existingTransactions = [], candidate, { windowHours = 48, excludeIds = null } = {}) {
  if (candidate.external_id) {
    const exact = existingTransactions.find(t => !excludeIds?.has(t.id) && t.external_id && t.external_id === candidate.external_id);
    if (exact) return exact;
  }

  const candTs = Date.parse(candidate.tx_date);
  const windowMs = windowHours * 3600 * 1000;

  for (const tx of existingTransactions) {
    if (excludeIds?.has(tx.id)) continue;
    if (tx.tx_type !== candidate.tx_type) continue;

    const txAsset = tx.tx_type === 'INCOME' ? tx.asset_to : tx.asset_from;
    const txAmount = tx.tx_type === 'INCOME' ? tx.amount_to : tx.amount_from;
    if (txAsset !== candidate.currency) continue;
    if (!amountsMatch(txAmount, candidate.amount, candidate.currency)) continue;

    const txTs = Date.parse(tx.tx_date);
    if (Number.isFinite(candTs) && Number.isFinite(txTs) && Math.abs(txTs - candTs) > windowMs) {
      continue;
    }

    const txAccId = tx.tx_type === 'INCOME' ? tx.account_to_id : tx.account_from_id;
    if (candidate.account_id && txAccId && candidate.account_id !== txAccId) {
      // Allow matching across accounts only if same note tokens exist (e.g. GPay mapped to card vs bank statement)
      const aWords = String(tx.note || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(w => w.length >= 4);
      const bLower = String(candidate.note || '').toLowerCase();
      if (!aWords.some(w => bLower.includes(w))) continue;
    }

    return tx;
  }

  return null;
}

export function reconcileBatch(store, items, {
  accountId,
  defaultCurrency,
  source = 'statement',
  windowHours = 72,
  dryRun = true
} = {}) {
  const hasExplicitAccount = accountId !== undefined && accountId !== null && String(accountId).trim() !== '';
  const targetAccount = hasExplicitAccount
    ? store.accounts.find(a => a.id === accountId && !a.archived)
    : store.accounts.find(a => !a.archived);
  if (!targetAccount) {
    throw new Error(
      hasExplicitAccount
        ? `Conta ativa não encontrada: ${accountId}`
        : 'Nenhuma conta ativa encontrada para importar o extrato.'
    );
  }

  const fallbackCurrency = defaultCurrency || targetAccount.default_currency || store.settings?.baseCurrency || 'PYG';
  const matchedExistingIds = new Set();
  const toImport = [];
  const duplicates = [];

  for (let i = 0; i < items.length; i++) {
    const raw = items[i];
    const txType = raw.tx_type === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const rawCurrency = (raw.currency || fallbackCurrency).toUpperCase();
    let amount = Number(raw.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    let currency = rawCurrency;
    if (targetAccount.type === 'CREDIT_CARD' && rawCurrency !== targetAccount.default_currency) {
      const converted = ratesEngine.convert(amount, rawCurrency, targetAccount.default_currency);
      if (!Number.isFinite(converted) || converted <= 0) {
        throw new Error(`Moeda ${rawCurrency} incompatível com cartão ${targetAccount.name} (${targetAccount.default_currency}).`);
      }
      amount = targetAccount.default_currency === 'PYG' ? Math.round(converted) : Number(converted.toFixed(2));
      currency = targetAccount.default_currency;
    }

    const note = String(raw.note || 'Extrato').trim();
    const isFee = raw.isFee ?? isBankFeeDescription(note);
    const parsedDateIso = raw.tx_date ? (parseFlexibleDate(raw.tx_date) || (Number.isFinite(Date.parse(raw.tx_date)) ? new Date(raw.tx_date).toISOString() : null)) : new Date().toISOString();
    if (!parsedDateIso) continue;
    const tags = Array.isArray(raw.tags) ? [...raw.tags] : [];
    if (isFee && !tags.includes('#tarifa')) tags.push('#tarifa');
    if (source === 'statement' && !tags.includes('#extrato')) tags.push('#extrato');

    const candidate = {
      index: i,
      tx_type: txType,
      account_id: targetAccount.id,
      currency,
      amount,
      note,
      asset_id: raw.asset_id || null,
      category_id: raw.category_id || guessCategoryId(note, txType, store.categories),
      tags,
      tx_date: parsedDateIso,
      isFee,
      source: raw.source || source,
      external_id: raw.external_id || null
    };

    const dup = findDuplicateTransaction(store.transactions, candidate, {
      windowHours,
      excludeIds: matchedExistingIds
    });

    if (dup) {
      matchedExistingIds.add(dup.id);
      duplicates.push({
        candidate,
        duplicateOf: {
          id: dup.id,
          note: dup.note,
          amount: dup.tx_type === 'INCOME' ? dup.amount_to : dup.amount_from,
          currency: dup.tx_type === 'INCOME' ? dup.asset_to : dup.asset_from,
          tx_date: dup.tx_date,
          source: dup.source || 'manual'
        }
      });
    } else {
      toImport.push(candidate);
    }
  }

  const created = [];
  if (!dryRun && toImport.length > 0) {
    const snapshotJson = store.exportJSON();
    try {
      for (const item of toImport) {
        const tx = store.addTransaction({
          tx_type: item.tx_type,
          account_from_id: item.tx_type === 'INCOME' ? null : targetAccount.id,
          account_to_id: item.tx_type === 'INCOME' ? targetAccount.id : null,
          asset_from: item.currency,
          amount_from: item.amount,
          asset_to: item.currency,
          amount_to: item.amount,
          asset_id: item.asset_id,
          category_id: item.category_id,
          tags: item.tags,
          note: item.note,
          tx_date: item.tx_date,
          source: item.source,
          external_id: item.external_id
        });
        created.push(tx);
      }
    } catch (err) {
      try { store.importJSON(snapshotJson); } catch {}
      throw err;
    }
  }

  return {
    dryRun,
    account: { id: targetAccount.id, name: targetAccount.name, currency: targetAccount.default_currency },
    totalParsed: items.length,
    newCount: toImport.length,
    duplicateCount: duplicates.length,
    feeCount: toImport.filter(x => x.isFee).length,
    toImport,
    duplicates,
    created
  };
}
