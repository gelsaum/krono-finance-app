function stripAccents(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function normalizeList(value) {
  if (Array.isArray(value)) {
    return value.map(x => String(x || '').trim()).filter(Boolean);
  }
  return String(value || '')
    .split(/[,;\n]/)
    .map(x => x.trim())
    .filter(Boolean);
}

export const BUILTIN_BANK_PROFILES = [
  {
    id: 'banco-atlas-account',
    name: 'Banco Atlas — Conta (PY)',
    matchKeywords: ['banco atlas', 'bancoatlas', 'atlas s.a', 'atlas'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'BANK_ACCOUNT',
    amountMode: 'AUTO',
    expenseKeywords: ['compra', 'debito', 'pago', 'extraccion', 'retiro', 'mantenimiento', 'comision', 'tarifa', 'iva', 'seguro', 'transferencia enviada', 'sipap enviado', 'qr pago'],
    incomeKeywords: ['credito', 'deposito', 'transferencia recibida', 'sipap recibido', 'acreditacion', 'abono', 'sueldo', 'reembolso', 'devolucion', 'recibido'],
    ignoreLines: ['saldo anterior', 'saldo actual', 'saldo disponible', 'saldo final', 'resumen de cuenta', 'pagina', 'hoja'],
    builtin: true
  },
  {
    id: 'banco-atlas-card',
    name: 'Banco Atlas — Cartão (PY)',
    matchKeywords: ['banco atlas', 'bancoatlas', 'atlas', 'visa clasica sol', '4043 84', 'compras en paraguay'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'CREDIT_CARD',
    parserFormat: 'BANCARD_CARD',
    amountMode: 'LAST_NUMBER',
    expenseKeywords: ['compra', 'consumo', 'cuota', 'cargo', 'mantenimiento', 'mantenim', 'seguro', 'seg.de canc', 'iva', 'interes', 'comision'],
    incomeKeywords: ['reint', 'reintegro', 'devolucion', 'reembolso', 'extorno', 'cashback', 'nota de credito'],
    ignoreLines: ['su pago', 'pago recibido', 'pago minimo', 'total a pagar', 'limite de credito', 'saldo anterior', 'fecha de vencimiento', 'cierre'],
    builtin: true
  },
  {
    id: 'banco-gnb-account',
    name: 'Banco GNB — Conta (PY)',
    matchKeywords: ['banco gnb', 'gnb paraguay', 'bancognb.com.py', 'movimientos de cuenta', 'cuenta corriente payroll', 'gnb s.a', 'gnb'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'BANK_ACCOUNT',
    amountMode: 'AUTO',
    expenseKeywords: ['debito', 'compra', 'pago', 'retiro', 'extraccion', 'mantenimiento', 'comision', 'cargo', 'iva', 'seguro', 'sipap enviado', 'spi enviado', 'spi enviada', 'qr spi enviado'],
    incomeKeywords: ['credito', 'deposito', 'dep.efectivo', 'abono', 'transferencia recibida', 'sipap recibido', 'acreditacion', 'sueldo', 'reembolso'],
    ignoreLines: ['saldo anterior', 'saldo final', 'saldo disponible', 'saldo contable', 'movimientos del periodo', 'numero de movimientos', 'total de movimientos', 'saldo promedio', 'pagina'],
    builtin: true
  },
  {
    id: 'banco-gnb-card',
    name: 'Banco GNB — Cartão (PY)',
    matchKeywords: ['banco gnb', 'gnb paraguay', 'gnb', 'puntos rewards', '5177 89', 'mastercard clasica'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'CREDIT_CARD',
    parserFormat: 'BANCARD_CARD',
    amountMode: 'LAST_NUMBER',
    expenseKeywords: ['compra', 'consumo', 'cuota', 'cargo', 'mantenimiento', 'mantenim', 'anualidad', 'seguro', 'seg.de canc', 'iva', 'comision'],
    incomeKeywords: ['reint', 'reintegro', 'reembolso', 'devolucion', 'extorno', 'nota de credito'],
    ignoreLines: ['su pago', 'pago tarjeta', 'pago minimo', 'deuda total', 'pago contado', 'linea de credito', 'saldo anterior'],
    builtin: true
  },
  {
    id: 'itau-py',
    name: 'Itaú Paraguay (PYG)',
    matchKeywords: ['itau paraguay', 'itau.com.py', 'banco itau paraguay', 'itau py'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'BANK_ACCOUNT',
    amountMode: 'AUTO',
    expenseKeywords: ['compra', 'pago', 'debito', 'transferencia enviada', 'mantenimiento', 'comision', 'seguro'],
    incomeKeywords: ['credito', 'deposito', 'transferencia recibida', 'abono', 'sueldo'],
    ignoreLines: ['saldo anterior', 'saldo disponible', 'saldo actual', 'pagina'],
    builtin: true
  },
  {
    id: 'ueno-py',
    name: 'Ueno Bank (PYG)',
    matchKeywords: ['ueno bank', 'ueno s.a', 'ueno'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'BANK_ACCOUNT',
    amountMode: 'AUTO',
    expenseKeywords: ['compra', 'pago', 'qr', 'transferencia enviada', 'debito', 'mantenimiento', 'comision'],
    incomeKeywords: ['transferencia recibida', 'reintegro', 'cashback', 'deposito', 'credito'],
    ignoreLines: ['saldo anterior', 'saldo disponible', 'pagina'],
    builtin: true
  },
  {
    id: 'nubank-br',
    name: 'Nubank — Fatura/Conta (BRL)',
    matchKeywords: ['nu pagamentos', 'nubank', 'nu financeira'],
    defaultAccountId: '',
    defaultCurrency: 'BRL',
    statementKind: 'CREDIT_CARD',
    amountMode: 'LAST_NUMBER',
    expenseKeywords: ['compra', 'parcela', 'iof', 'juros', 'tarifa', 'anuidade', 'assinatura'],
    incomeKeywords: ['estorno', 'reembolso', 'credito na fatura', 'transferencia recebida', 'pix recebido'],
    ignoreLines: ['pagamento recebido', 'pagamento da fatura', 'fatura fechada', 'total da fatura', 'saldo anterior'],
    builtin: true
  },
  {
    id: 'itau-br',
    name: 'Itaú Brasil (BRL)',
    matchKeywords: ['itau unibanco', 'itaucard', 'banco itau s.a'],
    defaultAccountId: '',
    defaultCurrency: 'BRL',
    statementKind: 'BANK_ACCOUNT',
    amountMode: 'AUTO',
    expenseKeywords: ['compra', 'pix enviado', 'ted', 'tarifa', 'manutencao', 'anuidade', 'iof', 'debito'],
    incomeKeywords: ['pix recebido', 'credito', 'deposito', 'salario', 'rendimento', 'estorno'],
    ignoreLines: ['saldo anterior', 'saldo disponivel', 'saldo final', 'limite'],
    builtin: true
  },
  {
    id: 'bancard-py-card',
    name: 'Bancard Paraguay — Cartão (PYG)',
    matchKeywords: ['resumen estado financiero', 'fec. operacion', 'n° cupon', 'fec. proceso'],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'CREDIT_CARD',
    parserFormat: 'BANCARD_CARD',
    amountMode: 'LAST_NUMBER',
    expenseKeywords: ['compra', 'consumo', 'cuota', 'cargo', 'mantenim', 'seg.de canc', 'iva', 'interes'],
    incomeKeywords: ['reint', 'reintegro', 'devolucion', 'reembolso', 'extorno'],
    ignoreLines: ['su pago', 'pago minimo', 'deuda total', 'linea de credito', 'saldo financiado'],
    builtin: true
  },
  {
    id: 'generic-auto',
    name: 'Genérico (Auto PDF/Texto)',
    matchKeywords: [],
    defaultAccountId: '',
    defaultCurrency: 'PYG',
    statementKind: 'BANK_ACCOUNT',
    amountMode: 'AUTO',
    expenseKeywords: ['compra', 'debito', 'pago', 'retiro', 'mantenimiento', 'manutencao', 'tarifa', 'comision', 'iof', 'anuidade', 'seguro'],
    incomeKeywords: ['credito', 'deposito', 'recibido', 'recebido', 'abono', 'sueldo', 'salario', 'estorno', 'reembolso'],
    ignoreLines: ['saldo anterior', 'saldo actual', 'saldo disponible', 'saldo final', 'pagina'],
    builtin: true
  }
];

function slugifyProfileId(name) {
  const base = stripAccents(name).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'banco';
  return `custom-${base}-${Date.now().toString(36).slice(-4)}`;
}

/**
 * Sanitizes and normalizes a user-defined or built-in bank statement profile.
 */
export function normalizeBankProfile(input = {}) {
  const name = String(input.name || '').trim();
  if (!name) {
    throw new Error('Informe o nome do perfil do banco.');
  }
  const statementKind = input.statementKind === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'BANK_ACCOUNT';
  const amountMode = ['AUTO', 'LAST_BEFORE_BALANCE', 'LAST_NUMBER'].includes(input.amountMode)
    ? input.amountMode
    : 'AUTO';
  const parserFormat = ['AUTO', 'BANCARD_CARD', 'STANDARD'].includes(input.parserFormat)
    ? input.parserFormat
    : 'AUTO';
  const defaultCurrency = String(input.defaultCurrency || 'PYG').trim().toUpperCase();
  if (!/^[A-Z0-9]{2,20}$/.test(defaultCurrency)) {
    throw new Error('Moeda padrão do perfil inválida.');
  }

  return {
    id: String(input.id || '').trim() || slugifyProfileId(name),
    name,
    matchKeywords: normalizeList(input.matchKeywords),
    defaultAccountId: String(input.defaultAccountId || '').trim(),
    defaultCurrency,
    statementKind,
    parserFormat,
    amountMode,
    expenseKeywords: normalizeList(input.expenseKeywords),
    incomeKeywords: normalizeList(input.incomeKeywords),
    ignoreLines: normalizeList(input.ignoreLines),
    custom: input.builtin === true ? false : true
  };
}

/**
 * Combines saved custom profiles with non-overridden built-in presets.
 */
export function getAllBankProfiles(customProfiles = []) {
  const normalizedCustom = [];
  const seen = new Set();
  for (const raw of Array.isArray(customProfiles) ? customProfiles : []) {
    try {
      const p = normalizeBankProfile({ ...raw, custom: true, builtin: false });
      if (!seen.has(p.id)) {
        seen.add(p.id);
        normalizedCustom.push(p);
      }
    } catch {
      // skip malformed custom entry
    }
  }
  const builtins = BUILTIN_BANK_PROFILES.filter(p => !seen.has(p.id));
  return [...normalizedCustom, ...builtins];
}

function guessAccountForProfile(profile, accounts = [], normalizedHeader = '') {
  const active = (accounts || []).filter(a => !a.archived);
  if (!active.length) return null;

  if (profile.defaultAccountId) {
    const direct = active.find(a => a.id === profile.defaultAccountId);
    if (direct) return direct.id;
  }

  const bankTokens = profile.matchKeywords
    .flatMap(kw => stripAccents(kw).split(/[\s./-]+/))
    .filter(w => w.length >= 3 && !['banco', 'bank', 's.a', 'tarjeta', 'paraguay', 'brasil'].includes(w));

  const wantCard = profile.statementKind === 'CREDIT_CARD';
  let best = null;
  let bestScore = 0;

  for (const acc of active) {
    const accNorm = stripAccents(acc.name);
    let score = 0;
    for (const token of bankTokens) {
      if (accNorm.includes(token)) score += 10;
    }
    if (score === 0) {
      const accWords = accNorm.split(/[\s()/-]+/).filter(w => w.length >= 3);
      for (const word of accWords) {
        if (normalizedHeader.includes(word)) score += 5;
      }
    }
    if (score > 0) {
      if (wantCard && acc.type === 'CREDIT_CARD') score += 6;
      if (!wantCard && acc.type !== 'CREDIT_CARD') score += 4;
      if (acc.default_currency === profile.defaultCurrency) score += 2;
    }
    if (score > bestScore) {
      bestScore = score;
      best = acc;
    }
  }

  return best ? best.id : null;
}

/**
 * Automatically detects the best bank profile and matching account from statement text or filename.
 */
export function detectBankProfile(rawText, { fileName = '', customProfiles = [], accounts = [] } = {}) {
  const all = getAllBankProfiles(customProfiles);
  const fullNorm = stripAccents(rawText);
  const headerNorm = fullNorm.slice(0, 2200);
  const fileNorm = stripAccents(fileName);

  const looksLikeCard = /\b(tarjeta\s+de\s+cr[eé]dito|estado\s+de\s+cuenta\s+tarjeta|pago\s+m[ií]nimo|l[ií]mite\s+de\s+cr[eé]dito|fatura\s+do\s+cart[aã]o|fechamento|vencimento\s+da\s+fatura|resumen\s+estado\s+financiero|fec\.?\s*operaci[oó]n|n[°º]?\s*cup[oó]n|deuda\s+total\s+del\s+periodo|visa\s+clasica|mastercard\s+clasica)\b/i.test(headerNorm)
    || /tarjeta|fatura|credit/.test(fileNorm);
  const looksLikeAccount = !looksLikeCard && (
    /\b(extracto\s+de\s+cuenta|caja\s+de\s+ahorro|cuenta\s+corriente|saldo\s+anterior|saldo\s+disponible|extrato\s+banc[aá]rio|sipap)\b/i.test(headerNorm)
    || /extracto|extrato|cuenta|ahorro/.test(fileNorm)
  );

  let bestProfile = all.find(p => p.id === 'generic-auto') || all[0];
  let bestScore = -1;
  let bestMatches = [];

  for (const profile of all) {
    if (profile.id === 'generic-auto') continue;
    let score = 0;
    const matched = [];

    for (const kw of profile.matchKeywords) {
      const normKw = stripAccents(kw);
      if (!normKw) continue;
      const inFile = fileNorm.includes(normKw);
      const inHeader = headerNorm.includes(normKw);
      const inBody = !inHeader && fullNorm.includes(normKw);
      if (inFile || inHeader || inBody) {
        matched.push(kw);
        score += inFile ? 12 : 0;
        score += inHeader ? 8 + Math.min(8, normKw.length) : (inBody ? 4 : 0);
      }
    }

    if (score === 0) continue;

    if (profile.id === 'bancard-py-card') {
      score = Math.min(score, 6);
    }
    if (looksLikeCard && profile.statementKind === 'CREDIT_CARD') score += 10;
    if (looksLikeAccount && profile.statementKind === 'BANK_ACCOUNT') score += 10;
    if (profile.custom) score += 3;

    if (score > bestScore) {
      bestScore = score;
      bestProfile = profile;
      bestMatches = matched;
    }
  }

  if (bestScore <= 0 && looksLikeCard && bestProfile?.id === 'generic-auto') {
    bestProfile = { ...bestProfile, statementKind: 'CREDIT_CARD', amountMode: 'LAST_NUMBER' };
  }

  const confidence = bestScore >= 18 ? 'high' : bestScore > 0 ? 'medium' : 'low';
  const suggestedAccountId = guessAccountForProfile(bestProfile, accounts, `${fileNorm} ${headerNorm}`);

  return {
    profile: bestProfile,
    confidence,
    matchedKeywords: bestMatches,
    suggestedAccountId
  };
}
