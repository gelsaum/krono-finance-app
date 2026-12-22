import '../../styles/home.css';
import {store} from '../store.js';
import {ratesEngine} from '../rates.js';
import {cashPlan,today} from '../cashPlan.js';
import {agenda} from '../planning.js';
import {ledgerStorage} from '../storage/space.js';
import {escapeHtml as h,formatCurrency as money} from '../utils/formatters.js';
import {tr,localDay} from '../utils/i18n.js';

const el=id=>document.getElementById(id);
const keys=['fastpad','payables','timeline','dashboard','vaults','trash'];
const name=k=>k==='dashboard'?tr('Saldo Livre','Saldo libre','Available'):k==='trash'?tr('Lixeira','Papelera','Trash'):document.querySelector('.nav-item[data-tab="'+k+'"] span:last-child')?.textContent;
const price=(n,c)=>'<b class="sensitive-data">'+h(money(n,c))+'</b>';
const row=(tab,text,amount,icon='')=>`<button class="kh-row" data-go="${tab}">${icon}<span>${h(text)}</span>${amount}</button>`;
function badge(a){
  try{
    const src=ledgerStorage.getItem('kr-icon-'+a.id);
    if(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(src))return `<img alt="" width="36" height="36" style="border-radius:10px" src="${src}">`;
  }catch{}
  return logo(a);
}
const logo=a=>`<i aria-hidden="true" style="--tone:${Array.from(a.name).reduce((n,s)=>n+s.charCodeAt(0),0)%360}">${h(Array.from(a.name.trim()).slice(0,2).join('').toUpperCase())}</i>`;

export class Home {
  constructor(app){
    this.app=app;
    this.root=el('tab-home');
    this.shortcuts=keys.slice(0,3);
    try{
      const prefs=JSON.parse(ledgerStorage.getItem('kr-home')||'{}');
      this.start=!!prefs.start;
      this.large=!!prefs.large;
      if(Array.isArray(prefs.shortcuts))this.shortcuts=keys.filter(k=>prefs.shortcuts.includes(k));
    }catch{}
    this.root.onclick=e=>{
      const target=e.target.closest('[data-go]')?.dataset.go;
      if(!target||app.isLocked)return;
      if(target==='guide')app.hub.wizard.start();
      else if(target==='edit')this.edit();
      else if(target==='trash')this.trash();
      else app.switchTab(target);
    };
    el('personal-home').onclick=()=>this.edit();
    el('trash-home').onclick=()=>this.trash();
    el('sessions-home').onclick=async()=>{
      if(!confirm('Encerrar as outras sessões Google no KRONO? Chaves pessoais e cópias locais continuarão válidas.'))return;
      try{
        const res=await fetch('/api/auth/revoke-others',{method:'POST',headers:{'X-Krono-Session':'1'}});
        if(!res.ok)throw Error();
        app.showToast('Outras sessões Google encerradas.');
      }catch{app.showToast('Confira a conexão e o login Google.','error');}
    };
  }
  render(){
    const root=this.root;
    if(this.app.isLocked){root.replaceChildren();return;}
    const day=today(store),now=new Date(day+'T12:00:00'),base=store.settings.baseCurrency||'PYG';
    const plan=cashPlan(store,ratesEngine,now,base,this.app.planner.budgetMode);
    const due=agenda(store,now,plan.end).slice(0,3);
    const accounts=store.accounts.filter(a=>!a.archived).slice(0,4);
    const focused=root.contains(document.activeElement)?[...root.querySelectorAll('button')].indexOf(document.activeElement):-1;
    root.classList.toggle('kh-large',!!this.large);
    root.innerHTML=`<div class="kh-head"><h2>${tr('Início','Inicio','Home')}</h2><button data-go="edit">${tr('Personalizar','Personalizar','Customize')}</button></div>
      ${this.app.hub?.wizard.pending()?row('guide','Continuar primeiros passos','›'):''}
      <button class="kh-total" data-go="dashboard">
        <span>${plan.shortfall?tr('Falta cobrir','Falta cubrir','Shortfall'):h(name('dashboard'))} · ${h(localDay(plan.end))}</span>
        ${price(plan.shortfall||plan.amount,base)}
        <span>${price(plan.dailyAllowance,base)} / ${tr('dia','día','day')} · ${plan.daysRemaining}d</span>
      </button>
      <div class="kh-actions">${this.shortcuts.map(k=>`<button data-go="${k}">${h(name(k))}</button>`).join('')}</div>
      <h3>${h(name('payables'))}</h3>
      ${due.map(r=>row('payables',localDay(r.date)+' · '+r.name,price(r.amount,r.currency))).join('')||row('payables',tr('Sem pendências no período','Sin pendientes en el período','Nothing due this period'),'›')}
      <h3>${h(name('vaults'))}</h3>
      ${accounts.map(a=>row('vaults',a.name,price(a.balances[a.default_currency]||0,a.default_currency),badge(a))).join('')}
      ${row('vaults',tr('Ver carteiras','Ver cuentas','View accounts'),'›')}
      <h3>${h(name('timeline'))}</h3>
      ${store.transactions.slice(0,3).map(t=>row('timeline',t.note||t.tx_date.slice(0,10),price(t.amount_from||t.amount_to,t.asset_from||t.asset_to))).join('')}
      ${row('timeline',tr('Ver extrato','Ver movimientos','View history'),'›')}`;
    if(focused>=0)root.querySelectorAll('button')[focused]?.focus({preventScroll:true});
  }
  dialog(title,body){
    const d=document.createElement('dialog');
    d.className='agreement-modal kr-edit kh-dialog';
    d.setAttribute('aria-label',title);
    d.innerHTML=`<div class="kh-head"><h3>${h(title)}</h3><button aria-label="Fechar">×</button></div>${body}<p role="alert"></p>`;
    d.querySelector('button').onclick=()=>d.close();
    document.body.append(d);
    d.onclose=()=>d.remove();
    d.showModal();
    return d;
  }
  edit(){
    const check=(key,title,on)=>`<label><input name="${key}" type="checkbox" ${on?'checked':''}>${h(title)}</label>`;
    const d=this.dialog('Personalizar Início',`<form>
      ${check('start','Abrir no Início em vez de Lançar',this.start)}
      ${check('large','Ampliar texto do Início',this.large)}
      <h4>Atalhos neste aparelho</h4>
      ${keys.map(k=>check(k,name(k),this.shortcuts.includes(k))).join('')}
      <details><summary>Logos das contas neste aparelho</summary>
      <select class="form-input" aria-label="Conta" name="account">${store.accounts.filter(a=>!a.archived).map(a=>`<option value="${h(a.id)}">${h(a.name)}</option>`).join('')}</select>
      <input aria-label="Imagem" type="file" name="logo" accept="image/png,image/jpeg,image/webp">
      ${check('clear','Remover logo selecionado',false)}</details>
      <button class="btn-primary">Salvar</button></form>`);
    d.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const form=new FormData(e.target);
      const prefs={start:form.has('start'),large:form.has('large'),shortcuts:keys.filter(k=>form.has(k))};
      const image=form.get('logo'),account=form.get('account');
      if(account)try{
        if(form.has('clear'))ledgerStorage.removeItem('kr-icon-'+account);
        else if(image?.size){
          if(image.size>2000000||!['image/png','image/jpeg','image/webp'].includes(image.type))throw Error();
          const img=await createImageBitmap(image);
          if(!d.open||this.app.isLocked){img.close();return;}
          const c=document.createElement('canvas');
          c.width=c.height=96;
          const scale=96/Math.max(img.width,img.height);
          c.getContext('2d').drawImage(img,(96-img.width*scale)/2,(96-img.height*scale)/2,img.width*scale,img.height*scale);
          img.close();
          ledgerStorage.setItem('kr-icon-'+account,c.toDataURL());
        }
      }catch{d.querySelector('[role=alert]').textContent='Escolha uma imagem de até 2 MB e confira o espaço disponível.';return;}
      try{ledgerStorage.setItem('kr-home',JSON.stringify(prefs));}
      catch{d.querySelector('[role=alert]').textContent='Não foi possível salvar neste aparelho.';return;}
      Object.assign(this,prefs);
      d.close();this.render();
    };
  }
  trash(){
    const list=(store.trash||[]).filter(x=>x.deletedAt>Date.now()-30*86400000);
    const d=this.dialog('Lixeira de lançamentos',`<p>Disponíveis por 30 dias após a exclusão.</p>
      ${list.map(({tx:t,deletedAt},i)=>`<div class="kh-bin"><small>${new Date(deletedAt).toLocaleDateString()} · ${h(t.note||t.tx_type)}</small>
      ${price(t.amount_from||t.amount_to,t.asset_from||t.asset_to)}
      <button class="btn-secondary" data-restore="${i}">Restaurar</button></div>`).join('')||'<p>Lixeira vazia</p>'}`);
    d.querySelectorAll('[data-restore]').forEach(b=>b.onclick=()=>{
      if(this.app.isLocked||!confirm('Restaurar este lançamento e atualizar os saldos?'))return;
      try{
        const entry=list[b.dataset.restore];
        if(!store.trash.includes(entry)||store.transactions.some(t=>t.id===entry.tx.id))throw Error('A lista mudou. Reabra a lixeira.');
        store.createLocalBackup('Antes de recuperar lançamento');
        store.restoreTransaction(entry);
        d.close();this.app.showToast('Lançamento restaurado.');
      }catch(e){d.querySelector('[role=alert]').textContent=e.message;}
    });
  }
}
