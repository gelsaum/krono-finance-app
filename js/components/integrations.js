import '../../styles/integrations.css';
import {spaces,activeSpace} from '../storage/space.js';
import {escapeHtml as h} from '../utils/formatters.js';

const levels={read:'Somente consulta',post:'Consulta e lançamentos',full:'Gestão financeira'};
const kinds={accounts:'Contas',people:'Pessoas',properties:'Bens',categories:'Categorias'};
const date=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'Sem acesso registrado';
const option=(v,label)=>`<option value="${h(v)}">${h(label)}</option>`;
const action=(key,label,id='',primary=false)=>`<button type="button" class="${primary?'btn-primary':'btn-secondary'}" data-action="${key}" data-id="${h(id)}">${h(label)}</button>`;
async function request(action,values={}){
  const res=await fetch('/api/auth/integrations',{method:'POST',cache:'no-store',signal:AbortSignal.timeout(15000),
    headers:{'X-Krono-Spaces':'1','Content-Type':'application/json'},body:JSON.stringify({action,...values})});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||'Falha ao carregar integrações.');
  return data;
}

export function bindIntegrations(app){
  const dialog=document.createElement('dialog');
  dialog.className='kr-edit agreement-modal ki';
  dialog.setAttribute('aria-label','Integrações e IA');
  dialog.innerHTML='<header><h3>Integrações e IA</h3><button aria-label="Fechar" type="button">×</button></header><p role="alert"></p><div class="ki-content"></div>';
  document.body.append(dialog);
  const body=dialog.querySelector('.ki-content'),error=dialog.querySelector('[role=alert]');
  const find=s=>body.querySelector(s);
  let available=[],state,epoch=0,busy=false,selected;
  const label=id=>available.find(s=>s.id===id)?.name||'Acesso encerrado';
  const options=list=>list.map(s=>option(s.id,s.name+' · '+(s.home?'Principal':s.owner))).join('');
  dialog.querySelector('header button').onclick=()=>dialog.close();
  dialog.onclose=()=>{epoch++;state=null;available=[];body.replaceChildren();busy=false;};
  async function perform(fn){
    if(busy||app.isLocked)return;
    const start=epoch;
    busy=true;body.inert=true;error.textContent='';
    try{
      const draw=await fn();
      if(start!==epoch||!dialog.open||app.isLocked)return;
      draw?.();
      dialog.scrollTop=0;
    }catch(e){
      if(start===epoch){error.textContent=e.message;dialog.scrollTop=0;}
    }finally{if(start===epoch){busy=false;body.inert=false;}}
  }
  function dashboard(data){
    state=data;
    const pending=data.pending.filter(p=>p.status!=='rejected');
    body.innerHTML=`<div class="ki-actions">${action('new','Nova conexão','',true)}${action('aliases','Apelidos')}</div>
      <div class="ki-line"><h4>Aprovações · ${pending.length}</h4>${action('reload','Atualizar')}</div>
      ${pending.map(p=>`<section><strong>${h(data.connections.find(c=>c.id===p.connection)?.name)} · ${h(label(p.space))}</strong>
        <small>Até ${date(p.until)}</small><div class="ki-preview sensitive-data">${h(p.description.slice(0,p.description.lastIndexOf('\n')))}</div>
        <details><summary>Dados do pedido</summary><pre class="sensitive-data">${h(p.description.slice(p.description.lastIndexOf('\n')+1))}</pre></details>
        ${p.status==='approved'?'<p>Aprovado. Peça à IA para repetir o mesmo pedido com o mesmo ID.</p>':action('approve','Aprovar',p.id,true)}
        ${action('reject','Recusar',p.id)}</section>`).join('')||'<small>Nenhuma solicitação pendente.</small>'}
      <h4>Minhas conexões · ${data.connections.length}</h4>
      ${data.connections.map(c=>`<section><strong>${h(c.name)}</strong><small>${levels[c.level]} · ${c.expires<Date.now()?'Expirada':'Válida até '+date(c.expires)}</small>
        <p>${c.ids.map(id=>h(label(id))+(c.primary===id?' (padrão)':'')).join(' · ')||'Sem espaços ativos'}</p>
        <small>Último acesso · ${date(c.last)}</small>
        ${c.level==='read'?'':'<small>'+(c.confirm?'Aprovar todas as gravações':'Aprovar operações sensíveis e possíveis duplicatas')+'</small>'}
        ${action('revoke','Revogar conexão',c.id)}</section>`).join('')||'<p>Crie um link para cada assistente que usar. Cada pessoa deve criar o próprio link com a conta Google dela.</p>'}
      <small>Links antigos com chave pessoal continuam com o acesso original e não aparecem nesta lista. Substitua-os no seu assistente para usar os controles acima.</small>`;
  }
  function create(){
    body.innerHTML=`${action('reload','‹ Conexões')}
      <form data-form="create"><label>Nome da conexão<input class="form-input" name="name" placeholder="Claude Gelson" maxlength="48" required></label>
      <fieldset><legend>Espaços autorizados</legend>${available.map(s=>`<label class="ki-check"><input type="checkbox" name="ids" value="${h(s.id)}" ${s.id===selected?'checked':''}><span>${h(s.name)}<small>${h(s.home?'Principal':s.owner)}</small></span></label>`).join('')}</fieldset>
      <label>Espaço padrão<select required class="form-select" name="space"></select></label>
      <label>Acesso<select class="form-select" name="level">${Object.entries(levels).map(([k,v])=>option(k,v)).join('')}</select></label>
      <small id="ki-help"></small>
      <label class="ki-check" id="ki-confirm"><input type="checkbox" name="confirm" checked>Aprovar cada gravação no KRONO</label>
      <label>Validade<select class="form-select" name="days">${[30,7,90,365].map(d=>option(d,d+' dias')).join('')}</select></label>
      <small>Quem tiver o link poderá usar as permissões selecionadas em seu nome. A edição, a exclusão e os pedidos com possível duplicidade exigem revisão.</small>
      <button class="btn-primary">Gerar link privado</button></form>`;
    const refresh=()=>{
      const ids=new FormData(find('form')).getAll('ids');
      const select=find('[name=space]'),prev=select.value;
      select.innerHTML=options(available.filter(s=>ids.includes(s.id)));
      if(ids.includes(prev))select.value=prev;
      const level=find('[name=level]').value;
      find('#ki-confirm').hidden=level==='read';
      find('#ki-help').textContent={read:'Permite consultar saldos, extrato e demais dados financeiros.',post:'Permite também registrar despesas, receitas, transferências, lotes e compras parceladas.',full:'Inclui editar, excluir, gerenciar contas e confirmar pagamentos. Não inclui backup ou administração de acessos.'}[level];
    };
    find('form').onchange=refresh;refresh();
  }
  function showKey(data){
    const link=location.origin+'/mcp/'+data.token;
    body.innerHTML=`<h4>Conexão criada</h4><p>Copie o link agora. Ele só será exibido uma vez. Cole no campo de URL do conector MCP, fora da conversa com a IA.</p>
      <input class="form-input" readonly type="password" aria-label="Link privado">
      ${action('copy','Copiar link MCP','',true)}<small role="status"></small>${action('reload','Concluir')}`;
    find('input').value=link;
  }
  function aliases(data){
    state=data;
    body.innerHTML=`${action('reload','‹ Conexões')}<h4>Apelidos pessoais</h4>
      <label>Espaço<select class="form-select" id="ki-space">${options(available)}</select></label>
      <small>Compartilhados pelas suas integrações neste espaço. O nome original é mantido.</small>
      <form data-form="alias"><label>Tipo<select name="kind" class="form-select">${Object.entries(kinds).map(([k,v])=>option(k,v)).join('')}</select></label>
        <label>Cadastro<select name="target" class="form-select" required></select></label>
        <label>Apelido<input class="form-input" name="name" placeholder="Meu cartão" maxlength="48" required></label>
        <button class="btn-primary">Salvar apelido</button></form>
      ${data.aliases.map(a=>`<section><strong>${h(a.name)}</strong><small>${h(data.items[a.kind]?.find(r=>r.id===a.target)?.name||'Indisponível')}</small>${action('unalias','Remover',a.id)}</section>`).join('')}`;
    find('#ki-space').value=selected;
    find('#ki-space').onchange=e=>loadAliases(e.target.value);
    const refresh=()=>{
      const rows=data.items[find('[name=kind]').value];
      find('[name=target]').innerHTML=rows.map(r=>option(r.id,r.name+(r.currency?' · '+r.currency:''))).join('')||option('','Nenhum cadastro disponível');
    };
    find('[name=kind]').onchange=refresh;refresh();
  }
  const loadAliases=id=>perform(async()=>{
    const data=await request('catalog',{space:id});
    return ()=>{selected=id;aliases(data);};
  });
  const refresh=()=>perform(async()=>{
    const account=await spaces();
    const data=await request('list');
    return ()=>{
      available=account.spaces;
      selected=available.find(s=>activeSpace?s.id===activeSpace.id:s.home)?.id||available[0]?.id;
      dashboard(data);
    };
  });
  body.onclick=e=>{
    const btn=e.target.closest('button[data-action]');
    if(!btn||busy||app.isLocked)return;
    const {action:key,id}=btn.dataset;
    if(key==='new')return create();
    if(key==='reload')return refresh();
    if(key==='aliases')return loadAliases(selected);
    if(key==='copy')return perform(async()=>{
      const input=find('input');
      try{await navigator.clipboard.writeText(input.value);return ()=>find('[role=status]').textContent='Link copiado.';}
      catch{return ()=>{input.type='text';input.select();find('[role=status]').textContent='Copie manualmente o link selecionado.';};}
    });
    if(key==='unalias')return perform(async()=>{
      const data=await request(key,{space:selected,alias:id});return ()=>aliases(data);
    });
    if(key==='revoke'&&!confirm('Revogar o link agora? Os lançamentos serão mantidos.'))return;
    if(key==='approve'&&document.body.classList.contains('privacy-mode')){error.textContent='Desative a privacidade para conferir os valores antes de aprovar.';dialog.scrollTop=0;return;}
    if(key==='approve'&&!confirm('Autorizar esta operação? A IA precisará repetir o mesmo pedido para gravá-lo.'))return;
    perform(async()=>{
      const p=state.pending.find(p=>p.id===id);
      const data=await request(key,p?{request:id,id:p.connection}:{id});
      return ()=>dashboard(data);
    });
  };
  body.onsubmit=e=>{
    e.preventDefault();
    const form=new FormData(e.target),values=Object.fromEntries(form);
    perform(async()=>{
      if(e.target.dataset.form==='create'){
        const data=await request('create',{...values,ids:form.getAll('ids'),confirm:form.has('confirm'),days:Number(values.days)});
        return ()=>showKey(data);
      }
      const data=await request('alias',{...values,space:selected});
      return ()=>aliases(data);
    });
  };
  document.getElementById('ki-open').onclick=()=>{
    if(app.isLocked||dialog.open)return;
    body.innerHTML='<p>Entre no KRONO com o Google para acessar suas integrações.</p>'+action('reload','Atualizar');
    dialog.showModal();refresh();
  };
}
