import {deviceLabel} from './utils/authorship.js';
import {makePatch} from './utils/delta.js';
import {sameLedger,forDevice,forServer} from './utils/syncPolicy.js';
import { reviewCopies } from './components/syncReview.js';
import { scopedHeaders, switchSpace } from './storage/space.js';
import { ledgerStorage as localStorage, activeSpace } from './storage/space.js';
import { store } from './store.js';
import { captureMergeBaseline, mergeConflictingStates } from './utils/syncMerge.js';

const SYNC_ENDPOINT = '/api/krono/state';
const HEALTH_ENDPOINT = '/api/krono/health';
const BACKUPS_ENDPOINT = '/api/krono/backups';
const VAULT_KEY_STORAGE = 'krono_vault_key';
const SYNC_DIRTY_STORAGE = 'krono_sync_dirty';
const SYNC_REV_STORAGE = 'krono_sync_rev';
const VAULT_KEY_RE = /^[A-Za-z0-9_-]{16,128}$/;
const POLL_INTERVAL_MS = 5000;
const PUSH_DEBOUNCE_MS = 300;

function readStorage(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(key, val) {
  try {
    if (val === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(val));
    return true;
  } catch (err) {
    console.warn(`[krono-sync] Não foi possível salvar ${key} no localStorage:`, err);
    return false;
  }
}

function readStoredVaultKey() {
  const val = readStorage(VAULT_KEY_STORAGE);
  return val && VAULT_KEY_RE.test(val.trim()) ? val.trim() : null;
}

export class LocalSyncClient {
  constructor(app, options = {}) {
    this.app = app;
    this.endpoint = options.endpoint || SYNC_ENDPOINT;
    this.healthEndpoint = options.healthEndpoint || HEALTH_ENDPOINT;
    this.backupsEndpoint = options.backupsEndpoint || BACKUPS_ENDPOINT;
    this.pollIntervalMs = options.pollIntervalMs ?? POLL_INTERVAL_MS;
    this.pushDebounceMs = options.pushDebounceMs ?? PUSH_DEBOUNCE_MS;
    this.enabled = false;
    this.serverMode = 'offline';
    this.vaultKey = activeSpace ? null : readStoredVaultKey();
    this.googleEnabled = false;
    this.googleUser = null;
    this._authNoticeHandled = false;
    this.status = 'offline';
    this.lastSyncedRevision = readStorage(SYNC_REV_STORAGE);
    this.lastSyncAt = null;
    this.dailyBackupsCount = 0;
    this.lastDailyBackup = null;
    this.dirty = readStorage(SYNC_DIRTY_STORAGE) === '1';
    this.hasConflict = false;
    this.mutationSeq = 0;
    this.pending=[];
    if(this.dirty)try{
      const saved=JSON.parse(readStorage('kr-outbox')||'[]');
      if(Array.isArray(saved))this.pending=saved.slice(-250);
    }catch{}
    this.knownSyncedTxIds = new Set();
    this.mergeBaseline = null;
    this.sessionGen = 0;
    this.isApplyingRemote = false;
    this.isSyncing = false;
    this.pushTimer = null;
    this.nextRetry=0;
    this.failures=0;
    this.pollTimer = null;
    this.listenersBound = false;
    this._onOnline = null;
    this._onFocus = null;
    this._onVisibility = null;
    this.unsubscribe = null;

    if (typeof window === 'undefined' || typeof fetch !== 'function') {
      return;
    }

    this.unsubscribe = store.subscribe((_,options) => {
      if (options?.deviceOnly) return;
      if (this.isApplyingRemote || this.app?.isLocked) return;
      this.mutationSeq++;
      this.hasConflict = false;
      if (activeSpace || this.enabled || this.vaultKey || this.serverMode === 'single') {
        this.dirty = true;
        // Payload remains in the vault, including PIN encryption when enabled.
        this.pending.push({id:crypto.randomUUID?.()||String(Date.now()),at:Date.now()});
        this.pending=this.pending.slice(-250);
        writeStorage('kr-outbox',JSON.stringify(this.pending));
        writeStorage(SYNC_DIRTY_STORAGE, '1');
        if (this.enabled) {
          if (!this.problem) this.setStatus('syncing');
          this.schedulePush();
        }
      }
    });

    this._retry = async () => {
      if (this.app?.isLocked || this.retrying) return;
      if (this.isSyncing) {
        this.app?.showToast?.(this.problem || 'Conferindo o servidor…', 'info');
        return;
      }
      this.retrying = true;
      try {
        this.nextRetry=0;
        if (!this.enabled) await this.init();
        else if (this.dirty && !this.hasConflict) await this.pushNow();
        else await this.pullIfChanged();
        if (this.hasConflict && this.enabled) {
          await this.reviewConflict();
          return;
        }
        this.app?.showToast?.(this.status === 'synced' && !this.dirty
          ? 'Sincronização confirmada.' : this.problem || 'Sincronização em andamento.',
          this.status === 'error' ? 'error' : 'info');
      } catch {
        this.app?.showToast?.('Não foi possível comparar. Confira a conexão e tente novamente.', 'error');
      } finally { this.retrying = false; }
    };
    const pill = globalThis.document?.getElementById?.('sync-status-pill');
    if (pill?.setAttribute) {
      pill.setAttribute('role','button');
      pill.tabIndex=0;
      pill.style.cursor='pointer';
      pill.onclick=this._retry;
      pill.onkeydown=e=>{if (['Enter',' '].includes(e.key)) { e.preventDefault(); this._retry(); }};
    }
    this.startListeners();
    this.ready=this.init();
  }

  async reviewConflict() {
    const gen=this.sessionGen, seq=this.mutationSeq;
    const storageAtOpen=readStorage('krono_state_v2');
    const check=()=>{
      if (this.app?.isLocked || gen!==this.sessionGen || seq!==this.mutationSeq ||
          !this.hasConflict || !this.enabled || !this.dirty || storageAtOpen!==readStorage('krono_state_v2')) {
        throw Error('O aparelho mudou. Feche e compare novamente.');
      }
    };
    const get=async()=>{
      const res=await fetch(this.endpoint,{cache:'no-store',headers:this.getAuthHeaders()});
      if (!res.ok) throw Error('Falha ao consultar o servidor. Tente novamente.');
      const data=await res.json();
      check();
      if(!data.exists || !data.state || !data.revision) throw Error('Versão indisponível.');
      return data;
    };
    const remote=await get();
    const local=JSON.parse(store.exportJSON());
    const {authEnabled,pinHash,pinSalt,...settings}=local.settings;
    local.settings=settings;
    reviewCopies(local,remote.state,async combined=>{
      check();
      if (this.isSyncing) throw Error('Aguarde e tente de novo.');
      this.isSyncing=true;
      try {
        store.createLocalBackup('Celular antes de resolver sincronização');
        let next=remote;
        const stale='O servidor mudou novamente. Feche e toque em Sync para comparar de novo.';
        if (combined) {
          const res=await fetch(this.endpoint,{method:'PUT',
            headers:{'Content-Type':'application/json',...this.getAuthHeaders()},
            body:JSON.stringify({state:forServer(combined),devicePreferences:true,device:deviceLabel(),baseRevision:remote.revision})});
          if (res.status===409) throw Error(stale);
          if (!res.ok) throw Error('Envio recusado ('+res.status+'). Feche e tente novamente.');
          const saved=await res.json();
          if(!saved.ok || !saved.revision) throw Error('Gravação sem confirmação.');
          next=await get();
          if(next.revision!==saved.revision) throw Error(stale);
        } else {
          next=await get();
          if(next.revision!==remote.revision) throw Error(stale);
        }
        check();
        if(!this.applyRemoteState(next.state,next.revision)) throw Error('Falha ao atualizar o aparelho. Preserve o backup.');
        this.setStatus('synced');
        this.app?.showToast?.('Sincronização confirmada.','success');
        void this.refreshHealthInfo();
      } finally { this.isSyncing=false; }
    });
  }

  setStatus(status, reason = '') {
    if(status==='synced'&&!this.dirty&&this.pending.length){
      this.pending=[];writeStorage('kr-outbox',null);
    }
    if (status === 'synced') this.problem = '';
    if (status === 'error' || status === 'offline') {
      this.problem = reason || (this.hasConflict ? '409 · Toque em Sync pendente para comparar as cópias.'
        : 'Sem confirmação do servidor. Verifique a conexão e toque para tentar novamente.');
    }
    if(status==='synced'){this.failures=0;this.nextRetry=0;}
    if(status==='error'&&!this.hasConflict){
      this.failures=Math.min(5,this.failures+1);
      this.nextRetry=Date.now()+(reason.startsWith('429')?60000:Math.min(60000,5000*2**(this.failures-1)));
    }
    this.status = status;
    if (typeof document !== 'undefined') {
      const pill = globalThis.document?.getElementById?.('sync-status-pill');
      if (pill) {
        pill.classList.toggle('hide', !this.dirty && !this.enabled && status === 'offline');
        pill.classList.toggle('is-syncing', status === 'syncing');
        pill.classList.toggle('is-error', status === 'error' || (this.dirty && !this.enabled));
        pill.textContent = status === 'syncing' ? 'Sync…' : status === 'error' || this.dirty ? 'Sync pendente' : 'Sync';
        const parts = [this.problem || 'Toque para sincronizar'];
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
          serverMode: this.serverMode,
          hasVaultKey: Boolean(this.vaultKey),
          googleEnabled: this.googleEnabled,
          googleUser: this.googleUser,
          status: this.status,
          lastSyncAt: this.lastSyncAt,
          dailyBackupsCount: this.dailyBackupsCount,
          lastDailyBackup: this.lastDailyBackup
        }
      }));
    }
  }

  getAuthHeaders() {
    if (activeSpace) return scopedHeaders();
    return this.vaultKey ? { 'X-Krono-Vault': this.vaultKey } : {};
  }

  generateVaultKey() {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `krono_${hex}`;
  }

  async connectVaultKey(rawKey) {
    if (this.dirty) throw Error('Sincronize as alterações antes de trocar de cofre.');
    const trimmed = String(rawKey || '').trim();
    if (!VAULT_KEY_RE.test(trimmed)) {
      throw new Error('Chave inválida. Use entre 16 e 128 caracteres (letras, números, - ou _).');
    }
    this.sessionGen++;
    this.mergeBaseline = null;
    this.knownSyncedTxIds.clear();
    this.vaultKey = trimmed;
    const saved = writeStorage(VAULT_KEY_STORAGE, trimmed);
    if (!saved) {
      this.app?.showToast?.('Aviso: não foi possível salvar a chave no navegador; copie-a antes de fechar.', 'info');
    }
    this.lastSyncedRevision = null;
    writeStorage(SYNC_REV_STORAGE, null);
    this.dirty = false;
    this.hasConflict = false;
    writeStorage(SYNC_DIRTY_STORAGE, null);
    await this.init();
    return { enabled: this.enabled, serverMode: this.serverMode };
  }

  disconnectVaultKey() {
    if(this.dirty)return false;
    this.sessionGen++;
    this.mergeBaseline = null;
    this.knownSyncedTxIds.clear();
    if (this.pushTimer) {
      clearTimeout(this.pushTimer);
      this.pushTimer = null;
    }
    this.vaultKey = null;
    this.lastSyncedRevision = null;
    this.dirty = false;
    this.hasConflict = false;
    this.enabled = false;
    this.dailyBackupsCount = 0;
    this.lastDailyBackup = null;
    writeStorage(VAULT_KEY_STORAGE, null);
    writeStorage(SYNC_DIRTY_STORAGE, null);
    writeStorage(SYNC_REV_STORAGE, null);
    this.setStatus('offline');
  }

  async refreshHealthInfo() {
    try {
      const res = await fetch(this.healthEndpoint, {
        cache: 'no-store',
        headers: this.getAuthHeaders()
      });
      if (!res.ok) return;
      const health = await res.json();
      if (health.mode) {
        this.serverMode = health.mode === 'multi' ? 'multi' : 'single';
      }
      this.dailyBackupsCount = Number(health.dailyBackupsCount) || 0;
      this.lastDailyBackup = health.lastDailyBackup || null;
      this.setStatus(this.status, this.problem);
    } catch (err) {
      console.warn('[krono-sync] Falha ao atualizar status de backup:', err?.message);
    }
  }

  async checkGoogleAuth() {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return null;
    if (!this._authNoticeHandled) {
      this._authNoticeHandled = true;
      try {
        const url = new URL(window.location.href);
        const authParam = url.searchParams.get('auth');
        if (authParam) {
          url.searchParams.delete('auth');
          window.history.replaceState({}, '', url.pathname + url.search + url.hash);
          if (authParam === 'google_ok') {
            this.app?.showToast?.('Conta Google conectada! Sincronizando seu cofre...', 'success');
          } else if (authParam === 'google_unconfigured') {
            this.app?.showToast?.('Login Google ainda não configurado neste servidor.', 'info');
          } else if (authParam === 'google_error') {
            this.app?.showToast?.('Não foi possível entrar com o Google. Tente novamente.', 'error');
          }
        }
      } catch {}
    }

    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) return null;
      const data = await res.json().catch(() => null);
      if (!data) return null;
      this.googleEnabled = Boolean(data.googleEnabled);
      this.googleUser = data.authenticated ? data.user : null;
      store.googleActor = this.googleUser?.name || this.googleUser?.email || null;
      if (!activeSpace && data.authenticated && data.vaultKey && VAULT_KEY_RE.test(data.vaultKey) && data.vaultKey !== this.vaultKey) {
        if(this.dirty && this.vaultKey) {
          this.enabled=false;
          this.setStatus('error','Conta Google diferente. Volte à conta anterior antes de sincronizar.');
          return {blocked:true};
        }
        this.vaultKey = data.vaultKey;
        writeStorage(VAULT_KEY_STORAGE, data.vaultKey);
        this.lastSyncedRevision = null;
        writeStorage(SYNC_REV_STORAGE, null);
        this.mergeBaseline = null;
        this.knownSyncedTxIds.clear();
      }
      return data;
    } catch {
      return null;
    }
  }

  async logoutGoogle() {
    if (this.dirty && (!(await this.pushNow())?.ok || this.dirty)) {
      this.app?.showToast?.('Sincronize as alterações antes de sair.', 'error');
      return false;
    }
    try {
      await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {}
    this.googleUser = null;
    store.googleActor = null;
    this.disconnectVaultKey();
    if (activeSpace) switchSpace();
  }

  async init() {
    if (this.app?.isLocked) return;
    const gen = this.sessionGen;
    try {
      if ((await this.checkGoogleAuth())?.blocked) return;
      if (gen !== this.sessionGen) return;

      const healthRes = await fetch(this.healthEndpoint, {
        cache: 'no-store',
        headers: this.getAuthHeaders()
      });
      if (gen !== this.sessionGen) return;
      if (activeSpace && [401,403].includes(healthRes.status)) return switchSpace();
      if (!healthRes.ok) {
        if (healthRes.status >= 500) {
          console.warn('[krono-sync] Erro HTTP em /api/krono/health:', healthRes.status);
        }
        this.serverMode = 'offline';
        this.enabled = false;
        this.setStatus('offline');
        return;
      }

      const health = await healthRes.json().catch(() => null);
      if (gen !== this.sessionGen) return;
      if (!health || !health.ok) {
        this.serverMode = 'offline';
        this.enabled = false;
        this.setStatus('offline');
        return;
      }

      this.serverMode = health.mode === 'multi' ? 'multi' : 'single';
      this.dailyBackupsCount = Number(health.dailyBackupsCount) || 0;
      this.lastDailyBackup = health.lastDailyBackup || null;

      if (this.serverMode === 'multi' && ((!this.vaultKey && !activeSpace) || !health.authenticated)) {
        this.enabled = false;
        this.setStatus('offline');
        return;
      }

      const res = await fetch(this.endpoint, {
        signal:globalThis.AbortSignal?.timeout?.(30000),
        cache: 'no-store',
        headers: this.getAuthHeaders()
      });
      if (gen !== this.sessionGen) return;
      if (activeSpace && [401,403].includes(res.status)) return switchSpace();
      if (!res.ok) {
        console.warn('[krono-sync] Erro HTTP em GET /api/krono/state:', res.status);
        this.enabled = false;
        this.setStatus('error', res.status + ' · Falha ao abrir os dados no servidor.');
        return;
      }

      const data = await res.json();
      if (gen !== this.sessionGen) return;
      if (!data || typeof data !== 'object' || !('exists' in data)) {
        this.enabled = false;
        this.setStatus('offline');
        return;
      }

      this.enabled = true;
      this.startListeners();

      if (activeSpace && !data.exists) throw Error('Espaço indisponível');
      if (!data.exists) {
        const pushRes = await this.pushNow({ force: false });
        if (gen !== this.sessionGen) return;
        if (!pushRes?.ok) {
          this.dirty = true;
          writeStorage(SYNC_DIRTY_STORAGE, '1');
          if (this.status !== 'error') this.setStatus('error');
          return;
        }
      } else if (this.dirty) {
        const pushRes = await this.pushNow({ force: false });
        if (gen !== this.sessionGen) return;
        if (!pushRes?.ok) return;
      } else if (data.state) {
        const applied = this.applyRemoteState(data.state, data.revision);
        if (!applied) {
          this.setStatus('error', 'Falha ao abrir a cópia do servidor neste aparelho.');
          return;
        }
      } else if (data.revision) {
        this.lastSyncedRevision = data.revision;
        writeStorage(SYNC_REV_STORAGE, data.revision);
      }

      this.lastSyncAt = new Date().toISOString();
      this.setStatus('synced');
    } catch (err) {
      if (gen !== this.sessionGen) return;
      console.warn('[krono-sync] Servidor indisponível no momento:', err?.message);
      this.serverMode = 'offline';
      this.enabled = false;
      this.setStatus('offline');
    }
  }

  startListeners() {
    if (!this.pollTimer) {
      this.pollTimer = setInterval(() => {
        if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
        if (!this.enabled||this.isSyncing||Date.now()<this.nextRetry||globalThis.navigator?.onLine===false) return;
        if (this.dirty && !this.hasConflict) {
          this.pushNow();
        } else if (!this.dirty) {
          this.pullIfChanged();
        }
      }, this.pollIntervalMs);
    }

    if (this.listenersBound) return;
    this.listenersBound = true;

    const onReconnectOrFocus = () => {
      if (!this.enabled) {
        if (activeSpace || this.vaultKey || this.serverMode !== 'multi') {
          this.init();
        }
        return;
      }
      if(Date.now()<this.nextRetry)return;
      if (this.dirty && !this.hasConflict) this.pushNow();
      else if (!this.dirty) this.pullIfChanged();
    };

    this._onFocus = onReconnectOrFocus;
    this._onOnline = () => {this.nextRetry=0;onReconnectOrFocus();};
    this._onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        onReconnectOrFocus();
      }
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('focus', this._onFocus);
      window.addEventListener('online', this._onOnline);
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this._onVisibility);
    }
  }

  schedulePush() {
    if (!this.enabled || this.hasConflict) return;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    this.pushTimer = setTimeout(() => {
      this.pushTimer = null;
      if(this.dirty&&!this.hasConflict&&Date.now()>=this.nextRetry)this.pushNow();
    }, this.pushDebounceMs);
  }

  applyRemoteState(state, revision, pendingMerge=false) {
    if (this.app?.isLocked) return false;
    this.isApplyingRemote = true;
    try {
      const prior=store.activity?.[0]?.id;
      const changed=this.lastSyncAt && state.activity?.length && prior!==state.activity[0].id;
      const device=forDevice(state,store,Boolean(this.lastSyncedRevision));
      const ok = store.importJSON(JSON.stringify(device), { preserveLocalPin: true });
      if (ok) {
        if(changed && state.activity[0].actor!==store.googleActor && readStorage('activity_alerts')!=='off')
          this.app?.showToast?.('Novas movimentações no espaço. Veja o histórico no Extrato.', 'info');
        this.knownSyncedTxIds = new Set((state.transactions || []).map(t => t.id));
        this.mergeBaseline = captureMergeBaseline(state);
        this.lastSyncedRevision = revision || null;
        if(!pendingMerge)this.lastSyncAt = new Date().toISOString();
        this.dirty = pendingMerge;
        this.hasConflict = false;
        writeStorage(SYNC_REV_STORAGE, revision || null);
        writeStorage(SYNC_DIRTY_STORAGE, pendingMerge?'1':null);
      } else {
        console.warn('[krono-sync] Falha ao importar estado remoto para o navegador.');
      }
      return Boolean(ok);
    } finally {
      this.isApplyingRemote = false;
    }
  }

  async pullIfChanged() {
    if (!this.enabled || this.isSyncing || this.dirty) return;
    const gen = this.sessionGen;
    this.isSyncing = true;
    try {
      const headers = { ...this.getAuthHeaders() };
      if (this.lastSyncedRevision) {
        headers['If-None-Match'] = `"${this.lastSyncedRevision}"`;
      }
      const res = await fetch(this.endpoint, {
        signal:globalThis.AbortSignal?.timeout?.(30000), cache: 'no-store', headers });
      if (gen !== this.sessionGen) return;
      if (activeSpace && [401,403].includes(res.status)) { this.enabled=false; switchSpace(); return {ok:false}; }
      if (res.status === 401) {
        this.enabled = false;
        this.setStatus('offline');
        return;
      }
      if (res.status === 304) {
        if (!this.dirty && this.lastSyncedRevision && this.status !== 'synced') {
          this.lastSyncAt = new Date().toISOString();
          this.setStatus('synced');
        }
        return;
      }
      if (!res.ok) {
        this.setStatus('error', res.status + ' · Falha ao consultar o servidor.');
        return;
      }
      const data = await res.json();
      if (gen !== this.sessionGen) return;
      if (!this.dirty && data?.exists && data.revision && data.revision === this.lastSyncedRevision) {
        if (this.status !== 'synced') this.setStatus('synced');
        return;
      }
      if (data?.exists && data.state && data.revision !== this.lastSyncedRevision && !this.dirty) {
        const ok = this.applyRemoteState(data.state, data.revision);
        this.setStatus(ok ? 'synced' : 'error');
        if (ok) this.refreshHealthInfo();
      }
    } catch (err) {
      if (gen === this.sessionGen) {
        this.setStatus('error', 'Falha de conexão ao consultar o servidor.');
      }
    } finally {
      this.isSyncing = false;
    }
  }

  async pushNow({ force = false, mergeAttempt = 0 } = {}) {
    if (!this.enabled || this.app?.isLocked) return { ok: false };
    if (this.isSyncing) {
      this.schedulePush();
      return { ok: false, deferred: true };
    }
    const gen = this.sessionGen;
    const seqAtStart = this.mutationSeq;
    this.isSyncing = true;
    this.setStatus('syncing');
    try {
      const state = forServer(JSON.parse(store.exportJSON()));
      const pendingIds=new Set(this.pending.map(x=>x.id));
      const logAttempt=status=>{
        try{
          const history=JSON.parse(readStorage('kr-retries')||'[]');
          history.push({at:Date.now(),status,count:pendingIds.size});
          writeStorage('kr-retries',JSON.stringify(history.slice(-40)));
        }catch{}
      };
      const patch=!force&&this.lastSyncedRevision&&mergeAttempt===0?makePatch(state,this.mergeBaseline):null;
      const res = await fetch(this.endpoint, {
        signal:globalThis.AbortSignal?.timeout?.(30000),
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...this.getAuthHeaders() },
        body: JSON.stringify({
          ...(patch?{patch}:{state}),
          devicePreferences:true,device:deviceLabel(),
          baseRevision: this.lastSyncedRevision,
          force
        })
      }).catch(err=>{logAttempt(0);throw err;});
      if(gen===this.sessionGen)logAttempt(res.status);
      if (gen !== this.sessionGen) return { ok: false };

      if (activeSpace && [401,403].includes(res.status)) { this.enabled=false; switchSpace(); return {ok:false}; }
      if (res.status === 401) {
        this.enabled = false;
        this.setStatus('offline');
        return { ok: false };
      }

      if (res.status === 409) {
        const conflict = await res.json().catch(() => null);
        if(gen!==this.sessionGen || this.app?.isLocked)return {ok:false};
        if(patch && conflict?.currentState && this.mutationSeq===seqAtStart){
          // Full snapshot retry lets the server recognise an already committed request.
          this.isSyncing=false;
          return await this.pushNow({mergeAttempt:1});
        }
        if (this.mutationSeq === seqAtStart && !this.dirty && conflict?.currentState) {
          const ok = this.applyRemoteState(conflict.currentState, conflict.currentRevision);
          this.setStatus(ok ? 'synced' : 'error');
          return { ok };
        }
        if (this.mutationSeq !== seqAtStart) {
          this.schedulePush();
          return { ok: false, deferred: true };
        }
        // A revision changed while the device was offline. Only accept the
        // server without a baseline when every financial field still matches.
        if (conflict?.currentState && conflict.currentRevision && sameLedger(state,conflict.currentState)) {
          const ok=this.applyRemoteState(conflict.currentState,conflict.currentRevision);
          this.setStatus(ok?'synced':'error');
          return {ok};
        }
        if (!this.hasConflict && this.mergeBaseline && conflict?.currentState && conflict?.currentRevision && mergeAttempt < 2) {
          const mergeRes = mergeConflictingStates(conflict.currentState, state, this.knownSyncedTxIds, this.mergeBaseline);
          if(mergeRes.ok&&mergeRes.changed){
            try{store.createLocalBackup('Antes de combinar aparelhos');}
            catch{
              this.hasConflict=true;
              this.setStatus('error','Falha ao criar a cópia preventiva. Confira o espaço do aparelho.');
              return {ok:false,conflict:true};
            }
            if(!this.applyRemoteState(mergeRes.merged,conflict.currentRevision,true)){
              this.hasConflict=true;this.setStatus('error');return {ok:false,conflict:true};
            }
            this.knownSyncedTxIds = new Set((conflict.currentState.transactions || []).map(t => t.id));
            this.mergeBaseline = captureMergeBaseline(conflict.currentState);
            this.isSyncing = false;
            const retry = await this.pushNow({ force: false, mergeAttempt: mergeAttempt + 1 });
            if (retry?.ok) {
              this.app?.showToast?.('Sincronização mesclada automaticamente com outro aparelho.', 'info');
            }
            return retry;
          }
        }
        this.hasConflict = true;
        this.setStatus('error');
        return { ok: false, conflict: true };
      }

      if (!res.ok) {
        const errBody = await res.json().catch(() => null);
        console.warn('[krono-sync] Erro HTTP ao enviar estado:', res.status, errBody?.error);
        const message = ({
          400:'O servidor recusou o formato dos dados. Exporte um backup local.',
          413:'Os dados excedem o limite de envio.',
          422:'O servidor recusou a alteração. Confira se o app está atualizado.',
          429:'Muitas solicitações. Aguarde um minuto.',
          500:'O servidor não conseguiu salvar. Os dados continuam neste aparelho.'
        })[res.status] || 'Falha ao enviar. Toque em Sync para tentar novamente.';
        this.setStatus('error', res.status + ' · ' + message);
        return { ok: false, error: errBody?.error };
      }

      const data = await res.json();
      if (gen !== this.sessionGen) return { ok: false };
      if (!data?.ok || !data.revision) {
        this.setStatus('error', 'O servidor não confirmou a gravação.');
        return { ok: false };
      }

      this.pending=this.pending.filter(x=>!pendingIds.has(x.id));
      writeStorage('kr-outbox',this.pending.length?JSON.stringify(this.pending):null);
      if (Array.isArray(data.activity) && !this.app?.isLocked){
        const changed=store.activity?.[0]?.id!==data.activity[0]?.id;
        store.activity=data.activity;
        const confirmed=new Map((data.attribution||[]).map(t=>[t.id,t]));
        if(confirmed.size){
          for(const tx of store.transactions){
            const row=confirmed.get(tx.id);
            if(!row)continue;
            for(const key of ['created_by_name','registered_via']){
              if(row[key])tx[key]=row[key];
              else delete tx[key];
            }
          }
        }
        if((changed||confirmed.size)&&this.mutationSeq===seqAtStart)store.save({deviceOnly:true});
      }
      this.lastSyncedRevision = data.revision;
      this.lastSyncAt = new Date().toISOString();
      this.knownSyncedTxIds = new Set((state.transactions || []).map(t => t.id));
      this.mergeBaseline = captureMergeBaseline(state);
      writeStorage(SYNC_REV_STORAGE, data.revision);

      if (this.mutationSeq === seqAtStart) {
        this.dirty = false;
        this.hasConflict = false;
        writeStorage(SYNC_DIRTY_STORAGE, null);
        this.setStatus('synced');
      } else {
        this.dirty = true;
        writeStorage(SYNC_DIRTY_STORAGE, '1');
        this.schedulePush();
      }
      this.refreshHealthInfo();
      return { ok: true, revision: data.revision };
    } catch (err) {
      if (gen === this.sessionGen) {
        console.warn('[krono-sync] Falha ao enviar sincronização:', err?.message);
        this.setStatus('error');
      }
      return { ok: false };
    } finally {
      this.isSyncing = false;
    }
  }

  async triggerDailyBackup() {
    if (!this.enabled) {
      throw new Error('Sincronização local indisponível neste dispositivo.');
    }
    if (this.dirty) {
      const pushRes = await this.pushNow();
      if (!pushRes?.ok) {
        throw new Error('Não foi possível sincronizar alterações pendentes antes do backup.');
      }
    }
    const res = await fetch(this.backupsEndpoint, {
      method: 'POST',
      headers: this.getAuthHeaders()
    });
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
    this.sessionGen++;
    if (this.pushTimer) clearTimeout(this.pushTimer);
    if (this.pollTimer) clearInterval(this.pollTimer);
    if (this.unsubscribe) this.unsubscribe();
    const pill = globalThis.document?.getElementById('sync-status-pill');
    if (pill && pill.onclick === this._retry) pill.onclick = pill.onkeydown = null;
    if (typeof window !== 'undefined') {
      if (this._onFocus) window.removeEventListener('focus', this._onFocus);
      if (this._onOnline) window.removeEventListener('online', this._onOnline);
    }
    if (typeof document !== 'undefined' && this._onVisibility) {
      document.removeEventListener('visibilitychange', this._onVisibility);
    }
    this.listenersBound = false;
  }
}
