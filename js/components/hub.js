import '../../styles/hub.css';
import {store} from '../store.js';
import {ledgerStorage} from '../storage/space.js';
import {escapeHtml as h,generateUUID} from '../utils/formatters.js';
import {guide} from './guide.js';
import {APP_VERSION} from '../version.js';

const el=id=>document.getElementById(id);
const active=a=>!a.archived;
const normal=s=>String(s||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim();
const icons={
  catalog:'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  assets:'M2 10 12 2l10 8 M5 8v13h14V8 M10 21v-7h4v7',
  people:'M15 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0 M3 21a8 8 0 0 1 16 0 M18 5q6 3 0 6 M20 15q3 2 2 6',
  goals:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0 M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0 M12 12 21 3',
  dashboard:'M3 21V4 M3 21h18 M7 16v-4 M12 16V5 M17 16V9',
  sub:'M4 11a8 8 0 0 1 14-5l2 2 M20 3v5h-5 M20 13a8 8 0 0 1-14 5l-2-2 M4 21v-5h5',
  cards:'M2 5h20v14H2z M2 10h20 M6 15h4',
  bank:'M2 9l10-6 10 6z M5 12v6 M12 12v6 M19 12v6 M2 21h20',
  tag:'M3 3h9l10 10-9 9L3 12z M8 8h.1',
  settings:'M3 6h18 M3 12h18 M3 18h18 M8 4v4 M16 10v4 M11 16v4',
  alerts:'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5z M10 21h4',
  ai:'M12 2 15 9 22 12 15 15 12 22 9 15 2 12 9 9z',
  guide:'M4 4h6q2 0 2 2 0-2 2-2h6v15h-6l-2 2-2-2H4z M12 6v15'
};
const icon=k=>`<svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="1.7" aria-hidden="true"><path d="${icons[k]||icons.tag}"/></svg>`;
const btn=(k,n,cls='btn-secondary')=>`<button type="button" data-hub="${k}" class="${cls}">${n}</button>`;
const row=(k,n,ic=k,count='')=>btn(k,`${icon(ic)}<span>${n}</span><small>${count}</small>›`,'hub-row');
const list=(rows,id,title='Sem vínculo')=>`<option value="">${title}</option>`+rows.map(r=>`<option ${r.id===id?'selected':''} value="${h(r.id)}">${h(r.name)}</option>`).join('');
const shops=()=>Array.isArray(store.settings.merchants)?store.settings.merchants:[];
const cats=()=>[
 ['Financeiro','bank','Instituições',store.institutionGroups.length],
 ['Financeiro','accounts','Contas e carteiras',store.accounts.filter(x=>active(x)&&x.type!=='CREDIT_CARD').length,'bank'],
 ['Financeiro','cards','Cartões de crédito',store.accounts.filter(x=>active(x)&&x.type==='CREDIT_CARD').length],
 ['Financeiro','crypto','Moedas e cripto',store.customCurrencies.length,'sub'],
 ['Organização','categories','Categorias e orçamentos',store.categories.length],
 ['Organização','people','Pessoas',store.people.filter(active).length],
 ['Organização','assets','Bens e patrimônio',store.properties.filter(a=>a.status==='active').length],
 ['Organização','shops','Estabelecimentos',shops().length,'assets'],
 ['Planejamento','sub','Assinaturas',store.subscriptions.length],
 ['Planejamento','fixed','Despesas fixas',store.fixedExpenses.length,'sub'],
 ['Planejamento','goals','Caixinhas e metas',store.goals.length]
];
export function bindHub(app){
  const d=document.createElement('dialog');
  d.className='agreement-modal kr-edit hub';
  d.id='kr-hub';d.setAttribute('aria-labelledby','hub-title');document.body.append(d);
  const wizard=guide(app);
  let favorites=['assets','people'],screen='',edit='',merchantBefore;
  try{const v=JSON.parse(ledgerStorage.getItem('kr-pins'));if(Array.isArray(v))favorites=v;}catch{}
  const section=(name,items)=>`<h4>${name}</h4><section>${items}</section>`;
  const space=()=>h(el('space-name')?.textContent||'Principal');
  function results(query=''){
    const rows=cats().filter(([,k,n])=>normal(n).includes(normal(query)));
    const favs=rows.filter(([,k])=>favorites.includes(k));
    el('hub-results').innerHTML=(favs.length&&!query?'<div class="hub-favs">'+favs.map(([,k,n,,ic])=>btn(k,icon(ic||k)+n)).join('')+'</div>':'')+
      [...new Set(rows.map(r=>r[0]))].map(g=>section(g,rows.filter(x=>x[0]===g).map(([,k,n,count,ic])=>`<div class="hub-pair">${row(k,n,ic||k,count)}<button type="button" data-pin="${k}" aria-label="Favoritar ${n}" aria-pressed="${favorites.includes(k)}">${favorites.includes(k)?'★':'☆'}</button></div>`).join(''))).join('')+
      (rows.length?'':'<p>Nenhum cadastro encontrado.</p>');
  }
  function open(name='menu',id=''){
    if(app.isLocked)return;
    screen=name;edit=id;
    const title={menu:'Menu',catalog:'Cadastros',shops:'Estabelecimentos',shop:'Estabelecimento',accounts:'Contas e carteiras',cards:'Cartões de crédito',quick:'Cadastro rápido'}[name];
    let content='';
    if(name==='menu'){
      content=btn('spaces',`<span><small>ESPAÇO ATUAL</small>${space()}</span>⌄`,'hub-space')+
        btn('guide',icon('guide')+' Primeiros passos','hub-start')+
        section('Organização',row('catalog','Cadastros')+row('assets','Bens e patrimônio')+row('goals','Caixinhas e metas')+row('people','Pessoas'))+
        section('Financeiro',row('dashboard','Saldo Livre')+row('sub','Assinaturas')+row('bills','Faturas e parcelas','cards')+row('reports','Relatórios','dashboard')+row('rates','Câmbio e cotações','sub'))+
        section('Sistema',row('ai','Integrações e IA')+row('alerts','Notificações')+row('settings','Configurações'))+`<small>KRONO Finance · ${APP_VERSION}</small>`;
    }
    if(name==='catalog')content=`<small>${space()} · Toque na estrela para fixar um atalho.</small><input id="hub-search" aria-label="Pesquisar cadastro" class="form-input" type="search" placeholder="Pesquisar cadastro">${btn('quick','＋ Cadastro rápido','btn-primary')}<div id="hub-results"></div>`;
    if(name==='quick')content=[['accounts','Conta','bank'],['cards','Cartão'],['bank','Instituição'],['categories','Categoria'],['people','Pessoa'],['assets','Bem'],['shops','Estabelecimento','assets'],['sub','Assinatura'],['fixed','Despesa fixa','sub'],['goals','Caixinha']].map(([k,n,ic])=>row('add-'+k,n,ic||k)).join('');
    if(['accounts','cards'].includes(name)){
      const cards=name==='cards';
      const items=store.accounts.filter(a=>(a.type==='CREDIT_CARD')===cards);
      content=btn('add-'+name,cards?'＋ Novo cartão':'＋ Nova conta','btn-primary')+
        `<input class="form-input" id="hub-filter" type="search" aria-label="Buscar" placeholder="Buscar">`+
        items.map(a=>`<section data-lookup="${h(a.name)}"><strong>${h(a.name)} · ${h(a.default_currency)}</strong>${a.archived?'<small>Arquivada</small>':''}
          <div class="hub-favs">${btn('edit:'+h(a.id),'Editar')}${cards?btn('invoices:'+h(a.id),'Faturas'):''}</div></section>`).join('')+(items.length?'':'<p>Nenhum cadastro ainda.</p>');
    }
    if(name==='shops')content=btn('add-shops','＋ Novo estabelecimento','btn-primary')+'<p>Digite o nome na descrição de uma despesa para receber sugestões de conta, categoria e bem.</p><input class="form-input" id="hub-filter" type="search" aria-label="Buscar estabelecimento" placeholder="Buscar">'+shops().map(s=>`<section data-lookup="${h(s.name)}">${row('shop:'+h(s.id),h(s.name),'assets')}</section>`).join('');
    if(name==='shop'){
      const s=shops().find(x=>x.id===id)||{};merchantBefore=JSON.stringify(s);
      content=`<form><label>Nome<input class="form-input" name="name" required maxlength="60" value="${h(s.name)}"></label>
      <label>Conta sugerida<select class="form-select" name="account">${list(store.accounts.filter(active),s.account)}</select></label>
      <label>Categoria<select class="form-select" name="category">${list(store.categories,s.category)}</select></label>
      <label>Bem<select class="form-select" name="asset">${list(store.properties.filter(a=>a.status==='active'),s.asset)}</select></label>
      <p role="alert"></p><button class="btn-primary">Salvar estabelecimento</button>${id?btn('remove','Remover sugestão'):''}</form>`;
    }
    d.classList.toggle('hub-menu',name==='menu');
    d.innerHTML=`<header>${name==='menu'?'':btn('back','‹','hub-back')}<h2 id="hub-title">${title}</h2><button aria-label="Fechar" data-hub="close">×</button></header><div class="hub-content">${content}</div>`;
    if(name==='catalog')results();
    if(!d.open)d.showModal();d.scrollTop=0;
    el('hub-title').tabIndex=-1;el('hub-title').focus({preventScroll:true});
  }
  function route(k){
    if(k==='back')return open(screen==='catalog'?'menu':screen==='shop'?'shops':'catalog');
    if(['catalog','quick','cards','accounts','shops'].includes(k))return open(k);
    if(k.startsWith('shop:')||k==='add-shops')return open('shop',k.split(':')[1]);
    if(k==='remove'){
      if(confirm('Remover sugestão? O histórico será mantido.')){store.settings.merchants=shops().filter(x=>x.id!==edit);store.save();open('shops');}
      return;
    }
    d.close();
    if(k==='guide')return wizard.start();
    if(k==='dashboard')return app.switchTab('dashboard');
    if(k==='goals'||k==='add-goals'||k==='rates'){
      app.switchTab(k==='rates'?'vaults':'dashboard');
      if(k==='add-goals')return el('kr-add')?.click();
      const target=el(k==='rates'?'market-ticker-row':'kr-goals');
      if(target){if(k==='goals')target.open=true;target.scrollIntoView({block:'center'});}
      return;
    }
    if(k==='people'||k==='add-people'){
      app.planner.go('bills');document.querySelector('[data-payables-mode="receivables"]').click();
      const panel=app.payablesView.people;
      panel.root.querySelector('details').open=true;
      if(k==='add-people')panel.edit();
      panel.root.scrollIntoView({block:'start'});return;
    }
    if(['sub','fixed','bills','add-sub','add-fixed'].includes(k)){
      app.planner.go(k.replace('add-',''));
      if(k==='add-sub')el('btn-add-subscription').click();
      if(k==='add-fixed')el('btn-add-fixed-expense').click();
      return;
    }
    if(k==='add-accounts'||k==='add-cards')return app.modals.openAddAccountModal(k==='add-cards'?'CREDIT_CARD':'FIAT_BANK');
    if(k.startsWith('edit:'))return app.maintenance.openAccountEdit(k.slice(5));
    if(k.startsWith('invoices:'))return app.enhancements.openInvoices(k.slice(9));
    if(k==='add-assets')return app.assetEditor();
    const id={settings:'settings-btn',spaces:'spaces-open',bank:'manage-institutions-btn','add-bank':'manage-institutions-btn',categories:'open-categories-settings-btn','add-categories':'btn-add-category',reports:'open-summary',ai:'ki-open',alerts:'notifications-bell-btn',assets:'open-assets',crypto:'open-crypto-manager-btn'}[k];
    if(id)el(id)?.click();
  }
  d.onclick=e=>{
    const b=e.target.closest('button');
    if(!b||app.isLocked)return;
    if(b.dataset.pin){
      const k=b.dataset.pin;
      favorites=favorites.includes(k)?favorites.filter(x=>x!==k):[...favorites,k];
      try{ledgerStorage.setItem('kr-pins',JSON.stringify(favorites));}catch{}
      results(el('hub-search').value);
      d.querySelector('[data-pin="'+k+'"]')?.focus({preventScroll:true});
    }else if(b.dataset.hub)route(b.dataset.hub);
  };
  d.oninput=e=>{
    if(e.target.id==='hub-search')results(e.target.value);
    if(e.target.id==='hub-filter')d.querySelectorAll('[data-lookup]').forEach(r=>r.hidden=!normal(r.dataset.lookup).includes(normal(e.target.value)));
  };
  d.onsubmit=e=>{
    e.preventDefault();
    if(app.isLocked||screen!=='shop')return;
    const v=Object.fromEntries(new FormData(e.target));v.name=v.name.trim();
    if(!v.name||shops().some(x=>x.id!==edit&&normal(x.name)===normal(v.name)))return d.querySelector('[role=alert]').textContent='Escolha um nome único.';
    if(edit&&merchantBefore!==JSON.stringify(shops().find(x=>x.id===edit)))return open('shops');
    store.settings.merchants=[...shops().filter(x=>x.id!==edit),{id:edit||generateUUID(),...v}];
    store.save();open('shops');
  };
  const input=el('fastpad-note-input'),hint=document.createElement('button');
  hint.type='button';hint.className='hub-suggest';hint.hidden=true;
  el('link-entry').parentElement.before(hint);
  input.addEventListener('input',()=>{
    const text=normal(input.value);
    const matches=shops().filter(s=>text.length>=2&&normal(s.name).includes(text));
    hint.hidden=!matches.length||app.fastPad.txType!=='EXPENSE';
    hint.textContent=matches.length?'Usar sugestões de '+matches[0].name:'';
    hint.onclick=()=>{
      const pad=app.fastPad,s=shops().find(s=>s.id===matches[0]?.id);
      hint.hidden=true;
      if(!s||pad.txType!=='EXPENSE'||normal(input.value)!==text)return;
      const a=store.accounts.find(a=>a.id===s.account&&!a.archived);
      if(a&&pad.getNumericAmount()&&pad.selectedCurrency!==a.default_currency)return app.showToast('Confira a moeda antes de trocar de conta.','info');
      if(a){pad.selectedAccountId=a.id;pad.selectedCurrency=a.default_currency;}
      if(store.categories.some(c=>c.id===s.category))pad.selectedCategoryId=s.category;
      if(store.properties.some(p=>p.id===s.asset&&p.status==='active')){if(!pad.links.asset_id){pad.links.asset_id=s.asset;pad.refreshLinks();}}
      if(normal(s.name).startsWith(text))input.value=pad.noteText=s.name;
      pad.render();
    };
  });
  store.subscribe(()=>{hint.hidden=true;});
  el('hub-open').onclick=()=>open();
  for(const id of ['fastpad-onboarding-banner','vaults-onboarding-banner']){
    const box=el(id);box.innerHTML=btn('guide','Primeiros passos · Configurar','hub-start');box.onclick=()=>wizard.start();
  }
  return {open,wizard};
}
