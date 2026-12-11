/* ==========================================================================
   NOTIFICATIONS CENTER & REMINDER SETTINGS UI
   ========================================================================== */

import { store } from '../store.js';
import { deliverBrowserNotification } from '../notifications.js';
import { escapeHtml as h } from '../utils/formatters.js';

const el = id => document.getElementById(id);

const DAYS_OPTIONS = [1, 2, 3, 5, 7];
const QUICK_TIMES = ['07:00', '20:00'];
const TIMEZONES = [
  'America/Asuncion',
  'America/Sao_Paulo',
  'America/Argentina/Buenos_Aires',
  'America/New_York',
  'UTC'
];

export class NotificationsCenter {
  constructor(app) {
    this.app = app;
    this.mountSheets();
    this.bindEvents();
    this.runEvaluation();
    this.timer = setInterval(() => this.runEvaluation(), 60_000);
  }

  mountSheets() {
    const backdrop = el('modal-backdrop');
    if (!backdrop || el('notifications-center-sheet')) return;

    backdrop.insertAdjacentHTML('beforeend', `
      <div id="notifications-center-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3>🔔 Central de Lembretes</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <div style="display:flex;gap:8px;margin-bottom:12px;">
          <button type="button" id="notif-mark-all-read" class="btn-secondary" style="flex:1;">Marcar todos como lidos</button>
          <button type="button" id="notif-goto-settings" class="btn-secondary">⚙️ Configurar</button>
        </div>
        <div id="notifications-center-list" class="enhance-list"></div>
      </div>

      <div id="notifications-settings-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3>🔔 Lembretes e Notificações</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <div class="enhance-form">
          <div class="notif-setting-card">
            <label class="account-check-row" style="justify-content:space-between;width:100%;">
              <span><strong>Aviso antes do vencimento</strong><br><small class="muted">Alertar contas e parcelas pendentes</small></span>
              <input type="checkbox" id="notif-due-enabled">
            </label>
            <div class="notif-chip-group" id="notif-due-days-chips">
              ${DAYS_OPTIONS.map(d => `<button type="button" class="filter-chip" data-due-day="${d}">${d} dia${d > 1 ? 's' : ''} antes</button>`).join('')}
            </div>
          </div>

          <div class="notif-setting-card">
            <label class="account-check-row" style="justify-content:space-between;width:100%;">
              <span><strong>Lembrete diário de lançamento</strong><br><small class="muted">Não esquecer gastos e entradas do dia</small></span>
              <input type="checkbox" id="notif-daily-enabled">
            </label>
            <div class="notif-chip-group" id="notif-daily-quick-chips">
              ${QUICK_TIMES.map(tm => `<button type="button" class="filter-chip" data-quick-time="${tm}">⏰ ${tm}</button>`).join('')}
            </div>
            <div style="display:flex;gap:8px;margin-top:8px;">
              <input type="time" id="notif-custom-time" class="form-input" style="flex:1;">
              <button type="button" id="notif-add-time-btn" class="btn-secondary">Adicionar horário</button>
            </div>
            <div id="notif-active-times" class="notif-chip-group" style="margin-top:8px;"></div>
          </div>

          <label class="form-group">
            <span class="form-label">Fuso Horário</span>
            <select id="notif-timezone" class="form-select">
              ${TIMEZONES.map(tz => `<option value="${tz}">${tz}</option>`).join('')}
            </select>
          </label>

          <div class="notif-setting-card">
            <div style="font-size:0.82rem;margin-bottom:8px;">
              Permissão do navegador/PWA: <strong id="notif-permission-status">—</strong>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" id="notif-request-perm-btn" class="btn-secondary" style="flex:1;">Ativar no dispositivo</button>
              <button type="button" id="notif-send-test-btn" class="btn-primary" style="flex:1;">Testar notificação</button>
            </div>
          </div>
        </div>
      </div>
    `);

    backdrop.querySelectorAll('#notifications-center-sheet .sheet-close-btn, #notifications-settings-sheet .sheet-close-btn')
      .forEach(btn => btn.addEventListener('click', () => this.app.modals.closeAll()));
  }

  bindEvents() {
    const bellBtn = el('notifications-bell-btn');
    if (bellBtn) {
      bellBtn.addEventListener('click', () => this.openCenter());
    }

    const openSettingsBtn = el('open-notifications-settings-btn');
    if (openSettingsBtn) {
      openSettingsBtn.addEventListener('click', () => this.openSettings());
    }

    const gotoSettingsBtn = el('notif-goto-settings');
    if (gotoSettingsBtn) {
      gotoSettingsBtn.addEventListener('click', () => this.openSettings());
    }

    const markAllBtn = el('notif-mark-all-read');
    if (markAllBtn) {
      markAllBtn.addEventListener('click', () => {
        store.markAllNotificationsRead();
        this.renderCenter();
        this.updateBadge();
      });
    }

    const centerList = el('notifications-center-list');
    if (centerList) {
      centerList.addEventListener('click', e => {
        const item = e.target.closest('[data-notif-id]');
        if (!item) return;
        store.markNotificationRead(item.dataset.notifId);
        this.renderCenter();
        this.updateBadge();
      });
    }

    const dueToggle = el('notif-due-enabled');
    if (dueToggle) {
      dueToggle.addEventListener('change', () => {
        store.updateNotificationSettings({ due_reminder_enabled: dueToggle.checked });
        this.runEvaluation();
      });
    }

    const dailyToggle = el('notif-daily-enabled');
    if (dailyToggle) {
      dailyToggle.addEventListener('change', () => {
        store.updateNotificationSettings({ daily_log_reminder_enabled: dailyToggle.checked });
        this.runEvaluation();
      });
    }

    const dueChips = el('notif-due-days-chips');
    if (dueChips) {
      dueChips.addEventListener('click', e => {
        const btn = e.target.closest('[data-due-day]');
        if (!btn) return;
        const day = Number(btn.dataset.dueDay);
        const s = store.getNotificationSettings();
        const set = new Set(s.due_days_before);
        if (set.has(day)) set.delete(day);
        else set.add(day);
        store.updateNotificationSettings({ due_days_before: [...set] });
        this.renderSettings();
        this.runEvaluation();
      });
    }

    const quickChips = el('notif-daily-quick-chips');
    if (quickChips) {
      quickChips.addEventListener('click', e => {
        const btn = e.target.closest('[data-quick-time]');
        if (!btn) return;
        const tm = btn.dataset.quickTime;
        const s = store.getNotificationSettings();
        const set = new Set(s.daily_log_times);
        if (set.has(tm)) set.delete(tm);
        else set.add(tm);
        store.updateNotificationSettings({ daily_log_times: [...set] });
        this.renderSettings();
      });
    }

    const addTimeBtn = el('notif-add-time-btn');
    if (addTimeBtn) {
      addTimeBtn.addEventListener('click', () => {
        const tm = el('notif-custom-time')?.value;
        if (!tm) return;
        const s = store.getNotificationSettings();
        store.updateNotificationSettings({ daily_log_times: [...s.daily_log_times, tm] });
        this.renderSettings();
      });
    }

    const activeTimes = el('notif-active-times');
    if (activeTimes) {
      activeTimes.addEventListener('click', e => {
        const rm = e.target.closest('[data-remove-time]');
        if (!rm) return;
        const s = store.getNotificationSettings();
        store.updateNotificationSettings({
          daily_log_times: s.daily_log_times.filter(t => t !== rm.dataset.removeTime)
        });
        this.renderSettings();
      });
    }

    const tzSel = el('notif-timezone');
    if (tzSel) {
      tzSel.addEventListener('change', () => {
        store.updateNotificationSettings({ timezone: tzSel.value });
      });
    }

    const reqPermBtn = el('notif-request-perm-btn');
    if (reqPermBtn) {
      reqPermBtn.addEventListener('click', async () => {
        if (typeof Notification === 'undefined') {
          this.app.showToast('Este navegador não suporta notificações do sistema. O sino interno continua ativo.', 'info');
          return;
        }
        const perm = await Notification.requestPermission();
        this.renderSettings();
        this.app.showToast(perm === 'granted' ? 'Notificações ativadas neste dispositivo!' : 'Permissão negada. Usaremos o sino interno do app.', perm === 'granted' ? 'success' : 'info');
      });
    }

    const testBtn = el('notif-send-test-btn');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        const created = store.addNotification({
          type: 'test',
          title: 'Teste de Lembrete KRONO',
          body: 'Tudo pronto! Seus lembretes de vencimento e lançamento aparecerão aqui.'
        });
        if (created) await deliverBrowserNotification(created);
        this.updateBadge();
        this.app.showToast('Notificação de teste enviada para a Central!', 'success');
      });
    }
  }

  async runEvaluation() {
    if (store.isAuthRequired?.() && this.app.isLocked) return;
    if (typeof store.evaluateNotifications !== 'function') return;
    const created = store.evaluateNotifications(new Date());
    for (const notif of created) {
      await deliverBrowserNotification(notif);
    }
    this.updateBadge();
  }

  updateBadge() {
    const badge = el('notifications-badge');
    if (!badge || typeof store.getNotifications !== 'function') return;
    const unread = store.getNotifications({ unreadOnly: true, limit: 99 }).length;
    badge.textContent = unread > 9 ? '9+' : String(unread);
    badge.classList.toggle('hide', unread === 0);
  }

  openCenter() {
    this.runEvaluation();
    this.renderCenter();
    this.app.modals.openSheet('notifications-center-sheet');
  }

  renderCenter() {
    const list = el('notifications-center-list');
    if (!list) return;
    const items = store.getNotifications({ limit: 50 });
    if (!items.length) {
      list.innerHTML = '<p class="muted" style="text-align:center;padding:18px;">Nenhum lembrete por enquanto.</p>';
      return;
    }
    list.innerHTML = items.map(n => `
      <article class="notif-item${n.read_at ? '' : ' is-unread'}" data-notif-id="${h(n.id)}">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <strong>${h(n.title)}</strong>
          <small class="muted">${h(String(n.created_at || '').slice(0, 10))}</small>
        </div>
        <p class="muted" style="margin:4px 0 0;font-size:0.78rem;">${h(n.body)}</p>
      </article>
    `).join('');
  }

  openSettings() {
    this.renderSettings();
    this.app.modals.openSheet('notifications-settings-sheet');
  }

  renderSettings() {
    const s = store.getNotificationSettings();
    if (el('notif-due-enabled')) el('notif-due-enabled').checked = Boolean(s.due_reminder_enabled);
    if (el('notif-daily-enabled')) el('notif-daily-enabled').checked = Boolean(s.daily_log_reminder_enabled);
    if (el('notif-timezone')) el('notif-timezone').value = s.timezone || 'America/Asuncion';

    el('notif-due-days-chips')?.querySelectorAll('[data-due-day]').forEach(btn => {
      btn.classList.toggle('active', s.due_days_before.includes(Number(btn.dataset.dueDay)));
    });
    el('notif-daily-quick-chips')?.querySelectorAll('[data-quick-time]').forEach(btn => {
      btn.classList.toggle('active', s.daily_log_times.includes(btn.dataset.quickTime));
    });

    const activeTimesEl = el('notif-active-times');
    if (activeTimesEl) {
      activeTimesEl.innerHTML = s.daily_log_times.map(tm => `
        <button type="button" class="filter-chip active" data-remove-time="${h(tm)}">⏰ ${h(tm)} ×</button>
      `).join('');
    }

    const permEl = el('notif-permission-status');
    if (permEl) {
      const perm = typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
      permEl.textContent = perm === 'granted' ? 'Ativada' : perm === 'denied' ? 'Bloqueada (usando sino interno)' : perm === 'unsupported' ? 'Não suportada' : 'Pendente';
    }
  }
}
