import { PeopleView, personOptions } from './peopleView.js';
import {today} from '../planning.js';
/* ==========================================================================
   PAYABLES VIEW (CONTAS A PAGAR, FIADO & PARCELAMENTOS)
   ========================================================================== */

import { store } from '../store.js';
import { escapeHtml as h, formatCurrency as money, parseFlexibleNumber as num } from '../utils/formatters.js';
import { t,tr,localDay } from '../utils/i18n.js';

const el = id => document.getElementById(id);

function selectGroupButton(group, button) {
  group.querySelectorAll('button').forEach(candidate => {
    const active = candidate === button;
    candidate.classList.toggle('active', active);
    candidate.setAttribute('aria-pressed', String(active));
  });
}

function renderPendingSummary(prefix, count, overdueTotal, currency) {
  el(`${prefix}-kpi-upcoming`).textContent = String(count);
  const overdue = el(`${prefix}-kpi-overdue`);
  overdue.textContent = overdueTotal > 0 ? t('payables.overdue_amount', { amount: money(overdueTotal, currency) }) : '';
  overdue.hidden = overdueTotal <= 0;
}

export class PayablesView {
  constructor(app) {
    this.app = app;
    this.viewMode = 'payables';
    this.filterStatus = 'open';
    this.receivableFilter = 'open';
    this.activePayableId = null;
    this.activeInstallmentId = null;
    this.activeReceivableId = null;
    this.mountSheets();
    this.bindEvents();
    this.people = new PeopleView(this);
    el('new-rec-person').onchange = () => {
      el('new-rec-debtor').hidden = !!el('new-rec-person').value;
    };
  }

  mountSheets() {
    const backdrop = el('modal-backdrop');
    if (!backdrop || el('add-payable-sheet')) return;

    backdrop.insertAdjacentHTML('beforeend', `
      <div id="add-payable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 data-i18n="payables.form_title">Nova conta / parcelamento</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <form id="add-payable-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label" data-i18n="payables.form_type">Modalidade</span>
            <select id="new-payable-type" class="form-select">
              <option value="open_balance" data-i18n="payables.form_fiado">Conta aberta / Fiado (pagamentos parciais)</option>
              <option value="installment" data-i18n="payables.form_installment">Compra / serviço parcelado (ex.: 3x)</option>
            </select>
          </label>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.merchant">Estabelecimento ou Descrição *</span>
            <input id="new-payable-title" type="text" class="form-input" required maxlength="100" placeholder="Ex: Mercado Bairro, Oficina Carro">
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label" data-i18n="plan.currency">Moeda</span>
              <select id="new-payable-currency" class="form-select">
                <option value="PYG">Guaraní (PYG)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="BRL">Real (BRL)</option>
              </select>
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.total">Valor Total *</span>
              <input id="new-payable-amount" type="text" inputmode="decimal" class="form-input" required placeholder="Ex: 1.000.000">
            </label>
          </div>
          <div class="form-row">
            <label id="new-payable-count-wrap" class="form-group" hidden>
              <span class="form-label" data-i18n="plan.count">Nº de Parcelas</span>
              <input id="new-payable-count" type="number" min="2" max="48" value="3" class="form-input">
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.firstDue">Primeiro Vencimento</span>
              <input id="new-payable-due" type="date" class="form-input">
            </label>
          </div>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.notes">Observações (opcional)</span>
            <input id="new-payable-notes" type="text" class="form-input" placeholder="Ex: Peças e mão de obra">
          </label>
          <button type="submit" class="btn-primary" data-i18n="payables.form_save">Registrar compromisso</button>
        </form>
      </div>

      <div id="pay-payable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 id="pay-payable-title">Registrar Pagamento</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <p id="pay-payable-caption" class="muted"></p>
        <form id="pay-payable-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label" data-i18n="plan.debit">Debitar da Conta / Carteira *</span>
            <select id="pay-payable-account" class="form-select" required></select>
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label" data-i18n="plan.amount">Valor do Pagamento *</span>
              <input id="pay-payable-amount" type="text" inputmode="decimal" class="form-input" required>
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.date">Data</span>
              <input id="pay-payable-date" type="date" class="form-input">
            </label>
          </div>
          <button type="submit" class="btn-primary" data-i18n="plan.confirmPayment">Confirmar Pagamento</button>
        </form>
      </div>

      <div id="charge-payable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3>Acrescentar Valor na Conta</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <p id="charge-payable-caption" class="muted"></p>
        <form id="charge-payable-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label" data-i18n="plan.extra">Valor Adicional *</span>
            <input id="charge-payable-amount" type="text" inputmode="decimal" class="form-input" required>
          </label>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.description">Descrição (opcional)</span>
            <input id="charge-payable-note" type="text" class="form-input" placeholder="Ex: Nova compra no fiado">
          </label>
          <button type="submit" class="btn-primary" data-i18n="plan.addBalance">Adicionar ao Saldo</button>
        </form>
      </div>

      <div id="add-receivable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 data-i18n="payables.form_receivable_title">Nova conta a receber</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <form id="add-receivable-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label" data-i18n="plan.title">Descrição *</span>
            <input id="new-rec-title" type="text" class="form-input" required maxlength="100" placeholder="Ex: Empréstimo João, Projeto Site">
          </label>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.debtor">Devedor / Cliente (opcional)</span>
            <select id="new-rec-person" class="form-select"></select>
          </label>
          <label class="form-group">
            <input id="new-rec-debtor" type="text" class="form-input" maxlength="80" placeholder="Ex: João Silva">
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label" data-i18n="plan.currency">Moeda</span>
              <select id="new-rec-currency" class="form-select">
                <option value="PYG">Guaraní (PYG)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="BRL">Real (BRL)</option>
              </select>
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.total">Valor Total *</span>
              <input id="new-rec-amount" type="text" inputmode="decimal" class="form-input" required placeholder="Ex: 500.000 ou 150">
            </label>
          </div>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.expected">Previsão de Recebimento</span>
            <input id="new-rec-due" type="date" class="form-input">
          </label>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.notes">Observações (opcional)</span>
            <input id="new-rec-notes" type="text" class="form-input" placeholder="Ex: Combinado para sexta-feira">
          </label>
          <button type="submit" class="btn-primary" data-i18n="payables.form_receivable_save">Registrar conta a receber</button>
        </form>
      </div>

      <div id="receive-receivable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 data-i18n="plan.receipt">Registrar Recebimento</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <p id="receive-rec-caption" class="muted"></p>
        <form id="receive-rec-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label" data-i18n="plan.credit">Creditar na Conta / Carteira *</span>
            <select id="receive-rec-account" class="form-select" required></select>
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label" data-i18n="plan.received">Valor Recebido *</span>
              <input id="receive-rec-amount" type="text" inputmode="decimal" class="form-input" required>
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.date">Data</span>
              <input id="receive-rec-date" type="date" class="form-input">
            </label>
          </div>
          <label id="actual-wrap" class="form-group"><span id="actual-label" class="form-label"></span><input class="form-input" id="actual-credit" inputmode="decimal"></label>
          <button type="submit" class="btn-primary" data-i18n="plan.confirmReceipt">Confirmar Recebimento</button>
        </form>
      </div>
    `);

    backdrop.querySelectorAll('#add-payable-sheet .sheet-close-btn, #pay-payable-sheet .sheet-close-btn, #charge-payable-sheet .sheet-close-btn, #add-receivable-sheet .sheet-close-btn, #receive-receivable-sheet .sheet-close-btn')
      .forEach(btn => btn.addEventListener('click', () => this.app.modals.closeAll()));
  }

  bindEvents() {
    const modeSwitch = el('payables-mode-switch');
    if (modeSwitch) {
      modeSwitch.addEventListener('click', e => {
        const chip = e.target.closest('[data-payables-mode]');
        if (!chip) return;
        this.viewMode = chip.dataset.payablesMode;
        selectGroupButton(modeSwitch, chip);
        if (el('payables-pane')) el('payables-pane').hidden = this.viewMode !== 'payables';
        if (el('receivables-pane')) el('receivables-pane').hidden = this.viewMode !== 'receivables';
        this.render();
      });
    }

    el('btn-add-receivable')?.addEventListener('click', () => this.openAddReceivableModal());

    el('receivables-filter-bar')?.addEventListener('click', e => {
      const chip = e.target.closest('[data-receivable-filter]');
      if (!chip) return;
      this.receivableFilter = chip.dataset.receivableFilter;
      selectGroupButton(e.currentTarget, chip);
      this.renderReceivables();
    });

    el('add-receivable-form')?.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const curr = el('new-rec-currency').value || store.settings.baseCurrency || 'PYG';
        const total = num(el('new-rec-amount').value, curr);
        store.createReceivable({
          title: el('new-rec-title').value,
          person_id: el('new-rec-person').value || null,
          debtor: el('new-rec-debtor').value,
          currency: curr,
          total_amount: total,
          due_date: el('new-rec-due').value || null,
          notes: el('new-rec-notes').value
        });
        e.target.reset();
        this.app.modals.closeAll();
        this.app.showToast('Conta a receber cadastrada (sem alterar seu saldo atual).', 'success');
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
    });

    el('receive-rec-form')?.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const r = store.getReceivables().find(x => x.id === this.activeReceivableId);
        if (!r) throw new Error('Conta a receber não encontrada.');
        const amt = num(el('receive-rec-amount').value, r.currency);
        store.receiveReceivable(this.activeReceivableId, {
          accountId: el('receive-rec-account').value,
          actualCredit: el('actual-credit').required ? num(el('actual-credit').value,el('actual-credit').dataset.currency) : null,
          amount: amt,
          date: el('receive-rec-date').value || null
        });
        this.app.modals.closeAll();
        this.app.showToast('Recebimento creditado no extrato!', 'success');
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
    });

    el('receivables-list')?.addEventListener('click', e => {
      const recBtn = e.target.closest('[data-receive-rec]');
      if (recBtn) {
        this.openReceiveModal(recBtn.dataset.receiveRec);
        return;
      }
      const cancelBtn = e.target.closest('[data-cancel-rec]');
      if (cancelBtn) {
        if (!confirm('Cancelar este valor a receber? Recebimentos já creditados permanecem no extrato.')) return;
        try {
          store.cancelReceivable(cancelBtn.dataset.cancelRec);
          this.app.showToast('Conta a receber cancelada.', 'info');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      }
    });

    el('btn-add-fiado')?.addEventListener('click', () => this.openAddPayableModal());
    el('btn-add-payable')?.addEventListener('click', () => this.openAddPayableModal('installment'));

    const typeSel = el('new-payable-type');
    if (typeSel) {
      typeSel.addEventListener('change', () => {
        const countWrap = el('new-payable-count-wrap');
        if (countWrap) countWrap.hidden = typeSel.value !== 'installment';
      });
    }

    const filters = el('payables-filter-bar');
    if (filters) {
      filters.addEventListener('click', e => {
        const chip = e.target.closest('[data-payable-filter]');
        if (!chip) return;
        this.filterStatus = chip.dataset.payableFilter;
        selectGroupButton(filters, chip);
        this.render();
      });
    }

    const addForm = el('add-payable-form');
    if (addForm) {
      addForm.addEventListener('submit', e => {
        e.preventDefault();
        try {
          const curr = el('new-payable-currency').value || store.settings.baseCurrency || 'PYG';
          const type = el('new-payable-type').value;
          const total = num(el('new-payable-amount').value, curr);
          store.createPayable({
            asset_id: el('payable-property')?.value || null,
            title: el('new-payable-title').value,
            type,
            currency: curr,
            total_amount: total,
            installment_count: parseInt(el('new-payable-count').value, 10) || 3,
            due_date: el('new-payable-due').value || null,
            notes: el('new-payable-notes').value
          });
          addForm.reset();
          this.app.modals.closeAll();
          this.app.showToast('Compromisso cadastrado sem alterar seu saldo atual.', 'success');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    }

    const payForm = el('pay-payable-form');
    if (payForm) {
      payForm.addEventListener('submit', e => {
        e.preventDefault();
        try {
          const p = store.getPayables().find(x => x.id === this.activePayableId);
          if (!p) throw new Error('Conta não encontrada.');
          const amt = num(el('pay-payable-amount').value, p.currency);
          store.payPayable(this.activePayableId, {
            accountId: el('pay-payable-account').value,
            amount: amt,
            installmentId: this.activeInstallmentId,
            date: el('pay-payable-date').value || null
          });
          this.app.modals.closeAll();
          this.app.showToast('Pagamento registrado no extrato!', 'success');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    }

    const chargeForm = el('charge-payable-form');
    if (chargeForm) {
      chargeForm.addEventListener('submit', e => {
        e.preventDefault();
        try {
          const p = store.getPayables().find(x => x.id === this.activePayableId);
          if (!p) throw new Error('Conta não encontrada.');
          const amt = num(el('charge-payable-amount').value, p.currency);
          store.addPayableCharge(this.activePayableId, {
            amount: amt,
            note: el('charge-payable-note').value
          });
          chargeForm.reset();
          this.app.modals.closeAll();
          this.app.showToast('Valor acrescentado à conta aberta.', 'success');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
      });
    }

    const listEl = el('payables-list');
    if (listEl) {
      listEl.addEventListener('click', e => {
        const payBtn = e.target.closest('[data-pay-payable]');
        if (payBtn) {
          this.openPayModal(payBtn.dataset.payPayable, payBtn.dataset.installmentId || null);
          return;
        }
        const chargeBtn = e.target.closest('[data-charge-payable]');
        if (chargeBtn) {
          this.openChargeModal(chargeBtn.dataset.chargePayable);
          return;
        }
        const cancelBtn = e.target.closest('[data-cancel-payable]');
        if (cancelBtn) {
          if (!confirm('Cancelar este compromisso pendente? Pagamentos já realizados permanecem no extrato.')) return;
          try {
            store.cancelPayable(cancelBtn.dataset.cancelPayable);
            this.app.showToast('Compromisso cancelado.', 'info');
          } catch (err) {
            this.app.showToast(err.message, 'error');
          }
        }
      });
    }
  }

  openAddPayableModal(type = 'open_balance') {
    const currSel = el('new-payable-currency');
    if (currSel) currSel.value = ['USD','BRL'].includes(store.settings.baseCurrency)?store.settings.baseCurrency:'PYG';
    const dueEl = el('new-payable-due');
    if (dueEl) dueEl.value = today(store);
    const typeSel = el('new-payable-type');
    if (typeSel) {
      typeSel.value = type;
      typeSel.dispatchEvent(new Event('change'));
    }
    this.app.modals.openSheet('add-payable-sheet');
  }

  openPayModal(payableId, installmentId = null) {
    const p = store.getPayables().find(x => x.id === payableId);
    if (!p) return;
    this.activePayableId = payableId;
    this.activeInstallmentId = installmentId;

    const accSel = el('pay-payable-account');
    const activeAccs = store.accounts.filter(a => !a.archived);
    if (accSel) {
      accSel.innerHTML = activeAccs.map(a => `<option value="${h(a.id)}">${h(a.name)} (${h(a.default_currency)})</option>`).join('');
    }
    const inst = installmentId ? p.installments.find(i => i.id === installmentId) : null;
    const defaultAmount = inst ? inst.amount : p.remaining_amount;
    el('pay-payable-title').textContent = inst ? `${tr("Pagar Parcela","Pagar cuota","Pay installment")} ${inst.installment_number}/${p.installment_count}` : tr('Abater Conta Aberta','Abonar cuenta','Pay open tab');
    el('pay-payable-caption').textContent = `${p.title} • ${tr("Restante:","Restante:","Remaining:")} ${money(p.remaining_amount, p.currency)}`;
    const amtEl = el('pay-payable-amount');
    amtEl.value = String(defaultAmount);
    amtEl.readOnly = Boolean(inst);
    el('pay-payable-date').value = today(store);
    this.app.modals.openSheet('pay-payable-sheet');
  }

  openChargeModal(payableId) {
    const p = store.getPayables().find(x => x.id === payableId);
    if (!p) return;
    this.activePayableId = payableId;
    el('charge-payable-caption').textContent = `${p.title} • Saldo atual: ${money(p.remaining_amount, p.currency)}`;
    this.app.modals.openSheet('charge-payable-sheet');
  }

  openAddReceivableModal() {
    const person = el('new-rec-person');
    person.innerHTML = personOptions(this.people.selected, tr('Digitar nome ou deixar em branco','Escribir nombre o dejar en blanco','Enter a name or leave blank'));
    person.onchange();
    const currSel = el('new-rec-currency');
    if (currSel) currSel.value = ['USD','BRL'].includes(store.settings.baseCurrency)?store.settings.baseCurrency:'PYG';
    const dueEl = el('new-rec-due');
    if (dueEl) dueEl.value = today(store);
    this.app.modals.openSheet('add-receivable-sheet');
  }

  openReceiveModal(receivableId) {
    const r = store.getReceivables().find(x => x.id === receivableId);
    if (!r) return;
    this.activeReceivableId = receivableId;
    const accSel = el('receive-rec-account');
    const activeAccs = store.accounts.filter(a => !a.archived);
    if (accSel) {
      accSel.innerHTML = activeAccs.map(a => `<option value="${h(a.id)}">${h(a.name)} (${h(a.default_currency)})</option>`).join('');
    }
    const matching = activeAccs.filter(a => a.default_currency === r.currency);
    const same = matching.find(a => a.id === r.destination_id) || matching.find(a => a.type === 'FIAT_BANK') || matching[0];
    if (same) accSel.value = same.id;
    accSel.onchange = () => {
      const currency = activeAccs.find(a => a.id === accSel.value)?.default_currency;
      const input = el('actual-credit');
      input.value = '';
      input.dataset.currency = currency;
      input.required = !!currency && currency !== r.currency;
      el('actual-wrap').style.display = input.required ? '' : 'none';
      el('actual-label').textContent = 'Valor líquido que entrou na conta em ' + currency;
    };
    accSel.onchange();
    el('receive-rec-caption').textContent = `${r.title}${r.debtor ? ' • ' + r.debtor : ''} • ${tr("Restante:","Restante:","Remaining:")} ${money(r.remaining_amount, r.currency)}`;
    el('receive-rec-amount').value = String(r.remaining_amount);
    el('receive-rec-date').value = today(store);
    this.app.modals.openSheet('receive-receivable-sheet');
  }

  renderReceivables() {
    const listEl = el('receivables-list');
    if (!listEl || typeof store.getReceivablesSummary !== 'function') return;

    this.people.render();
    const summary = store.getReceivablesSummary(null, this.people.selected);
    if (el('receivables-kpi-open')) el('receivables-kpi-open').textContent = money(summary.totalToReceive, summary.currency);
    if (el('receivables-kpi-month')) el('receivables-kpi-month').textContent = money(summary.expectedThisMonth, summary.currency);
    renderPendingSummary('receivables', summary.pendingCount, summary.overdueTotal, summary.currency);

    const items = store.getReceivables({ status: this.receivableFilter })
      .filter(r => !this.people.selected || this.people.selected === r.person_id);
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state" style="padding: 24px; text-align: center; color: var(--text-muted);">${h(t('payables.empty_receive'))}</div>`;
      return;
    }

    listEl.innerHTML = items.map(r => {
      const receivedVal = Math.max(0, r.total_amount - r.remaining_amount);
      const pct = r.total_amount > 0 ? Math.min(100, Math.round((receivedVal / r.total_amount) * 100)) : 0;
      const done = r.status === 'received' || r.status === 'cancelled';
      const statusBadge = r.status === 'cancelled'
        ? '<span class="payable-badge">'+tr("Cancelada","Cancelada","Cancelled")+'</span>'
        : r.status === 'received'
        ? '<span class="payable-badge paid">'+tr("Recebida","Cobrada","Received")+'</span>'
        : r.has_overdue
          ? '<span class="payable-badge overdue">'+tr("Vencida","Vencida","Overdue")+'</span>'
          : '<span class="payable-badge pending">'+tr("A receber","Por cobrar","Receivable")+'</span>';

      return `
        <article class="payable-card${done ? ' is-paid' : ''}" data-receivable-id="${h(r.id)}">
          <div class="payable-card-head">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <h3 class="payable-title">${h(r.title)}</h3>
                ${statusBadge}
              </div>
              <div class="payable-meta">${r.debtor ? h(r.debtor) + ' • ' : ''}${tr("Prev.:","Prev.","Expected")} ${h(localDay(r.due_date) || '—')}${r.notes ? ' • ' + h(r.notes) : ''}</div>
            </div>
            <div class="payable-amounts">
              <div class="payable-remaining text-emerald sensitive-data">${h(money(r.status === 'cancelled' ? 0 : r.remaining_amount, r.currency))}</div>
              <div class="payable-total-sub sensitive-data">Total: ${h(money(r.total_amount, r.currency))}</div>
            </div>
          </div>
          <div class="payable-meta" style="display:flex;justify-content:space-between;">
            <span class="sensitive-data">${tr("Recebido:","Cobrado:","Received:")} ${h(money(receivedVal, r.currency))}</span>
            <span>${pct}%</span>
          </div>
          <div class="payable-progress-track"><div class="payable-progress-fill" style="width:${pct}%"></div></div>
          ${r.charge_transaction_id ? '' : `<select class="form-select person-link" aria-label="${tr('Vincular pessoa','Vincular persona','Link person')} · ${h(r.title)}" data-link-person="${h(r.id)}">
            ${personOptions(r.person_id, r.person_id ? tr('Desvincular','Desvincular','Unlink') : tr('Vincular pessoa','Vincular persona','Link person'))}
          </select>`}
          ${(r.payments || []).length ? `
            <details class="payable-details">
              <summary>${tr("Histórico de recebimentos","Historial de cobros","Receipt history")} (${r.payments.length})</summary>
              <div class="payable-sublist">
                ${r.payments.map(pay => `
                  <div class="payable-subrow">
                    <span>${h(String(pay.received_at || '').slice(0, 10))} • ${h(pay.note || 'Recebimento')}</span>
                    <strong class="text-emerald sensitive-data">+${h(money(pay.amount, r.currency))}</strong>
                  </div>
                `).join('')}
              </div>
            </details>
          ` : ''}
          ${!done ? `
            <div class="payable-actions">
              <button type="button" class="btn-secondary" data-receive-rec="${h(r.id)}">${h(t('payables.record_receipt'))}</button>
              <button type="button" class="btn-secondary payable-action-quiet" data-cancel-rec="${h(r.id)}">${h(t('payables.cancel'))}</button>
            </div>
          ` : ''}
        </article>
      `;
    }).join('');
  }

  render() {
    if (this.viewMode === 'receivables') {
      this.renderReceivables();
      return;
    }
    const listEl = el('payables-list');
    if (!listEl) return;

    const summary = store.getPayablesSummary();
    if (el('payables-kpi-open')) el('payables-kpi-open').textContent = money(summary.totalOpen, summary.currency);
    if (el('payables-kpi-month')) el('payables-kpi-month').textContent = money(summary.dueThisMonth, summary.currency);
    renderPendingSummary('payables', summary.upcomingCount, summary.overdueTotal, summary.currency);

    const items = store.getPayables({ status: this.filterStatus });
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state" style="padding: 24px; text-align: center; color: var(--text-muted);">${h(t('payables.empty_pay'))}</div>`;
      return;
    }

    listEl.innerHTML = items.map(p => {
      const paidVal = Math.max(0, p.total_amount - p.remaining_amount);
      const pct = p.total_amount > 0 ? Math.min(100, Math.round((paidVal / p.total_amount) * 100)) : 0;
      const isPaidOrCancelled = p.status === 'paid' || p.status === 'cancelled';

      let bodyHtml = '';
      if (p.type === 'installment') {
        const paidCount = p.installments.filter(i => i.status === 'paid').length;
        bodyHtml = `
          <div class="payable-meta" style="display:flex;justify-content:space-between;">
            <span>${tr("Parcelamento (","Cuotas (","Installments (")}${paidCount}/${p.installment_count}${tr(" pagas)"," pagadas)"," paid)")}</span>
            <span>${pct}%</span>
          </div>
          <div class="payable-progress-track"><div class="payable-progress-fill" style="width:${pct}%"></div></div>
          <details class="payable-details">
            <summary>${tr("Ver parcelas","Ver cuotas","View installments")} (${p.installments.length})</summary>
            <div class="payable-sublist">
              ${p.installments.map(inst => {
                const badgeClass = inst.effective_status === 'paid' ? 'paid' : (inst.effective_status === 'overdue' ? 'overdue' : 'pending');
                const badgeLabel = inst.effective_status === 'paid' ? tr('Paga','Pagada','Paid') : (inst.effective_status === 'overdue' ? tr('Vencida','Vencida','Overdue') : tr('Pendente','Pendiente','Pending'));
                return `
                  <div class="payable-subrow">
                    <div>
                      <strong>${inst.installment_number}/${p.installment_count}</strong> • <span>${h(localDay(inst.due_date))}</span>
                      <span class="payable-badge ${badgeClass}">${badgeLabel}</span>
                    </div>
                    <div class="payable-installment-action">
                      <strong class="sensitive-data">${h(money(inst.amount, p.currency))}</strong>
                      ${inst.status === 'pending' && !isPaidOrCancelled ? `<button type="button" class="btn-secondary" data-pay-payable="${h(p.id)}" data-installment-id="${h(inst.id)}">${h(t('payables.pay_installment'))}</button>` : ''}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </details>
        `;
      } else {
        bodyHtml = `
          <div class="payable-meta" style="display:flex;justify-content:space-between;">
            <span>${tr("Conta Aberta / Fiado • Pago","Cuenta abierta / Fiado • Pagado","Open tab • Paid")}: ${h(money(paidVal, p.currency))}</span>
            <span>${pct}%</span>
          </div>
          <div class="payable-progress-track"><div class="payable-progress-fill" style="width:${pct}%"></div></div>
          ${(p.payments || []).length ? `
            <details class="payable-details">
              <summary>${tr("Histórico de abatimentos","Historial de pagos","Payment history")} (${p.payments.length})</summary>
              <div class="payable-sublist">
                ${p.payments.map(pay => `
                  <div class="payable-subrow">
                    <span>${h(String(pay.paid_at || '').slice(0, 10))} • ${h(pay.note || 'Abatimento')}</span>
                    <strong class="text-emerald sensitive-data">-${h(money(pay.amount, p.currency))}</strong>
                  </div>
                `).join('')}
              </div>
            </details>
          ` : ''}
        `;
      }

      const statusBadge = p.status === 'paid'
        ? '<span class="payable-badge paid">'+tr("Quitada","Pagada","Paid")+'</span>'
        : p.has_overdue
          ? '<span class="payable-badge overdue">'+tr("Vencida","Vencida","Overdue")+'</span>'
          : '<span class="payable-badge pending">'+tr("Em aberto","Pendiente","Open")+'</span>';

      return `
        <article class="payable-card${isPaidOrCancelled ? ' is-paid' : ''}" data-payable-id="${h(p.id)}">
          <div class="payable-card-head">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <h3 class="payable-title">${h(p.title)}</h3>
                ${statusBadge}
              </div>
              <div class="payable-meta">${tr("Venc.:","Vence","Due")} ${h(localDay(p.due_date) || '—')}${p.notes ? ' • ' + h(p.notes) : ''}</div>
            </div>
            <div class="payable-amounts">
              <div class="payable-remaining sensitive-data">${h(money(p.remaining_amount, p.currency))}</div>
              <div class="payable-total-sub">Total: ${h(money(p.total_amount, p.currency))}</div>
            </div>
          </div>
          ${bodyHtml}
          ${!isPaidOrCancelled ? `
            <div class="payable-actions">
              ${p.type === 'open_balance' ? `<button type="button" class="btn-secondary" data-pay-payable="${h(p.id)}">${h(t('payables.apply_payment'))}</button><button type="button" class="btn-secondary" data-charge-payable="${h(p.id)}">${h(t('payables.add_charge'))}</button>` : ''}
              <button type="button" class="btn-secondary payable-action-quiet" data-cancel-payable="${h(p.id)}">${h(t('payables.cancel'))}</button>
            </div>
          ` : ''}
        </article>
      `;
    }).join('');
  }
}
