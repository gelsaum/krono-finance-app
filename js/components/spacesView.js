import {forDevice} from '../utils/syncPolicy.js';
import { store as ledger } from '../store.js';
import { activeSpace, ledgerStorage, scopedHeaders, spaces, switchSpace } from '../storage/space.js';
import { escapeHtml as h } from '../utils/formatters.js';

const current = space => activeSpace ? space.id===activeSpace.id : space.home;
const button = (action,label,id='',member='') =>
  `<button type="button" class="btn-secondary" data-space="${action}" data-id="${h(id)}" data-member="${h(member)}">${label}</button>`;
let initial;

// Validate membership before rendering any local data for an additional space.
export async function prepareSpace(store) {
  try {
    initial = await spaces();
    if (initial.sub!==activeSpace.sub || !initial.spaces.some(current)) return switchSpace();
    const response = await fetch('/api/krono/state',{headers:scopedHeaders(),cache:'no-store',signal:AbortSignal.timeout(12000)});
    if ([401,403].includes(response.status)) return switchSpace();
    if (!response.ok) throw Error();
    const data = await response.json();
    if (!data.exists || !data.state) throw Error();
    await store.initIndexedDB();
    if (!store.isAuthRequired() && ledgerStorage.getItem('krono_sync_dirty')!=='1') {
      if (!store.importJSON(JSON.stringify(forDevice(data.state,store,Boolean(ledgerStorage.getItem('krono_sync_rev')))),{preserveLocalPin:true})) throw Error();
      ledgerStorage.setItem('krono_sync_rev',data.revision);
    }
    document.body.dataset.scoped=initial.spaces.find(current).role;
    return true;
  } catch (err) {
    if (err.status===401 || err.status===403) return switchSpace();
    document.body.innerHTML=`<main class="agreement-modal space-stack">
      <h2>Espaço indisponível</h2><p>Conecte-se para confirmar o acesso. Seus dados locais foram preservados.</p>
      ${button('retry','Tentar novamente')}${button('home','Voltar ao espaço principal')}</main>`;
    document.querySelector('[data-space=retry]').onclick=()=>location.reload();
    document.querySelector('[data-space=home]').onclick=()=>switchSpace();
    return false;
  }
}

const rights = 'Administradores podem ver e editar todas as contas e movimentações, inclusive o histórico e as contas futuras. Os convites seguem a regra do titular.';
function overview(data) {
  return `<p>${h(data.email)}</p>
    ${data.invites.map(i=>`<section><strong>Convite · ${h(i.name)}</strong>
      <p>De ${h(i.owner)}. ${rights}</p>
      ${i.verify?'<a href="/api/auth/google">Confirmar e-mail com Google</a>':
        button('accept','Aceitar e abrir',i.id,i.member)+button('decline','Recusar',i.id,i.member)}</section>`).join('')}
    ${data.spaces.map(s=>`<section class="space-row" aria-current="${current(s)}">
      <button type="button" data-space="select" data-id="${s.id}">
        <strong>${current(s)?'✓ ':''}${h(s.name)}</strong>
        <small>${s.home?'Principal':s.role==='owner'?'Titular':'Administrador · '+h(s.owner)}</small>
      </button>${button('manage','Gerenciar',s.id)}</section>`).join('')}
    <form data-action="create"><label>Novo espaço<input name="name" class="form-input" required maxlength="40" placeholder="CodeArt, Ateliê…"></label>
    <p>Começa vazio e privado, com contas e lançamentos separados.</p><button class="btn-primary">Criar e abrir</button></form>`;
}

function management(s) {
  return `${button('list','‹ Meus espaços')}<h3>${h(s.name)}</h3><p>Titular · ${h(s.owner)}</p>
    ${s.members.map(m=>`<section>${h(m.email)}<p>${m.active?'Administrador':m.expired?'Convite expirado':'Convite pendente'}</p>
    ${s.role==='owner'||m.self||(!m.active&&!s.ownerInvitesOnly)?button('remove',m.self?'Sair do espaço':m.active?'Remover acesso':'Cancelar convite',s.id,m.id):''}</section>`).join('')}
    ${s.role==='owner'?button('invite-policy',s.ownerInvitesOnly?'Permitir convites de administradores':'Reservar convites ao titular',s.id):''}
    ${s.ownerInvitesOnly&&s.role!=='owner'?'<p>Somente o titular pode convidar.</p>':`<form data-action="invite"  data-id="${s.id}"><label>Convidar para administrar<input class="form-input" type="email" name="email" required maxlength="254" placeholder="E-mail da conta Google"></label>
    <p>${rights}</p><small>O convite aparece no KRONO por 7 dias. Nenhum e-mail será enviado.</small>
    <button class="btn-primary">Convidar para este espaço</button></form>`}
    ${s.role==='owner'?`<form data-action="rename" data-id="${s.id}"><label>Nome do espaço<input class="form-input" name="name" required maxlength="40" value="${h(s.name)}"></label><button class="btn-secondary">Renomear</button></form>
    ${s.home?'':button('archive','Arquivar espaço',s.id)}`:''}`;
}

export function bindSpaces(app) {
  const label=document.getElementById('space-name');
  const dialog=document.createElement('dialog');
  dialog.id='spaces-dialog';
  dialog.className='agreement-modal';
  dialog.setAttribute('aria-label','Meus espaços');
  dialog.innerHTML=`<header><h2>Meus espaços</h2><button class="sheet-close-btn" aria-label="Fechar">×</button></header>
    <div class="space-stack"></div><p role="alert"></p>`;
  document.body.append(dialog);
  const main=dialog.querySelector('.space-stack');
  const error=dialog.querySelector('[role=alert]');
  dialog.querySelector('header button').onclick=()=>dialog.close();
  let data, busy=false;
  function update(result) {
    const selected=result.spaces.find(current);
    if (!selected || (activeSpace && result.sub!==activeSpace.sub)) return switchSpace();
    data=result;
    ledger.memberNames=[selected.ownerName||selected.owner,...selected.members.filter(m=>m.active).map(m=>m.name||m.email)];
    window.dispatchEvent(new Event('space-members'));
    label.textContent=selected.name;
    label.title=selected.name+' · '+selected.owner;
    label.classList.toggle('invited',data.invites.length>0);
  }
  if (initial) update(initial);
  window.addEventListener('focus',()=>{
    if (!app.isLocked && dialog.open && main.querySelector('[data-action=create]') &&
        !main.querySelector('[name=name]')?.value) run('list');
  });
  window.addEventListener('krono-sync-status',()=>{
    if (app.localSync?.googleUser && !data && !busy && !app.isLocked) {
      busy=true;
      spaces().then(update).catch(()=>{}).finally(()=>{busy=false;if(dialog.open)run('list');});
    }
  });
  async function flush() {
    const sync=app.localSync;
    if (!sync || sync.hasConflict || (sync.dirty && !(await sync.pushNow())?.ok) || sync.dirty)
      throw Error('Aguarde a sincronização das alterações antes de trocar de espaço.');
  }
  async function run(action,extra={}) {
    if (busy || app.isLocked) return;
    busy=true;
    main.inert=true;
    error.textContent='';
    try {
      if (['select','create','accept','remove','archive','invite'].includes(action)) await flush();
      const {id}=extra;
      if (action==='select') {
        const target=data.spaces.find(s=>s.id===id);
        if (current(target)) return dialog.close();
        return switchSpace(target,data.sub);
      }
      if (action==='remove' && !confirm('Encerrar este acesso ou convite? Os lançamentos serão mantidos.')) return;
      if (action==='archive' && !confirm('Arquivar o espaço para todos? Os dados serão preservados, mas a reativação exige suporte.')) return;
      if (action==='invite' && !confirm(`Dar acesso completo a ${extra.email} em ${data.spaces.find(s=>s.id===id).name}?`)) return;
      const previous=data;
      if (action!=='manage') {
        const result=await spaces(action,extra);
        if (app.isLocked) return;
        if (action==='create' || action==='accept') {
          const target=result.spaces.find(s=>action==='create'?!previous.spaces.some(old=>old.id===s.id):s.id===id);
          if (target) return switchSpace(target,result.sub);
        }
        update(result);
      }
      const selected=data.spaces.find(s=>s.id===id);
      main.innerHTML=selected && ['manage','invite-policy','invite','rename','remove'].includes(action)?management(selected):overview(data);
      dialog.scrollTop=0;
    } catch(err) {
      error.textContent=err.message || 'Não foi possível abrir os espaços.';
      if (action==='list') main.innerHTML=err.status===401 ?
        '<p>Entre com o Google em Configurações → Segurança &amp; Nuvem para usar os espaços.</p>' :
        button('list','Tentar novamente');
    } finally {
      main.inert=false;
      busy=false;
    }
  }
  main.onclick=e=>{
    const btn=e.target.closest('[data-space]');
    if (btn) run(btn.dataset.space,{id:btn.dataset.id,member:btn.dataset.member});
  };
  main.onsubmit=e=>{
    e.preventDefault();
    run(e.target.dataset.action,{id:e.target.dataset.id,...Object.fromEntries(new FormData(e.target))});
  };
  function open() {
    if (app.isLocked) return;
    main.textContent='Carregando espaços…';
    dialog.showModal();
    run('list');
  }
  document.getElementById('spaces-open').onclick=open;
  document.getElementById('settings-spaces').onclick=open;
}
