import { store } from './store.js';

const SYNC_ENDPOINT = '/api/krono/state';
const HEALTH_ENDPOINT = '/api/krono/health';
const BACKUPS_ENDPOINT = '/api/krono/backups';
const POLL_INTERVAL_MS = 5000;
const PUSH_DEBOUNCE_MS = 300;

export class LocalSyncClient {
  constructor(app, options = {}) {
    this.app = app;
    this.endpoint = options.endpoint || SYNC_ENDPOINT;
    this.healthEndpoint = options.healthEndpoint || HEALTH_ENDPOINT;
    this.backupsEndpoint = options.backupsEndpoint || BACKUPS_ENDPOINT;
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
    this.pushDebounceMs = options.pushDebounceMs ?? PUSH_DEBOUNCE_MS;
    this.enabled = false;
    this.status = 'offline';
    this.lastSyncedRevision = null;
    this.lastSyncAt = null;
    this.dailyBackupsCount = 0;
    this.lastDailyBackup = null;
    this.dirty = false;
    this.isApplyingRemote = false;
    this.isSyncing = false;
    this.pushTimer = null;
    this.pollTimer = null;
    this.unsubscribe = null;

    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      return;
    }

    this.unsubscribe = store.subscribe(() => {
      if (this.isApplyingRemote) return;
      if (this.enabled) {
        this.dirty = true;
        this.schedulePush();
      }
    });

    this.init();
  }

  setStatus(status) {
    this.status = status;
    if (typeof document !== 'undefined') {
      const pill = document.getElementById('sync-status-pill');
      if (pill) {
        pill.classList.toggle('hide', !this.enabled && status === 'offline');
        pill.classList.toggle('is-syncing', status === 'syncing');
        pill.classList.toggle('is-error', status === 'error');
        pill.textContent = status === 'syncing' ? 'Sync…' : status === 'error' ? 'Sync pendente' : 'Sync';
        const parts = ['Sincronização local ativa'];
        if (this.lastSyncAt) {
          parts.push('Último sync: ' + new Date(this.lastSyncAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }));
        }
        if (this.lastDailyBackup) {
          parts.push('Backup diário: ' + this.lastDailyBackup);
        }
        pill.title = parts.join(' • ');
      }
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('krono-sync-status', {
        detail: {
          enabled: this.enabled,
          status: this.status,
          lastSyncAt: this.lastSyncAt,
          dailyBackupsCount: this.dailyBackupsCount,
          lastDailyBackup: this.lastDailyBackup
        }
      }));
    }
  }

  async refreshHealthInfo() {
    try {
      const res = await fetch(this.healthEndpoint, { cache: 'no-store' });
      if (!res.ok) return;
      const health = await res.json();
      this.dailyBackupsCount = Number(health.dailyBackupsCount) || 0;
      this.lastDailyBackup = health.lastDailyBackup || null;
      this.setStatus(this.status);
    } catch {
      // ignore health fetch failure
    }
  }

  async init() {
    try {
      const res = await fetch(this.endpoint, { cache: 'no-store' });
      if (!res.ok) {
        this.enabled = false;
        this.setStatus('offline');
        return;
      }

      const data = await res.json();
      if (!data || typeof data !== 'object' || !('exists' in data)) {
        this.enabled = false;
        this.setStatus('offline');
        return;
      }

      this.enabled = true;

      if (!data.exists) {
        await this.pushNow({ force: false });
      } else if (data.state && !this.dirty) {
        this.applyRemoteState(data.state, data.revision);
      } else if (data.revision) {
        this.lastSyncedRevision = data.revision;
      }

      this.lastSyncAt = new Date().toISOString();
      this.setStatus('synced');
      await this.refreshHealthInfo();
      this.startListeners();
    } catch {
      this.enabled = false;
      this.setStatus('offline');
    }
  }

  startListeners() {
    if (this.pollTimer) return;

    this.pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      if (this.dirty) {
        this.pushNow();
      } else {
        this.pullIfChanged();
      }
    }, this.pollIntervalMs);

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', () => {
        if (this.dirty) this.pushNow();
        else this.pullIfChanged();
      });
      window.addEventListener('online', () => {
        if (this.dirty) this.pushNow();
        else this.pullIfChanged();
      });
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (this.dirty) this.pushNow();
          else this.pullIfChanged();
        }
      });
    }
  }

  schedulePush() {
    if (!this.enabled) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      this.pushNow();
    }, this.pushDebounceMs);
  }

  applyRemoteState(state, revision) {
    this.isApplyingRemote = true;
    try {
      const ok = store.importJSON(JSON.stringify(state));
      if (ok) {
        this.lastSyncedRevision = revision || null;
        this.lastSyncAt = new Date().toISOString();
        this.dirty = false;
      }
    } finally {
      this.isApplyingRemote = false;
    }
  }

  async pullIfChanged() {
    if (!this.enabled || this.isSyncing || this.dirty) return;
    this.isSyncing = true;
    try {
      const headers = {};
      if (this.lastSyncedRevision) {
        headers['If-None-Match'] = `"${this.lastSyncedRevision}"`;
      }
      const res = await fetch(this.endpoint, { cache: 'no-store', headers });
      if (res.status === 304 || !res.ok) return;
      const data = await res.json();
      if (data?.exists && data.state && data.revision !== this.lastSyncedRevision && !this.dirty) {
        this.applyRemoteState(data.state, data.revision);
        this.setStatus('synced');
        this.refreshHealthInfo();
      }
    } catch {
      // ignore transient offline errors
    } finally {
      this.isSyncing = false;
    }
  }

  async pushNow({ force = false } = {}) {
    if (!this.enabled) return;
    if (this.isSyncing) {
      this.schedulePush();
      return;
    }
    this.isSyncing = true;
    this.setStatus('syncing');
    try {
      const state = JSON.parse(store.exportJSON());
      const res = await fetch(this.endpoint, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          state,
          baseRevision: this.lastSyncedRevision,
          force
        })
      });

      if (res.status === 409) {
        const conflict = await res.json().catch(() => null);
        if (!this.dirty && conflict?.currentState) {
          this.applyRemoteState(conflict.currentState, conflict.currentRevision);
          this.setStatus('synced');
        } else {
          this.setStatus('error');
          this.app?.showToast?.(
            'Conflito de sincronização com o arquivo local (MCP). Recarregue ou exporte um backup.',
            'error'
          );
        }
        return;
      }

      if (!res.ok) {
        this.setStatus('error');
        return;
      }

      const data = await res.json();
      if (data?.revision) {
        this.lastSyncedRevision = data.revision;
        this.lastSyncAt = new Date().toISOString();
        this.dirty = false;
        this.setStatus('synced');
        this.refreshHealthInfo();
      }
    } catch {
      this.setStatus('error');
    } finally {
      this.isSyncing = false;
    }
  }

  async triggerDailyBackup() {
    if (!this.enabled) {
      throw new Error('Sincronização local indisponível neste dispositivo.');
    }
    if (this.dirty) {
      await this.pushNow();
    }
    const res = await fetch(this.backupsEndpoint, { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || 'Falha ao gerar backup diário.');
    }
    this.dailyBackupsCount = Array.isArray(data.backups) ? data.backups.length : this.dailyBackupsCount;
    this.lastDailyBackup = data.backup?.dateKey || this.lastDailyBackup;
    this.setStatus('synced');
    return data;
  }

  destroy() {
    if (this.pushTimer) clearTimeout(this.pushTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.unsubscribe) this.unsubscribe();
  }
}
