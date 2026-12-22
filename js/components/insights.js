import {byline} from '../utils/authorship.js';
import {today} from '../cashPlan.js';
import { store } from '../store.js';
import { ledgerStorage } from '../storage/space.js';
import { escapeHtml as h, monthKey, formatCurrency as money, generateUUID, parseFlexibleNumber } from '../utils/formatters.js';
import { movements, totals, periodOf } from '../utils/ledgerInsights.js';

const el=id=>document.getElementById(id);
const kinds=['Carro','Moto','Caminhonete','Lote','Imóvel','Equipamento','Maquinário','Outro'];
const statuses={active:'Ativo',archived:'Arquivado',sold:'Vendido'};
const button=(action,text,id='')=>`<button type="button" class="btn-secondary" data-do="${action}" data-key="${h(id)}">${text}</button>`;
const opt=(key,name,value)=>`<option value="${h(key)}" ${key===value?'selected':''}>${h(name)}</option>`;
const property=id=>store.properties.find(a=>a.id===id);
const category=t=>store.categories.find(c=>c.id===t.category_id)?.name||'Sem categoria';
const amount=(v,c)=>`<b class="sensitive-data">${h(money(v,c))}</b>`;
const empty=message=>`<p class="ins-empty">${message}</p>`;
const people=()=>[...new Set([store.googleActor,...(store.memberNames||[]),...store.people.filter(p=>!p.archived).map(p=>p.name)])].filter(Boolean);
const propertyOptions=id=>opt('','Sem bem',id)+store.properties.filter(a=>a.status==='active'||a.id===id).map(a=>opt(a.id,a.name,id)).join('');
const personField=value=>`<label>Quem pagou ou recebeu<input name="responsible" class="form-input" maxlength="80" list="space-people" placeholder="Não informado" value="${h(value||'')}"></label>`;

export function setLinks(prefix,item={}) {
  const select=el(prefix+'-property');
  if(!select) return;
  select.innerHTML=propertyOptions(item.asset_id);
  select.closest('label').hidden=!item.asset_id && select.options.length===1;
  if(prefix==='edit') el('edit-responsible').value=item.responsible||'';
}
function buckets(rows,group) {
  return totals(rows,group).map(b=>`<section>
    <strong>${h(b.label||b.currency)}</strong>
    <div>Saídas ${amount(b.expense,b.currency)}</div>
    <div>Entradas ${amount(b.income,b.currency)}</div>
    <div>Resultado ${amount(b.income-b.expense,b.currency)}</div></section>`).join('')||empty('Nenhum lançamento neste período.');
}
function history(rows) {
  return rows.map(t=>`<button class="ins-entry" data-do="transaction" data-key="${h(t.id)}">
    <small>${new Date(t.tx_date).toLocaleDateString('pt-BR')} · ${h(category(t))}</small>
    <div>${h(t.note||'Lançamento')} ${t.tx_type==='INCOME'?amount(t.amount_to,t.asset_to):amount(-t.amount_from,t.asset_from)}</div>
    <small>${h(byline(t))} · ${h(t.responsible||'Sem responsável')}</small></button>`).join('');
}
const vehicles=['Carro','Moto','Caminhonete'];
const group=k=>vehicles.includes(k)?'vehicle':['Imóvel','Lote'].includes(k)?'land':['Equipamento','Maquinário'].includes(k)?'equipment':'other';
const photo=a=>typeof a.photo==='string'&&/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(a.photo)?`<img class="asset-photo" src="${h(a.photo)}" alt="">`:'';
async function thumbnail(file){
  if(file.size>12*1024*1024||!/^image\/(png|jpeg|webp)$/.test(file.type))throw Error();
  const picture=await createImageBitmap(file);
  const canvas=document.createElement('canvas'),scale=Math.min(1,320/Math.max(picture.width,picture.height));
  canvas.width=Math.max(1,Math.round(picture.width*scale));
  canvas.height=Math.max(1,Math.round(picture.height*scale));
  canvas.getContext('2d').drawImage(picture,0,0,canvas.width,canvas.height);
  picture.close();
  return canvas.toDataURL('image/jpeg',0.68);
}
function propertyForm(a={}) {
  const currency=a.currency||store.settings.baseCurrency;
  const field=(name,title,type='text',extra='')=>`<label>${title}<input class="form-input" name="${name}" type="${type}" maxlength="100" ${extra} value="${h(a[name])}"></label>`;
  return `${button('assets','‹ Bens e patrimônio')}
    <form data-form="asset" data-key="${h(a.id||'')}">
      <label>Nome<input class="form-input" name="name" required maxlength="60" placeholder="Ex. Civic" value="${h(a.name||'')}"></label>
      <label>Tipo<select class="form-select" name="kind">${kinds.map(k=>opt(k,k,a.kind)).join('')}</select></label>
      <fieldset data-for="vehicle"><legend>Veículo</legend>
      ${field('plate','Placa')}${field('year','Ano','number','min="1886" max="2200"')}${field('fuel','Combustível')}
      <details><summary>Quilometragem e revisão</summary>
      <label>Quilometragem atual<input type="number" class="form-input" name="odometer" min="0" max="9999999" value="${h(String(a.odometer??''))}"></label>
      <label>Próxima revisão em km<input type="number" class="form-input" name="nextService" min="0" max="9999999" value="${h(String(a.nextService??''))}"></label>
      <label>Data da revisão<input type="date" class="form-input" name="serviceDate" value="${h(String(a.serviceDate||''))}"></label></details>
      </fieldset>
      <fieldset data-for="land"><legend>Imóvel ou lote</legend>${field('location','Localização')}${field('area','Área em m²','number','step="any" min="0"')}</fieldset>
      <fieldset data-for="equipment"><legend>Equipamento</legend>${field('serial','Número de série')}${field('warranty','Fim da garantia','date')}</fieldset>
      <label>Foto opcional · visível no espaço<input type="file" name="picture" accept="image/jpeg,image/png,image/webp"></label>
      ${photo(a)?photo(a)+'<label><input type="checkbox" name="remove"> Remover foto</label>':''}
      <label>Moeda dos valores<select name="currency" class="form-select">${['PYG','BRL','USD'].map(k=>opt(k,k,currency)).join('')}</select></label>
      <label>Valor estimado<input class="form-input" name="value" inputmode="decimal" placeholder="Opcional" value="${h(a.value)}"></label>
      <details ${a.date||a.notes||a.purchase?'open':''}><summary>Compra e observações</summary>
        <label>Data da compra<input class="form-input" name="date" type="date" value="${h(a.date||'')}"></label>
        <label>Valor de compra<input class="form-input" name="purchase" inputmode="decimal" value="${h(a.purchase)}"></label>
        <label>Observações<textarea class="form-input" name="notes" maxlength="500">${h(a.notes||'')}</textarea></label>
      </details>
      <label>Situação<select class="form-select" name="status">${Object.entries(statuses).map(([k,v])=>opt(k,v,a.status)).join('')}</select></label>
      <small>Valores informativos. A compra e a venda não geram lançamentos. Arquivar mantém o histórico e não cancela cobranças agendadas.</small>
      <button class="btn-primary">Salvar bem</button>
    </form>`;
}
function serviceHint(a){
  if(a.status!=='active'||!vehicles.includes(a.kind))return '';
  const mileage=store.transactions.reduce((max,t)=>t.asset_id===a.id && t.mileage>max ? Number(t.mileage):max,Number(a.odometer)||0);
  const km=a.nextService&&mileage?a.nextService-mileage:Infinity;
  const left=a.serviceDate?Math.round((Date.parse(a.serviceDate)-Date.parse(today(store)))/86400000):Infinity;
  if(km<=0||left<=0)return '<small class="text-rose">Revisão pendente</small>';
  if(km<=500||left<=14)return '<small>Revisão próxima · '+[km<=500?km+' km':'',left<=14?left+' dia(s)':''].filter(Boolean).join(' ou ')+'</small>';
  return '';
}
function catalog() {
  const active=store.properties.filter(a=>a.status==='active');
  const estimates=new Map();
  for(const a of active) if(a.value!=null) estimates.set(a.currency,(estimates.get(a.currency)||0)+a.value);
  const list=items=>items.map(a=>button('detail',`${photo(a)}<span>${h(a.name)}<small>${h(a.kind)} · ${statuses[a.status]}</small>${serviceHint(a)}</span>${a.value==null?'›':amount(a.value,a.currency)}`,a.id)).join('');
  const inactive=store.properties.filter(a=>a.status!=='active');
  return `<section><strong>Valor estimado dos bens ativos</strong>
    ${[...estimates].map(([c,v])=>amount(v,c)).join(' ')||'Sem avaliação'}
    <small>Separado do saldo livre e das contas.</small></section>
    ${list(active)||empty('Cadastre um bem para acompanhar seus gastos e receitas.')}
    <button class="btn-primary" data-do="form">+ Adicionar bem</button>
    ${inactive.length?`<details><summary>Arquivados e vendidos (${inactive.length})</summary>${list(inactive)}</details>`:''}`;
}
function fuelStats(all) {
  const fills=all.filter(t=>t.tx_type==='EXPENSE'&&t.litres>0&&t.mileage>0).sort((a,b)=>a.tx_date.localeCompare(b.tx_date)||a.mileage-b.mileage);
  if(!fills.length)return '';
  const stops=fills.slice(fills.findIndex(t=>!t.partial),fills.findLastIndex(t=>!t.partial)+1);
  if(stops.length<2)return '<small>Registre dois tanques completos para calcular o consumo.</small>';
  const first=stops[0],last=stops.at(-1),distance=last.mileage-first.mileage;
  const litres=stops.slice(1).reduce((s,t)=>s+t.litres,0);
  if(distance<=0||!litres||stops.some((t,i)=>i&&t.mileage<=stops[i-1].mileage))return '<small>Para calcular o consumo, registre dois tanques completos com quilometragem crescente.</small>';
  const cost=totals(stops.slice(1)).map(b=>amount(b.expense/distance,b.currency)+'/km').join(' · ');
  return `<section class="kr-box sensitive-data"><strong>${(distance/litres).toFixed(2)} km/l</strong>
  <span>${distance} km · ${stops.length} abastecimentos</span><small>Custo de combustível · ${cost}. Estimativa entre tanques completos, considerando todos os abastecimentos registrados desde o primeiro.</small></section>`;
}
function detail(a,month) {
  const all=movements(store.transactions,null,a.id);
  const rows=all.filter(t=>periodOf(t)===month);
  const [y,m]=month.split('-').map(Number);
  const start=monthKey(new Date(y,m-12,1));
  const year=all.filter(t=>periodOf(t)>=start && periodOf(t)<=month);
  const expenses=rows.filter(t=>t.tx_type==='EXPENSE');
  const sums=totals(expenses);
  return `<div class="ins-bar">${button('assets','‹ Bens') }${button('form','Editar bem',a.id)}</div>
    ${photo(a)}
    ${a.status==='active'?`<div class="ins-bar">${button('expense','+ Registrar gasto',a.id)}${vehicles.includes(a.kind)?button('fuel','Abastecer',a.id):''}</div>`:''}
    <p>${h(a.kind)} · ${statuses[a.status]} ${a.value!=null?amount(a.value,a.currency):''}</p>
    ${a.date||a.purchase!=null?`<small>Compra · ${h(a.date||'')} ${a.purchase!=null?amount(a.purchase,a.currency):''}</small>`:''}
    ${vehicles.includes(a.kind)?`<div class="sensitive-data">${a.odometer?Number(a.odometer).toLocaleString('pt-BR')+' km':''}
      ${a.nextService&&a.odometer?' · Próxima revisão aos '+Number(a.nextService).toLocaleString('pt-BR')+' km':''}
      ${a.serviceDate?' · '+h(String(a.serviceDate).split('-').reverse().join('/')):''}</div>`:''}
    ${serviceHint(a)}
    <small class="sensitive-data">${(vehicles.includes(a.kind)?[a.plate,a.year,a.fuel]:group(a.kind)==='land'?[a.location,a.area>0?a.area+' m²':'']:group(a.kind)==='equipment'?[a.serial,a.warranty?'Garantia até '+a.warranty:'']:[]).filter(Boolean).map(h).join(' · ')}</small>
    ${group(a.kind)==='land'&&a.area>0&&a.value!=null?amount(a.value/a.area,a.currency)+'/m²':''}
    ${a.purchase>0&&a.value!=null?'<small>Variação desde a compra · '+amount(a.value-a.purchase,a.currency)+'</small>':''}
    ${vehicles.includes(a.kind)?fuelStats(all):''}
    ${totals(expenses.filter(t=>t.maintenance)).map(b=>'<small>Manutenção no mês · '+amount(b.expense,b.currency)+'</small>').join('')}
    ${a.notes?`<p>${h(a.notes)}</p>`:''}
    ${monthField(month)}<small>Inclui lançamentos do mês inteiro, inclusive parcelas futuras. Transferências e ajustes ficam fora.</small>${buckets(rows)}
    ${expenses.length?'<h3>Gastos por categoria</h3>':''}
    ${totals(expenses,category).map(b=>{
      const pct=100*b.expense/sums.find(s=>s.currency===b.currency).expense;
      return `<section><div>${h(b.label)} · ${Math.round(pct)}% ${amount(b.expense,b.currency)}</div><progress value="${pct}" max="100"></progress></section>`;
    }).join('')}
    <details><summary>12 meses até ${month}</summary>${buckets(year)}
      ${totals(year).map(b=>`<div>Média de gastos por mês ${amount(b.expense/12,b.currency)}</div>`).join('')}</details>
    <details><summary>Acumulado de todos os lançamentos</summary>${buckets(all)}</details>
    <h3>Histórico do mês</h3>${history(rows)}`;
}
const monthField=month=>`<label>Mês de referência<input type="month" required class="form-input" value="${h(month)}" data-period></label>`;
function summary(month,mode,filter) {
  const rows=movements(store.transactions,month);
  const group=t=>t[mode]||'Não informado';
  const names=[...new Set(rows.map(group))];
  const picked=names.includes(filter)?filter:'';
  const selected=picked?rows.filter(t=>group(t)===picked):rows;
  return `${monthField(month)}
    <label>Organizar por<select class="form-select" data-mode>${opt('responsible','Quem pagou ou recebeu',mode)}${opt('created_by_name','Quem registrou',mode)}${opt('registered_via','Aparelho ou integração',mode)}</select></label>
    <select aria-label="Pessoa" class="form-select" data-person>${opt('','Todas as pessoas',picked)}${names.map(n=>opt(n,n,picked)).join('')}</select>
    <small>Despesas e receitas por moeda, sem transferências ou ajustes. O autor do registro pode ser diferente de quem pagou.</small>
    ${buckets(selected)}${!picked&&rows.length?'<h3>Por pessoa</h3>'+buckets(selected,group):''}
    ${history(selected)}`;
}
function activity() {
  const render=s=>`<div>${h(s.note||'Movimentação')} ${amount(s.type==='EXPENSE'?-s.amount:s.amount,s.currency)}</div>
    <small>${new Date(s.date).toLocaleDateString('pt-BR')} · ${h(category({category_id:s.category}))}
    ${s.type==='SWAP'?` · Recebido ${amount(s.received,s.target)} · Tarifa ${amount(s.fee,s.currency)}`:''}</small>
    <small>${h(store.accounts.find(a=>a.id===(s.account||s.to))?.name||'')} · ${h(s.person||'Sem responsável')} ${h(property(s.asset)?.name||'')}</small>`;
  return `<label class="ins-toggle"><input type="checkbox" data-alerts ${ledgerStorage.getItem('activity_alerts')==='off'?'':'checked'}> Avisar sobre alterações de outras pessoas com o app aberto</label>
    <small>Últimas 300 mudanças de lançamentos sincronizadas neste espaço.</small>
    ${store.activity.map(e=>`<section><strong>${h(e.actor)}${e.via&&e.via!==e.actor?' · '+h(e.via):''} · ${!e.before?'Criou':!e.after?'Excluiu':'Editou'}</strong>
    <small>${new Date(e.at).toLocaleString('pt-BR')}</small>
    ${e.before?render(e.before):''}${e.before&&e.after?'<small>Alterado para</small>':''}${e.after?render(e.after):''}</section>`).join('')||empty('As próximas mudanças sincronizadas aparecerão aqui.')}`;
}

export function bindInsights(app) {
  const modal=document.createElement('dialog');
  modal.className='agreement-modal';
  modal.id='insights';
  modal.setAttribute('aria-labelledby','ins-heading');
  document.body.append(modal);
  const quick=el('fastpad-manage-categories-btn');
  const bar=document.createElement('div');
  bar.className='ins-bar';
  quick.before(bar);
  bar.append(quick);
  bar.insertAdjacentHTML('afterbegin','<button type="button" class="btn-create" id="link-entry">Bem / pessoa</button>');
  document.querySelector('.vaults-hero-card').insertAdjacentHTML('afterend','<button class="btn-secondary" id="open-assets">Bens e patrimônio</button>');
  document.querySelector('.timeline-search-box').insertAdjacentHTML('afterend','<div class="ins-bar"><button class="btn-secondary" id="open-summary">Por pessoa</button><button class="btn-secondary" id="open-activity">Histórico de alterações</button></div>');
  el('notifications-center-list').insertAdjacentHTML('beforebegin','<button class="btn-secondary" id="notice-activity">Atividade do espaço</button>');
  for (const [id,prefix] of [['subscription-form','sub'],['add-payable-form','payable'],['add-fixed-expense-form','fixed'],['edit-tx-form','edit']]) {
    const form=el(id);
    if(!form) continue;
    const fields=`<label class="form-group"><span class="form-label">Bem vinculado</span><select class="form-select" id="${prefix}-property"></select></label>`;
    const submit=form.querySelector('button[type=submit]')||form.lastElementChild;
    submit.insertAdjacentHTML('beforebegin',fields+(prefix==='edit'?personField('').replace('name="responsible"','id="edit-responsible"')+'<datalist id="space-people"></datalist>':''));
  }
  let editingSnapshot;
  let screen, key,month=monthKey(),mode='responsible',filter='';
  const draft=app.fastPad.links={};
  function refresh() {
    const active=store.properties.filter(a=>a.status==='active');
    el('open-assets').textContent='Bens e patrimônio'+(active.length?' · '+active.length:'')+'  ›';
    if(!active.some(a=>a.id===draft.asset_id)) draft.asset_id=null;
    el('link-entry').textContent=[property(draft.asset_id)?.name,draft.responsible].filter(Boolean).join(' · ')||'Bem / pessoa';
    if(el('space-people')) el('space-people').innerHTML=people().map(n=>opt(n,n)).join('');
    for(const prefix of ['payable','fixed']) setLinks(prefix,{asset_id:el(prefix+'-property')?.value});
    const latest=store.activity[0];
    const unread=latest && latest.actor!==store.googleActor && ledgerStorage.getItem('seen_activity')!==latest.id;
    el('notice-activity').textContent=(unread?'● ':'')+'Atividade do espaço';
    el('open-activity').textContent=(unread?'● ':'')+'Histórico de alterações';
  }
  app.fastPad.refreshLinks=refresh;
  app.fastPad.resetLinks=()=>{draft.asset_id=null;draft.responsible=null;draft.mileage=null;draft.litres=null;draft.partial=false;draft.maintenance=false;refresh();};
  store.subscribe(()=>{
    refresh();
    if(modal.open && !app.isLocked && ['summary','activity','assets','detail'].includes(screen)) open(screen,key,true);
  });
  window.addEventListener('krono-sync-status',refresh);
  window.addEventListener('space-members',refresh);
  refresh();
  function open(name,id='',preserve=false) {
    if(app.isLocked) return;
    const a=property(id);
    const offset=modal.scrollTop;
    screen=name; key=id;
    if(name==='form') editingSnapshot=JSON.stringify(a);
    const titles={assets:'Bens e patrimônio',form:a?'Editar bem':'Novo bem',detail:a?.name,summary:'Resumo por pessoa',activity:'Atividade do espaço',link:'Vincular lançamento'};
    if(name==='activity'&&store.activity.length) {ledgerStorage.setItem('seen_activity',store.activity[0].id);refresh();}
    const views={
      assets:catalog,form:()=>propertyForm(a),detail:()=>a?detail(a,month):catalog(),
      summary:()=>summary(month,mode,filter),activity,
      link:()=>`<form data-form="link"><label>Bem<select class="form-select" name="asset_id">${propertyOptions(draft.asset_id)}</select></label>
        <details><summary>+ Novo bem</summary><label>Nome<input name="quickName" class="form-input" maxlength="60"></label>
        <label>Tipo<select name="quickKind" class="form-select">${kinds.map(k=>opt(k,k)).join('')}</select></label>
        ${button('quickAsset','Salvar e selecionar')}</details>
        ${personField(draft.responsible).replace('list="space-people"','list="quick-people"')}
        <datalist id="quick-people">${people().map(n=>opt(n,n)).join('')}</datalist>
        <label data-maintenance><input type="checkbox" name="maintenance" ${draft.maintenance?'checked':''}> Manutenção</label>
        <fieldset data-for="vehicle"><details data-fuel ${draft.litres?'open':''}><summary>Abastecimento</summary>
        <label>Quilometragem<input class="form-input" name="mileage" type="number" min="1" max="9999999" value="${h(draft.mileage)}"></label>
        <label>Litros<input class="form-input" name="litres" type="number" min="0.001" max="9999" step="0.001" value="${h(draft.litres)}"></label>
        <label><input type="checkbox" name="partial" ${draft.partial?'checked':''}> Tanque parcial</label>
        </details></fieldset>
        <small>A conta selecionada define onde o saldo muda. O nome serve para o resumo do espaço.</small>
        <button class="btn-primary">Aplicar ao lançamento</button>${button('reset','Remover vínculos')}</form>`
    };
    modal.innerHTML=`<header><h2 id="ins-heading">${h(titles[name])}</h2><button type="button" class="sheet-close-btn" aria-label="Fechar" data-do="close">×</button></header><main>${views[name]()}</main><p role="alert"></p>`;
    updateFields();
    if(!modal.open) modal.showModal();
    modal.scrollTop=preserve?offset:0;
  }
  function updateFields(){
    const f=modal.querySelector('form[data-form]');
    if(!f)return;
    const selected=property(f.elements.asset_id?.value);
    const kind=f.elements.kind?.value||selected?.kind;
    const expense=app.fastPad.txType==='EXPENSE';
    for(const box of f.querySelectorAll('[data-for]'))box.disabled=box.hidden=box.dataset.for!==group(kind)||(screen==='link'&&!expense);
    if(f.elements.maintenance)f.elements.maintenance.disabled=f.querySelector('[data-maintenance]').hidden=!selected||!expense;
  }
  app.assetEditor=()=>open('form');
  el('open-assets').onclick=()=>open('assets');
  el('open-summary').onclick=()=>{month=monthKey();filter='';open('summary');};
  el('link-entry').onclick=()=>open('link');
  el('notice-activity').onclick=el('open-activity').onclick=()=>open('activity');
  modal.onclick=e=>{
    const b=e.target.closest('[data-do]');
    if(!b) return;
    const {do:action,key:id}=b.dataset;
    if(action==='quickAsset'){
      const fields=b.form.elements,name=fields.quickName.value.trim();
      if(!name)return fields.quickName.focus();
      const a={id:generateUUID(),name,kind:fields.quickKind.value,status:'active',currency:store.settings.baseCurrency||'PYG',value:null,purchase:null};
      store.properties.push(a);store.save();
      fields.asset_id.innerHTML=propertyOptions(a.id);
      fields.quickName.value='';b.closest('details').open=false;updateFields();return;
    }
    if(action==='expense'||action==='fuel'){
      const pad=app.fastPad;
      if((pad.getNumericAmount()||pad.noteText||draft.asset_id||pad.txType==='SWAP')&&!confirm('Usar o lançamento em edição para este bem? Confira o valor e a descrição antes de salvar.'))return;
      modal.close();app.switchTab('fastpad');pad.setTxType('EXPENSE');
      pad.resetLinks();draft.asset_id=id;refresh();
      if(action==='fuel'){open('link');modal.querySelector('[data-fuel]').open=true;}
      return;
    }
    if(action==='close') return modal.close();
    if(action==='reset') {app.fastPad.resetLinks();return modal.close();}
    if(action==='transaction') {modal.close();return app.enhancements.openEdit(id);}
    if(action==='detail') month=monthKey();
    open(action,id);
  };
  modal.onchange=e=>{
    const field=e.target;
    if(field.name==='kind'||field.name==='asset_id')return updateFields();
    if(field.matches('[data-alerts]')) return ledgerStorage.setItem('activity_alerts',field.checked?'on':'off');
    if(field.matches('[data-period]')&&field.value) month=field.value;
    else if(field.matches('[data-mode]')) {mode=field.value;filter='';}
    else if(field.matches('[data-person]')) filter=field.value;
    else return;
    open(screen,key,true);
  };
  modal.onsubmit=async e=>{
    e.preventDefault();
    const f=e.target;
    const data=Object.fromEntries(new FormData(f));
    if(f.dataset.form==='link'){
      if((data.partial||data.litres||data.mileage)&&(!vehicles.includes(property(data.asset_id)?.kind)||!data.litres||!data.mileage||app.fastPad.txType!=='EXPENSE')){
        f.querySelector('[data-fuel]').open=true;
        modal.querySelector('[role=alert]').textContent='Escolha um veículo e preencha os dois campos em uma despesa.';
        return;
      }
      Object.assign(draft,{partial:!!data.partial,maintenance:!!data.maintenance,litres:Number(data.litres)||null,mileage:Number(data.mileage)||null,asset_id:data.asset_id||null,responsible:data.responsible.trim()||null});
      refresh();return modal.close();
    }
    const warn=message=>{modal.querySelector('[role=alert]').textContent=message;};
    data.name=data.name.trim();
    if(!data.name) return warn('Preencha o nome.');
    for(const k of ['purchase','value']) {
      if(!data[k].trim()) {data[k]=null;continue;}
      const n=parseFlexibleNumber(data[k],data.currency);
      if(!Number.isFinite(n)||n<0|| (data.currency==='PYG'&&!Number.isInteger(n))) return warn('Confira os valores e a moeda.');
      data[k]=n;
    }
    if(data.remove)data.photo=null;
    if(data.picture?.size){
      const submit=f.querySelector('.btn-primary');
      if(submit.disabled)return;
      submit.disabled=true;
      try{data.photo=await thumbnail(data.picture);}
      catch{if(f.isConnected)return warn('Use uma foto JPG, PNG ou WebP de até 12 MB.');return;}
      finally{submit.disabled=false;}
      if(!modal.open||!f.isConnected||app.isLocked)return;
    }
    delete data.picture;delete data.remove;
    const existing=property(f.dataset.key);
    if(f.dataset.key&&(!existing||JSON.stringify(existing)!==editingSnapshot)) return warn('Este bem mudou. Reabra a lista.');
    if(existing) Object.assign(existing,data);
    else store.properties.push({...data,id:generateUUID()});
    store.save();
    open('assets');
  };
}
