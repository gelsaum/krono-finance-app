import '../../styles/home.css';
import {store} from '../store.js';
import {ratesEngine} from '../rates.js';
import {byline} from '../utils/authorship.js';
import {cashPlan,today,dayKey} from '../cashPlan.js';
import {agenda} from '../planning.js';
import {ledgerStorage} from '../storage/space.js';
import {escapeHtml as h,formatCurrency as money} from '../utils/formatters.js';
import {tr,localDay} from '../utils/i18n.js';

const el=id=>document.getElementById(id);
const titles={period:'Mês e próxima renda',due:'Próximos 7 dias e atrasos',owed:'A receber por pessoa',recent:'Últimas movimentações',accounts:'Carteiras'};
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
    this.order=Object.keys(titles);
    this.hidden=[];
    window.addEventListener('krono-sync-status',()=>this.updateSync());
    this.shortcuts=keys.slice(0,3);
    try{
      const prefs=JSON.parse(ledgerStorage.getItem('kr-home')||'{}');
      if(Array.isArray(prefs.order))this.order=[...new Set([...prefs.order.filter(k=>this.order.includes(k)),...this.order])];
      if(Array.isArray(prefs.hidden))this.hidden=this.order.filter(k=>prefs.hidden.includes(k));
      this.start=!!prefs.start;
      this.large=!!prefs.large;
      if(Array.isArray(prefs.shortcuts))this.shortcuts=keys.filter(k=>prefs.shortcuts.includes(k));
    }catch{}
    this.root.onclick=e=>{
      const target=e.target.closest('[data-go]')?.dataset.go;
      if(!target||app.isLocked)return;
      if(target==='sync')return this.syncInfo();
      if(target==='forecast'){app.switchTab('dashboard');el('income-forecast-form')?.scrollIntoView({block:'center'});return;}
      if(['receive','bills'].includes(target)){
        app.planner.go('bills');
        document.querySelector('[data-payables-mode="'+(target==='receive'?'receivables':'payables')+'"]')?.click();return;
      }
      if(['fixed','calendar','sub'].includes(target))return app.planner.go(target);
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
  syncInfo(){
    const s=this.app.localSync;
    if(!s)return;
    const count=s.pending.length;
    const stamp=v=>v?new Date(v).toLocaleString('pt-BR'):'Sem confirmação';
    const last=store.getLocalBackups()[0];
    const d=this.dialog('Sincronização e recuperação',`<div class="kh-stack">
      <strong>${h(this.syncTitle())}</strong>
      ${s.problem?`<p>${h(s.problem)}</p>`:''}
      <span>Alterações na fila · ${count>=250?'250+':count|| (s.dirty?'pendente':'0')}</span>
      <small>Última sincronização nesta sessão · ${stamp(s.lastSyncAt)}</small>
      <small>Backup diário no servidor · ${h(s.lastDailyBackup||'Sem confirmação')}</small>
      <small>Cópia local mais recente · ${stamp(last?.at)}</small>
      <button class="btn-primary" data-retry>${s.hasConflict?'Comparar cópias':s.enabled||s.dirty||s.vaultKey||s.googleUser?'Sincronizar agora':'Configurar sincronização'}</button>
      <button class="btn-secondary" data-backup>Criar ou recuperar cópia local</button>
      <small>Antes de restaurar, confira a data e o espaço. A restauração pode alterar os dados compartilhados.</small>
      </div>`);
    d.querySelector('[data-retry]').onclick=()=>{d.close();if(!s.enabled&&!s.dirty&&!s.vaultKey&&!s.googleUser)el('settings-btn').click();else s._retry();};
    d.querySelector('[data-backup]').onclick=()=>{d.close();el('open-local-backups').click();};
  }
  syncTitle(){
    const s=this.app.localSync;
    if(!s)return 'Conectando…';
    if(s.hasConflict)return 'Conflito · Comparar cópias';
    if(s.status==='syncing')return 'Sincronizando…';
    if(s.dirty)return 'Envio pendente · Ver detalhes';
    if(s.status==='error')return 'Falha ao sincronizar · Ver detalhes';
    if(!s.enabled)return s.vaultKey||s.googleUser?'Sem conexão · Ver backups':'Modo local · Ver backups';
    return s.status==='synced'?'Sincronizado · Ver backups':'Verificar sincronização';
  }
  render(){
    const root=this.root;
    if(this.app.isLocked){root.replaceChildren();return;}
    const day=today(store),now=new Date(day+'T12:00:00'),base=store.settings.baseCurrency||'PYG';
    const plan=cashPlan(store,ratesEngine,now,base,this.app.planner.budgetMode);
    const month=plan.mode==='month'?plan:cashPlan(store,ratesEngine,now,base,'month');
    const payday=plan.mode==='payday'?plan:store.settings.incomeForecast?.amount>0?cashPlan(store,ratesEngine,now,base,'payday'):month;
    const end=new Date(now);end.setDate(end.getDate()+6);
    const due=agenda(store,now,dayKey(end)).filter(r=>r.kind!=='income');
    const owed=store.getReceivables({status:'open'}).filter(r=>r.remaining_amount>0)
      .sort((a,b)=>(a.due_date||'9999').localeCompare(b.due_date||'9999'));
    const accounts=store.accounts.filter(a=>!a.archived).slice(0,4);
    const totalsByCurrency=new Map();
    for(const r of owed)totalsByCurrency.set(r.currency,(totalsByCurrency.get(r.currency)||0)+r.remaining_amount);
    const date=v=>!v?'Sem data':v===day?'Hoje':(v<day?'Em atraso · ':'')+localDay(v);
    const chargeTarget={sub:'sub',fixed:'fixed',bill:'bills',card:'vaults'};
    const dated=due.filter(x=>x.date<day).length;
    const recent=store.transactions.slice().sort((a,b)=>Date.parse(b.tx_date)-Date.parse(a.tx_date)).slice(0,4);
    const balanceLine=(caption,p)=>row('dashboard',caption+(p.shortfall?' · falta cobrir':''),price(p.shortfall||p.amount,base));
    const blocks={
      period:balanceLine('Até '+localDay(month.end),month)+
        (payday.mode==='payday'?balanceLine('Até a próxima renda · '+localDay(payday.end),payday):row('forecast','Informar próxima renda','›'))+
        '<small>Recebimentos previstos ficam fora do saldo. A data exibida é o último dia do cálculo.</small>'+
        (month.undated.length?row('bills','A pagar sem data, fora do cálculo',month.undated.length+' ›'):''),
      due:(dated?'<small class="kh-warn">'+dated+' em atraso</small>':'')+
        due.slice(0,4).map(r=>row(chargeTarget[r.kind],date(r.date)+' · '+r.name,price(r.amount,r.currency))).join('')+
        row('calendar',due.length?'Ver agenda · '+due.length+' compromissos':'Sem pagamentos previstos','›'),
      owed:(owed.length?'<div class="kh-chips">'+[...totalsByCurrency].map(([c,v])=>price(v,c)).join('')+'</div>':'')+
        owed.slice(0,3).map(r=>row('receive',(r.debtor||r.title)+' · '+date(r.due_date),price(r.remaining_amount,r.currency))).join('')+
        row('receive',owed.length?'Ver todos · '+owed.length:'Nada a receber','›'),
      accounts:accounts.map(a=>row('vaults',a.name,price(a.balances[a.default_currency]||0,a.default_currency),badge(a))).join('')+
        row('vaults',tr('Ver carteiras','Ver cuentas','View accounts'),'›'),
      recent:recent.map(t=>{
        const income=t.tx_type==='INCOME',swap=t.tx_type==='SWAP';
        const value=swap?price(t.amount_from,t.asset_from)+' → '+price(t.amount_to,t.asset_to):
          price((income?1:-1)*(income?t.amount_to:t.amount_from),income?t.asset_to:t.asset_from);
        return `<button class="kh-entry" data-go="timeline"><span>${h(t.note||(swap?'Movimentação':income?'Receita':'Despesa'))}</span>
          <span>${value}</span><small>${h(localDay(t.tx_date.slice(0,10))+' · '+byline(t))}</small></button>`;
      }).join('')+row('timeline',tr('Ver extrato','Ver movimientos','View history'),'›')
    };
    const committed=Object.values(plan.sums).reduce((a,b)=>a+b,0);
    const used=committed?Math.min(100,100*committed/(committed+plan.amount)):0;
    const focused=root.contains(document.activeElement)?[...root.querySelectorAll('button')].indexOf(document.activeElement):-1;
    root.classList.toggle('kh-large',!!this.large);
    root.innerHTML=`<div class="kh-head"><h2>${tr('Início','Inicio','Home')}</h2><button data-go="edit">${tr('Personalizar','Personalizar','Customize')}</button></div>
      ${this.app.hub?.wizard.pending()?row('guide','Continuar primeiros passos','›'):''}
      <button id="kh-sync" data-go="sync">${h(this.syncTitle())}</button>
      <button class="kh-total ${plan.shortfall?'kh-deficit':''}" data-go="dashboard">
        <span>${plan.shortfall?'Falta cobrir':name('dashboard')} · até ${h(localDay(plan.end))}${plan.mode==='all'?' · faturas integrais':''}</span>
        ${price(plan.shortfall||plan.amount,base)}
        <span>${price(plan.dailyAllowance,base)} por dia · ${plan.daysRemaining} dias</span>
        <div class="kh-meter sensitive-data" aria-hidden="true"><div style="width:${used}%"></div></div>
        <span>Compromissos · ${price(committed,base)}　›</span>
      </button>
      <div class="kh-actions">${this.shortcuts.map(k=>`<button data-go="${k}">${h(name(k))}</button>`).join('')}</div>
      ${this.order.filter(k=>!this.hidden.includes(k)).map(k=>`<section class="kh-stack"><h3>${titles[k]}</h3>${blocks[k]}</section>`).join('')}`;
    this.updateSync();
    if(focused>=0)root.querySelectorAll('button')[focused]?.focus({preventScroll:true});
  }
  updateSync(){
    const b=el('kh-sync'),s=this.app.localSync;
    if(!b||this.app.isLocked)return;
    b.textContent=this.syncTitle()+'　›';
    b.classList.toggle('kh-alert',!!(s?.dirty||s?.hasConflict||s?.status==='error'));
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
      <h4>Blocos neste espaço e aparelho</h4>
      <div class="kh-order">${this.order.map(k=>`<div data-block="${k}">${check('block-'+k,titles[k],!this.hidden.includes(k))}
        <button type="button" data-move="up" aria-label="Subir ${titles[k]}">↑</button><button type="button" data-move="down" aria-label="Descer ${titles[k]}">↓</button></div>`).join('')}</div>
      <h4>Atalhos neste aparelho</h4>
      ${keys.map(k=>check(k,name(k),this.shortcuts.includes(k))).join('')}
      <details><summary>Logos das contas neste aparelho</summary>
      <select class="form-input" aria-label="Conta" name="account">${store.accounts.filter(a=>!a.archived).map(a=>`<option value="${h(a.id)}">${h(a.name)}</option>`).join('')}</select>
      <input aria-label="Imagem" type="file" name="logo" accept="image/png,image/jpeg,image/webp">
      ${check('clear','Remover logo selecionado',false)}</details>
      <button class="btn-primary">Salvar</button></form>`);
    d.querySelector('.kh-order').onclick=e=>{
      const move=e.target.dataset.move;
      if(!move)return;
      const block=e.target.closest('[data-block]');
      if(move==='up')block.previousElementSibling?.before(block);
      else block.nextElementSibling?.after(block);
      e.target.focus();
    };
    d.querySelector('form').onsubmit=async e=>{
      e.preventDefault();
      const form=new FormData(e.target);
      const prefs={start:form.has('start'),large:form.has('large'),shortcuts:keys.filter(k=>form.has(k))};
      prefs.order=[...d.querySelectorAll('[data-block]')].map(x=>x.dataset.block);
      prefs.hidden=prefs.order.filter(k=>!form.has('block-'+k));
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
