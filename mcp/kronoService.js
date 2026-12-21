import { monthKey } from '../js/utils/formatters.js';
import {
  findDuplicateTransaction,
  parseNotificationPayload,
  parseStatementText,
  reconcileBatch
} from '../js/utils/statementParser.js';

function normalizeAsset(asset) {
  return asset ? String(asset).toUpperCase().trim() : undefined;
}

function normalizeTags(tags) {
  if (!Array.isArray(tags)) return undefined;
  return tags
    .map(t => String(t).trim())
    .filter(Boolean)
    .map(t => (t.startsWith('#') ? t : `#${t}`));
}

function findAccount(store, id, label = 'Conta') {
  const acc = store.accounts.find(a => a.id === id);
  if (!acc) {
    throw new Error(`${label} não encontrada: ${id}`);
  }
  return acc;
}

export function getFinancialSummary(ctx, { currency, period } = {}) {
  const { store, ratesEngine } = ctx;
  const now = new Date();
  const baseCurr = normalizeAsset(currency) || store.settings.baseCurrency || 'PYG';
  const targetPeriod = period || monthKey(now);
  const occurrences = store.getFixedOccurrences(now);

  let saldoFiat = 0;
  let stablecoinsGiro = 0;
  let cardDebt = 0;
  let totalFiatAll = 0;
  let totalCryptoAll = 0;

  for (const acc of store.accounts) {
    if (acc.type === 'FIAT_BANK' || acc.type === 'CASH') {
      let accSum = 0;
      for (const [asset, bal] of Object.entries(acc.balances || {})) {
        accSum += ratesEngine.convert(bal, asset, baseCurr);
      }
      totalFiatAll += accSum;
      if (acc.include_in_daily_balance !== false) {
        saldoFiat += accSum;
      }
    } else if (acc.type === 'CRYPTO_WALLET') {
      for (const [asset, bal] of Object.entries(acc.balances || {})) {
        totalCryptoAll += ratesEngine.convert(bal, asset, baseCurr);
      }
      if (store.settings.includeCryptoHold && acc.balances?.USDT) {
        stablecoinsGiro += ratesEngine.convert(acc.balances.USDT, 'USDT', baseCurr);
      }
    } else if (acc.type === 'CREDIT_CARD') {
      cardDebt += ratesEngine.convert(acc.invoice_amount || 0, acc.default_currency, baseCurr);
    }
  }

  const fixedPending = occurrences.reduce(
    (sum, o) => sum + ratesEngine.convert(o.remaining, o.currency, baseCurr),
    0
  );
  const balanceAfterReservations = saldoFiat + stablecoinsGiro - fixedPending - cardDebt;
  const safeToSpend = Math.max(0, balanceAfterReservations);
  const shortfall = balanceAfterReservations < 0 ? -balanceAfterReservations : 0;

  const lastDayOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const daysRemaining = Math.max(1, lastDayOfMonth - now.getDate() + 1);
  const dailyAllowance = safeToSpend / daysRemaining;

  const monthly = store.monthSummary(targetPeriod, baseCurr);
  const savingsRate = monthly.income > 0 ? ((monthly.income - monthly.expense) / monthly.income) * 100 : 0;

  const categories = store.categories.map(cat => {
    const spent = monthly.categories[cat.id] || 0;
    const budget = ratesEngine.convert(cat.budget || 0, cat.currency || store.settings.baseCurrency || 'PYG', baseCurr);
    return {
      id: cat.id,
      name: cat.name,
      icon: cat.icon,
      spent,
      budget,
      remaining: Math.max(0, budget - spent),
      utilizationPct: budget > 0 ? (spent / budget) * 100 : 0
    };
  });

  return {
    currency: baseCurr,
    period: targetPeriod,
    safeToSpend: {
      amount: safeToSpend,
      shortfall,
      dailyAllowance,
      daysRemaining,
      breakdown: {
        fiatLiquid: saldoFiat,
        stablecoinsLiquid: stablecoinsGiro,
        fixedExpensesPending: fixedPending,
        creditCardDebt: cardDebt
      }
    },
    netWorth: {
      total: totalFiatAll + totalCryptoAll - cardDebt,
      fiatTotal: totalFiatAll,
      cryptoTotal: totalCryptoAll,
      creditCardDebt: cardDebt
    },
    monthlySummary: {
      income: monthly.income,
      expense: monthly.expense,
      net: monthly.net,
      savingsRatePct: Number(savingsRate.toFixed(2)),
      categories
    },
    settings: {
      baseCurrency: store.settings.baseCurrency,
      includeCryptoHold: Boolean(store.settings.includeCryptoHold)
    }
  };
}

export function listAccounts(ctx, { includeArchived = false, type, currency } = {}) {
  const { store, ratesEngine } = ctx;
  const targetCurrency = normalizeAsset(currency) || store.settings.baseCurrency || 'PYG';

  return store.accounts
    .filter(acc => (includeArchived ? true : !acc.archived))
    .filter(acc => (type ? acc.type === type : true))
    .map(acc => {
      const convertedTotal = Object.entries(acc.balances || {}).reduce(
        (sum, [asset, bal]) => sum + ratesEngine.convert(bal, asset, targetCurrency),
        0
      );
      return {
        id: acc.id,
        name: acc.name,
        type: acc.type,
        default_currency: acc.default_currency,
        include_in_daily_balance: acc.include_in_daily_balance !== false,
        archived: Boolean(acc.archived),
        balances: acc.balances || {},
        convertedBalance: convertedTotal,
        convertedCurrency: targetCurrency,
        ...(acc.type === 'CREDIT_CARD'
          ? {
              invoice_amount: acc.invoice_amount || 0,
              credit_limit: acc.credit_limit || 0,
              due_day: acc.due_day,
              closing_day: acc.closing_day
            }
          : {})
      };
    });
}

export function listTransactions(ctx, filters = {}) {
  const { store } = ctx;
  const {
    period,
    type,
    accountId,
    categoryId,
    tag,
    search,
    limit = 50,
    offset = 0
  } = filters;

  const accMap = new Map(store.accounts.map(a => [a.id, a]));
  const catMap = new Map(store.categories.map(c => [c.id, c]));
  const normalizedTag = tag ? String(tag).trim().toLowerCase().replace(/^#/, '') : null;
  const query = search ? String(search).trim().toLowerCase() : null;
  const baseCurr = store.settings.baseCurrency || 'PYG';

  const filtered = store.transactions.filter(tx => {
    if (period && monthKey(new Date(tx.tx_date)) !== period) return false;
    if (type && tx.tx_type !== type) return false;
    if (accountId && tx.account_from_id !== accountId && tx.account_to_id !== accountId) return false;
    if (categoryId && tx.category_id !== categoryId) return false;
    if (normalizedTag) {
      const hasTag = (tx.tags || []).some(t => String(t).toLowerCase().replace(/^#/, '') === normalizedTag);
      if (!hasTag) return false;
    }
    if (query) {
      const fromName = accMap.get(tx.account_from_id)?.name || '';
      const toName = accMap.get(tx.account_to_id)?.name || '';
      const catName = catMap.get(tx.category_id)?.name || '';
      const haystack = [tx.note, ...(tx.tags || []), tx.asset_from, tx.asset_to, fromName, toName, catName]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  const safeLimit = Math.min(200, Math.max(1, Number(limit) || 50));
  const safeOffset = Math.max(0, Number(offset) || 0);
  const items = filtered.slice(safeOffset, safeOffset + safeLimit).map(tx => ({
    ...tx,
    account_from_name: accMap.get(tx.account_from_id)?.name || null,
    account_to_name: accMap.get(tx.account_to_id)?.name || null,
    category_name: catMap.get(tx.category_id)?.name || null,
    converted_base_currency: baseCurr,
    converted_base_value: store.getTransactionValue(tx, baseCurr)
  }));

  return {
    total: filtered.length,
    limit: safeLimit,
    offset: safeOffset,
    items
  };
}

export function getCardInvoices(ctx, { accountId }) {
  const { store } = ctx;
  const card = findAccount(store, accountId, 'Cartão');
  if (card.type !== 'CREDIT_CARD') {
    throw new Error(`Conta ${card.name} não é um cartão de crédito.`);
  }
  const invoices = store.getCardInvoices(accountId).map(inv => ({
    ...inv,
    due: inv.due instanceof Date ? inv.due.toISOString() : inv.due
  }));
  return {
    account: {
      id: card.id,
      name: card.name,
      currency: card.default_currency,
      credit_limit: card.credit_limit || 0,
      invoice_amount: card.invoice_amount || 0,
      due_day: card.due_day,
      closing_day: card.closing_day
    },
    invoices
  };
}

export function listFixedExpenses(ctx, { futureDays = 14, includeArchived = false, onlyPending = false } = {}) {
  const { store } = ctx;
  const occurrences = store
    .getFixedOccurrences(new Date(), Math.max(0, Number(futureDays) || 0))
    .filter(o => (onlyPending ? !o.paid : true))
    .map(o => ({
      ...o,
      due: o.due instanceof Date ? o.due.toISOString() : o.due
    }));

  const templates = store.fixedExpenses
    .filter(f => (includeArchived ? true : !f.archived))
    .map(f => ({
      id: f.id,
      name: f.name,
      amount: f.amount,
      currency: f.currency,
      due_day: f.due_day,
      category_id: f.category_id,
      paid: Boolean(f.paid),
      archived: Boolean(f.archived)
    }));

  return {
    pendingTotalBase: store.getPendingFixedExpensesTotal(store.settings.baseCurrency || 'PYG'),
    baseCurrency: store.settings.baseCurrency || 'PYG',
    occurrences,
    templates
  };
}

export function getRates(ctx, { from, to, amount } = {}) {
  const { ratesEngine } = ctx;
  const normFrom = normalizeAsset(from);
  const normTo = normalizeAsset(to);
  let conversion = null;
  if (normFrom && normTo) {
    const qty = amount == null ? 1 : Number(amount);
    conversion = {
      from: normFrom,
      to: normTo,
      amount: qty,
      rate: ratesEngine.convert(1, normFrom, normTo),
      converted: ratesEngine.convert(qty, normFrom, normTo),
      snapshot: ratesEngine.getSnapshotString(normFrom, normTo)
    };
  }
  return {
    isLive: Boolean(ratesEngine.isLive),
    lastUpdated: ratesEngine.lastUpdated ? ratesEngine.lastUpdated.toISOString() : null,
    rates: { ...ratesEngine.rates },
    conversion
  };
}

export async function refreshRates(ctx) {
  const { ratesEngine } = ctx;
  const updated = await ratesEngine.fetchLiveRates({ force: true });
  return {
    updated: Boolean(updated),
    isLive: Boolean(ratesEngine.isLive),
    lastUpdated: ratesEngine.lastUpdated ? ratesEngine.lastUpdated.toISOString() : null,
    rates: { ...ratesEngine.rates }
  };
}

export function parseNaturalText(ctx, { text }) {
  const { store, NLPParser } = ctx;
  const parsed = NLPParser.parse(text);
  if (!parsed) {
    throw new Error('Texto vazio ou inválido para parsing.');
  }
  const account = parsed.account_from_id ? store.accounts.find(a => a.id === parsed.account_from_id) : null;
  const category = parsed.category_id ? store.categories.find(c => c.id === parsed.category_id) : null;
  return {
    draft: parsed,
    resolved: {
      accountName: account?.name || null,
      categoryName: category?.name || null
    }
  };
}

export function addTransaction(ctx, input) {
  const { store, ratesEngine } = ctx;
  if(input.asset_id && !store.properties.some(a=>a.id===input.asset_id && a.status==='active')) throw Error('Bem indisponível.');
  const txType = input.tx_type;
  const payload = {
    tx_type: txType,
    asset_id: input.asset_id || null,
    account_from_id: input.account_from_id || null,
    account_to_id: input.account_to_id || null,
    asset_from: normalizeAsset(input.asset_from),
    amount_from: input.amount_from,
    asset_to: normalizeAsset(input.asset_to),
    amount_to: input.amount_to,
    fee_amount: input.fee_amount,
    category_id: input.category_id || null,
    tags: normalizeTags(input.tags) || [],
    note: input.note || '',
    tx_date: input.tx_date || new Date().toISOString()
  };

  if (txType !== 'INCOME' && payload.account_from_id && !payload.asset_from) {
    payload.asset_from = findAccount(store, payload.account_from_id, 'Conta de origem').default_currency;
  }
  if (txType !== 'EXPENSE' && payload.account_to_id && !payload.asset_to) {
    payload.asset_to = findAccount(store, payload.account_to_id, 'Conta de destino').default_currency;
  }
  if (txType === 'SWAP' && payload.amount_to == null && payload.amount_from != null && payload.asset_from && payload.asset_to) {
    payload.amount_to = ratesEngine.convert(payload.amount_from, payload.asset_from, payload.asset_to);
  }

  return store.addTransaction(payload);
}

export function updateTransaction(ctx, input) {
  const { store } = ctx;
  const { id, ...fields } = input;
  const patch = { ...fields };
  if (patch.asset_from !== undefined) patch.asset_from = normalizeAsset(patch.asset_from);
  if (patch.asset_to !== undefined) patch.asset_to = normalizeAsset(patch.asset_to);
  if (patch.tags !== undefined) patch.tags = normalizeTags(patch.tags);
  return store.updateTransaction(id, patch);
}

export function deleteTransaction(ctx, { id }) {
  const { store } = ctx;
  const deleted = store.deleteTransaction(id);
  if (!deleted) {
    throw new Error(`Lançamento não encontrado: ${id}`);
  }
  return { deletedId: id, transaction: deleted.tx };
}

export function addInstallments(ctx, input) {
  const { store } = ctx;
  const card = findAccount(store, input.account_from_id, 'Cartão');
  const asset = normalizeAsset(input.asset_from) || card.default_currency;
  const rows = store.addInstallments(
    {
      tx_type: 'EXPENSE',
      account_from_id: card.id,
      asset_from: asset,
      amount_from: input.total_amount,
      category_id: input.category_id || null,
      tags: normalizeTags(input.tags) || [],
      note: input.note || '',
      tx_date: input.tx_date || new Date().toISOString()
    },
    input.installment_count
  );
  return {
    installment_group: rows[0]?.installment_group || null,
    count: rows.length,
    installments: rows
  };
}

export function payCardInvoice(ctx, { cardAccountId, sourceAccountId, period, amount }) {
  const { store } = ctx;
  const invoices = store.getCardInvoices(cardAccountId);
  const targetInvoice = period
    ? invoices.find(i => i.period === period)
    : invoices.find(i => i.current) || invoices.find(i => i.amount > 0);
  if (!targetInvoice) {
    throw new Error('Fatura não encontrada para o cartão informado.');
  }
  const payAmount = amount == null ? targetInvoice.amount : Number(amount);
  return store.payCardInvoice(cardAccountId, sourceAccountId, targetInvoice.period, payAmount);
}

export function addFixedExpense(ctx, input) {
  const { store } = ctx;
  return store.addFixedExpense({
    name: input.name,
    amount: input.amount,
    currency: normalizeAsset(input.currency) || store.settings.baseCurrency || 'PYG',
    due_day: input.due_day,
    category_id: input.category_id || 'cat-housing'
  });
}

export function payFixedExpense(ctx, { fixedExpenseId, period, accountId, amount }) {
  const { store } = ctx;
  const targetPeriod = period || monthKey();
  const item = store.fixedExpenses.find(f => f.id === fixedExpenseId);
  if (!item) {
    throw new Error(`Despesa fixa não encontrada: ${fixedExpenseId}`);
  }
  store.rollFixedExpenses();
  const occ = item.occurrences?.find(o => o.period === targetPeriod);
  if (!occ) {
    throw new Error(`Vencimento ${targetPeriod} não encontrado para ${item.name}.`);
  }
  const state = store.occurrenceState(item, occ);
  const payAmount = amount == null ? state.remaining : Number(amount);
  return store.payFixedExpense(fixedExpenseId, targetPeriod, accountId, payAmount);
}

export function reconcileBalance(ctx, { accountId, asset, actualBalance }) {
  const { store } = ctx;
  const account = findAccount(store, accountId, 'Conta');
  const resolvedAsset = normalizeAsset(asset) || account.default_currency;
  const tx = store.reconcileBalance(accountId, resolvedAsset, actualBalance);
  return {
    reconciled: Boolean(tx),
    accountId,
    asset: resolvedAsset,
    actualBalance,
    adjustmentTransaction: tx
  };
}

export function manageAccount(ctx, input) {
  const { store } = ctx;
  switch (input.action) {
    case 'create': {
      if (!input.name) throw new Error('Informe o nome da conta.');
      return store.addAccount({
        name: input.name,
        type: input.type || 'FIAT_BANK',
        default_currency: normalizeAsset(input.default_currency) || store.settings.baseCurrency || 'PYG',
        initial_balance: input.initial_balance ?? 0,
        include_in_daily_balance: input.include_in_daily_balance ?? true,
        credit_limit: input.credit_limit,
        due_day: input.due_day,
        closing_day: input.closing_day
      });
    }
    case 'update': {
      if (!input.id) throw new Error('Informe o id da conta para atualizar.');
      return store.updateAccount(input.id, {
        name: input.name,
        type: input.type,
        default_currency: input.default_currency ? normalizeAsset(input.default_currency) : undefined,
        credit_limit: input.credit_limit,
        due_day: input.due_day,
        closing_day: input.closing_day,
        include_in_daily_balance: input.include_in_daily_balance,
        invert_balance_to_debt: input.invert_balance_to_debt
      });
    }
    case 'archive':
    case 'unarchive': {
      if (!input.id) throw new Error('Informe o id da conta.');
      store.archiveAccount(input.id, input.action === 'archive');
      return findAccount(store, input.id, 'Conta');
    }
    case 'delete': {
      if (!input.id) throw new Error('Informe o id da conta para excluir.');
      return store.deleteAccount(input.id, {
        deleteTransactions: Boolean(input.delete_transactions)
      });
    }
    default:
      throw new Error(`Ação de conta desconhecida: ${input.action}`);
  }
}

export function manageCategory(ctx, input) {
  const { store } = ctx;
  switch (input.action) {
    case 'list':
      return store.categories;
    case 'create':
      if (!input.name) throw new Error('Informe o nome da categoria.');
      return store.addCategory({
        name: input.name,
        icon: input.icon || '🏷️',
        color: input.color || '#00f296',
        budget: input.budget ?? 0
      });
    case 'delete':
      if (!input.id) throw new Error('Informe o id da categoria.');
      store.deleteCategory(input.id);
      return { deletedId: input.id };
    default:
      throw new Error(`Ação de categoria desconhecida: ${input.action}`);
  }
}

export function handleBackup(ctx, { action, data }) {
  const { store } = ctx;
  if (action === 'export') {
    return JSON.parse(store.exportJSON());
  }
  if (action === 'import') {
    const jsonString = typeof data === 'string' ? data : JSON.stringify(data);
    if (!jsonString) {
      throw new Error('Informe o conteúdo JSON para importação.');
    }
    const ok = store.importJSON(jsonString);
    if (!ok) {
      throw new Error('Backup JSON inválido: rejeitado pelo validador.');
    }
    return {
      imported: true,
      accountsCount: store.accounts.length,
      transactionsCount: store.transactions.length,
      fixedExpensesCount: store.fixedExpenses.length
    };
  }
  throw new Error(`Ação de backup desconhecida: ${action}`);
}

export function ingestNotification(ctx, input = {}) {
  const { store } = ctx;
  const parsed = parseNotificationPayload({
    app: input.app,
    title: input.title,
    text: input.text,
    date: input.date,
    account_id: input.account_id,
    default_currency: normalizeAsset(input.default_currency) || store.settings.baseCurrency || 'PYG',
    accounts: store.accounts,
    categories: store.categories,
    source: input.source || 'macrodroid',
    external_id: input.external_id || null
  });

  const duplicate = findDuplicateTransaction(store.transactions, parsed, {
    windowHours: input.window_hours ?? 48
  });

  if (duplicate) {
    return {
      status: 'duplicate',
      parsed,
      duplicateOf: {
        id: duplicate.id,
        note: duplicate.note,
        tx_date: duplicate.tx_date,
        source: duplicate.source || 'manual'
      },
      transaction: null
    };
  }

  if (input.dry_run) {
    return {
      status: 'preview',
      parsed,
      duplicateOf: null,
      transaction: null
    };
  }

  if (!parsed.account_id) {
    throw new Error('Nenhuma conta ativa disponível para registrar a notificação.');
  }

  const transaction = store.addTransaction({
    tx_type: parsed.tx_type,
    account_from_id: parsed.tx_type === 'INCOME' ? null : parsed.account_id,
    account_to_id: parsed.tx_type === 'INCOME' ? parsed.account_id : null,
    asset_from: parsed.currency,
    amount_from: parsed.amount,
    asset_to: parsed.currency,
    amount_to: parsed.amount,
    category_id: parsed.category_id,
    tags: parsed.tags,
    note: parsed.note,
    tx_date: parsed.tx_date,
    source: parsed.source,
    external_id: parsed.external_id
  });

  return {
    status: 'created',
    parsed,
    duplicateOf: null,
    transaction
  };
}

export function importStatementBatch(ctx, input = {}) {
  const { store } = ctx;
  let items = Array.isArray(input.items) ? input.items : null;
  if (!items) {
    items = parseStatementText(input.content, {
      format: input.format || 'auto',
      defaultCurrency: normalizeAsset(input.default_currency) || store.settings.baseCurrency || 'PYG',
      customProfiles: typeof store.getBankProfiles === 'function' ? store.getBankProfiles() : [],
      accounts: store.accounts
    });
  }

  return reconcileBatch(store, items, {
    accountId: input.account_id,
    defaultCurrency: normalizeAsset(input.default_currency),
    source: input.source || 'statement',
    windowHours: input.window_hours ?? 72,
    dryRun: Boolean(input.dry_run)
  });
}

export function listInstitutionGroups(ctx, { category, currency } = {}) {
  const { store, ratesEngine } = ctx;
  const targetCurrency = normalizeAsset(currency) || store.settings.baseCurrency || 'PYG';
  const groups = typeof store.getInstitutionGroups === 'function'
    ? store.getInstitutionGroups(category || null)
    : (store.institutionGroups || []);

  const enriched = groups.map(group => {
    const childAccounts = store.accounts.filter(a => a.institution_group_id === group.id);
    let totalBalance = 0;
    for (const acc of childAccounts) {
      if (acc.type === 'CREDIT_CARD') {
        const inv = Number(acc.invoice_amount || 0);
        const pos = Math.max(0, Number(acc.balances?.[acc.default_currency] || 0));
        totalBalance += ratesEngine.convert(pos, acc.default_currency, targetCurrency)
          - ratesEngine.convert(inv, acc.default_currency, targetCurrency);
      } else {
        for (const [asset, bal] of Object.entries(acc.balances || {})) {
          totalBalance += ratesEngine.convert(Number(bal) || 0, asset, targetCurrency);
        }
      }
    }
    return {
      ...group,
      account_count: childAccounts.length,
      currency: targetCurrency,
      total_balance: totalBalance,
      accounts: childAccounts.map(a => ({
        id: a.id,
        name: a.name,
        type: a.type,
        default_currency: a.default_currency,
        balances: a.balances,
        invoice_amount: a.invoice_amount ?? null,
        archived: Boolean(a.archived)
      }))
    };
  });

  const validGroupIds = new Set(groups.map(g => g.id));
  const ungroupedCount = store.accounts.filter(a => !a.institution_group_id || !validGroupIds.has(a.institution_group_id)).length;
  return {
    currency: targetCurrency,
    groups: enriched,
    ungrouped_count: ungroupedCount
  };
}

export function manageInstitutionGroup(ctx, input = {}) {
  const { store } = ctx;
  const action = input.action;
  if (action === 'create') {
    const group = store.addInstitutionGroup({
      name: input.name,
      category: input.category || 'FIAT',
      sort_order: input.sort_order ?? null
    });
    return { ok: true, group };
  }
  if (action === 'update') {
    const group = store.updateInstitutionGroup(input.id, {
      name: input.name,
      category: input.category,
      sort_order: input.sort_order
    });
    return { ok: true, group };
  }
  if (action === 'reorder') {
    store.reorderInstitutionGroups(input.ordered_ids || []);
    return { ok: true, groups: store.getInstitutionGroups() };
  }
  if (action === 'delete') {
    const deleted = store.deleteInstitutionGroup(input.id);
    return { ok: deleted };
  }
  if (action === 'assign_account') {
    const account = store.assignAccountToGroup(input.account_id, input.group_id ?? null);
    return { ok: true, account };
  }
  throw new Error('Ação de instituição inválida.');
}

export function listPayables(ctx, { status, type, currency } = {}) {
  const { store } = ctx;
  const items = store.getPayables({ status: status || null, type: type || null });
  const summary = store.getPayablesSummary(normalizeAsset(currency) || store.settings.baseCurrency || 'PYG');
  return { summary, payables: items };
}

export function createPayable(ctx, input = {}) {
  const { store } = ctx;
  const payable = store.createPayable({
    title: input.title,
    type: input.type || 'open_balance',
    currency: normalizeAsset(input.currency) || store.settings.baseCurrency || 'PYG',
    total_amount: input.total_amount,
    installment_count: input.installment_count,
    due_date: input.due_date,
    notes: input.notes,
    category_id: input.category_id
  });
  return { ok: true, payable };
}

export function managePayable(ctx, input = {}) {
  const { store } = ctx;
  const action = input.action;
  if (action === 'add_charge') {
    const payable = store.addPayableCharge(input.id, { amount: input.amount, note: input.note });
    return { ok: true, payable };
  }
  if (action === 'update') {
    const payable = store.updatePayable(input.id, {
      title: input.title,
      notes: input.notes,
      due_date: input.due_date
    });
    return { ok: true, payable };
  }
  if (action === 'cancel') {
    const payable = store.cancelPayable(input.id);
    return { ok: true, payable };
  }
  throw new Error('Ação de conta a pagar inválida.');
}

export function payPayable(ctx, input = {}) {
  const { store } = ctx;
  const result = store.payPayable(input.payable_id, {
    accountId: input.account_id,
    amount: input.amount,
    installmentId: input.installment_id,
    date: input.date,
    categoryId: input.category_id,
    note: input.note
  });
  return { ok: true, ...result };
}

export function getNotificationSettings(ctx) {
  return { settings: ctx.store.getNotificationSettings() };
}

export function updateNotificationSettings(ctx, input = {}) {
  const settings = ctx.store.updateNotificationSettings(input);
  return { ok: true, settings };
}

export function listNotifications(ctx, { unreadOnly = false, limit = 50, evaluate = true } = {}) {
  const { store } = ctx;
  if (evaluate && typeof store.evaluateNotifications === 'function') {
    store.evaluateNotifications(new Date());
  }
  const notifications = store.getNotifications({ unreadOnly, limit });
  const unread_count = store.getNotifications({ unreadOnly: true, limit: 100 }).length;
  return { unread_count, notifications };
}

export function markNotificationsRead(ctx, { id = null } = {}) {
  const { store } = ctx;
  if (id) {
    return { ok: store.markNotificationRead(id) };
  }
  return { ok: true, marked: store.markAllNotificationsRead() };
}

export function listSubscriptions(ctx, { status = null, currency = null } = {}) {
  const { store } = ctx;
  const subscriptions = store.getSubscriptions({ status });
  const summary = store.getSubscriptionsSummary(normalizeAsset(currency) || store.settings.baseCurrency || 'PYG');
  return { summary, subscriptions };
}

export function manageSubscription(ctx, input = {}) {
  const { store } = ctx;
  const action = input.action;
  if (action === 'create') {
    const subscription = store.addSubscription({
      name: input.name,
      frequency: input.frequency || 'monthly',
      amount: input.amount,
      currency: normalizeAsset(input.currency) || store.settings.baseCurrency || 'PYG',
      account_id: input.account_id || null,
      category_id: input.category_id || null,
      agreements: input.agreements,
      shared_members: input.shared_members,
      next_due_date: input.next_due_date || null,
      notes: input.notes || ''
    });
    return { ok: true, subscription };
  }
  if (action === 'update') {
    const subscription = store.updateSubscription(input.id, input);
    return { ok: true, subscription };
  }
  if (action === 'toggle_status') {
    const subscription = store.toggleSubscriptionStatus(input.id);
    return { ok: true, subscription };
  }
  if (action === 'delete') {
    const deleted = store.deleteSubscription(input.id);
    return { ok: deleted };
  }
  throw new Error('Ação de assinatura inválida.');
}

export function confirmSubscriptionCharge(ctx, input = {}) {
  const result = ctx.store.confirmSubscriptionCharge(input.subscription_id, {
    accountId: input.account_id || null,
    date: input.date || null,
    amount: input.amount ?? null,
    iva: input.iva, foreignFee: input.foreign_fee,
    expectedDueDate: input.expected_due_date
  });
  return { ok: true, ...result };
}

export function listReceivables(ctx, { status = null, currency = null } = {}) {
  const { store } = ctx;
  const receivables = store.getReceivables({ status });
  const summary = store.getReceivablesSummary(normalizeAsset(currency) || store.settings.baseCurrency || 'PYG');
  return { summary, receivables };
}

export function createReceivable(ctx, input = {}) {
  const { store } = ctx;
  const receivable = store.createReceivable({
    title: input.title,
    person_id: input.person_id ?? null,
    debtor: input.debtor || '',
    currency: normalizeAsset(input.currency) || store.settings.baseCurrency || 'PYG',
    total_amount: input.total_amount,
    due_date: input.due_date || null,
    notes: input.notes || '',
    category_id: input.category_id || null
  });
  return { ok: true, receivable };
}

export function manageReceivable(ctx, input = {}) {
  const { store } = ctx;
  if (input.action === 'cancel') {
    return { ok: true, receivable: store.cancelReceivable(input.id) };
  }
  if (input.action === 'update') {
    return { ok: true, receivable: store.updateReceivable(input.id, input) };
  }
  throw new Error('Ação de conta a receber inválida.');
}

export function receiveReceivable(ctx, input = {}) {
  const result = ctx.store.receiveReceivable(input.receivable_id, {
    accountId: input.account_id,
    amount: input.amount ?? null,
    date: input.date || null,
    categoryId: input.category_id || null,
    note: input.note || ''
  });
  return { ok: true, ...result };
}
