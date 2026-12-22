import { ledgerStorage as localStorage } from '../storage/space.js';
import {store} from '../store.js';
import {agenda,dayKey,today,simulate,suggestRecurring} from '../planning.js';
import {tr,getLocale,localDay} from '../utils/i18n.js';
import {monthKey,escapeHtml as h,formatCurrency as money,parseFlexibleNumber} from '../utils/formatters.js';
import {addMonthsClamped,periodDate} from '../finance.js';

import {cashPlan,horizon} from '../cashPlan.js';
import {ratesEngine} from '../rates.js';
const el=id=>document.getElementById(id);
const q=s=>document.querySelector(s);
const now=()=>new Date(today(store)+'T12:00:00');
const labels=()=>({
  calendar:tr('Calendário','Calendario','Calendar'), bills:tr('Contas','Cuentas','Bills'),
  fixed:tr('Fixas','Fijos','Fixed'),sub:tr('Assinaturas','Suscripciones','Subscriptions'),
  card:tr('Fatura','Factura','Statement'),bill:tr('A pagar','Por pagar','Payable'),income:tr('A receber','Por cobrar','Receivable')
});
const tab=(name,key,active)=>`<button type="button" data-plan="${key}" aria-pressed="${active}">${name}</button>`;

export class Planner {
  constructor(app){
    this.app=app;
    this.mode='calendar';
    this.month=monthKey(now());
    this.budgetMode='month';
    try {this.budgetMode=localStorage.getItem('kr-budget-mode')||(localStorage.getItem('krono-reserve-all')==='yes'?'all':'month');}catch{}
    const container=q('.payables-container');
    const bills=document.createElement('div');
    bills.id='plan-bills';
    bills.append(el('payables-mode-switch'),el('payables-pane'),el('receivables-pane'));
    const fixed=el('dashboard-fixed-expenses-list').closest('.section-card');
    fixed.id='plan-fixed';
    container.prepend(bills,fixed,el('subscriptions-section'));
    container.insertAdjacentHTML('afterbegin','<div class="plan-tabs" id="plan-tabs"></div><div id="plan-calendar"></div>');
    el('subscriptions-list').insertAdjacentHTML('beforebegin','<div id="plan-recurring"></div>');
    q('.vaults-container').append(q('.market-ticker-section'));
    const upcoming=el('upcoming-bills').closest('section');
    q('.liquidity-switch-card').after(upcoming);
    upcoming.insertAdjacentHTML('beforeend','<button class="btn-secondary" id="see-calendar"></button>');
    q('.dashboard-container').append(el('dashboard-categories-list').closest('.section-card'));
    q('.safe-spend-breakdown-row').insertAdjacentHTML('beforeend','<div class="breakdown-item plan-wide"><span id="other-label" class="breakdown-label"></span><span class="breakdown-val val-minus sensitive-data" id="other-commitments"></span></div>');
    q('.safe-spend-top-row').insertAdjacentHTML('afterend','<div id="reserve-tabs" class="plan-tabs"></div>');
    q('.safe-spend-hero').insertAdjacentHTML('beforeend','<button class="btn-create" id="can-buy"></button>');
    el('can-buy').onclick=()=>this.openSimulation();
    el('reserve-tabs').onclick=e=>{
      const key=e.target.dataset.plan;if(!key)return;
      if(key==='payday'&&horizon(store,now(),key).mode!=='payday'){
        this.awaitingForecast=true;
        const date=el('forecast-date');
        date?.scrollIntoView({block:'center'});
        app.showToast('Cadastre uma renda futura para os próximos 366 dias.','info');
        return;
      }
      this.awaitingForecast=false;
      this.budgetMode=key;
      try{localStorage.setItem('kr-budget-mode',key);}catch{}
      this.labels();app.refreshCurrentView();
    };
    el('plan-tabs').onclick=e=>{
      if(e.target.dataset.plan){this.mode=e.target.dataset.plan;this.renderAgenda();}
    };
    el('see-calendar').onclick=()=>this.go('calendar');
    el('plan-calendar').onclick=e=>{
      const b=e.target.closest('button');if(!b)return;
      if(b.dataset.move){
        this.month=b.dataset.move==='today'?monthKey(now()):monthKey(addMonthsClamped(periodDate(this.month),Number(b.dataset.move)));
        this.selected=null;
      }else if(b.dataset.day)this.selected=this.selected===b.dataset.day?null:b.dataset.day;
      else return;
      this.calendar();
    };
    el('plan-recurring').onclick=e=>{
      const x=this.suggestions?.[e.target.closest("button")?.dataset.index];if(!x)return;
      app.subscriptionsView.openForm();
      for(const [id,v] of Object.entries({name:x.note,account:x.account_from_id,category:x.category_id||'',amount:x.amount_from,currency:x.asset_from,'next-due':x.next}))el('sub-'+id).value=v;
    };
  }
  labels(){
    const mode=horizon(store,now(),this.budgetMode).mode;
    el('reserve-tabs').innerHTML=tab(tr('Fim do mês','Fin de mes','Month end'),'month',mode==='month')+
      tab(tr('Até a renda','Hasta cobrar','Payday'),'payday',mode==='payday')+
      tab(tr('Cartão integral','Tarjeta completa','Full card debt'),'all',mode==='all');
    el('other-label').textContent=tr('Contas, fiados e assinaturas','Cuentas, fiados y suscripciones','Bills, tabs and subscriptions');
    el('can-buy').textContent=tr('Posso comprar?','¿Puedo comprar?','Can I afford it?');
    el('see-calendar').textContent=tr('Abrir agenda','Abrir agenda','Open calendar');
  }
  go(mode){
    this.mode=mode;this.selected=null;this.month=monthKey(now());
    this.app.switchTab('payables');
  }
  renderAgenda(){
    const ids={calendar:'plan-calendar',bills:'plan-bills',fixed:'plan-fixed',sub:'subscriptions-section'};
    el('plan-tabs').innerHTML=Object.entries(ids).map(([k,id])=>{
      el(id).classList.toggle('hide',k!==this.mode);
      return tab(labels()[k],k,k===this.mode);
    }).join('');
    if(this.mode==='calendar')this.calendar();
    if(this.mode==='fixed')this.app.dashboardView.renderFixedExpenses(store.settings.baseCurrency,store.getFixedOccurrences(now()));
    if(this.mode==='sub'){
      this.app.subscriptionsView.render();
      this.suggestions=suggestRecurring(store);
      const list=el('plan-recurring');
      const expanded=list.querySelector('details')?.open;
      list.innerHTML=this.suggestions.length?`<details ${expanded?'open':''}><summary>${tr('Possíveis recorrências','Posibles recurrencias','Possible recurring expenses')} (${this.suggestions.length})</summary>
        <small>${tr('3 meses com valores semelhantes. Revise antes de salvar.','3 meses con importes similares. Revisa antes de guardar.','3 months with similar amounts. Review before saving.')}</small>
        <div>${this.suggestions.map((x,i)=>`<button class="btn-secondary" data-index="${i}">+ ${h(x.note)} <span class="sensitive-data">${h(money(x.amount_from,x.asset_from))}</span></button>`).join('')}</div></details>`:'';

    }
  }
  calendar(){
    const start=periodDate(this.month),last=periodDate(this.month,31),day=today(store);
    const rows=agenda(store,now(),dayKey(last)).filter(r=>r.date.startsWith(this.month));
    const weekdays=Array.from({length:7},(_,i)=>new Date(2026,1,i+1).toLocaleDateString(getLocale(),{weekday:'narrow'}));
    const counts=new Map();
    for(const r of rows)counts.set(r.date,(counts.get(r.date)||0)+1);
    const days=Array.from({length:last.getDate()},(_,i)=>{
      const date=dayKey(periodDate(this.month,i+1)),n=counts.get(date)||0;
      return `<button data-day="${date}" aria-label="${localDay(date)} · ${n}" aria-pressed="${this.selected===date}" class="${date===day?'current':''} ${n?(date<day?'late':'due'):''}">${i+1}</button>`;
    });
    el('plan-calendar').innerHTML=`<section class="section-card"><div class="plan-month"><button data-move="-1">‹</button><strong>${start.toLocaleDateString(getLocale(),{month:'short',year:'numeric'})}</strong><button data-move="today">${tr('Hoje','Hoy','Today')}</button><button data-move="1">›</button></div>
    <div class="plan-grid">${weekdays.map(w=>'<span>'+w+'</span>').join('')}${'<span></span>'.repeat(start.getDay())}${days.join('')}</div></section>
    <div class="plan-caption">${this.selected?localDay(this.selected):tr('Pendências do mês','Pendientes del mes','Due this month')}</div><div id="day-items"></div>`;
    renderRows(this.app,el('day-items'),rows.filter(r=>!this.selected||r.date===this.selected));
  }
  openSimulation(){
    const base=store.settings.baseCurrency;
    const cards=store.accounts.filter(a=>a.type==='CREDIT_CARD'&&!a.archived);
    el('purchase-sim')?.remove();
    el('modal-backdrop').insertAdjacentHTML('beforeend',`<section class="bottom-sheet maintenance-sheet hide" role="dialog" id="purchase-sim">
      <div class="sheet-header"><h3>${el('can-buy').textContent}</h3><button class="sheet-close-btn">×</button></div>
      <div class="enhance-form">
      <label>${tr('Forma de pagamento','Forma de pago','Payment method')}<select class="form-select" id="sim-card"><option value="">${tr('À vista','Al contado','Cash')} · ${h(base)}</option>${cards.map((a,i)=>`<option value="${i}">${h(a.name)} · ${h(a.default_currency)}</option>`).join('')}</select></label>
      <label>${tr('Valor total','Importe total','Total price')}<input id="sim-price" class="form-input" inputmode="decimal" placeholder="0"></label>
      <label>${tr('Parcelas','Cuotas','Installments')}<select class="form-select" id="sim-count" disabled>${Array.from({length:36},(_,i)=>'<option value="'+(i+1)+'">'+(i+1)+'×</option>').join('')}</select></label>
      <div id="sim-output" class="sensitive-data" aria-live="polite"></div>
      <small class="muted">${tr('Simulação sem registro. Desconta as faturas no mês de vencimento e os outros compromissos conhecidos. Não inclui receitas futuras nem juros.','Simulación sin registro. Solo vencimientos conocidos, sin ingresos futuros ni intereses.','Preview only. Known bills only, excluding future income and interest.')}</small></div></section>`);
    const sheet=el('purchase-sim');
    sheet.querySelector('button').onclick=()=>this.app.modals.closeAll();
    sheet.oninput=()=>{
      const card=cards[el('sim-card').value], currency=card?.default_currency||base;
      el('sim-count').disabled=!card;
      if(!card)el('sim-count').value='1';
      const out=el('sim-output');
      try{
        const amount=parseFlexibleNumber(el('sim-price').value,currency);
        const d=now(),monthly=cashPlan(store,ratesEngine,d);
        const available=monthly.available;
        const budget=cashPlan(store,ratesEngine,d,base,this.budgetMode);
        const rows=simulate(store,d,available,amount,Number(el('sim-count').value),card);
        const short=card&&amount>card.credit_limit-(card.invoice_amount||0);
        const after=budget.available-(card?0:amount);
        const ok=!short && rows.every(r=>r.balance>=0) && (card||after>=0);
        const daily=card?'':'<p>Por dia até '+localDay(budget.end)+' · '+h(money(budget.dailyAllowance,base))+' → '+h(money(Math.max(0,after)/budget.daysRemaining,base))+'</p>';

        out.innerHTML=`<h4 class="${ok?'text-emerald':'text-rose'}">${short?tr('Acima do limite do cartão','Excede el límite','Over card limit'):ok?tr('Cabe no saldo disponível','Cabe en el saldo','Within available balance'):tr('Saldo insuficiente','Saldo insuficiente','Insufficient funds')}</h4>${daily}
          <div class="sim-line">${tr('Mês','Mes','Month')}<span>${tr('Compra','Compra','Purchase')}</span><span>${tr('Saldo final','Saldo final','Balance')}</span></div>`+
          rows.map(r=>`<div class="sim-line">${periodDate(r.period).toLocaleDateString(getLocale(),{month:'short',year:'2-digit'})}<span>${h(money(r.amount,currency))}</span><b class="${r.balance<0?'text-rose':''}">${h(money(r.balance,base))}</b></div>`).join('');
      }catch{out.textContent=tr('Confira o valor e as parcelas.','Revisa el importe y las cuotas.','Check amount and installments.');}
    };
    this.app.modals.openSheet('purchase-sim');
  }
}

function renderRows(app,target,rows){
    const day=today(store), types=labels();
    target.innerHTML=rows.map((r,i)=>`<button class="plan-row" data-row="${i}" ${r.virtual?'disabled':''}>
      <span>${h(r.name)}<small class="${r.date<day?'text-rose':''}">${h(localDay(r.date))} · ${types[r.kind]}${r.date<day?' · '+tr('Em atraso','En mora','Overdue'):r.virtual?' · '+tr('Previsto','Previsto','Forecast'):''}</small></span>
      <b class="sensitive-data ${r.kind==='income'?'text-emerald':''}">${r.kind==='income'?'+':''}${h(money(r.amount,r.currency))}</b>
    </button>`).join('')||`<p class="muted">${tr('Sem pendências neste período.','Sin pendientes en este período.','No items due in this period.')}</p>`;
    target.onclick=e=>{
      const r=rows[e.target.closest('[data-row]')?.dataset.row];if(!r||r.virtual)return;
      if(r.kind==='card')app.enhancements.openInvoices(r.id);
      if(r.kind==='bill')app.payablesView.openPayModal(r.id,r.part);
      if(r.kind==='income')app.payablesView.openReceiveModal(r.id);
      if(r.kind==='fixed')app.maintenance.openFixedPayment(r.id,r.date.slice(0,7));
      if(r.kind==='sub'){app.planner.go('sub');q('[data-sub-confirm="'+CSS.escape(r.id)+'"]')?.scrollIntoView({block:'center'});}
    };
  }
export function renderUpcoming(app){
    const d=now(),until=now();until.setDate(d.getDate()+14);
    const rows=agenda(store,d,dayKey(until));
    const target=el('upcoming-bills');
    renderRows(app,target,rows.slice(0,5));
    if(rows.length>5){
      const b=document.createElement('button');b.className='btn-secondary';b.textContent='+'+(rows.length-5)+' '+tr('pendências','pendientes','more');
      b.onclick=()=>renderRows(app,target,rows);target.append(b);
    }
  }
