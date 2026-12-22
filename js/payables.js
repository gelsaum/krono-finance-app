import {getZonedDateTimeParts} from './utils/zonedDate.js';
/* ==========================================================================
   PAYABLES & INSTALLMENT AGREEMENTS (CONTAS A PAGAR / CREDIÁRIO)
   ========================================================================== */

import { ratesEngine } from './rates.js';
import { generateUUID, monthKey } from './utils/formatters.js';
import { addMonthsToDateOnly, roundForAsset, splitAmount } from './finance.js';

function todayIsoDate() {
  return getZonedDateTimeParts().dateStr;
}

function normalizeDueDate(raw) {
  if (!raw) return todayIsoDate();
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const parsed = new Date(s);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 10) : todayIsoDate();
}

export const payableMethods = {
  getPayables({ status = null, type = null } = {}) {
    const today = getZonedDateTimeParts(new Date(),this.notificationSettings?.timezone).dateStr;
    const list = Array.isArray(this.payables) ? this.payables : [];
    const enriched = list.map(p => {
      const installments = (p.installments || []).map(inst => {
        const effStatus = inst.status === 'pending' && inst.due_date && inst.due_date < today
          ? 'overdue'
          : inst.status;
        return { ...inst, effective_status: effStatus };
      });
      const hasOverdue = p.status !== 'paid' && p.status !== 'cancelled' && (
        installments.some(i => i.effective_status === 'overdue') ||
        (p.type === 'open_balance' && p.due_date && p.due_date < today && p.remaining_amount > 0)
      );
      return {
        ...p,
        installments,
        payments: p.payments || [],
        charges: p.charges || [],
        has_overdue: hasOverdue
      };
    });

    return enriched.filter(p => {
      if (type && p.type !== type) return false;
      if (status === 'open') return p.status === 'open' || p.status === 'partially_paid';
      if (status === 'overdue') return p.has_overdue;
      if (status && status !== 'all') return p.status === status;
      return true;
    });
  },

  getPayablesSummary(currency = null) {
    const baseCurr = currency || this.settings?.baseCurrency || 'PYG';
    const items = this.getPayables();

    const today = getZonedDateTimeParts(new Date(),this.notificationSettings?.timezone).dateStr;

    const currentMonth=today.slice(0,7);
    let totalOpen = 0;
    let dueThisMonth = 0;
    let overdueTotal = 0;
    let upcomingCount = 0;
    const monthlyProjection = {};

    for (const p of items) {
      if (p.status === 'paid' || p.status === 'cancelled') continue;
      totalOpen += ratesEngine.convert(p.remaining_amount, p.currency, baseCurr, baseCurr === 'PYG' ? 'sell' : 'mid');

      if (p.type === 'installment' && p.installments.length) {
        for (const inst of p.installments) {
          if (inst.status !== 'pending') continue;
          const valBase = ratesEngine.convert(inst.amount, p.currency, baseCurr, baseCurr === 'PYG' ? 'sell' : 'mid');
          const mKey = String(inst.due_date || '').slice(0, 7);
          if (mKey) monthlyProjection[mKey] = (monthlyProjection[mKey] || 0) + valBase;
          if (mKey === currentMonth) dueThisMonth += valBase;
          if (inst.due_date && inst.due_date < today) overdueTotal += valBase;
          else upcomingCount++;
        }
      } else if (p.remaining_amount > 0) {
        const valBase = ratesEngine.convert(p.remaining_amount, p.currency, baseCurr, baseCurr === 'PYG' ? 'sell' : 'mid');
        const mKey = String(p.due_date || currentMonth).slice(0, 7);
        monthlyProjection[mKey] = (monthlyProjection[mKey] || 0) + valBase;
        if (mKey === currentMonth) dueThisMonth += valBase;
        if (p.due_date && p.due_date < today) overdueTotal += valBase;
        else upcomingCount++;
      }
    }

    return {
      currency: baseCurr,
      totalOpen: roundForAsset(totalOpen, baseCurr),
      dueThisMonth: roundForAsset(dueThisMonth, baseCurr),
      overdueTotal: roundForAsset(overdueTotal, baseCurr),
      upcomingCount,
      monthlyProjection
    };
  },

  createPayable({
    title,
    type = 'open_balance',
    currency = null,
    total_amount,
    installment_count = 1,
    due_date = null,
    notes = '',
    asset_id = null,
    category_id = null
  }) {
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) throw new Error('Informe o nome ou estabelecimento da conta.');
    if (!['open_balance', 'installment'].includes(type)) throw new Error('Tipo de conta a pagar inválido.');
    const curr = String(currency || this.settings?.baseCurrency || 'PYG').toUpperCase();
    const total = roundForAsset(Number(total_amount), curr);
    if (!Number.isFinite(total) || total <= 0) throw new Error('Informe um valor total maior que zero.');

    const firstDue = normalizeDueDate(due_date);
    const count = type === 'installment' ? Math.max(2, Math.min(48, parseInt(installment_count, 10) || 2)) : 1;
    const now = new Date().toISOString();

    let installments = [];
    if (type === 'installment') {
      const slices = splitAmount(total, count, curr);
      installments = slices.map((amount, idx) => ({
        id: generateUUID(),
        installment_number: idx + 1,
        amount,
        due_date: addMonthsToDateOnly(firstDue, idx),
        status: 'pending',
        paid_at: null,
        transaction_id: null
      }));
    }

    if (!Array.isArray(this.payables)) this.payables = [];
    const payable = {
      id: generateUUID(),
      title: cleanTitle,
      type,
      currency: curr,
      total_amount: total,
      remaining_amount: total,
      installment_count: count,
      status: 'open',
      due_date: firstDue,
      asset_id: asset_id || null,
      category_id: category_id || null,
      notes: String(notes || '').trim(),
      installments,
      payments: [],
      charges: [],
      created_at: now,
      updated_at: now
    };
    this.payables.unshift(payable);
    this.save();
    return payable;
  },

  addPayableCharge(payableId, { amount, note = '' }) {
    const p = (this.payables || []).find(x => x.id === payableId);
    if (!p) throw new Error('Conta a pagar não encontrada.');
    if (p.type !== 'open_balance') throw new Error('Acréscimo só é permitido em Conta Aberta / Fiado.');
    if (p.status === 'cancelled') throw new Error('Conta cancelada não aceita acréscimos.');

    const addVal = roundForAsset(Number(amount), p.currency);
    if (!Number.isFinite(addVal) || addVal <= 0) throw new Error('Informe um valor de acréscimo válido.');

    p.total_amount = roundForAsset(p.total_amount + addVal, p.currency);
    p.remaining_amount = roundForAsset(p.remaining_amount + addVal, p.currency);
    p.status = (p.payments || []).length > 0 ? 'partially_paid' : 'open';
    if (!Array.isArray(p.charges)) p.charges = [];
    p.charges.push({
      id: generateUUID(),
      amount: addVal,
      note: String(note || '').trim(),
      at: new Date().toISOString()
    });
    p.updated_at = new Date().toISOString();
    this.save();
    return p;
  },

  updatePayable(payableId, patch = {}) {
    const p = (this.payables || []).find(x => x.id === payableId);
    if (!p) throw new Error('Conta a pagar não encontrada.');
    if (patch.title !== undefined) {
      const t = String(patch.title || '').trim();
      if (!t) throw new Error('Informe um título válido.');
      p.title = t;
    }
    if (patch.notes !== undefined) p.notes = String(patch.notes || '').trim();
    if (patch.due_date !== undefined) p.due_date = normalizeDueDate(patch.due_date);
    p.updated_at = new Date().toISOString();
    this.save();
    return p;
  },

  cancelPayable(payableId) {
    const p = (this.payables || []).find(x => x.id === payableId);
    if (!p) throw new Error('Conta a pagar não encontrada.');
    p.status = 'cancelled';
    for (const inst of (p.installments || [])) {
      if (inst.status === 'pending') inst.status = 'cancelled';
    }
    p.updated_at = new Date().toISOString();
    this.save();
    return p;
  },

  payPayable(payableId, { accountId, amount = null, installmentId = null, date = null, categoryId = null, note = '' }) {
    const p = (this.payables || []).find(x => x.id === payableId);
    if (!p) throw new Error('Conta a pagar não encontrada.');
    if (p.status === 'paid' || p.status === 'cancelled') throw new Error('Esta conta já está quitada ou cancelada.');

    const acc = this.accounts.find(a => a.id === accountId && !a.archived);
    if (!acc) throw new Error('Selecione uma conta ou carteira ativa para debitar o pagamento.');

    let targetInst = null;
    let payAmount = amount != null ? roundForAsset(Number(amount), p.currency) : p.remaining_amount;

    if (p.type === 'installment') {
      targetInst = installmentId
        ? p.installments.find(i => i.id === installmentId)
        : p.installments.find(i => i.status === 'pending');
      if (!targetInst) throw new Error('Nenhuma parcela pendente encontrada.');
      if (targetInst.status !== 'pending') throw new Error('Esta parcela já foi paga ou cancelada.');
      payAmount = targetInst.amount;
    } else {
      if (!Number.isFinite(payAmount) || payAmount <= 0) throw new Error('Informe um valor de abatimento válido.');
      if (payAmount > p.remaining_amount) {
        throw new Error('O valor do abatimento não pode exceder o saldo restante.');
      }
    }

    const accountAsset = acc.default_currency;
    const debitAmount = accountAsset === p.currency
      ? payAmount
      : ratesEngine.convert(payAmount, p.currency, accountAsset, accountAsset === 'PYG' ? 'sell' : 'mid');

    if (!Number.isFinite(debitAmount) || debitAmount <= 0) {
      throw new Error('Não foi possível converter o pagamento para a moeda da conta.');
    }

    const txDateIso = date
      ? new Date(`${normalizeDueDate(date)}T12:00:00`).toISOString()
      : new Date().toISOString();

    const txNote = note
      ? String(note).trim()
      : targetInst
        ? `Parcela ${targetInst.installment_number}/${p.installment_count} • ${p.title}`
        : `Abatimento • ${p.title}`;

    // Atomic update: create real transaction & update payable in the same save()
    const createdTx = this.createTransaction({
      asset_id: p.asset_id,
      tx_type: 'EXPENSE',
      account_from_id: acc.id,
      asset_from: accountAsset,
      amount_from: debitAmount,
      category_id: categoryId || p.category_id || null,
      tags: ['#crediario'],
      note: txNote,
      tx_date: txDateIso,
      payable_id: p.id,
      payable_installment_id: targetInst ? targetInst.id : null
    });

    this.transactions.unshift(createdTx);
    this.applyBalanceChange(createdTx);

    const now = new Date().toISOString();
    if (targetInst) {
      targetInst.status = 'paid';
      targetInst.paid_at = txDateIso;
      targetInst.transaction_id = createdTx.id;
    }

    if (!Array.isArray(p.payments)) p.payments = [];
    p.payments.push({
      id: generateUUID(),
      amount: payAmount,
      currency: p.currency,
      account_id: acc.id,
      installment_id: targetInst ? targetInst.id : null,
      transaction_id: createdTx.id,
      paid_at: txDateIso,
      note: txNote
    });

    p.remaining_amount = roundForAsset(Math.max(0, p.remaining_amount - payAmount), p.currency);
    p.status = p.remaining_amount <= 0 ? 'paid' : 'partially_paid';
    p.updated_at = now;

    this.save();
    return { payable: p, transaction: createdTx, installment: targetInst };
  },

  revertPayablePaymentByTransactionId(txId) {
    if (!txId || !Array.isArray(this.payables)) return false;
    let changed = false;
    for (const p of this.payables) {
      const payments = Array.isArray(p.payments) ? p.payments : [];
      const matching = payments.filter(pay => pay.transaction_id === txId);
      if (!matching.length) continue;

      const restoredAmount = matching.reduce((sum, pay) => sum + (Number(pay.amount) || 0), 0);
      p.payments = payments.filter(pay => pay.transaction_id !== txId);

      for (const inst of (p.installments || [])) {
        if (inst.transaction_id === txId) {
          inst.status = 'pending';
          inst.paid_at = null;
          inst.transaction_id = null;
        }
      }

      if (p.status !== 'cancelled') {
        p.remaining_amount = roundForAsset(Math.min(p.total_amount, p.remaining_amount + restoredAmount), p.currency);
        p.status = p.payments.length > 0 && p.remaining_amount < p.total_amount ? 'partially_paid' : 'open';
      }
      p.updated_at = new Date().toISOString();
      changed = true;
    }
    return changed;
  }
};
