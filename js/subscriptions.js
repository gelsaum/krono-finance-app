/* ==========================================================================
   SUBSCRIPTIONS & FIXED RECURRING EXPENSES (WEEKLY / MONTHLY / YEARLY)
   ========================================================================== */

import { ratesEngine } from './rates.js';
import { generateUUID } from './utils/formatters.js';
import { addMonthsToDateOnly, roundForAsset, splitAmount } from './finance.js';

function agreements(store, rows) {
  if (!Array.isArray(rows) || new Set(rows.map(r => r.person_id)).size !== rows.length) throw Error('Confira os participantes.');
  return rows.map(({person_id, currency, total_amount, destination_id}) => {
    store.activePerson(person_id);
    if (!['PYG','USD','BRL'].includes(currency) || !Number.isFinite(total_amount) || total_amount < 0 ||
      roundForAsset(total_amount,currency) !== total_amount) throw Error('Confira o valor combinado.');
    const dest = store.accounts.find(a => a.id === destination_id && !a.archived && a.default_currency === currency);
    return {person_id, currency, total_amount, ...(dest ? {destination_id: dest.id} : {})};
  });
}

function shares(store, members, amount, currency) {
  if (!Array.isArray(members) || new Set(members).size !== members.length) {
    throw new Error('Confira os participantes do rateio.');
  }
  if (!members.length) return [];
  const [, ...amounts] = splitAmount(amount, members.length + 1, currency);
  return members.map((id, index) => ({
    person_id: store.activePerson(id).id,
    total_amount: amounts[index]
  }));
}

function normalizeIsoDate(raw) {
  if (!raw) return new Date().toISOString().slice(0, 10);
  const s = String(raw).trim();
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(s);
  const d = new Date(s);
  if (!Number.isFinite(d.getTime())) throw new Error('Data inválida.');
  const iso = d.toISOString().slice(0, 10);
  if (dateOnly && iso !== s) throw new Error('Data inválida.');
  return iso;
}

export function cycleKeyForDate(dateStr, frequency = 'monthly') {
  const iso = normalizeIsoDate(dateStr);
  if (frequency === 'yearly') return iso.slice(0, 4);
  if (frequency === 'weekly') {
    const d = new Date(`${iso}T00:00:00Z`);
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(d);
    yearStart.setUTCMonth(0, 1);
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }
  return iso.slice(0, 7);
}

export function advanceDueDate(dateStr, frequency = 'monthly') {
  const iso = normalizeIsoDate(dateStr);
  if (frequency === 'weekly') {
    const base = new Date(`${iso}T00:00:00Z`);
    base.setUTCDate(base.getUTCDate() + 7);
    return base.toISOString().slice(0, 10);
  }
  return addMonthsToDateOnly(iso, frequency === 'yearly' ? 12 : 1);
}

export const subscriptionMethods = {
  getSubscriptions({ status = null } = {}) {
    const list = Array.isArray(this.subscriptions) ? [...this.subscriptions] : [];
    const filtered = status ? list.filter(s => s.status === status) : list;
    return filtered.sort((a, b) => String(a.next_due_date || '').localeCompare(String(b.next_due_date || '')));
  },

  getSubscriptionsSummary(baseCurrency = null) {
    const targetCurr = baseCurrency || this.settings?.baseCurrency || 'PYG';
    const active = this.getSubscriptions({ status: 'active' });
    const monthlyByCurrency = {};
    let totalMonthlyBase = 0;

    for (const sub of active) {
      const factor = sub.frequency === 'weekly' ? (52 / 12) : (sub.frequency === 'yearly' ? (1 / 12) : 1);
      const monthlyEquivalent = roundForAsset(Number(sub.amount) * factor, sub.currency);
      monthlyByCurrency[sub.currency] = roundForAsset((monthlyByCurrency[sub.currency] || 0) + monthlyEquivalent, sub.currency);
      totalMonthlyBase += ratesEngine.convert(monthlyEquivalent, sub.currency, targetCurr, targetCurr === 'PYG' ? 'sell' : 'mid');
    }

    return {
      currency: targetCurr,
      active_count: active.length,
      monthly_by_currency: monthlyByCurrency,
      total_monthly_base: roundForAsset(totalMonthlyBase, targetCurr),
      upcoming: active.slice(0, 5)
    };
  },

  addSubscription({
    name,
    frequency = 'monthly',
    amount,
    currency = null,
    account_id = null,
    asset_id = null,
    category_id = null,
    next_due_date = null,
    shared_members = [],
    agreements: terms = null,
    notes = ''
  }) {
    if (terms && shared_members.length) throw Error('Escolha apenas uma forma de divisão.');
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Informe o nome da assinatura ou recorrência.');
    if (!['weekly', 'monthly', 'yearly'].includes(frequency)) throw new Error('Frequência inválida.');
    const curr = String(currency || this.settings?.baseCurrency || 'PYG').toUpperCase();
    const val = roundForAsset(Number(amount), curr);
    if (!Number.isFinite(val) || val <= 0) throw new Error('Informe um valor maior que zero.');

    if (!Array.isArray(this.subscriptions)) this.subscriptions = [];
    const now = new Date().toISOString();
    const sub = {
      id: generateUUID(),
      name: cleanName,
      agreements: terms ? agreements(this,terms) : null,
      shared_members: shares(this, shared_members, val, curr).map(s => s.person_id),
      frequency,
      amount: val,
      currency: curr,
      account_id: account_id || null,
      asset_id: asset_id || null,
      category_id: category_id || null,
      next_due_date: normalizeIsoDate(next_due_date),
      status: 'active',
      notes: String(notes || '').trim(),
      occurrences: [],
      created_at: now,
      updated_at: now
    };
    this.subscriptions.push(sub);
    this.save();
    return sub;
  },

  updateSubscription(id, patch = {}) {
    const sub = (this.subscriptions || []).find(s => s.id === id);
    if (!sub) throw new Error('Assinatura não encontrada.');
    const next = { ...sub };
    if (patch.name !== undefined) {
      const n = String(patch.name || '').trim();
      if (!n) throw new Error('Informe um nome válido.');
      next.name = n;
    }
    if (patch.frequency !== undefined && ['weekly', 'monthly', 'yearly'].includes(patch.frequency)) {
      next.frequency = patch.frequency;
    }
    if (patch.currency !== undefined && /^[A-Z0-9]{2,20}$/.test(String(patch.currency).toUpperCase())) {
      next.currency = String(patch.currency).toUpperCase();
    }
    if (patch.amount !== undefined) {
      const v = roundForAsset(Number(patch.amount), next.currency);
      if (!Number.isFinite(v) || v <= 0) throw new Error('Valor inválido.');
      next.amount = v;
    }
    if (patch.account_id !== undefined) next.account_id = patch.account_id || null;
    if (patch.asset_id !== undefined) next.asset_id = patch.asset_id || null;
    if (patch.category_id !== undefined) next.category_id = patch.category_id || null;
    if (patch.next_due_date !== undefined) next.next_due_date = normalizeIsoDate(patch.next_due_date);
    if (patch.status !== undefined && ['active', 'paused'].includes(patch.status)) next.status = patch.status;
    if (patch.notes !== undefined) next.notes = String(patch.notes || '').trim();
    next.shared_members = shares(this, patch.shared_members === undefined ? next.shared_members || [] : patch.shared_members,
      next.amount, next.currency).map(s => s.person_id);
    if (patch.agreements !== undefined) next.agreements = patch.agreements === null ? null : agreements(this,patch.agreements);
    if (next.agreements && next.shared_members.length) throw Error('Escolha apenas uma forma de divisão.');
    next.updated_at = new Date().toISOString();
    Object.assign(sub, next);
    this.save();
    return sub;
  },

  toggleSubscriptionStatus(id) {
    const sub = (this.subscriptions || []).find(s => s.id === id);
    if (!sub) throw new Error('Assinatura não encontrada.');
    sub.status = sub.status === 'active' ? 'paused' : 'active';
    sub.updated_at = new Date().toISOString();
    this.save();
    return sub;
  },

  deleteSubscription(id) {
    if (!Array.isArray(this.subscriptions)) return false;
    const before = this.subscriptions.length;
    this.subscriptions = this.subscriptions.filter(s => s.id !== id);
    if (this.subscriptions.length === before) return false;
    this.save();
    return true;
  },

  confirmSubscriptionCharge(id, { accountId = null, date = null, amount = null, iva = 0, foreignFee = 0, expectedDueDate } = {}) {
    const sub = (this.subscriptions || []).find(s => s.id === id);
    if (!sub) throw new Error('Assinatura não encontrada.');
    if (sub.status === 'paused') throw new Error('Reative a assinatura antes de confirmar a cobrança.');
    if (expectedDueDate !== undefined && expectedDueDate !== sub.next_due_date) {
      throw new Error('O vencimento desta cobrança mudou. Confira a assinatura antes de confirmar.');
    }

    const cycle = cycleKeyForDate(sub.next_due_date, sub.frequency);
    const occurrences = Array.isArray(sub.occurrences) ? sub.occurrences : [];
    const datedWeeklyCharges = new Set();
    const alreadyPaid = occurrences.some(o => {
      if (o.status !== 'paid') return false;
      // Previously stored weekly keys can be one week ahead. The due date is authoritative.
      if (sub.frequency === 'weekly' && o.due_date && /^\d{4}-W\d{2}$/.test(o.cycle)) {
        datedWeeklyCharges.add(o.transaction_id);
        return cycleKeyForDate(o.due_date, 'weekly') === cycle;
      }
      return o.cycle === cycle;
    }) || this.transactions.some(t => t.subscription_id === sub.id && t.subscription_cycle === cycle && !datedWeeklyCharges.has(t.id));
    if (alreadyPaid) {
      throw new Error(`Esta cobrança já foi lançada para o ciclo ${cycle}.`);
    }

    const targetAccId = accountId || sub.account_id;
    const acc = this.accounts.find(a => a.id === targetAccId && !a.archived);
    if (!acc) throw new Error('Selecione uma conta ou cartão ativo para lançar a assinatura.');

    const principal = amount != null ? roundForAsset(Number(amount), sub.currency) : sub.amount;
    if (![principal,iva,foreignFee].every(v => Number.isFinite(v) && v >= 0 && roundForAsset(v,sub.currency) === v) || principal <= 0) throw Error('Confira os valores do extrato.');
    const baseAmount = roundForAsset(principal + iva + foreignFee, sub.currency);
    if (!Number.isFinite(baseAmount) || baseAmount <= 0) throw new Error('Valor inválido.');

    const debitAmount = acc.default_currency === sub.currency
      ? baseAmount
      : ratesEngine.convert(baseAmount, sub.currency, acc.default_currency, acc.default_currency === 'PYG' ? 'sell' : 'mid');

    if (!Number.isFinite(debitAmount) || debitAmount <= 0) {
      throw new Error('Não foi possível converter o valor para a moeda da conta.');
    }

    const txDateIso = date
      ? new Date(`${normalizeIsoDate(date)}T12:00:00`).toISOString()
      : new Date().toISOString();
    const nextDueDate = advanceDueDate(sub.next_due_date, sub.frequency);

    const tx = this.createTransaction({
      asset_id: sub.asset_id,
      tx_type: 'EXPENSE',
      account_from_id: acc.id,
      asset_from: acc.default_currency,
      amount_from: debitAmount,
      category_id: sub.category_id || null,
      tags: ['#assinatura'],
      note: `${sub.name} (${cycle})`,
      tx_date: txDateIso,
      subscription_id: sub.id,
      subscription_cycle: cycle
    });

    // Validate the entire cycle before changing balances or the schedule.
    const terms = sub.agreements ? agreements(this,sub.agreements) : null;
    const charges = terms ? terms.filter(r => r.total_amount > 0) : shares(this, sub.shared_members || [], baseAmount, sub.currency);
    const receivables = charges.map(share => ({
      ...this.buildReceivable({
        ...share, title: tx.note, currency: share.currency || sub.currency, due_date: sub.next_due_date
      }),
      subscription_id: sub.id,
      subscription_cycle: cycle,
      destination_id: share.destination_id || null,
      charge_transaction_id: tx.id
    }));
    this.receivables.unshift(...receivables);
    this.transactions.unshift(tx);
    this.applyBalanceChange(tx);

    if (!Array.isArray(sub.occurrences)) sub.occurrences = [];
    const occ = {
      id: generateUUID(),
      cycle,
      due_date: sub.next_due_date,
      paid_at: txDateIso,
      principal, iva, foreignFee, agreements: terms,
      amount: baseAmount,
      currency: sub.currency,
      transaction_id: tx.id,
      status: 'paid'
    };
    sub.occurrences.push(occ);
    sub.next_due_date = nextDueDate;
    sub.updated_at = new Date().toISOString();

    this.save();
    return { subscription: sub, occurrence: occ, transaction: tx, receivables };
  }
};
