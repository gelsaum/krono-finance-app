import {getZonedDateTimeParts} from './utils/zonedDate.js';
/* ==========================================================================
   RECEIVABLES & PENDING REIMBURSEMENTS (CONTAS A RECEBER)
   ========================================================================== */

import { ratesEngine } from './rates.js';
import { generateUUID, monthKey } from './utils/formatters.js';
import { roundForAsset } from './finance.js';

function todayIsoDate() {
  return getZonedDateTimeParts().dateStr;
}

function normalizeIsoDate(raw) {
  if (!raw) return todayIsoDate();
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : todayIsoDate();
}

export const receivableMethods = {
  getReceivables({ status = null } = {}) {
    const today = getZonedDateTimeParts(new Date(),this.notificationSettings?.timezone).dateStr;
    const list = Array.isArray(this.receivables) ? this.receivables : [];
    const names = new Map(this.people.map(p => [p.id, p.name]));
    const enriched = list.map(r => {
      const hasOverdue = r.status !== 'received' && r.status !== 'cancelled'
        && Boolean(r.due_date && r.due_date < today && r.remaining_amount > 0);
      return {
        ...r,
        debtor: names.get(r.person_id) ?? r.debtor,
        payments: r.payments || [],
        has_overdue: hasOverdue
      };
    });

    return enriched.filter(r => {
      if (status === 'open') return r.status === 'open' || r.status === 'partially_paid';
      if (status === 'overdue') return r.has_overdue;
      if (status && status !== 'all') return r.status === status;
      return true;
    });
  },

  getReceivablesSummary(currency = null, personId = null) {
    const baseCurr = currency || this.settings?.baseCurrency || 'PYG';
    const items = this.getReceivables();

    const today = getZonedDateTimeParts(new Date(),this.notificationSettings?.timezone).dateStr;
    const side = baseCurr === 'PYG' ? 'buy' : 'mid';

    const currentMonth=today.slice(0,7);
    let totalToReceive = 0;
    let expectedThisMonth = 0;
    let overdueTotal = 0;
    let pendingCount = 0;

    for (const r of items) {
      if (personId && r.person_id !== personId) continue;
      if (r.status === 'received' || r.status === 'cancelled' || !(r.remaining_amount > 0)) continue;
      const valBase = ratesEngine.convert(r.remaining_amount, r.currency, baseCurr, side);
      totalToReceive += valBase;
      pendingCount++;
      const mKey = String(r.due_date || currentMonth).slice(0, 7);
      if (mKey === currentMonth) expectedThisMonth += valBase;
      if (r.due_date && r.due_date < today) overdueTotal += valBase;
    }

    return {
      currency: baseCurr,
      totalToReceive: roundForAsset(totalToReceive, baseCurr),
      expectedThisMonth: roundForAsset(expectedThisMonth, baseCurr),
      overdueTotal: roundForAsset(overdueTotal, baseCurr),
      pendingCount
    };
  },

  createReceivable(input) {
    const receivable = this.buildReceivable(input);
    this.receivables.unshift(receivable);
    this.save();
    return receivable;
  },

  buildReceivable({
    title,
    debtor = '',
    person_id = null,
    currency = null,
    total_amount,
    due_date = null,
    notes = '',
    category_id = null
  }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('Informe a descrição do valor a receber.');
    const curr = String(currency || this.settings?.baseCurrency || 'PYG').toUpperCase();
    const total = roundForAsset(Number(total_amount), curr);
    if (!Number.isFinite(total) || total <= 0) throw new Error('Informe um valor maior que zero.');

    const now = new Date().toISOString();
    return {
      id: generateUUID(),
      title: cleanTitle,
      person_id,
      debtor: person_id != null ? this.activePerson(person_id).name : String(debtor || '').trim(),
      currency: curr,
      total_amount: total,
      remaining_amount: total,
      status: 'open',
      due_date: normalizeIsoDate(due_date),
      category_id: category_id || null,
      notes: String(notes || '').trim(),
      payments: [],
      created_at: now,
      updated_at: now
    };
  },

  updateReceivable(id, patch = {}) {
    const r = (this.receivables || []).find(x => x.id === id);
    if (!r) throw new Error('Conta a receber não encontrada.');
    if (r.charge_transaction_id && patch.person_id !== undefined && patch.person_id !== r.person_id) {
      throw new Error('O participante deste rateio pertence ao ciclo confirmado.');
    }
    const person = patch.person_id != null ? this.activePerson(patch.person_id) : null;
    if (patch.title !== undefined) {
      const t = String(patch.title || '').trim();
      if (!t) throw new Error('Informe uma descrição válida.');
      r.title = t;
    }
    if (patch.person_id !== undefined) {
      r.person_id = patch.person_id;
      if (person) r.debtor = person.name;
    }
    if (!r.person_id && patch.debtor !== undefined) r.debtor = String(patch.debtor || '').trim();
    if (patch.notes !== undefined) r.notes = String(patch.notes || '').trim();
    if (patch.due_date !== undefined) r.due_date = normalizeIsoDate(patch.due_date);
    r.updated_at = new Date().toISOString();
    this.save();
    return r;
  },

  cancelReceivable(id) {
    const r = (this.receivables || []).find(x => x.id === id);
    if (!r) throw new Error('Conta a receber não encontrada.');
    r.status = 'cancelled';
    r.updated_at = new Date().toISOString();
    this.save();
    return r;
  },

  receiveReceivable(receivableId, { accountId, actualCredit = null, amount = null, date = null, categoryId = null, note = '' }) {
    const r = (this.receivables || []).find(x => x.id === receivableId);
    if (!r) throw new Error('Conta a receber não encontrada.');
    if (r.status === 'received' || r.status === 'cancelled') {
      throw new Error('Esta conta a receber já foi quitada ou cancelada.');
    }

    const acc = this.accounts.find(a => a.id === accountId && !a.archived);
    if (!acc) throw new Error('Selecione uma conta ou carteira ativa de destino.');

    const payAmount = amount != null ? roundForAsset(Number(amount), r.currency) : r.remaining_amount;
    if (!Number.isFinite(payAmount) || payAmount <= 0) {
      throw new Error('Informe um valor de recebimento válido.');
    }
    if (payAmount > r.remaining_amount) {
      throw new Error('O valor recebido não pode exceder o saldo restante.');
    }

    const targetAsset = acc.default_currency;
    const creditAmount = targetAsset === r.currency
      ? payAmount
      : actualCredit != null ? roundForAsset(actualCredit,targetAsset) : ratesEngine.convert(payAmount, r.currency, targetAsset, targetAsset === 'PYG' ? 'buy' : 'mid');

    if (!Number.isFinite(creditAmount) || creditAmount <= 0) {
      throw new Error('Não foi possível converter o valor para a moeda da conta.');
    }

    const txDateIso = date
      ? new Date(`${normalizeIsoDate(date)}T12:00:00`).toISOString()
      : new Date().toISOString();

    const debtor = this.people.find(p => p.id === r.person_id)?.name ?? r.debtor;
    const txNote = note
      ? String(note).trim()
      : `Recebimento • ${r.title}${debtor ? ` (${debtor})` : ''}`;

    const createdTx = this.createTransaction({
      tx_type: 'INCOME',
      account_to_id: acc.id,
      asset_to: targetAsset,
      amount_to: creditAmount,
      category_id: categoryId || r.category_id || null,
      tags: ['#areceber'],
      note: txNote,
      tx_date: txDateIso,
      receivable_id: r.id
    });

    this.transactions.unshift(createdTx);
    this.applyBalanceChange(createdTx);

    if (!Array.isArray(r.payments)) r.payments = [];
    r.payments.push({
      id: generateUUID(),
      amount: payAmount,
      currency: r.currency,
      account_id: acc.id,
      transaction_id: createdTx.id,
      received_at: txDateIso,
      note: txNote
    });

    r.remaining_amount = roundForAsset(Math.max(0, r.remaining_amount - payAmount), r.currency);
    r.status = r.remaining_amount <= 0 ? 'received' : 'partially_paid';
    r.updated_at = new Date().toISOString();

    this.save();
    return { receivable: r, transaction: createdTx };
  },

  revertReceivablePaymentByTransactionId(txId) {
    if (!txId || !Array.isArray(this.receivables)) return false;
    let changed = false;
    for (const r of this.receivables) {
      const payments = Array.isArray(r.payments) ? r.payments : [];
      const matching = payments.filter(p => p.transaction_id === txId);
      if (!matching.length) continue;

      const restoredAmount = matching.reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      r.payments = payments.filter(p => p.transaction_id !== txId);

      if (r.status !== 'cancelled') {
        r.remaining_amount = roundForAsset(Math.min(r.total_amount, r.remaining_amount + restoredAmount), r.currency);
        r.status = r.payments.length > 0 && r.remaining_amount < r.total_amount ? 'partially_paid' : 'open';
      }
      r.updated_at = new Date().toISOString();
      changed = true;
    }
    return changed;
  }
};
