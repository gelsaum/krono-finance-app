import { ledgerStorage as localStorage } from '../storage/space.js';
/* ==========================================================================
   NOTIFICATIONS CENTER & REMINDER SETTINGS UI
   ========================================================================== */

import { store } from '../store.js';
import { deliverBrowserNotification } from '../notifications.js';
import { escapeHtml as h } from '../utils/formatters.js';
import { t,tr,getLanguage,localDay } from '../utils/i18n.js';

const el = id => document.getElementById(id);

function browserNotificationPermission() {
  if (!window.isSecureContext) return 'insecure';
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

const DAYS_OPTIONS = [0,1, 2, 3, 5, 7];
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
    this.pushActive=false;
    try{this.pushActive=localStorage.getItem('krono-push')==='1';}catch{}
    navigator.serviceWorker?.addEventListener('message',e=>{
      if(e.data==='krono-reminders'){
        location.hash='reminders';
        this.openRequested();
      }
    });
    this.bindEvents();
    store.subscribe(() => {
      this.updateBadge();
      if (!el('notifications-center-sheet')?.classList.contains('hide')) this.renderCenter();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        this.runEvaluation();
        this.renderPermission();
      }
    });
    this.timer = setInterval(() => this.runEvaluation(), 60_000);
  }

  openRequested(){
    if(location.hash==='#reminders'&&!this.app.isLocked){
      history.replaceState(null,'',location.pathname+location.search);
      this.openCenter();
    }
  }

  pushLabel(){
    el('notif-background').textContent=this.pushActive?
      tr('Desativar avisos em segundo plano','Desactivar avisos en segundo plano','Disable background alerts'):
      tr('Receber com o app fechado','Recibir con la app cerrada','Receive with app closed');
  }

  async configurePush(){
    const button=el('notif-background');
    button.disabled=true;
    const status=el('notif-background-status');
    status.textContent='…';
    let registered=null;
    try {
      if(!this.app.localSync?.enabled||!window.isSecureContext||!navigator.serviceWorker||!window.PushManager)throw new Error();
      if(!this.pushActive && (await Notification.requestPermission())!=='granted')throw new Error();
      const sw=await navigator.serviceWorker.getRegistration();
      if(!sw?.active)throw new Error();
      const headers={'Content-Type':'application/json',...this.app.localSync.getAuthHeaders()};
      const endpoint='/api/krono/push';
      let sub=await sw.pushManager.getSubscription();
      if(!this.pushActive&&!sub){
        const res=await fetch(endpoint,{headers});
        if(!res.ok)throw new Error();
        const {publicKey}=await res.json();
        sub=await sw.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKey});
        registered=sub;
      }
      if(sub){
        const saved=await fetch(endpoint,{method:this.pushActive?'DELETE':'POST',headers,body:JSON.stringify({subscription:sub,lang:getLanguage()})});
        if(!saved.ok||!(await saved.json()).ok)throw new Error();
        if(this.pushActive)await sub.unsubscribe();
      }
      this.pushActive=!this.pushActive;
      try{localStorage.setItem('krono-push',this.pushActive?'1':'0');}catch{}
      status.textContent=this.pushActive?tr('Ativado neste dispositivo.','Activado en este dispositivo.','Enabled on this device.'):tr('Desativado.','Desactivado.','Disabled.');
    }catch{
      if(registered)await registered.unsubscribe().catch(()=>{});
      status.textContent=tr('Verifique a sincronização, HTTPS e a permissão de notificações. No iPhone, abra pela tela inicial.','Verifica sincronización, HTTPS y permisos. En iPhone abre desde la pantalla de inicio.','Check sync, HTTPS and notification permissions. On iPhone open from the Home Screen.');
    }finally{this.pushLabel();button.disabled=false;this.renderPermission();}
  }

  mountSheets() {
    const backdrop = el('modal-backdrop');
    if (!backdrop || el('notifications-center-sheet')) return;

    backdrop.insertAdjacentHTML('beforeend', `
      <div id="notifications-center-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 data-i18n="plan.center">🔔 Central de Lembretes</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <div class="notif-center-actions">
          <button type="button" id="notif-mark-all-read" class="btn-secondary" style="flex:1;" data-i18n="plan.readAll">Marcar todos como lidos</button>
          <button type="button" id="notif-clear-all" class="btn-secondary" data-i18n="notifications.clear">Limpar central</button>
          <button type="button" id="notif-goto-settings" class="btn-secondary" data-i18n="plan.configure">⚙️ Configurar</button>
        </div>
        <div id="notifications-center-list" class="enhance-list"></div>
      </div>

      <div id="notifications-settings-sheet" class="bottom-sheet maintenance-sheet hide" role="dialog" aria-modal="true">
        <div class="sheet-drag-handle"></div>
        <div class="sheet-header">
          <h3 data-i18n="plan.reminders">🔔 Lembretes e Notificações</h3>
          <button type="button" class="sheet-close-btn" aria-label="Fechar">×</button>
        </div>
        <div class="enhance-form">
          <div class="notif-setting-card">
            <label class="account-check-row" style="justify-content:space-between;width:100%;">
              <span><strong data-i18n="plan.dueAlert">Aviso antes do vencimento</strong><br><small class="muted" data-i18n="plan.dueHelp">Alertar contas e parcelas pendentes</small></span>
              <input type="checkbox" id="notif-due-enabled">
            </label>
            <div class="notif-chip-group" id="notif-due-days-chips">
              ${DAYS_OPTIONS.map(d => `<button type="button" class="filter-chip" data-due-day="${d}">${d} dia${d > 1 ? 's' : ''} antes</button>`).join('')}
            </div>
          </div>

          <div class="notif-setting-card">
            <label class="account-check-row" style="justify-content:space-between;width:100%;">
              <span><strong data-i18n="plan.daily">Lembrete diário de lançamento</strong><br><small class="muted" data-i18n="plan.dailyHelp">Não esquecer gastos e entradas do dia</small></span>
              <input type="checkbox" id="notif-daily-enabled">
            </label>
            <div class="notif-chip-group" id="notif-daily-quick-chips">
              ${QUICK_TIMES.map(tm => `<button type="button" class="filter-chip" data-quick-time="${tm}">⏰ ${tm}</button>`).join('')}
            </div>
            <div style="display:flex;gap:8px;margin-top:8px;">
              <input type="time" id="notif-custom-time" class="form-input" style="flex:1;">
              <button type="button" id="notif-add-time-btn" class="btn-secondary" data-i18n="plan.addTime">Adicionar horário</button>
            </div>
            <div id="notif-active-times" class="notif-chip-group" style="margin-top:8px;"></div>
          </div>

          <label class="form-group">
            <span class="form-label" data-i18n="plan.timezone">Fuso Horário</span>
            <select id="notif-timezone" class="form-select">
              ${TIMEZONES.map(tz => `<option value="${tz}">${tz}</option>`).join('')}
            </select>
          </label>

          <div class="notif-setting-card">
            <div style="font-size:0.82rem;margin-bottom:8px;">
              <span data-i18n="notifications.device_permission">Notificações neste dispositivo</span>
              <strong id="notif-permission-status" role="status">—</strong>
            </div>
            <button type="button" class="btn-secondary" id="notif-background"></button>
            <p id="notif-background-status" class="muted" role="status"></p>
            <p id="notif-permission-hint"  class="muted"></p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <button type="button" id="notif-request-perm-btn" class="btn-secondary" style="flex:1;" data-i18n="notifications.enable">Ativar no dispositivo</button>
              <button type="button" id="notif-send-test-btn" class="btn-primary" style="flex:1;" data-i18n="notifications.test">Testar notificação</button>
            </div>
          </div>
        </div>
      </div>
    `);

    backdrop.querySelectorAll('#notifications-center-sheet .sheet-close-btn, #notifications-settings-sheet .sheet-close-btn')
      .forEach(btn => btn.addEventListener('click', () => this.app.modals.closeAll()));
  }

  bindEvents() {
    el('notif-background').onclick=()=>this.configurePush();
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
      });
    }

    el('notif-clear-all')?.addEventListener('click', () => {
      if (store.clearNotifications()) this.app.showToast(t('notifications.cleared'), 'success');
    });

    const centerList = el('notifications-center-list');
    if (centerList) {
      centerList.addEventListener('click', e => {
        const item = e.target.closest('[data-notif-id]');
        if (!item) return;
        const n=store.getNotifications().find(n=>n.id===item.dataset.notifId);
        store.markNotificationRead(item.dataset.notifId);
        if(n?.agenda_key&&!n.payable_id){
          this.app.modals.closeAll();
          this.app.planner.go('calendar');
          this.app.planner.month=n.due_date.slice(0,7);
          this.app.planner.selected=n.due_date;
          this.app.planner.calendar();
        }
        if(n?.payable_id){
          this.app.modals.closeAll();
          this.app.planner.go('bills');
          el('payables-mode-switch').querySelector('[data-payables-mode="payables"]').click();
          this.app.payablesView.openPayModal(n.payable_id,n.installment_id);
        }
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
        if (browserNotificationPermission() !== 'default') return;
        try {
          await Notification.requestPermission();
        } catch {
          this.app.showToast(t('notifications.permission_error'), 'info');
        }
        this.renderPermission();
      });
    }

    const testBtn = el('notif-send-test-btn');
    if (testBtn) {
      testBtn.addEventListener('click', async () => {
        const created = store.addNotification({
          type: 'test',
          title: t('notifications.test_title'),
          body: t('notifications.test_body')
        });
        const delivered = created && await deliverBrowserNotification(created);
        this.app.showToast(t(delivered ? 'notifications.test_delivered' : 'notifications.test_internal'), delivered ? 'success' : 'info');
      });
    }
  }

  async runEvaluation() {
    if (this.app.isLocked) return;
    const created = store.evaluateNotifications(new Date());
    this.updateBadge();
    if((!this.pushActive||!this.app.localSync?.enabled)&&created.length){
      const item=created[0];
      const generic=store.settings.privacyMode||created.length>1||getLanguage()!=='pt-BR';
      await deliverBrowserNotification(generic?{id:'krono-reminders',title:'KRONO',body:tr('Confira seus lembretes.','Revisa tus recordatorios.','Check reminders.')}:item);
    }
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
    el('notif-clear-all').disabled = items.length === 0;
    el('notif-mark-all-read').disabled = store.getNotifications({ unreadOnly: true, limit: 1 }).length === 0;
    if (!items.length) {
      list.innerHTML = '<p class="muted" style="text-align:center;padding:18px;" data-i18n="notifications.empty">' + h(t('notifications.empty')) + '</p>';
      return;
    }
    list.innerHTML = items.map(n => `
      <article class="notif-item${n.read_at ? '' : ' is-unread'}" data-notif-id="${h(n.id)}">
        <div style="display:flex;justify-content:space-between;gap:8px;">
          <strong>${h(n.title)}</strong>
          <small class="muted">${h(localDay(String(n.created_at || '').slice(0, 10)))}</small>
        </div>
        <p class="muted" style="margin:4px 0 0;font-size:0.78rem;">${h(n.agenda_key ? (n.type==='overdue'?tr('Em atraso','En mora','Overdue'):tr('Vencimento','Vencimiento','Due'))+' · '+localDay(n.due_date) : n.body)}</p>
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
      const n=Number(btn.dataset.dueDay);
      btn.textContent=n===0?tr('No dia','El día','On due date'):n+tr(n===1?' dia antes':' dias antes',n===1?' día antes':' días antes',n===1?' day before':' days before');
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

    this.renderPermission();
  }

  renderPermission() {
    this.pushLabel();
    const permission = browserNotificationPermission();
    el('notif-permission-status').textContent = t('notifications.permission_' + permission);
    el('notif-permission-hint').textContent = t('notifications.hint_' + permission);
    el('notif-request-perm-btn').disabled = permission !== 'default';
  }
}
