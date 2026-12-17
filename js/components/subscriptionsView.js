import { splitAmount } from '../finance.js';
import {today} from '../planning.js';
import {tr,localDay} from '../utils/i18n.js';
/* ==========================================================================
   SUBSCRIPTIONS & RECURRING EXPENSES VIEW
   ========================================================================== */

import { store } from '../store.js';
import { escapeHtml as h, formatCurrency as money, parseFlexibleNumber as num } from '../utils/formatters.js';

const el = id => document.getElementById(id);

function participants() {
  return Array.from(el('sub-members').querySelectorAll('input:checked'), box => box.value);
}

function preview(amount, currency, count) {
  if (!count) return '';
  try {
    const [mine] = splitAmount(amount, count + 1, currency);
    return `${tr('Sua parte','Tu parte','Your share')} ${money(mine, currency)} · ${tr('A receber','Por cobrar','To collect')} ${money(amount - mine, currency)}`;
  } catch {
    return tr('Confira o valor do rateio','Verifica el monto','Check the split amount');
  }
}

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
            <span class="form-label" data-i18n="plan.name">Nome *</span>
            <input id="sub-name" type="text" class="form-input" required maxlength="80" placeholder="Ex: Netflix, Aluguel, Internet">
          </label>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label" data-i18n="plan.frequency">Frequência</span>
              <select id="sub-frequency" class="form-select">
                <option value="monthly" data-i18n="plan.monthly">Mensal</option>
                <option value="weekly" data-i18n="plan.weekly">Semanal</option>
                <option value="yearly" data-i18n="plan.yearly">Anual</option>
              </select>
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.currency">Moeda</span>
              <select id="sub-currency" class="form-select">
                <option value="PYG">Guaraní (PYG)</option>
                <option value="USD">Dólar (USD)</option>
                <option value="BRL">Real (BRL)</option>
              </select>
            </label>
          </div>
          <div class="form-row">
            <label class="form-group">
              <span class="form-label" data-i18n="plan.value">Valor *</span>
              <input id="sub-amount" type="text" inputmode="decimal" class="form-input" required placeholder="Ex: 85.000 ou 12.99">
            </label>
            <label class="form-group">
              <span class="form-label" data-i18n="plan.nextDate">Próxima Cobrança *</span>
              <input id="sub-next-due" type="date" class="form-input" required>
            </label>
          </div>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.account">Conta ou Cartão Vinculado *</span>
            <select id="sub-account" class="form-select" required></select>
          </label>
          <label class="form-group">
            <span class="form-label" data-i18n="plan.category">Categoria (opcional)</span>
            <select id="sub-category" class="form-select"></select>
          </label>
          <details class="people-panel" id="sub-split">
            <summary>${tr('Dividir igualmente','Dividir en partes iguales','Split equally')}</summary>
            <p class="payable-meta">${tr('Você + pessoas selecionadas. Ao confirmar, cada parte vai para A receber.','Tú y las personas seleccionadas. Al confirmar, cada parte pasa a Por cobrar.','You and the selected people. Confirming adds each share to receivables.')}</p>
            <div id="sub-members"></div>
          </details>
          <output class="sensitive-data text-emerald" id="sub-preview" aria-live="polite"></output>
          <button type="submit" class="btn-primary" data-i18n="plan.saveSubscription">Salvar Assinatura</button>
          <button type="button" id="sub-delete-btn" class="btn-danger-outline" hidden data-i18n="plan.deleteSubscription">🗑️ Excluir assinatura</button>
        </form>
      </div>
    `);

    backdrop.querySelector('#subscription-form-sheet .sheet-close-btn')
      ?.addEventListener('click', () => this.app.modals.closeAll());
  }

  bindEvents() {
    el('subscription-form')?.addEventListener('input', () => this.updatePreview());
    el('btn-add-subscription')?.addEventListener('click', () => this.openForm());

    el('subscription-form')?.addEventListener('submit', e => {
      e.preventDefault();
      try {
        const curr = el('sub-currency').value || store.settings.baseCurrency || 'PYG';
        const amount = num(el('sub-amount').value, curr);
        const payload = {
          shared_members: participants(),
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
        if (this.lastConfirmedId === confirmBtn.dataset.subConfirm && Date.now() - this.lastConfirmedAt < 1500) return;
        try {
          const res = store.confirmSubscriptionCharge(confirmBtn.dataset.subConfirm, {
            expectedDueDate: confirmBtn.dataset.dueDate
          });
          this.lastConfirmedId = confirmBtn.dataset.subConfirm;
          this.lastConfirmedAt = Date.now();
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

  updatePreview() {
    const currency = el('sub-currency').value;
    el('sub-preview').textContent = preview(num(el('sub-amount').value, currency), currency, participants().length);
  }

  openForm(subId = null) {
    this.editingId = subId;
    const sub = subId ? store.getSubscriptions().find(s => s.id === subId) : null;
    const activeAccs = store.accounts.filter(a => !a.archived);
    el('sub-account').innerHTML = activeAccs.map(a => `<option value="${h(a.id)}">${h(a.name)} (${h(a.default_currency)})</option>`).join('');
    el('sub-category').innerHTML = "<option value=''>"+tr('Sem categoria','Sin categoría','No category')+"</option>" + store.categories.map(c => `<option value="${h(c.id)}">${h(c.icon || '')} ${h(c.name)}</option>`).join('');

    el('sub-sheet-title').textContent = sub ? tr('Editar Assinatura','Editar suscripción','Edit subscription') : tr('Nova Assinatura / Recorrência','Nueva suscripción','New subscription');
    el('sub-name').value = sub ? sub.name : '';
    el('sub-frequency').value = sub ? sub.frequency : 'monthly';
    el('sub-currency').value = sub ? sub.currency : (['USD','BRL'].includes(store.settings.baseCurrency)?store.settings.baseCurrency:'PYG');
    el('sub-amount').value = sub ? String(sub.amount) : '';
    el('sub-next-due').value = sub ? sub.next_due_date : today(store);
    if (sub?.account_id) el('sub-account').value = sub.account_id;
    if (sub?.category_id) el('sub-category').value = sub.category_id;
    const selected = sub?.shared_members || [];
    el('sub-split').open = selected.length > 0;
    el('sub-members').innerHTML = store.people.filter(p => !p.archived).map(p => `
      <label class="people-row">
        <input type="checkbox" value="${h(p.id)}" ${selected.includes(p.id) ? 'checked' : ''}>
        ${h(p.name)} ${p.alias ? ' · ' + h(p.alias) : ''}
      </label>`).join('') || tr('Cadastre amigos em Contas → A receber → Central de Pessoas.','Agrega personas en Cuentas → Por cobrar.','Add people under Bills → Receivables.');
    this.updatePreview();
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
        ? `${tr("Mensal","Mensual","Monthly")}: ${byCurr.map(([c, v]) => money(v, c)).join(' • ')}`
        : `${tr("Mensal","Mensual","Monthly")}: ${money(0, summary.currency)}`;
    }

    const subs = store.getSubscriptions();
    if (!subs.length) {
      listEl.innerHTML = '<p class="muted">'+tr('Nenhuma assinatura cadastrada ainda.','No hay suscripciones.','No subscriptions yet.')+'</p>';
      return;
    }

    const accMap = new Map(store.accounts.map(a => [a.id, a]));
    listEl.innerHTML = subs.map(s => {
      const acc = accMap.get(s.account_id);
      const last = s.occurrences?.at(-1);
      const shares = last ? store.receivables.filter(r => r.charge_transaction_id === last.transaction_id && r.status !== 'cancelled') : [];
      const isPaused = s.status === 'paused';
      return `
        <div class="enhance-row" style="flex-wrap:wrap;gap:8px;${isPaused ? 'opacity:0.65;' : ''}">
          <div style="min-width:0;flex:1 1 160px;">
            <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
              <strong>${h(s.name)}</strong>
              <span class="payable-badge ${isPaused ? 'overdue' : 'pending'}">${h(tr(FREQ_LABELS[s.frequency],{weekly:'Semanal',monthly:'Mensual',yearly:'Anual'}[s.frequency],s.frequency))} • ${isPaused ? tr('Pausada','Pausada','Paused') : tr('Ativa','Activa','Active')}</span>
            </div>
            <p class="muted" style="margin:2px 0 0;">
              ${tr("Próx.","Próx.","Next")} ${h(localDay(s.next_due_date))} • ${h(acc ? acc.name : tr('Sem conta','Sin cuenta','No account'))}
            </p>
            <small class="sensitive-data text-emerald">${h(preview(s.amount, s.currency, s.shared_members?.length))}</small>
            ${shares.length ? `<p class="payable-meta">${h(last.cycle)} · ${shares.filter(r => r.status === 'received').length}/${shares.length} ${tr('pagos','pagados','paid')}</p>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <strong class="sensitive-data" style="margin-right:4px;">${h(money(s.amount, s.currency))}</strong>
            ${!isPaused ? `<button type="button" class="btn-secondary" data-sub-confirm="${h(s.id)}" data-due-date="${h(s.next_due_date)}">${tr("Confirmar","Confirmar","Confirm")}</button>` : ''}
            <button type="button" class="btn-secondary" data-sub-toggle="${h(s.id)}">${isPaused ? tr('Reativar','Reactivar','Resume') : tr('Pausar','Pausar','Pause')}</button>
            <button type="button" class="btn-secondary" data-sub-edit="${h(s.id)}">${tr("Editar","Editar","Edit")}</button>
          </div>
        </div>
      `;
    }).join('');
  }
}
