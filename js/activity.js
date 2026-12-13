import { familyId, cloudHeaders, sessionBinding } from './storage/account.js';
import { formatCurrency } from './utils/formatters.js';

const el = id => document.getElementById(id);
const verbs = { import: 'Importou', create: 'Criou', edit: 'Editou', delete: 'Excluiu' };
const types = { EXPENSE: 'Despesa', INCOME: 'Receita', SWAP: 'Transferência' };
const creators = new Map();
let me;
let events = [];
let loaded = false;
const name = actor => actor.name + (actor.id === me?.id ? ' (você)' : '');

export function creatorLabel(id) {
  if (!sessionBinding) return '';
  const author = creators.get(id);
  if (author) return (author.action === 'import' ? 'Importado por ' : 'Por ') + name(author.actor);
  return loaded ? 'Autoria não registrada' : 'Consultando autoria…';
}

function describe(tx) {
  const value = formatCurrency(tx.amount, tx.asset);
  const received = tx.currency ? ' → ' + formatCurrency(tx.received, tx.currency) : '';
  return [tx.note || types[tx.type], value + received].join(' · ');
}

function draw() {
  const list = el('activity-list');
  list.replaceChildren();
  const selected = el('activity-person').value;
  const filtered = events.filter(e => !selected || e.actor.id === selected);
  if (!filtered.length) list.textContent = 'Nenhuma movimentação registrada.';
  let cursor = 0;
  function more() {
    const batch = filtered.slice(cursor, cursor + 30);
    for (const event of batch) {
      const row = document.createElement('article');
      const heading = document.createElement('strong');
      const detail = document.createElement('div');
      const stamp = document.createElement('small');
      heading.textContent = name(event.actor) + ' · ' + verbs[event.action];
      detail.textContent = event.action === 'edit'
        ? describe(event.before) + ' → ' + describe(event.after)
        : describe(event.after || event.before);
      detail.className = 'sensitive-data';
      stamp.textContent = new Date(event.at).toLocaleString('pt-BR') + ' · #' + event.id.slice(-8);
      row.append(heading, detail, stamp);
      list.append(row);
    }
    cursor += batch.length;
    if (cursor < filtered.length) {
      const button = document.createElement('button');
      button.className = 'btn-secondary';
      button.textContent = 'Mostrar mais';
      button.onclick = () => { button.remove(); more(); };
      list.append(button);
    }
  }
  more();
}

async function family(action, code) {
  const headers = { 'X-Krono-Session': sessionBinding };
  if (action) headers['X-Family-Action'] = action;
  if (code) headers['X-Family-Code'] = code;
  const res = await fetch('/api/krono/google/family', { method: action ? 'POST' : 'GET', headers, cache: 'no-store' });
  if (!res.ok) throw new Error('Convite inválido, expirado ou conexão indisponível.');
  return res.json();
}

export async function prepareFamily() {
  const info = await family();
  if (familyId && info.family?.id !== familyId) throw new Error('Cofre indisponível');
  me = info.actor;
  return info.family;
}

export function enableActivity(app, group) {
  const sync = app.localSync;
  const panel = el('family-controls');
  panel.hidden = false;
  el('vault-context').hidden = false;
  el('vault-context').textContent = familyId ? 'Familiar' : 'Pessoal';
  el('google-title').textContent = (familyId ? 'Cofre familiar' : 'Cofre pessoal') + ' · ' + me.name;
  el('family-info').textContent = group ? 'Compartilhado com ' + group.partner :
    'Crie um cofre novo para duas pessoas. Os dois poderão consultar, lançar, editar e excluir. Seus dados pessoais ficam separados.';
  el('family-pair').hidden = Boolean(group);
  el('family-linked').hidden = !group;
  const act = fn => async () => {
    if (sync.dirty || sync.isSyncing) return app.showToast('Aguarde a sincronização.', 'info');
    try { await fn(); } catch (e) { app.showToast(e.message, 'error'); }
  };
  el('family-invite').onclick = act(async () => {
    const result = await family('invite');
    const field = el('family-code');
    field.hidden = false;
    field.value = result.code;
    field.select();
    el('family-instruction').hidden = false;
  });
  el('family-join').onclick = act(async () => {
    const code = el('family-input').value.trim();
    if (!/^[a-f0-9]{32}$/.test(code)) throw new Error('Confira o código do convite.');
    if (!confirm('Entrar em um novo cofre familiar com quem enviou o código?')) return;
    const data = await family('join', code);
    location.assign('/?cloud=1&family=' + data.family.id);
  });
  el('family-check').onclick = act(async () => {
    const info = await family();
    if (!info.family) throw new Error('O convite ainda não foi aceito.');
    location.assign('/?cloud=1&family=' + info.family.id);
  });
  if (group) {
    const toggle = el('family-switch');
    toggle.textContent = familyId ? 'Abrir cofre pessoal' : 'Abrir cofre familiar';
    toggle.onclick = act(() => location.assign(familyId ? '/?cloud=1' : '/?cloud=1&family=' + group.id));
    el('family-leave').onclick = act(async () => {
      if (!confirm('Encerrar o compartilhamento para ambos? Os dois perderão acesso a este cofre. Exporte os dados antes de continuar.')) return;
      await family('leave', group.id);
      location.replace('/?cloud=1');
    });
  }

  el('activity').hidden = false;
  el('activity-scope').textContent = familyId ? 'Familiar' : 'Pessoal';
  const filter = el('activity-person');
  filter.onchange = draw;
  let revision;
  let generation = 0;
  async function refresh() {
    const seq = ++generation;
    try {
      const res = await fetch('/api/krono/activity', { headers: cloudHeaders(), cache: 'no-store' });
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (seq !== generation) return;
      const people = new Map();
      creators.clear();
      for (const event of data.events) {
        people.set(event.actor.id, name(event.actor));
        if (['create', 'import'].includes(event.action)) creators.set(event.id, event);
        if (event.action === 'delete') creators.delete(event.id);
      }
      events = data.events.reverse();
      const prior = filter.value;
      filter.replaceChildren(new Option('Todas as pessoas', ''));
      for (const [id, title] of people) filter.add(new Option(title, id));
      if (people.has(prior)) filter.value = prior;
      loaded = true;
      revision = data.revision;
      draw();
      if (app.currentTab === 'timeline') app.timelineView.render();
    } catch {
      if (seq === generation) el('activity-list').textContent = 'Histórico indisponível. Tente atualizar.';
    }
  }
  el('activity-refresh').onclick = refresh;
  window.addEventListener('krono-sync-status', e => {
    if (e.detail.status === 'synced' && e.detail.revision !== revision) void refresh();
  });
  void refresh();
}
