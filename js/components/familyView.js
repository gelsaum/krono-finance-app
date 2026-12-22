import { escapeHtml as h, formatCurrency as money, parseFlexibleNumber as num } from '../utils/formatters.js';

const role = value => ({admin:'Administrador', editor:'Editor', viewer:'Visualizador'})[value];
const button = (action,label,id='') => `<button type="button" class="btn-secondary" data-family="${action}" data-id="${h(id)}">${label}</button>`;

function overview(data) {
  return `<p>${h(data.email)} · Seu cofre pessoal continua separado.</p>
    ${data.spaces.map(s=>`<section>
      <strong>${h(s.email)}</strong>
      <p>${s.admin?'Você convidou':'Convite recebido'} · ${role(s.role)} · ${s.active?'Ativo':s.expired?'Expirado':'Pendente'}</p>
      <div class="family-actions">
      ${s.active ? button('view','Abrir espaço',s.id) : ''}
      ${s.admin ? button('edit','Permissões',s.id) : s.active ? '' :
        s.verify ? '<a href="/api/auth/google">Confirmar e-mail com Google</a>' : button('accept','Aceitar',s.id)}
      ${button('remove',s.admin?'Revogar':s.active?'Sair do espaço':'Recusar',s.id)}
      </div></section>`).join('')}
    ${button('new','+ Convidar familiar')}
    <small>Convites aparecem aqui na conta Google indicada e expiram em 7 dias. O KRONO não envia e-mail.</small>
    ${button('list','Atualizar convites')}`;
}

function permissions(data,space) {
  return `${button('list','← Voltar')}
    <form class="enhance-form" data-kind="${space?'change':'invite'}" data-id="${h(space?.id)}">
      <label>E-mail Google<input class="form-input" name="email" type="email" maxlength="254" required value="${h(space?.email)}" ${space?'readonly':''}></label>
      <label>Permissão<select name="role" class="form-select">
        <option value="viewer">Visualizador · consultar</option>
        <option value="editor" ${space?.role==='editor'?'selected':''}>Editor · consultar e lançar</option>
      </select></label>
      <strong>Quais contas compartilhar?</strong>
      <small>Inclui saldo e histórico das contas marcadas. Transferências que envolvem contas privadas ficam ocultas. Só você administra o acesso.</small>
      ${data.accounts.map(a=>`<label class="family-choice"><input type="checkbox" name="accounts" value="${h(a.id)}" ${space?.accounts.includes(a.id)?'checked':''}> ${h(a.name)} · ${h(a.currency)}</label>`).join('') || '<p>Sincronize uma conta antes de convidar.</p>'}
      <button class="btn-primary" ${!data.accounts.length?'disabled':''}>${space?'Salvar permissões':'Criar convite'}</button>
    </form>`;
}

function ledger(data,id) {
  const names = new Map(data.accounts.map(a=>[a.id,a.name]));
  const accounts = data.accounts.filter(a=>a.type!=='CRYPTO_WALLET');
  return `<div class="family-actions">${button('list','← Espaços')}${button('view','Atualizar',id)}</div>
    <h3 class="family-ledger">${h(data.name)} · ${role(data.role)}</h3>
    <small>Contas compartilhadas · consulta online</small>
    ${data.accounts.map(a=>`<section><strong>${h(a.name)}</strong>
      <p class="text-emerald sensitive-data">${Object.entries(a.balances).map(([c,v])=>h(money(v,c))).join(' · ')}</p></section>`).join('')}
    ${data.role!=='viewer' && accounts.length ? `<details><summary>+ Registrar movimentação</summary>
      <form class="enhance-form" data-kind="add" data-id="${h(id)}" data-request="${crypto.randomUUID()}">
        <label>Conta<select class="form-select" name="account">${accounts.map(a=>`<option value="${h(a.id)}" data-currency="${h(a.currency)}">${h(a.name)} · ${h(a.currency)}</option>`).join('')}</select></label>
        <label>Tipo<select class="form-select" name="type"><option value="EXPENSE">Despesa</option><option value="INCOME">Receita</option></select></label>
        <label>Valor<input class="form-input" name="amount" inputmode="decimal" required></label>
        <label>Descrição<input class="form-input" name="note" maxlength="150" required></label>
        <button class="btn-primary">Registrar na conta compartilhada</button>
      </form></details>` : ''}
    <h3>Extrato</h3>
    ${data.transactions.map(t=>`<section><strong>${h(t.note || 'Movimentação')}</strong>
      <p class="sensitive-data">${t.from ? h(names.get(t.from))+' − '+h(money(t.debit+(t.fee||0),t.sourceCurrency)):''}
      ${t.to ? h(names.get(t.to))+' + '+h(money(t.credit,t.targetCurrency)):''}</p>
      <small>${h(new Date(t.date).toLocaleDateString('pt-BR'))} · ${h(t.author || 'Sem identificação')}</small></section>`).join('') || '<p>Sem movimentações compartilhadas.</p>'}`;
}

export function bindFamily(app) {
  document.getElementById('family-open').onclick=()=>{
    if (app.isLocked || document.getElementById('family-dialog')) return;
    const dialog=document.createElement('dialog');
    dialog.id='family-dialog';
    dialog.className='agreement-modal';
    dialog.innerHTML=`<div class="sheet-header"><h3>Acesso por conta</h3><button class="sheet-close-btn" aria-label="Fechar">×</button></div>
      <div class="family-content">Carregando…</div><p role="alert"></p>`;
    document.body.append(dialog);
    const main=dialog.querySelector('.family-content');
    const warning=dialog.querySelector('[role=alert]');
    dialog.querySelector('button').onclick=()=>dialog.close();
    const refresh=setInterval(()=>{
      if (dialog.open && !document.hidden && !main.querySelector('details[open]')) {
        const view=main.querySelector('[data-family="view"]');
        if (view && main.querySelector('.family-ledger')) {
          run('view',view.dataset.id);
        }
      }
    },30000);
    dialog.onclose=()=>{ clearInterval(refresh);dialog.remove(); };
    let list,busy=false;
    function show(html) {
      main.innerHTML=html;
      dialog.scrollTop=0;
    }
    async function run(action,id,extra={}) {
      if (busy || !dialog.open || app.isLocked) return;
      warning.textContent='';
      if (action==='new' || action==='edit') return show(permissions(list,list.spaces.find(s=>s.id===id)));
      if (action==='remove' && !confirm('Encerrar este acesso ou convite? As movimentações serão mantidas.')) return;
      busy=true;
      main.inert=true;
      try {
        const response=await fetch('/api/auth/family',{method:'POST',cache:'no-store',credentials:'same-origin',
          headers:{'Content-Type':'application/json','X-Krono-Family':'1'},body:JSON.stringify({action,id,...extra})});
        const data=await response.json();
        if (!response.ok) throw Error(data.error);
        if (!dialog.open || app.isLocked) return;
        if (action==='view' || action==='add') {
          const offset = dialog.scrollTop;
          const isRefresh = main.querySelector('.family-ledger') && action==='view';
          if (!isRefresh || !main.querySelector('details[open]')) {
            show(ledger(data,id));
            if (isRefresh) dialog.scrollTop = offset;
          }
          if (action==='add') void app.localSync?.pullIfChanged();
        } else {
          list=data;
          show(overview(data));
        }
      } catch (error) {
        if (action==='list' || action==='view' || action==='accept' || action==='remove') show(button('list','Atualizar'));
        warning.textContent=error.message || 'Confira sua conexão e tente novamente.';
        warning.scrollIntoView({block:'nearest'});
      } finally {busy=false;main.inert=false;}
    }
    main.onclick=e=>{
      const btn=e.target.closest('[data-family]');
      if (btn) run(btn.dataset.family,btn.dataset.id);
    };
    main.onsubmit=e=>{
      e.preventDefault();
      const f=e.target;
      const fields=new FormData(f);
      const values=Object.fromEntries(fields);
      if (f.dataset.kind==='add') {
        values.currency=f.elements.account.selectedOptions[0].dataset.currency;
        values.amount=num(values.amount,values.currency);
        values.requestId=f.dataset.request;
      } else values.accounts=fields.getAll('accounts');
      run(f.dataset.kind,f.dataset.id,values);
    };
    dialog.showModal();
    run('list');
  };
}
