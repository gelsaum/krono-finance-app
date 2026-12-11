/* ==========================================================================
   PAYABLES VIEW (CONTAS A PAGAR, FIADO & PARCELAMENTOS)
   ========================================================================== */

import { store } from '../store.js';
import { escapeHtml as h, formatCurrency as money, parseFlexibleNumber as num } from '../utils/formatters.js';

const el = id => document.getElementById(id);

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
  }

  mountSheets() {
    const backdrop = el('modal-backdrop');
    if (!backdrop || el('add-payable-sheet')) return;

    backdrop.insertAdjacentHTML('beforeend', `
      <div id="add-payable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3>Nova Conta / Parcelamento</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <form id="add-payable-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label">Modalidade</span>
            <select id="new-payable-type" class="form-select">
              <option value="open_balance">Conta Aberta / Fiado (pagamentos parciais)</option>
              <option value="installment">Compra / Serviço Parcelado (ex: 3x)</option>
            </select>
          </label>
          <label class="form-group">
            <span class="form-label">Estabelecimento ou Descrição *</span>
            <input id="new-payable-title" type="text" class="form-input" required maxlength="100" placeholder="Ex: Mercado Bairro, Oficina Carro">
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label">Moeda</span>
              <select id="new-payable-currency" class="form-select">
                <option value="PYG">Guaraní (PYG)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="BRL">Real (BRL)</option>
              </select>
            </label>
            <label class="form-group">
              <span class="form-label">Valor Total *</span>
              <input id="new-payable-amount" type="text" inputmode="decimal" class="form-input" required placeholder="Ex: 1.000.000">
            </label>
          </div>
          <div class="form-row">
            <label id="new-payable-count-wrap" class="form-group" hidden>
              <span class="form-label">Nº de Parcelas</span>
              <input id="new-payable-count" type="number" min="2" max="48" value="3" class="form-input">
            </label>
            <label class="form-group">
              <span class="form-label">Primeiro Vencimento</span>
              <input id="new-payable-due" type="date" class="form-input">
            </label>
          </div>
          <label class="form-group">
            <span class="form-label">Observações (opcional)</span>
            <input id="new-payable-notes" type="text" class="form-input" placeholder="Ex: Peças e mão de obra">
          </label>
          <button type="submit" class="btn-primary">Registrar Compromisso</button>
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
            <span class="form-label">Debitar da Conta / Carteira *</span>
            <select id="pay-payable-account" class="form-select" required></select>
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label">Valor do Pagamento *</span>
              <input id="pay-payable-amount" type="text" inputmode="decimal" class="form-input" required>
            </label>
            <label class="form-group">
              <span class="form-label">Data</span>
              <input id="pay-payable-date" type="date" class="form-input">
            </label>
          </div>
          <button type="submit" class="btn-primary">Confirmar Pagamento</button>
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
            <span class="form-label">Valor Adicional *</span>
            <input id="charge-payable-amount" type="text" inputmode="decimal" class="form-input" required>
          </label>
          <label class="form-group">
            <span class="form-label">Descrição (opcional)</span>
            <input id="charge-payable-note" type="text" class="form-input" placeholder="Ex: Nova compra no fiado">
          </label>
          <button type="submit" class="btn-primary">Adicionar ao Saldo</button>
        </form>
      </div>

      <div id="add-receivable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3>Nova Conta a Receber</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <form id="add-receivable-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label">Descrição *</span>
            <input id="new-rec-title" type="text" class="form-input" required maxlength="100" placeholder="Ex: Empréstimo João, Projeto Site">
          </label>
          <label class="form-group">
            <span class="form-label">Devedor / Cliente (opcional)</span>
            <input id="new-rec-debtor" type="text" class="form-input" maxlength="80" placeholder="Ex: João Silva">
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label">Moeda</span>
              <select id="new-rec-currency" class="form-select">
                <option value="PYG">Guaraní (PYG)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="BRL">Real (BRL)</option>
              </select>
            </label>
            <label class="form-group">
              <span class="form-label">Valor Total *</span>
              <input id="new-rec-amount" type="text" inputmode="decimal" class="form-input" required placeholder="Ex: 500.000 ou 150">
            </label>
          </div>
          <label class="form-group">
            <span class="form-label">Previsão de Recebimento</span>
            <input id="new-rec-due" type="date" class="form-input">
          </label>
          <label class="form-group">
            <span class="form-label">Observações (opcional)</span>
            <input id="new-rec-notes" type="text" class="form-input" placeholder="Ex: Combinado para sexta-feira">
          </label>
          <button type="submit" class="btn-primary">Registrar A Receber</button>
        </form>
      </div>

      <div id="receive-receivable-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3>Registrar Recebimento</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <p id="receive-rec-caption" class="muted"></p>
        <form id="receive-rec-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label">Creditar na Conta / Carteira *</span>
            <select id="receive-rec-account" class="form-select" required></select>
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label">Valor Recebido *</span>
              <input id="receive-rec-amount" type="text" inputmode="decimal" class="form-input" required>
            </label>
            <label class="form-group">
              <span class="form-label">Data</span>
              <input id="receive-rec-date" type="date" class="form-input">
            </label>
          </div>
          <button type="submit" class="btn-primary">Confirmar Recebimento</button>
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
        modeSwitch.querySelectorAll('[data-payables-mode]').forEach(b => b.classList.toggle('active', b === chip));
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
      el('receivables-filter-bar').querySelectorAll('[data-receivable-filter]').forEach(b => b.classList.toggle('active', b === chip));
      this.renderReceivables();
    });

    el('add-receivable-form')?.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const curr = el('new-rec-currency').value || store.settings.baseCurrency || 'PYG';
        const total = num(el('new-rec-amount').value, curr);
        store.createReceivable({
          title: el('new-rec-title').value,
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

    const newBtn = el('btn-add-payable');
    if (newBtn) {
      newBtn.addEventListener('click', () => this.openAddPayableModal());
    }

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
        filters.querySelectorAll('[data-payable-filter]').forEach(b => b.classList.toggle('active', b === chip));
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

  openAddPayableModal() {
    const currSel = el('new-payable-currency');
    if (currSel) currSel.value = store.settings.baseCurrency === 'USD' ? 'USD' : 'PYG';
    const dueEl = el('new-payable-due');
    if (dueEl) dueEl.value = new Date().toISOString().slice(0, 10);
    const typeSel = el('new-payable-type');
    if (typeSel) typeSel.value = 'open_balance';
    const countWrap = el('new-payable-count-wrap');
    if (countWrap) countWrap.hidden = true;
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
    el('pay-payable-title').textContent = inst ? `Pagar Parcela ${inst.installment_number}/${p.installment_count}` : 'Abater Conta Aberta';
    el('pay-payable-caption').textContent = `${p.title} • Restante: ${money(p.remaining_amount, p.currency)}`;
    const amtEl = el('pay-payable-amount');
    amtEl.value = String(defaultAmount);
    amtEl.readOnly = Boolean(inst);
    el('pay-payable-date').value = new Date().toISOString().slice(0, 10);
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
    const currSel = el('new-rec-currency');
    if (currSel) currSel.value = store.settings.baseCurrency === 'USD' ? 'USD' : 'PYG';
    const dueEl = el('new-rec-due');
    if (dueEl) dueEl.value = new Date().toISOString().slice(0, 10);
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
    el('receive-rec-caption').textContent = `${r.title}${r.debtor ? ' • ' + r.debtor : ''} • Restante: ${money(r.remaining_amount, r.currency)}`;
    el('receive-rec-amount').value = String(r.remaining_amount);
    el('receive-rec-date').value = new Date().toISOString().slice(0, 10);
    this.app.modals.openSheet('receive-receivable-sheet');
  }

  renderReceivables() {
    const listEl = el('receivables-list');
    if (!listEl || typeof store.getReceivablesSummary !== 'function') return;

    const summary = store.getReceivablesSummary();
    if (el('receivables-kpi-open')) el('receivables-kpi-open').textContent = money(summary.totalToReceive, summary.currency);
    if (el('receivables-kpi-month')) el('receivables-kpi-month').textContent = money(summary.expectedThisMonth, summary.currency);
    if (el('receivables-kpi-upcoming')) {
      el('receivables-kpi-upcoming').textContent = summary.overdueTotal > 0
        ? `${summary.pendingCount} (${money(summary.overdueTotal, summary.currency)} venc.)`
        : `${summary.pendingCount} pendente(s)`;
    }

    const items = store.getReceivables({ status: this.receivableFilter });
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state" style="padding: 24px; text-align: center; color: var(--text-muted);">Nenhuma conta a receber neste filtro.</div>`;
      return;
    }

    listEl.innerHTML = items.map(r => {
      const receivedVal = Math.max(0, r.total_amount - r.remaining_amount);
      const pct = r.total_amount > 0 ? Math.min(100, Math.round((receivedVal / r.total_amount) * 100)) : 0;
      const done = r.status === 'received' || r.status === 'cancelled';
      const statusBadge = r.status === 'received'
        ? '<span class="payable-badge paid">Recebida</span>'
        : r.has_overdue
          ? '<span class="payable-badge overdue">Vencida</span>'
          : '<span class="payable-badge pending">A receber</span>';

      return `
        <article class="payable-card${done ? ' is-paid' : ''}" data-receivable-id="${h(r.id)}">
          <div class="payable-card-head">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <h3 class="payable-title">${h(r.title)}</h3>
                ${statusBadge}
              </div>
              <div class="payable-meta">${r.debtor ? h(r.debtor) + ' • ' : ''}Prev.: ${h(r.due_date || '—')}${r.notes ? ' • ' + h(r.notes) : ''}</div>
            </div>
            <div class="payable-amounts">
              <div class="payable-remaining text-emerald sensitive-data">${h(money(r.remaining_amount, r.currency))}</div>
              <div class="payable-total-sub">Total: ${h(money(r.total_amount, r.currency))}</div>
            </div>
          </div>
          <div class="payable-meta" style="display:flex;justify-content:space-between;">
            <span>Recebido: ${h(money(receivedVal, r.currency))}</span>
            <span>${pct}%</span>
          </div>
          <div class="payable-progress-track"><div class="payable-progress-fill" style="width:${pct}%"></div></div>
          ${(r.payments || []).length ? `
            <details class="payable-details">
              <summary>Histórico de recebimentos (${r.payments.length})</summary>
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
              <button type="button" class="btn-secondary" data-receive-rec="${h(r.id)}">Registrar recebimento</button>
              <button type="button" class="btn-secondary" data-cancel-rec="${h(r.id)}">Cancelar</button>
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
    if (el('payables-kpi-upcoming')) {
      el('payables-kpi-upcoming').textContent = summary.overdueTotal > 0
        ? `${summary.upcomingCount} (${money(summary.overdueTotal, summary.currency)} venc.)`
        : `${summary.upcomingCount} pendente(s)`;
    }

    const items = store.getPayables({ status: this.filterStatus });
    if (!items.length) {
      listEl.innerHTML = `<div class="empty-state" style="padding: 24px; text-align: center; color: var(--text-muted);">Nenhum compromisso encontrado neste filtro.</div>`;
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
            <span>Parcelamento (${paidCount}/${p.installment_count} pagas)</span>
            <span>${pct}%</span>
          </div>
          <div class="payable-progress-track"><div class="payable-progress-fill" style="width:${pct}%"></div></div>
          <details class="payable-details">
            <summary>Ver parcelas (${p.installments.length})</summary>
            <div class="payable-sublist">
              ${p.installments.map(inst => {
                const badgeClass = inst.effective_status === 'paid' ? 'paid' : (inst.effective_status === 'overdue' ? 'overdue' : 'pending');
                const badgeLabel = inst.effective_status === 'paid' ? 'Paga' : (inst.effective_status === 'overdue' ? 'Vencida' : 'Pendente');
                return `
                  <div class="payable-subrow">
                    <div>
                      <strong>${inst.installment_number}/${p.installment_count}</strong> • <span>${h(inst.due_date)}</span>
                      <span class="payable-badge ${badgeClass}">${badgeLabel}</span>
                    </div>
                    <div style="display:flex;align-items:center;gap:6px;">
                      <strong class="sensitive-data">${h(money(inst.amount, p.currency))}</strong>
                      ${inst.status === 'pending' && !isPaidOrCancelled ? `<button type="button" class="btn-secondary" style="padding:4px 8px;font-size:0.72rem;" data-pay-payable="${h(p.id)}" data-installment-id="${h(inst.id)}">Pagar parcela</button>` : ''}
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
            <span>Conta Aberta / Fiado • Pago: ${h(money(paidVal, p.currency))}</span>
            <span>${pct}%</span>
          </div>
          <div class="payable-progress-track"><div class="payable-progress-fill" style="width:${pct}%"></div></div>
          ${(p.payments || []).length ? `
            <details class="payable-details">
              <summary>Histórico de abatimentos (${p.payments.length})</summary>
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
        ? '<span class="payable-badge paid">Quitada</span>'
        : p.has_overdue
          ? '<span class="payable-badge overdue">Vencida</span>'
          : '<span class="payable-badge pending">Em aberto</span>';

      return `
        <article class="payable-card${isPaidOrCancelled ? ' is-paid' : ''}" data-payable-id="${h(p.id)}">
          <div class="payable-card-head">
            <div>
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <h3 class="payable-title">${h(p.title)}</h3>
                ${statusBadge}
              </div>
              <div class="payable-meta">Venc.: ${h(p.due_date || '—')}${p.notes ? ' • ' + h(p.notes) : ''}</div>
            </div>
            <div class="payable-amounts">
              <div class="payable-remaining sensitive-data">${h(money(p.remaining_amount, p.currency))}</div>
              <div class="payable-total-sub">Total: ${h(money(p.total_amount, p.currency))}</div>
            </div>
          </div>
          ${bodyHtml}
          ${!isPaidOrCancelled ? `
            <div class="payable-actions">
              ${p.type === 'open_balance' ? `<button type="button" class="btn-secondary" data-pay-payable="${h(p.id)}">Abater valor</button><button type="button" class="btn-secondary" data-charge-payable="${h(p.id)}">+ Acréscimo</button>` : ''}
              <button type="button" class="btn-secondary" data-cancel-payable="${h(p.id)}">Cancelar</button>
            </div>
          ` : ''}
        </article>
      `;
    }).join('');
  }
}
