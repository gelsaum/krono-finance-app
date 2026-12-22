import {getZonedDateTimeParts} from './utils/zonedDate.js';
import {ledgerStorage} from './storage/space.js';
function personal(){
  if(typeof window==='undefined')return {};
  try{return JSON.parse(ledgerStorage.getItem('kr-reminders')||'{}')||{};}catch{return {};}
}
import {agenda,dayKey} from './planning.js';
export {getZonedDateTimeParts};
/* ==========================================================================
   NOTIFICATIONS & REMINDERS ENGINE (OPT-IN, IDEMPOTENT & TIMEZONE-AWARE)
   ========================================================================== */

import { generateUUID } from './utils/formatters.js';

export const DEFAULT_NOTIFICATION_SETTINGS = {
  due_reminder_enabled: false,
  due_days_before: [1, 3],
  daily_log_reminder_enabled: false,
  daily_log_times: ['07:00', '20:00'],
  timezone: 'America/Asuncion',
  push_subscription: null
};

function diffDaysIso(targetDateStr, currentDateStr) {
  const t = Date.parse(`${targetDateStr}T12:00:00Z`);
  const c = Date.parse(`${currentDateStr}T12:00:00Z`);
  if (!Number.isFinite(t) || !Number.isFinite(c)) return null;
  return Math.round((t - c) / 86_400_000);
}

export async function deliverBrowserNotification(notification) {
  if (globalThis.isSecureContext === false || typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  let readinessTimeout;
  try {
    const worker = globalThis.navigator?.serviceWorker;
    if (worker?.ready) {
      const registration = await Promise.race([
        worker.ready,
        new Promise(resolve => { readinessTimeout = setTimeout(resolve, 1500); })
      ]);
      if (registration?.showNotification) {
        await registration.showNotification(notification.title, {
          body: notification.body,
          icon: './icons/krono-192.png',
          tag: notification.idempotency_key || notification.id
        });
        return true;
      }
    }
    new Notification(notification.title, {
      body: notification.body,
      icon: './icons/krono-192.png'
    });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(readinessTimeout);
  }
}

export const notificationMethods = {
  getNotificationSettings() {
    const prefs={...this.notificationSettings,...personal()};
    return {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      ...prefs,
      due_days_before: Array.isArray(prefs?.due_days_before)
        ? [...prefs.due_days_before]
        : [...DEFAULT_NOTIFICATION_SETTINGS.due_days_before],
      daily_log_times: Array.isArray(prefs?.daily_log_times)
        ? [...prefs.daily_log_times]
        : [...DEFAULT_NOTIFICATION_SETTINGS.daily_log_times]
    };
  },

  updateNotificationSettings(patch = {}) {
    const curr = this.getNotificationSettings();
    const next = { ...curr };
    if (patch.due_reminder_enabled !== undefined) next.due_reminder_enabled = Boolean(patch.due_reminder_enabled);
    if (patch.daily_log_reminder_enabled !== undefined) next.daily_log_reminder_enabled = Boolean(patch.daily_log_reminder_enabled);
    if (Array.isArray(patch.due_days_before)) {
      next.due_days_before = [...new Set(patch.due_days_before.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 60))].sort((a, b) => a - b);
    }
    if (Array.isArray(patch.daily_log_times)) {
      next.daily_log_times = [...new Set(patch.daily_log_times.map(s => String(s).trim()).filter(s => /^\d{2}:\d{2}$/.test(s)))].sort();
    }
    if (patch.timezone) {
      next.timezone = String(patch.timezone).trim();
    }
    if (patch.push_subscription !== undefined) {
      next.push_subscription = patch.push_subscription;
    }
    next.updated_at = new Date().toISOString();
    if(typeof window!=='undefined'){
      const {due_reminder_enabled,daily_log_reminder_enabled,due_days_before,daily_log_times}=next;
      ledgerStorage.setItem('kr-reminders',JSON.stringify({due_reminder_enabled,daily_log_reminder_enabled,due_days_before,daily_log_times}));
      if(!patch.timezone && patch.push_subscription===undefined)return next;
      this.notificationSettings={...this.notificationSettings,timezone:next.timezone,push_subscription:next.push_subscription,updated_at:next.updated_at};
    }else this.notificationSettings = next;
    this.save();
    return next;
  },

  getNotifications({ unreadOnly = false, limit = 50 } = {}) {
    const list = Array.isArray(this.notifications) ? this.notifications : [];
    const seen=new Set();
    const open=new Map((this.getPayables?.({status:'open'})||[]).map(p=>[p.id,p]));
    return list.filter(n=>{
      if(n.dismissed_at)return false;
      if(n.agenda_key){
        if(seen.has(n.agenda_key))return false;
        seen.add(n.agenda_key);
      }
      if(n.payable_id){
        const p=open.get(n.payable_id);
        if(!p || (n.installment_id&&!p.installments.some(i=>i.id===n.installment_id&&i.status==='pending')))return false;
        const key=n.payable_id+'|'+(n.installment_id||'');
        if(seen.has(key))return false;
        seen.add(key);
      }
      return !unreadOnly||!n.read_at;
    }).slice(0,limit);
  },

  addNotification({ type, title, body, payable_id = null, installment_id = null, idempotency_key = null }, { skipSave = false } = {}) {
    if (!Array.isArray(this.notifications)) this.notifications = [];
    if (idempotency_key && this.notifications.some(n => n.idempotency_key === idempotency_key)) {
      return null;
    }
    const entry = {
      id: generateUUID(),
      type,
      title: String(title || 'KRONO'),
      body: String(body || ''),
      payable_id,
      installment_id,
      idempotency_key,
      read_at: null,
      created_at: new Date().toISOString()
    };
    if(payable_id){
      this.notifications=this.notifications.filter(n=>n.payable_id!==payable_id||n.installment_id!==installment_id);
    }
    this.notifications.unshift(entry);
    if (this.notifications.length > 100) {
      // Preserve active reminder keys even when the agenda has over 100 items.
      this.notifications=this.notifications.filter((n,i)=>i<100||n.agenda_key);
    }
    if (!skipSave) this.save({deviceOnly:true});
    return entry;
  },

  markNotificationRead(id) {
    if (!Array.isArray(this.notifications)) return false;
    const item = this.notifications.find(n => n.id === id && !n.dismissed_at);
    if (!item) return false;
    if (!item.read_at) {
      item.read_at = new Date().toISOString();
      this.save({deviceOnly:true});
    }
    return true;
  },

  markAllNotificationsRead() {
    if (!Array.isArray(this.notifications)) return 0;
    const now = new Date().toISOString();
    let count = 0;
    for (const n of this.notifications) {
      if (!n.dismissed_at && !n.read_at) {
        n.read_at = now;
        count++;
      }
    }
    if (count > 0) this.save({deviceOnly:true});
    return count;
  },

  clearNotifications() {
    const dismissedAt = new Date().toISOString();
    const visible = this.getNotifications({ limit: Infinity });
    for (const notification of this.notifications || []) if(!notification.dismissed_at)notification.dismissed_at = dismissedAt;
    if (visible.length) this.save({deviceOnly:true});
    return visible.length;
  },

  evaluateNotifications(now = new Date()) {
    const settings = this.getNotificationSettings();
    const { dateStr, timeStr } = getZonedDateTimeParts(now, settings.timezone);
    const created = [];
    let changed=false;

    if (settings.due_reminder_enabled && typeof this.getPayables === 'function') {
      const start=new Date(dateStr+'T12:00:00');
      const end=new Date(start);
      end.setDate(end.getDate()+Math.max(0,...settings.due_days_before));
      const pending=agenda(this,start,dayKey(end)).filter(r=>r.kind!=='income');
      const active=new Set();
      for(const r of pending){
        const diff=diffDaysIso(r.date,dateStr);
        const key=JSON.stringify([r.kind,r.id,r.part||'',r.date]);
        active.add(key);
        if(diff===null || (diff>=0&&!settings.due_days_before.includes(diff)))continue;
        const overdue=diff<0;
        const type=overdue?'overdue':'due_soon';
        const when=overdue?'em atraso':diff===0?'vence hoje':'vence em '+diff+' dia(s)';
        const added=this.addNotification({
          type,title:r.name,body:`${r.amount} ${r.currency} • ${when} (${r.date}).`,
          payable_id:r.kind==='bill'?r.id:null, installment_id:r.part||null,
          idempotency_key:type+':'+key+(overdue?'':':'+dateStr)
        },{skipSave:true});
        if(added){
          this.notifications=this.notifications.filter(n=>n.agenda_key!==key);
          added.agenda_key=key;
          added.due_date=r.date;
          added.agenda_kind=r.kind;
          created.push(added);
        }
      }
      for(const n of this.notifications||[]){
        if(n.agenda_key&&!active.has(n.agenda_key)&&n.due_date<=dayKey(end)){
          delete n.agenda_key;
          n.dismissed_at=now.toISOString();
          changed=true;
        }
      }
    }

    if (settings.daily_log_reminder_enabled && settings.daily_log_times.includes(timeStr)) {
      const added = this.addNotification({
        type: 'daily_entry',
        title: 'Hora de registrar seus gastos no KRONO',
        body: `Lembrete das ${timeStr}: lance seus gastos e entradas de hoje para manter o Safe-to-Spend em dia.`,
        idempotency_key: `daily:${timeStr}:${dateStr}`
      }, { skipSave: true });
      if (added) created.push(added);
    }

    if (changed || created.length > 0) {
      this.save({deviceOnly:true});
    }
    return created;
  }
};
