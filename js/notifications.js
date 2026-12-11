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

export function getZonedDateTimeParts(date = new Date(), timeZone = 'America/Asuncion') {
  const safeDate = date instanceof Date ? date : new Date(date);
  let tz = timeZone || 'America/Asuncion';
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(safeDate);
  } catch {
    tz = 'America/Asuncion';
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  }).formatToParts(safeDate);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : (map.hour || '00');
  return {
    dateStr: `${map.year}-${map.month}-${map.day}`,
    timeStr: `${hour}:${map.minute || '00'}`,
    timezone: tz
  };
}

function diffDaysIso(targetDateStr, currentDateStr) {
  const t = Date.parse(`${targetDateStr}T12:00:00Z`);
  const c = Date.parse(`${currentDateStr}T12:00:00Z`);
  if (!Number.isFinite(t) || !Number.isFinite(c)) return null;
  return Math.round((t - c) / 86_400_000);
}

export async function deliverBrowserNotification(notification) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.ready) {
      const reg = await navigator.serviceWorker.ready;
      if (reg?.showNotification) {
        await reg.showNotification(notification.title, {
          body: notification.body,
          icon: './icons/icon-192.png',
          tag: notification.idempotency_key || notification.id
        });
        return true;
      }
    }
    new Notification(notification.title, {
      body: notification.body,
      icon: './icons/icon-192.png'
    });
    return true;
  } catch {
    return false;
  }
}

export const notificationMethods = {
  getNotificationSettings() {
    return {
      ...DEFAULT_NOTIFICATION_SETTINGS,
      ...(this.notificationSettings || {}),
      due_days_before: Array.isArray(this.notificationSettings?.due_days_before)
        ? [...this.notificationSettings.due_days_before]
        : [...DEFAULT_NOTIFICATION_SETTINGS.due_days_before],
      daily_log_times: Array.isArray(this.notificationSettings?.daily_log_times)
        ? [...this.notificationSettings.daily_log_times]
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
    this.notificationSettings = next;
    this.save();
    return next;
  },

  getNotifications({ unreadOnly = false, limit = 50 } = {}) {
    const list = Array.isArray(this.notifications) ? this.notifications : [];
    const filtered = unreadOnly ? list.filter(n => !n.read_at) : list;
    return filtered.slice(0, limit);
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
    this.notifications.unshift(entry);
    if (this.notifications.length > 100) {
      this.notifications = this.notifications.slice(0, 100);
    }
    if (!skipSave) this.save();
    return entry;
  },

  markNotificationRead(id) {
    if (!Array.isArray(this.notifications)) return false;
    const item = this.notifications.find(n => n.id === id);
    if (!item) return false;
    if (!item.read_at) {
      item.read_at = new Date().toISOString();
      this.save();
    }
    return true;
  },

  markAllNotificationsRead() {
    if (!Array.isArray(this.notifications)) return 0;
    const now = new Date().toISOString();
    let count = 0;
    for (const n of this.notifications) {
      if (!n.read_at) {
        n.read_at = now;
        count++;
      }
    }
    if (count > 0) this.save();
    return count;
  },

  evaluateNotifications(now = new Date()) {
    const settings = this.getNotificationSettings();
    const { dateStr, timeStr } = getZonedDateTimeParts(now, settings.timezone);
    const created = [];

    if (settings.due_reminder_enabled && typeof this.getPayables === 'function') {
      const openPayables = this.getPayables({ status: 'open' });
      for (const p of openPayables) {
        if (p.status === 'paid' || p.status === 'cancelled') continue;

        if (p.type === 'installment' && Array.isArray(p.installments)) {
          for (const inst of p.installments) {
            if (inst.status !== 'pending' || !inst.due_date) continue;
            const diff = diffDaysIso(inst.due_date, dateStr);
            if (diff === null) continue;
            if (diff < 0) {
              const added = this.addNotification({
                type: 'overdue',
                title: `Parcela vencida: ${p.title}`,
                body: `Parcela ${inst.installment_number}/${p.installment_count} (${inst.amount} ${p.currency}) venceu em ${inst.due_date}.`,
                payable_id: p.id,
                installment_id: inst.id,
                idempotency_key: `overdue:${p.id}:${inst.id}:${dateStr}`
              }, { skipSave: true });
              if (added) created.push(added);
            } else if (settings.due_days_before.includes(diff)) {
              const when = diff === 0 ? 'vence hoje' : `vence em ${diff} dia(s)`;
              const added = this.addNotification({
                type: 'due_soon',
                title: `Lembrete de vencimento: ${p.title}`,
                body: `Parcela ${inst.installment_number}/${p.installment_count} (${inst.amount} ${p.currency}) ${when} (${inst.due_date}).`,
                payable_id: p.id,
                installment_id: inst.id,
                idempotency_key: `due:${p.id}:${inst.id}:${diff}:${dateStr}`
              }, { skipSave: true });
              if (added) created.push(added);
            }
          }
        } else if (p.remaining_amount > 0 && p.due_date) {
          const diff = diffDaysIso(p.due_date, dateStr);
          if (diff === null) continue;
          if (diff < 0) {
            const added = this.addNotification({
              type: 'overdue',
              title: `Conta vencida: ${p.title}`,
              body: `Saldo em aberto de ${p.remaining_amount} ${p.currency} venceu em ${p.due_date}.`,
              payable_id: p.id,
              idempotency_key: `overdue:${p.id}:open:${dateStr}`
            }, { skipSave: true });
            if (added) created.push(added);
          } else if (settings.due_days_before.includes(diff)) {
            const when = diff === 0 ? 'vence hoje' : `vence em ${diff} dia(s)`;
            const added = this.addNotification({
              type: 'due_soon',
              title: `Lembrete de vencimento: ${p.title}`,
              body: `Conta aberta (${p.remaining_amount} ${p.currency}) ${when} (${p.due_date}).`,
              payable_id: p.id,
              idempotency_key: `due:${p.id}:open:${diff}:${dateStr}`
            }, { skipSave: true });
            if (added) created.push(added);
          }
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

    if (created.length > 0) {
      this.save();
    }
    return created;
  }
};
