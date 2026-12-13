import { hashPinSalted } from './utils/vaultCrypto.js';
import { store } from './store.js';
import { cloudHeaders, familyId } from './storage/account.js';
import { migrationState, migrationSummary, hasRecords } from './utils/migration.js';

function verifyLocalPin(settings) {
  return new Promise(resolve => {
    const gate = document.createElement('dialog');
    gate.className = 'migration-preview';
    gate.innerHTML = `<form>
      <label>PIN do backup local
        <input type="password" class="form-input" inputmode="numeric" autocomplete="off" required pattern="[0-9]{4}" maxlength="4">
      </label>
      <p role="status">A verificação acontece neste aparelho.</p>
      <button type="button" class="btn-secondary">Cancelar</button>
      <button type="submit" class="btn-primary">Verificar PIN</button>
    </form>`;
    const field = gate.querySelector('input');
    const submit = gate.querySelector('[type=submit]');
    gate.querySelector('[type=button]').onclick = () => gate.close();
    gate.onclose = () => { gate.remove(); resolve(gate.returnValue === 'valid'); };
    let attempts = 0;
    gate.querySelector('form').onsubmit = async event => {
      event.preventDefault();
      if (submit.disabled) return;
      submit.disabled = true;
      const pin = field.value;
      field.value = '';
      try {
        const hash = settings.pinHash?.startsWith('pbkdf2$')
          ? await hashPinSalted(pin, settings.pinSalt)
          : await store.hashPin(pin);
        if (hash === settings.pinHash) return gate.close('valid');
        gate.querySelector('p').textContent = 'PIN incorreto.';
        if (++attempts < 3) submit.disabled = false;
        else gate.querySelector('p').textContent = 'Cópia bloqueada. Confira o backup local.';
      } catch {
        gate.querySelector('p').textContent = 'Não foi possível validar este arquivo.';
      }
    };
    document.body.append(gate);
    gate.showModal();
  });
}

export async function reviewMigration(app, file) {
  const sync = app.localSync;
  if (familyId || !sync?.enabled || sync.dirty || sync.isSyncing || app.isLocked) {
    return app.showToast('Abra o cofre pessoal e aguarde a sincronização.', 'error');
  }
  const revision = sync.lastSyncedRevision;
  let state;
  try {
    if (file.size > 10 * 1024 * 1024) throw new Error();
    const source = JSON.parse(await file.text());
    if (source.settings?.authEnabled && !await verifyLocalPin(source.settings)) return;
    state = migrationState(source);
  } catch {
    return app.showToast('Selecione um backup completo do Krono em JSON de até 10 MB.', 'error');
  }
  const { accounts, transactions, bills, balances } = migrationSummary(state);
  const dialog = document.createElement('dialog');
  dialog.className = 'migration-preview';
  dialog.setAttribute('aria-labelledby', 'migration-title');
  const add = (tag, value) => {
    const node = document.createElement(tag);
    node.textContent = value;
    dialog.append(node);
    return node;
  };
  add('h3', 'Copiar para o cofre pessoal?').id = 'migration-title';
  add('p', document.getElementById('google-title').textContent);
  add('p', file.name + ' · ' + accounts + ' contas · ' + transactions + ' lançamentos · ' + bills + ' despesas fixas e contas a pagar');
  if (balances.length) add('strong', 'Saldos somados por moeda');
  for (const [currency, amount] of balances) {
    add('div', currency + ' ' + amount.toLocaleString('pt-BR', { maximumFractionDigits: 8 }));
  }
  const blocked = hasRecords(store);
  const status = add('p', blocked ? 'Este cofre já contém dados. Nada será substituído.' :
    'Use apenas seu próprio backup. A cópia preserva o original e substitui as preferências do cofre vazio. O PIN fica neste aparelho.');
  status.setAttribute('role', 'status');
  const cancel = add('button', 'Cancelar');
  cancel.className = 'btn-secondary';
  cancel.onclick = () => dialog.close();
  const proceed = add('button', 'Confirmar cópia');
  proceed.className = 'btn-primary';
  proceed.disabled = blocked;
  dialog.onclose = () => dialog.remove();
  proceed.onclick = async () => {
    if (sync.dirty || sync.isSyncing || !sync.enabled || sync.lastSyncedRevision !== revision || app.isLocked) {
      status.textContent = 'A sincronização mudou. Cancele e abra o arquivo novamente.';
      return;
    }
    proceed.disabled = cancel.disabled = true;
    dialog.oncancel = event => event.preventDefault();
    sync.isSyncing = true;
    status.textContent = 'Salvando a cópia…';
    try {
      const res = await fetch('/api/krono/migrate', {
        method: 'POST', headers: { ...cloudHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ state, baseRevision: revision })
      });
      if (res.status === 409) {
        status.textContent = 'O cofre mudou ou já contém dados. Nada foi substituído.';
        return;
      }
      if (!res.ok || !(await res.json()).revision) throw new Error();
      status.textContent = 'Cópia concluída. Abrindo o cofre…';
      location.reload();
    } catch {
      status.textContent = 'Não foi possível confirmar a cópia. Confira o cofre antes de tentar novamente.';
    } finally {
      sync.isSyncing = false;
      cancel.disabled = false;
      dialog.oncancel = null;
    }
  };
  document.body.append(dialog);
  dialog.showModal();
}
