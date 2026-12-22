import {store} from '../store.js';
import {ledgerStorage} from '../storage/space.js';
import {escapeHtml as h,formatCurrency as money,parseFlexibleNumber} from '../utils/formatters.js';
import {roundForAsset} from '../finance.js';

const key='kr-start-guide';
const names=['Boas-vindas','Conta','Categorias','Lançamento','Tudo pronto'];
const active=()=>store.accounts.filter(a=>!a.archived);
const empty=()=>!store.accounts.length&&!store.transactions.length&&!store.categories.length&&!store.properties.length&&!store.subscriptions.length&&!store.payables.length&&!store.receivables.length&&!store.fixedExpenses.length&&!store.people.length&&!store.institutionGroups.length;
const opt=(v,n,sel)=>`<option value="${h(v)}" ${v===sel?'selected':''}>${h(n)}</option>`;
const currencies=c=>['PYG','BRL','USD'].map((x,i)=>opt(x,['Guarani · PYG','Real · BRL','Dólar · USD'][i],c)).join('');
const action=(key,name,primary=false)=>`<button type="button" data-guide="${key}" class="${primary?'btn-primary':'btn-secondary'}">${name}</button>`;
const presets=[['🍽️','Alimentação'],['⛽','Combustível'],['🏠','Casa'],['💊','Saúde'],['💼','Trabalho'],['🛒','Compras']];
function read(){try{return ledgerStorage.getItem(key)}catch{return null}}
function save(value){try{ledgerStorage.setItem(key,String(value))}catch{}}
function number(s,c){
  const n=parseFlexibleNumber(s,c);
  if(!Number.isFinite(n)||roundForAsset(n,c)!==n)throw Error('Confira o valor e as casas decimais da moeda.');
  return n;
}
export function guide(app){
  const d=document.createElement('dialog');
  d.className='kr-edit agreement-modal hub starter';
  d.setAttribute('aria-label','Primeiros passos');
  document.body.append(d);
  let step=0,account,category,entry,review,saved;
  const show=i=>{
    if(app.isLocked)return;
    step=i;
    if(step>1&&step<4&&!active().some(x=>x.id===account))step=1;
    save(step===4?'done':step);
    const sync=app.localSync;
    const a=active().find(x=>x.id===account)||active()[0];
    const base=store.settings.baseCurrency||'PYG';
    const info=[
      ['Vamos organizar seu dinheiro?','Comece com uma conta. Cartões, bens e assinaturas podem esperar.'],
      ['Onde está seu dinheiro?',a?'Escolha uma conta para começar. Você pode cadastrar outras em Carteiras.':'Informe o saldo antes do primeiro lançamento que vai registrar. Você pode começar com zero.'],
      ['Como quer organizar os gastos?','Escolha só o que usa. Você pode editar as categorias depois em Cadastros.'],
      ['Seu primeiro lançamento','Use um valor real e confira antes de salvar. Se a compra já está no saldo inicial, pule esta etapa.'],
      ['Agora é com você',saved?'Lançamento salvo. Confira o resultado no Extrato.':'Toque em + para registrar uma movimentação quando quiser.']
    ][step];
    let body='';
    if(step===0)body=`<div class="guide-map"><span>01　Conta e saldo</span><span>02　Categorias</span><span>03　Registrar e conferir</span></div>
      ${sync?.googleUser?`<small>Conectado como ${h(sync.googleUser.name||sync.googleUser.email)}</small>`:
      `<small>Já usa o KRONO em outro aparelho? Entre primeiro para recuperar seus dados. Sem sincronização, os dados ficam neste navegador.</small>
        ${sync?.googleEnabled?action('google','Entrar com Google'):action('settings','Sincronização e backup')}`}
      ${action('next',a?'Rever os passos':'Começar',true)}`;
    if(step===1)body=a?`<label>Conta<select class="form-select" name="account">${active().map(x=>opt(x.id,x.name+' · '+x.default_currency,a.id)).join('')}</select></label><button class="btn-primary">Continuar</button>`:
      `<label>Tipo<select name="type" class="form-select"><option value="CASH">Dinheiro em espécie</option><option value="FIAT_BANK">Conta bancária</option></select></label>
      <label>Nome<input required maxlength="60" class="form-input" name="name" placeholder="Ex. Dinheiro ou Atlas"></label>
      <label>Moeda da conta<select name="currency" class="form-select">${currencies(base)}</select></label>
      <label>Saldo inicial<input class="form-input" inputmode="decimal" name="balance" placeholder="0"></label>
      ${empty()?'<label class="hub-check"><input type="checkbox" name="base" checked>Usar essa moeda nos resumos</label>':''}
      <button class="btn-primary">Criar conta e continuar</button>`;
    if(step===2){
      const extras=presets.filter(([,name])=>!store.categories.some(c=>c.name.toLowerCase()===name.toLowerCase()));
      body=`${store.categories.length?`<small>${store.categories.length} já cadastradas. Nenhuma será removida.</small>`:''}
        <div class="starter-chips">${extras.map(([icon,name])=>`<label><input type="checkbox" name="categories" value="${name}">${icon} ${name}</label>`).join('')}</div>
        <label>Outra categoria (opcional)<input class="form-input" name="other" maxlength="40" placeholder="Ex. Faculdade"></label>
        <button class="btn-primary">Salvar e continuar</button>${action('next','Pular categorias')}`;
    }
    if(step===3&&a){
      const c=a.default_currency;
      body=review?`<section class="guide-map sensitive-data"><strong>${review.type==='EXPENSE'?'Despesa':'Receita'} · ${h(money(review.value,c))}</strong><span>${h(a.name)} · ${h(review.note)}</span><span>${h(store.categories.find(x=>x.id===review.category)?.name||'Sem categoria')}</span><span>Saldo após salvar · ${h(money(review.after,c))}</span></section>
        <button class="btn-primary">Confirmar lançamento</button>${action('revise','Corrigir')}`:
        `<strong>${h(a.name)} · ${h(c)}</strong><label>Movimentação<select class="form-select" name="type">${opt('EXPENSE','Despesa',entry?.type)}${opt('INCOME','Receita',entry?.type)}</select></label>
        <label>Valor completo em ${h(c)}<input required class="form-input" inputmode="decimal" name="value" value="${h(entry?.value)}" placeholder="${c==='PYG'?'25000':'25,00'}"></label>
        <label>Descrição<input class="form-input" name="note" maxlength="100" value="${h(entry?.note)}" placeholder="Ex. Almoço"></label>
        <label>Categoria<select class="form-select" name="category">${opt('','Sem categoria')}${store.categories.map(x=>opt(x.id,x.name,entry?.category||category)).join('')}</select></label>
        <button class="btn-primary">Conferir antes de salvar</button>${action('next','Fazer depois')}`;
    }
    if(step===4)body=`<div class="guide-map"><span><b>Início</b> · quanto está livre</span><span><b>Carteiras</b> · saldos e cartões</span><span><b>Agenda</b> · vencimentos e assinaturas</span><span><b>Extrato</b> · histórico e autoria</span><span><b>☰ Cadastros</b> · bens, pessoas e mais</span></div>
      ${action(saved?'timeline':'home',saved?'Ver no Extrato':'Ir para o Início',true)}${action('catalog','Explorar cadastros')}`;
    d.innerHTML=`<header>${step>0&&step<4?action('back','‹ Voltar'):'<b>KRONO</b>'}<button type="button" aria-label="Fechar guia" data-guide="pause">×</button></header>
      <div class="hub-content"><small class="guide-step">PASSO ${step+1} DE 5 · ${names[step]}</small><progress max="5" value="${step+1}"></progress>
      <h2>${info[0]}</h2><p>${info[1]}</p><form>${body}<p role="alert"></p></form>
      ${step<4?'<button class="hub-text" data-guide="pause">Continuar depois</button>':''}</div>`;
    if(!d.open)d.showModal();
    d.scrollTop=0;
    d.querySelector('h2').tabIndex=-1;d.querySelector('h2').focus({preventScroll:true});
  };
  d.onclick=e=>{
    const k=e.target.closest('[data-guide]')?.dataset.guide;
    if(!k||app.isLocked)return;
    if(k==='back'||k==='revise'){review=null;return show(k==='back'?step-1:step);}
    if(k==='next')return show(step+1);
    if(step===4)save('done');
    d.close();
    if(k==='google')document.getElementById('sync-google-login-btn').click();
    if(k==='settings')document.getElementById('settings-btn').click();
    if(k==='catalog')app.hub.open('catalog');
    if(['home','timeline'].includes(k))app.switchTab(k);
  };
  d.onsubmit=e=>{
    e.preventDefault();
    if(!d.open||app.isLocked)return;
    const form=new FormData(e.target),v=Object.fromEntries(form);
    try{
      if(step===1){
        let a=active().find(x=>x.id===v.account);
        if(!a){
          if(active().length)return show(1);
          if(!v.name?.trim())throw Error('Digite o nome da conta.');
          const balance=number(v.balance,v.currency);
          if(!confirm('Criar '+v.name.trim()+' com saldo de '+money(balance,v.currency)+'?'))return;
          if(v.base&&empty())store.settings.baseCurrency=v.currency;
          a=store.addAccount({name:v.name.trim(),type:v.type,default_currency:v.currency,initial_balance:balance});
        }
        if(a.id!==account)entry=null;
        account=a.id;
        try{ledgerStorage.setItem(key+"-account",account);}catch{}
        if(!app.fastPad.getNumericAmount()){app.fastPad.selectedAccountId=account;app.fastPad.selectedCurrency=a.default_currency;app.fastPad.render();}
      }
      if(step===2){
        const names=[...form.getAll('categories'),v.other.trim()].filter(Boolean);
        for(const name of names){
          if(store.categories.some(x=>x.name.toLowerCase()===name.toLowerCase()))continue;
          const item=store.addCategory({name,icon:presets.find(p=>p[1]===name)?.[0],budget:0});
          category=item.id;
        }
      }
      if(step===3){
        const a=active().find(x=>x.id===account);
        if(!a){review=null;return show(1);}
        const c=a.default_currency,balance=a.balances[c]||0;
        if(!review){
          const value=number(v.value,c);
          if(value<=0)throw Error('Informe um valor maior que zero.');
          entry=v;
          review={...v,value,c,balance,note:v.note.trim()||(v.type==='EXPENSE'?'Despesa':'Receita'),after:balance+(v.type==='EXPENSE'?-value:value)};
          return show(3);
        }
        if(review.c!==c||balance!==review.balance||(review.category&&!store.categories.some(x=>x.id===review.category))){
          review=null;show(3);throw Error('Os dados mudaram. Confira o lançamento de novo.');
        }
        const side=review.type==='EXPENSE'?'from':'to';
        store.addTransaction({tx_type:review.type,['account_'+side+'_id']:account,['asset_'+side]:c,['amount_'+side]:review.value,category_id:review.category||null,note:review.note});
        saved=true;review=null;
      }
      show(step+1);
    }catch(err){d.querySelector('[role=alert]').textContent=err.message;}
  };
  d.addEventListener('close',()=>{review=null;entry=null;d.replaceChildren();if(app.currentTab==='home')app.home.render();});
  return {
    pending(){return ['0','1','2','3'].includes(read());},
    start(){
      try{account=ledgerStorage.getItem(key+"-account");}catch{}
      const previous=Number(read())||0;
      saved=false;review=null;entry=null;
      show(previous>=0&&previous<4?previous:0);
    },
    auto(){
      if(!app.isLocked&&!read()&&empty()&&!app.localSync?.dirty&&!app.localSync?.hasConflict&&
        !document.querySelector('dialog[open],#modal-backdrop.active')&&!app.fastPad.getNumericAmount()&&!app.fastPad.noteText)show(0);
    }
  };
}
