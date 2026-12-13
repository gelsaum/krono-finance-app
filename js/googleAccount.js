import { prepareFamily, enableActivity } from './activity.js';
import { bindSession, sessionBinding } from './storage/account.js';

const api = '/api/krono/google/';
const el = id => document.getElementById(id);
const channel = typeof window !== "undefined" && typeof BroadcastChannel === 'function' ? new BroadcastChannel('krono-login') : null;

async function session() {
  const res = await fetch(api + 'session', { cache: 'no-store' });
  if (!res.ok) return null;
  return res.json();
}

export async function showLogin(app) {
  const params = new URLSearchParams(location.search);
  if (params.has('login')) app.showToast('Entrada cancelada ou indisponível. Seus dados locais foram mantidos.', 'info');
  const config = await session().catch(() => null);
  if (!config?.enabled) return;
  el('google-account').hidden = false;
  el('google-start').onsubmit = event => {
    if (app.localSync?.dirty || app.localSync?.isSyncing) {
      event.preventDefault();
      app.showToast('Conclua a sincronização antes de entrar.', 'error');
    }
  };
}

export async function startCloud(createApp) {
  const gate = document.createElement('dialog');
  gate.textContent = 'Abrindo seu cofre…';
  document.body.append(gate);
  gate.showModal();
  gate.oncancel = e => e.preventDefault();
  try {
    const config = await session();
    bindSession(config?.binding);
    const group = await prepareFamily();
    const app = createApp();
    await app.syncReady;
    const sync = app.localSync;
    if (sync.status !== 'synced') throw new Error('unavailable');
    el('btn-config-pin').closest('.settings-subcard').hidden = true;
    el('google-account').hidden = false;
    el('google-title').textContent = 'Cofre Google conectado';
    el('google-note').textContent = 'Aguarde a sincronização antes de fechar. Alterações pendentes ficam apenas nesta aba.';
    el('google-start').remove();
    enableActivity(app, group);
    const logout = el('google-end');
    logout.hidden = false;
    const leave = () => {
      sync.destroy();
      document.body.replaceChildren();
      location.replace('/');
    };
    window.addEventListener('beforeunload', e => {
      if (sync.dirty) { e.preventDefault(); e.returnValue = true; }
    });
    window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
    let expired = false;
    const expire = () => {
      if (expired) return;
      expired = true;
      if (!sync.dirty) return leave();
      sync.destroy();
      sync.enabled = false;
      const recovery = document.createElement('dialog');
      recovery.oncancel = event => event.preventDefault();
      const save = document.createElement('button');
      save.textContent = 'Exportar backup JSON';
      save.onclick = async () => {
        const { store } = await import('./store.js');
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([store.exportJSON()], { type: 'application/json' }));
        link.download = 'krono-pendente.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 5000);
      };
      const exit = document.createElement('a');
      exit.href = '/';
      exit.textContent = 'Voltar ao modo local';
      recovery.append('Sessão encerrada. Há alterações pendentes. Salve o arquivo em um local privado antes de sair. ', save, ' ', exit);
      document.body.append(recovery);
      recovery.showModal();
    };
    window.addEventListener('krono-session-ended', expire);
    setTimeout(expire, Math.max(0, config.expires - Date.now()));
    if (channel) {
      channel.onmessage = e => { if (e.data !== sessionBinding) expire(); };
      channel.postMessage(sessionBinding);
    }
    logout.onclick = async () => {
      if (sync.dirty || sync.isSyncing) return app.showToast('Aguarde a sincronização ou exporte o backup pendente.', 'error');
      try {
        const res = await fetch(api + 'logout', { method: 'POST', headers: { 'X-Krono-Session': sessionBinding } });
        if (!res.ok && res.status !== 401) throw new Error();
        if (res.ok) channel?.postMessage(null);
        leave();
      } catch {
        app.showToast('Não foi possível sair. Verifique a conexão.', 'error');
      }
    };
    gate.close();
    gate.remove();
  } catch {
    window.app?.localSync?.destroy();
    const link = document.createElement('a');
    link.href = '/';
    link.textContent = 'Voltar ao modo local';
    gate.replaceChildren('Não foi possível abrir o cofre. ', link);
  }
}
