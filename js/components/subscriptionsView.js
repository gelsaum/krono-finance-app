/* ==========================================================================
   SUBSCRIPTIONS & RECURRING EXPENSES VIEW
   ========================================================================== */

import { store } from '../store.js';
import { escapeHtml as h, formatCurrency as money, parseFlexibleNumber as num } from '../utils/formatters.js';

const el = id => document.getElementById(id);

const FREQ_LABELS = {
  weekly: 'Semanal',
  monthly: 'Mensal',
  yearly: 'Anual'
};

export class SubscriptionsView {
  constructor(app) {
    this.app = app;
    this.editingId = null;
    this.mountSheet();
    this.bindEvents();
  }

  mountSheet() {
    const backdrop = el('modal-backdrop');
    if (!backdrop || el('subscription-form-sheet')) return;

    backdrop.insertAdjacentHTML('beforeend', `
      <div id="subscription-form-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 id="sub-sheet-title">Nova Assinatura / Recorrência</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <form id="subscription-form" class="enhance-form">
          <label class="form-group">
            <span class="form-label">Nome *</span>
            <input id="sub-name" type="text" class="form-input" required maxlength="80" placeholder="Ex: Netflix, Aluguel, Internet">
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label">Frequência</span>
              <select id="sub-frequency" class="form-select">
                <option value="monthly">Mensal</option>
                <option value="weekly">Semanal</option>
                <option value="yearly">Anual</option>
              </select>
            </label>
            <label class="form-group">
              <span class="form-label">Moeda</span>
              <select id="sub-currency" class="form-select">
                <option value="PYG">Guaraní (PYG)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="BRL">Real (BRL)</option>
              </select>
            </label>
          </div>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label">Valor *</span>
              <input id="sub-amount" type="text" inputmode="decimal" class="form-input" required placeholder="Ex: 85.000 ou 12.99">
            </label>
            <label class="form-group">
              <span class="form-label">Próxima Cobrança *</span>
              <input id="sub-next-due" type="date" class="form-input" required>
            </label>
          </div>
          <label class="form-group">
            <span class="form-label">Conta ou Cartão Vinculado *</span>
            <select id="sub-account" class="form-select" required></select>
          </label>
          <label class="form-group">
            <span class="form-label">Categoria (opcional)</span>
            <select id="sub-category" class="form-select"></select>
          </label>
          <button type="submit" class="btn-primary">Salvar Assinatura</button>
          <button type="button" id="sub-delete-btn" class="btn-danger-outline" hidden>🗑️ Excluir assinatura</button>
        </form>
      </div>
    `);

    backdrop.querySelector('#subscription-form-sheet .sheet-close-btn')
      ?.addEventListener('click', () => this.app.modals.closeAll());
  }

  bindEvents() {
    el('btn-add-subscription')?.addEventListener('click', () => this.openForm());

    el('subscription-form')?.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const curr = el('sub-currency').value || store.settings.baseCurrency || 'PYG';
        const amount = num(el('sub-amount').value, curr);
        const payload = {
          name: el('sub-name').value,
          frequency: el('sub-frequency').value,
          currency: curr,
          amount,
          next_due_date: el('sub-next-due').value,
          account_id: el('sub-account').value || null,
          category_id: el('sub-category').value || null
        };
        if (this.editingId) {
          store.updateSubscription(this.editingId, payload);
          this.app.showToast('Assinatura atualizada.', 'success');
        } else {
          store.addSubscription(payload);
          this.app.showToast('Assinatura cadastrada!', 'success');
        }
        this.app.modals.closeAll();
      } catch (err) {
        this.app.showToast(err.message, 'error');
      }
    });

    el('sub-delete-btn')?.addEventListener('click', () => {
      if (!this.editingId) return;
      if (!confirm('Excluir esta assinatura? Os lançamentos anteriores no extrato serão preservados.')) return;
      store.deleteSubscription(this.editingId);
      this.app.modals.closeAll();
      this.app.showToast('Assinatura excluída.', 'info');
    });

    el('subscriptions-list')?.addEventListener('click', e => {
      const confirmBtn = e.target.closest('[data-sub-confirm]');
      if (confirmBtn) {
        try {
          const res = store.confirmSubscriptionCharge(confirmBtn.dataset.subConfirm, {
            expectedDueDate: confirmBtn.dataset.dueDate
          });
          this.app.showToast(`Lançado no extrato (${res.occurrence.cycle})!`, 'success');
        } catch (err) {
          this.app.showToast(err.message, 'error');
        }
        return;
      }
      const toggleBtn = e.target.closest('[data-sub-toggle]');
      if (toggleBtn) {
        store.toggleSubscriptionStatus(toggleBtn.dataset.subToggle);
        return;
      }
      const editBtn = e.target.closest('[data-sub-edit]');
      if (editBtn) {
        this.openForm(editBtn.dataset.subEdit);
      }
    });
  }

  openForm(subId = null) {
    this.editingId = subId;
    const sub = subId ? store.getSubscriptions().find(s => s.id === subId) : null;
    const activeAccs = store.accounts.filter(a => !a.archived);
    el('sub-account').innerHTML = activeAccs.map(a => `<option value="${h(a.id)}">${h(a.name)} (${h(a.default_currency)})</option>`).join('');
    el('sub-category').innerHTML = '<option value="">Sem categoria</option>' + store.categories.map(c => `<option value="${h(c.id)}">${h(c.icon || '')} ${h(c.name)}</option>`).join('');

    el('sub-sheet-title').textContent = sub ? 'Editar Assinatura' : 'Nova Assinatura / Recorrência';
    el('sub-name').value = sub ? sub.name : '';
    el('sub-frequency').value = sub ? sub.frequency : 'monthly';
    el('sub-currency').value = sub ? sub.currency : (store.settings.baseCurrency === 'USD' ? 'USD' : 'PYG');
    el('sub-amount').value = sub ? String(sub.amount) : '';
    el('sub-next-due').value = sub ? sub.next_due_date : new Date().toISOString().slice(0, 10);
    if (sub?.account_id) el('sub-account').value = sub.account_id;
    if (sub?.category_id) el('sub-category').value = sub.category_id;
    el('sub-delete-btn').hidden = !sub;

    this.app.modals.openSheet('subscription-form-sheet');
  }

  render() {
    const listEl = el('subscriptions-list');
    const summaryEl = el('subs-monthly-summary');
    if (!listEl) return;

    const summary = store.getSubscriptionsSummary();
    if (summaryEl) {
      const byCurr = Object.entries(summary.monthly_by_currency);
      summaryEl.textContent = byCurr.length
        ? `Mensal: ${byCurr.map(([c, v]) => money(v, c)).join(' • ')}`
        : `Mensal: ${money(0, summary.currency)}`;
    }

    const subs = store.getSubscriptions();
    if (!subs.length) {
      listEl.innerHTML = '<p class="muted" style="font-size:0.8rem;padding:8px 0;">Nenhuma assinatura cadastrada ainda.</p>';
      return;
    }

    const accMap = new Map(store.accounts.map(a => [a.id, a]));
    listEl.innerHTML = subs.map(s => {
      const acc = accMap.get(s.account_id);
      const isPaused = s.status === 'paused';
      return `
        <div class="enhance-row" style="flex-wrap:wrap;gap:8px;${isPaused ? 'opacity:0.65;' : ''}">
          <div style="min-width:0;flex:1 1 160px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>${h(s.name)}</strong>
              <span class="payable-badge ${isPaused ? 'overdue' : 'pending'}">${h(FREQ_LABELS[s.frequency] || s.frequency)} • ${isPaused ? 'Pausada' : 'Ativa'}</span>
            </div>
            <p class="muted" style="margin:2px 0 0;">
              Próx.: ${h(s.next_due_date)} • ${h(acc ? acc.name : 'Sem conta')}
            </p>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong class="sensitive-data" style="margin-right:4px;">${h(money(s.amount, s.currency))}</strong>
            ${!isPaused ? `<button type="button" class="btn-secondary" data-sub-confirm="${h(s.id)}" data-due-date="${h(s.next_due_date)}">Confirmar</button>` : ''}
            <button type="button" class="btn-secondary" data-sub-toggle="${h(s.id)}">${isPaused ? 'Reativar' : 'Pausar'}</button>
            <button type="button" class="btn-secondary" data-sub-edit="${h(s.id)}">Editar</button>
          </div>
        </div>
      `;
    }).join('');
  }
}
