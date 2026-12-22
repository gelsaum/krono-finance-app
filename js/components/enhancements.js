import {periodDate} from '../finance.js';
import { setLinks } from './insights.js';
import { renderUpcoming } from './planner.js';
import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { escapeHtml as h, formatCurrency as money, parseFlexibleNumber as number, monthKey } from '../utils/formatters.js';
import { addMonthsClamped, invoicePeriod, calculateSavingsRate } from '../finance.js';
import { t, tr, getLocale } from '../utils/i18n.js';
const field=(id,label,type='text',extra='')=>`<label class="form-group"><span class="form-label">${label}</span><input id="${id}" type="${type}" class="form-input" ${extra}></label>`;
const select=(id,label)=>`<label class="form-group"><span class="form-label">${label}</span><select id="${id}" class="form-select"></select></label>`;
const sheet=(id,title,content)=>`<div id="${id}" class="bottom-sheet enhancement-sheet hide"><div class="sheet-drag-handle"></div><div class="sheet-header"><h3 class="sheet-title">${title}</h3><button type="button" class="sheet-close-btn" aria-label="Fechar">×</button></div>${content}</div>`;
const options=rows=>rows.map(([value,label])=>`<option value="${h(value)}">${h(label)}</option>`).join('');
const el=id=>document.getElementById(id);
const localDate=value=>{const date=new Date(value);return new Date(date-date.getTimezoneOffset()*60000).toISOString().slice(0,16)};
export class Enhancements {
 constructor(app){this.app=app;this.mount();this.bind();}
 mount(){
  el('modal-backdrop').insertAdjacentHTML('beforeend',[
   sheet('edit-tx-sheet','Editar lançamento',`<form id="edit-tx-form" class="enhance-form"><p id="edit-tx-help" class="muted"></p>${select('edit-from','Conta de origem')}${select('edit-to','Conta de destino')}${field('edit-asset','Moeda de origem','text','required pattern="[A-Z0-9]{2,20}"')}${field('edit-amount','Valor','text','inputmode="decimal" required')}${field('edit-to-asset','Moeda de destino','text','pattern="[A-Z0-9]{2,20}"')}${field('edit-received','Valor recebido','text','inputmode="decimal"')}${field('edit-fee','Tarifa adicional (na moeda de origem)','text','inputmode="decimal"')}${select('edit-category','Categoria')}${field('edit-note','Descrição')}${field('edit-date','Data e hora','datetime-local','required')}<button class="btn-primary">Salvar alterações</button></form>`),
   sheet('reconcile-sheet','Conferir saldo',`<form id="reconcile-form" class="enhance-form">${select('reconcile-account','Conta')}${select('reconcile-asset','Moeda')}<p id="reconcile-current" class="sensitive-data"></p>${field('reconcile-actual','Saldo real informado pelo banco ou carteira','text','inputmode="decimal" required')}<p class="muted">A diferença gera um ajuste identificado no extrato. Ajustes não contam como renda ou despesa nos relatórios.</p><button class="btn-primary">Registrar ajuste</button></form>`),
   sheet('invoices-sheet','Faturas do cartão','<p id="invoice-caption" class="muted"></p><div id="invoices-list" class="enhance-list"></div>'),
   sheet('pay-invoice-sheet','Registrar pagamento de fatura',`<form id="pay-invoice-form" class="enhance-form"><p id="pay-invoice-caption"></p>${select('pay-invoice-account','Pagar com esta conta')}${field('pay-invoice-amount','Valor pago (na moeda da fatura)','text','inputmode="decimal" required')}<p id="pay-invoice-quote" class="muted"></p><p class="muted">Este registro abate a dívida e o saldo da conta. Não registra outra despesa.</p><button class="btn-primary">Registrar pagamento</button></form>`),
   sheet('backups-sheet','Cópias de recuperação',`<p class="muted">Até 10 cópias neste dispositivo, conforme o espaço disponível. A primeira alteração do dia guarda o estado anterior. Limpar os dados do navegador também apaga estas cópias; exporte arquivos regularmente.</p><button id="backup-now" class="btn-secondary">Criar cópia agora</button><div id="backup-list" class="enhance-list"></div>`)
  ].join(''));
  document.querySelectorAll('.enhancement-sheet .sheet-close-btn').forEach(btn=>btn.addEventListener('click',()=>this.app.modals.closeAll()));
  if(!el('open-local-backups'))el('open-crypto-manager-btn').insertAdjacentHTML('beforebegin','<button id="open-local-backups" class="btn-secondary">↩ Cópias de recuperação</button><button id="open-reconcile" class="btn-secondary">✓ Conferir saldo das contas</button>');
  el('fastpad-account-pill').closest('.context-row-top').insertAdjacentHTML('afterend',`<label id="installment-control" class="installment-control" hidden>Parcelas <select id="fastpad-installments" aria-label="Número de parcelas">${Array.from({length:36},(_,i)=>`<option value="${i+1}">${i+1===1?'À vista':(i+1)+'x'}</option>`).join('')}</select></label>`);
  const dashContainer = el('tab-dashboard')?.querySelector('.dashboard-container') || el('tab-dashboard');
  dashContainer.insertAdjacentHTML('beforeend',
   '<section class="section-card report-card">' +
     '<div class="report-header-row">' +
       '<div class="section-title"><span data-i18n="plan.report">📅 Resumo do Mês</span></div>' +
       '<input id="report-month" type="month" class="month-pill-input" aria-label="Mês do relatório">' +
     '</div>' +
     '<div id="monthly-report"></div>' +
   '</section>' +
   '<section class="section-card report-card">' +
     '<div class="section-header-row"><div class="section-title"><span data-i18n="plan.upcoming">🗓️ Próximos Compromissos</span></div><span class="report-sub-badge" data-i18n="plan.days">14 dias</span></div>' +
     '<div id="upcoming-bills" class="upcoming-bills-list"></div>' +
     '<form id="income-forecast-form" class="forecast-box">' +
       '<div class="forecast-box-title" data-i18n="plan.forecast">Próxima receita prevista</div>' +
       '<div class="forecast-inputs-row">' +
         field('forecast-amount','Valor ('+(store.settings.baseCurrency||'PYG')+')','text','inputmode="decimal"') +
         field('forecast-date','Data prevista','date') +
       '</div>' +
       '<button class="btn-secondary" data-i18n="plan.saveForecast">Salvar previsão</button>' +
       '<p class="muted" style="margin:0" data-i18n="plan.forecastHelp">Previsão informativa: só aumenta o saldo quando você registra a receita.</p>' +
     '</form>' +
     '<div id="forecast-summary" class="forecast-summary-pill"></div>' +
   '</section>'
  );
  el('safe-spend-amount-val').insertAdjacentHTML('afterend','<p id="safe-spend-shortfall" class="muted sensitive-data"></p><p id="rates-freshness" class="rates-freshness" role="status"></p>');
  el('report-month').value=monthKey();
 }
 bind(){
  const submit=(id,fn)=>el(id).addEventListener('submit',event=>{event.preventDefault();try{fn()}catch(error){this.app.showToast(error.message,'error')}});
  el('open-reconcile').onclick=()=>this.openReconcile();el('open-local-backups').onclick=()=>this.openBackups();
  el('backup-now').onclick=()=>{try{store.createLocalBackup();this.openBackups();this.app.showToast('Cópia local criada.','success')}catch{this.app.showToast('Sem espaço para a cópia. Exporte um arquivo.','error')}};
  el('backup-list').onclick=event=>{const btn=event.target.closest('[data-restore-backup]');if(!btn)return;if(!confirm('Restaurar esta cópia? Os dados atuais serão guardados em outra cópia antes da restauração.'))return;try{store.restoreLocalBackup(btn.dataset.restoreBackup);this.app.modals.closeAll();this.app.showToast('Cópia restaurada.','success')}catch(error){this.app.showToast(error.message,'error')}};
  submit('edit-tx-form',()=>{
   const old=store.transactions.find(t=>t.id===this.editId);if(!old)throw new Error('Lançamento não encontrado.');
   const income=old.tx_type==='INCOME',swap=old.tx_type==='SWAP';const asset=el('edit-asset').value.trim().toUpperCase();
   if(!Object.hasOwn(ratesEngine.rates,asset)||(swap&&!Object.hasOwn(ratesEngine.rates,el('edit-to-asset').value.trim().toUpperCase())))throw new Error('Use uma moeda cadastrada.');
   const data={asset_id:el('edit-property').value||null,responsible:el('edit-responsible').value,note:el('edit-note').value,tags:old.tags||[],category_id:el('edit-category').value||null,tx_date:new Date(el('edit-date').value).toISOString()};
   if(income){data.account_to_id=el('edit-to').value;data.asset_to=asset;data.amount_to=number(el('edit-amount').value,asset);}else{data.account_from_id=el('edit-from').value;data.asset_from=asset;data.amount_from=number(el('edit-amount').value,asset);}
   if(swap){data.account_to_id=el('edit-to').value;data.asset_to=el('edit-to-asset').value.trim().toUpperCase();data.amount_to=number(el('edit-received').value,data.asset_to);data.fee_amount=number(el('edit-fee').value,asset);}
   store.updateTransaction(this.editId,data);this.app.modals.closeAll();this.app.showToast('Lançamento atualizado.','success');
  });
  el('reconcile-account').onchange=()=>this.updateReconcile();el('reconcile-asset').onchange=()=>this.renderReconcileCurrent();
  submit('reconcile-form',()=>{store.reconcileBalance(el('reconcile-account').value,el('reconcile-asset').value,number(el('reconcile-actual').value,el('reconcile-asset').value));this.app.modals.closeAll();this.app.showToast('Saldo conferido.','success')});
  el('invoices-list').onclick=event=>{const btn=event.target.closest('[data-pay-period]');if(btn)this.openInvoicePayment(this.cardId,btn.dataset.payPeriod)};
  submit('pay-invoice-form',()=>{const card=store.accounts.find(a=>a.id===this.cardId);store.payCardInvoice(this.cardId,el('pay-invoice-account').value,this.payPeriod,number(el('pay-invoice-amount').value,card.default_currency));this.openInvoices(this.cardId);this.app.showToast('Pagamento registrado.','success')});
  const quote=()=>{const card=store.accounts.find(a=>a.id===this.cardId);const acc=store.accounts.find(a=>a.id===el('pay-invoice-account').value);if(card&&acc)el('pay-invoice-quote').textContent='Débito estimado: '+money(ratesEngine.convert(number(el('pay-invoice-amount').value,card.default_currency),card.default_currency,acc.default_currency),acc.default_currency)};
  el('pay-invoice-account').onchange=quote;el('pay-invoice-amount').oninput=quote;
  el('report-month').onchange=()=>this.renderReports();
  submit('income-forecast-form',()=>{const amount=number(el('forecast-amount').value,store.settings.baseCurrency);if(!Number.isFinite(amount)||amount<0)throw new Error('Informe um valor válido.');if(amount>0&&!el('forecast-date').value)throw new Error('Informe a data prevista.');store.settings.incomeForecast={amount,date:el('forecast-date').value,currency:store.settings.baseCurrency};store.save();this.renderReports();
    if(this.app.planner?.awaitingForecast && amount>0){
      el('reserve-tabs').querySelector('[data-plan=payday]').click();
      if(this.app.planner.awaitingForecast)return;
      el('reserve-tabs').scrollIntoView({block:'center'});
    }
    this.app.showToast('Previsão salva.','success')});
  el('tab-vaults').addEventListener('click',event=>{const invoice=event.target.closest('[data-open-invoices]');if(invoice)return this.openInvoices(invoice.dataset.openInvoices);const rec=event.target.closest('[data-reconcile]');if(rec)return this.openReconcile(rec.dataset.reconcile);const editAcc=event.target.closest('[data-edit-account]');if(editAcc)return this.app.maintenance?.openAccountEdit(editAcc.dataset.editAccount,{returnToManager:false});if(event.target.closest('button'))return;const card=event.target.closest('.account-card[data-id]');if(card)this.app.maintenance?.openAccountHistory(card.dataset.id)});
  window.addEventListener('krono-storage-error',()=>this.app.showToast('Não foi possível salvar. Exporte um backup e libere espaço.','error'));
 }
 openEdit(id){
  const t=store.transactions.find(t=>t.id===id);if(!t)return;if(t.adjustment){this.app.showToast('Exclua o ajuste e concilie novamente para corrigi-lo.','info');return;}
  setLinks('edit',t);this.editId=id;const income=t.tx_type==='INCOME',swap=t.tx_type==='SWAP';
  const accounts=options(store.accounts.map(a=>[a.id,a.name+' ('+a.default_currency+')']));el('edit-from').innerHTML=accounts;el('edit-to').innerHTML=accounts;
  el('edit-from').value=t.account_from_id||'';el('edit-to').value=t.account_to_id||'';
  el('edit-from').closest('label').hidden=income;el('edit-to').closest('label').hidden=!income&&!swap;
  for(const id of ['edit-to-asset','edit-received','edit-fee'])el(id).closest('label').hidden=!swap;
  el('edit-asset').value=income?t.asset_to:t.asset_from;el('edit-amount').value=String(income?t.amount_to:t.amount_from);
  el('edit-to-asset').value=t.asset_to||'';el('edit-received').value=String(t.amount_to||0);el('edit-fee').value=String(t.fee_amount||0);
  el('edit-category').innerHTML=options([['','Sem categoria'],...store.categories.map(c=>[c.id,c.name])]);el('edit-category').value=t.category_id||'';
  el('edit-note').value=t.note||'';el('edit-date').value=localDate(t.tx_date);
  el('edit-tx-help').textContent=t.installment_count?`Editando somente a parcela ${t.installment_number}/${t.installment_count}.`:'Alterações recalculam os saldos das contas envolvidas.';
  this.app.modals.openSheet('edit-tx-sheet');
 }
 openReconcile(id){el('reconcile-account').innerHTML=options(store.accounts.filter(a=>!a.archived&&a.type!=='CREDIT_CARD').map(a=>[a.id,a.name]));if(id)el('reconcile-account').value=id;this.updateReconcile();el('reconcile-actual').value='';this.app.modals.openSheet('reconcile-sheet')}
 updateReconcile(){const a=store.accounts.find(a=>a.id===el('reconcile-account').value);el('reconcile-asset').innerHTML=options(Object.keys(a?.balances||{}).map(c=>[c,c]));this.renderReconcileCurrent()}
 renderReconcileCurrent(){const a=store.accounts.find(a=>a.id===el('reconcile-account').value);const c=el('reconcile-asset').value;el('reconcile-current').textContent='Saldo no KRONO: '+money(a?.balances[c]||0,c)}
 openInvoices(id){this.cardId=id;const card=store.accounts.find(a=>a.id===id);if(!card)return;const linesByPeriod=this._groupInvoiceLines(card);el('invoice-caption').textContent=card.name+' • '+t('invoices.caption_suffix',{close:card.closing_day,due:card.due_day});el('invoices-list').innerHTML=cardOutlook(card)+store.getCardInvoices(id).map(i=>`<article class="enhance-row"><div><strong>${h(i.period)}</strong><p class="muted">${h(t('invoices.due_prefix'))} ${i.due.toLocaleDateString('pt-BR')}${i.due<new Date(new Date().setHours(0,0,0,0))&&i.amount>0?' • '+h(t('invoices.overdue')):''}</p><p class="sensitive-data">${h(money(i.amount,card.default_currency))}${i.credit>0?' • crédito '+h(money(i.credit,card.default_currency)):''}</p></div>${i.amount>0?`<button class="btn-secondary" data-pay-period="${h(i.period)}">${h(t('invoices.pay_btn'))}</button>`:`<span>${h(t('invoices.paid'))}</span>`}<details class="invoice-lines"><summary>${h(t('invoices.view_lines'))}</summary>${this.invoiceLines(card,i.period,linesByPeriod)}</details></article>`).join('');this.app.modals.openSheet('invoices-sheet')}
 _groupInvoiceLines(card){
  const grouped=new Map();
  const push=(p,t)=>{let arr=grouped.get(p);if(!arr){arr=[];grouped.set(p,arr);}arr.push(t);};
  for(const t of store.transactions){
   if(t.account_from_id===card.id&&['EXPENSE','SWAP'].includes(t.tx_type))push(t.invoice_period||invoicePeriod(card,t.tx_date),t);
   else if(t.account_to_id===card.id&&['INCOME','SWAP'].includes(t.tx_type))push(t.card_payment_period||invoicePeriod(card,t.tx_date),t);
  }
  return grouped;
 }
 invoiceLines(card,period,linesByPeriod=null){
  const rows=(linesByPeriod?linesByPeriod.get(period)||[]:store.transactions.filter(t=>(t.account_from_id===card.id && ['EXPENSE','SWAP'].includes(t.tx_type) && (t.invoice_period||invoicePeriod(card,t.tx_date))===period)||(t.account_to_id===card.id && ['INCOME','SWAP'].includes(t.tx_type) && (t.card_payment_period||invoicePeriod(card,t.tx_date))===period))).slice();
  let result=card.invoice_opening_period===period&&card.invoice_opening?'<p>Saldo anterior / migrado: '+h(money(card.invoice_opening,card.default_currency))+'</p>':'';
  result+=rows.sort((a,b)=>new Date(a.tx_date)-new Date(b.tx_date)).map(t=>'<p>'+h(t.note||'Lançamento')+(t.installment_count?' ('+h(t.installment_number)+'/'+h(t.installment_count)+')':'')+' • '+new Date(t.tx_date).toLocaleDateString('pt-BR')+' <strong class="sensitive-data">'+(t.account_to_id===card.id?'−':'+')+h(money(t.account_to_id===card.id?t.amount_to:t.amount_from,card.default_currency))+'</strong></p>').join('');return result||'<p>Sem lançamentos neste ciclo.</p>';
 }
 openInvoicePayment(id,period){this.cardId=id;this.payPeriod=period;const card=store.accounts.find(a=>a.id===id);const invoice=store.getCardInvoices(id).find(i=>i.period===period);el('pay-invoice-caption').textContent=card.name+' — '+period;el('pay-invoice-account').innerHTML=options(store.accounts.filter(a=>!a.archived&&a.type!=='CREDIT_CARD').map(a=>[a.id,a.name]));el('pay-invoice-amount').value=String(invoice.amount);el('pay-invoice-quote').textContent='Valor em '+card.default_currency+'. Se houver conversão, será usada a cotação disponível.';this.app.modals.openSheet('pay-invoice-sheet')}
 openBackups(){el('backup-list').innerHTML=store.getLocalBackups().map(b=>`<article class="enhance-row"><div><strong>${h(b.label)}</strong><p class="muted">${new Date(b.at).toLocaleString('pt-BR')}</p></div><button class="btn-secondary" data-restore-backup="${h(b.id)}">${h(t('backups.restore_btn'))}</button></article>`).join('')||`<p>${h(t('backups.empty'))}</p>`;this.app.modals.openSheet('backups-sheet')}
 renderReports(cached=null){
  const target=el('monthly-report');if(!target)return;const period=el('report-month').value||monthKey();const curr=store.settings.baseCurrency;
  const current=(cached&&cached.period===period&&cached.currency===curr)?cached.summary:store.monthSummary(period,curr);
  const prev=store.monthSummary(monthKey(addMonthsClamped(new Date(period+'-15T12:00:00'),-1)),curr);
  const cats=Object.entries(current.categories).sort((a,b)=>b[1]-a[1]).slice(0,4);
  const catMap=new Map(store.categories.map(c=>[c.id,c]));
  const savingsPct=calculateSavingsRate(current.income,current.expense);
  let compareText=tr('Sem despesas no mês anterior para comparar.','Sin gastos en el mes anterior.','No expenses last month.');
  let compareTone='neutral';
  if(prev.expense>0){
    const deltaPct=Math.abs(((current.expense-prev.expense)/prev.expense)*100).toFixed(1);
    const higher=current.expense>prev.expense;
    compareTone=higher?'up-bad':'down-good';
    compareText=`${higher?'↗':'↘'} ${tr('Saídas','Gastos','Expenses')} ${higher?'+':'-'}${deltaPct}% ${tr('vs. mês anterior','vs. mes anterior','vs. last month')}`;
  }
  const catsHtml=cats.length
    ?cats.map(([id,value])=>{
      const cat=catMap.get(id);
      const pct=current.expense>0?Math.min(100,Math.round((value/current.expense)*100)):0;
      return `<div class="report-cat-row"><div class="report-cat-top"><span class="report-cat-name">${h(cat?.icon||'🏷️')} ${h(cat?.name||'Sem categoria')}</span><span class="report-cat-val sensitive-data">${h(money(value,curr))} <span class="report-cat-pct">${pct}%</span></span></div><div class="cat-bar-track"><div class="cat-bar-fill normal" style="width:${pct}%"></div></div></div>`;
    }).join('')
    :'<p class="muted">Nenhuma despesa registrada neste mês.</p>';
  target.innerHTML=
    `<div class="report-kpi-grid">`+
      `<div class="report-kpi-tile"><span class="report-kpi-label">${tr("Entradas","Ingresos","Income")}</span><strong class="report-kpi-val text-emerald sensitive-data">${h(money(current.income,curr))}</strong></div>`+
      `<div class="report-kpi-tile"><span class="report-kpi-label">${tr("Saídas","Gastos","Expenses")}</span><strong class="report-kpi-val text-rose sensitive-data">${h(money(current.expense,curr))}</strong></div>`+
      `<div class="report-kpi-tile"><span class="report-kpi-label">${tr("Sobra do mês","Saldo del mes","Monthly net")}</span><strong class="report-kpi-val ${current.net>=0?'text-emerald':'text-rose'} sensitive-data">${h(money(current.net,curr))}</strong></div>`+
    `</div>`+
    `<div class="report-compare-banner is-${compareTone}"><span>${compareText}</span><span class="report-savings-pill">${tr("Poupança","Ahorro","Savings")} ${savingsPct}%</span></div>`+
    `<div class="report-top-cats"><div class="report-subhead">${tr("Maiores gastos do mês","Mayores gastos del mes","Top expenses")}</div>${catsHtml}</div>`;
  renderUpcoming(this.app);
  const forecast=store.settings.incomeForecast;
  if(document.activeElement!==el('forecast-amount')&&document.activeElement!==el('forecast-date')){el('forecast-amount').value=forecast?.amount?String(forecast.amount):'';el('forecast-date').value=forecast?.date||'';}
  el('forecast-summary').textContent=forecast?.amount>0?'Previsto: '+money(forecast.amount,forecast.currency)+' em '+new Date(forecast.date+'T12:00:00').toLocaleDateString('pt-BR'):'';
  const date=ratesEngine.lastUpdated;const stale=!date||Date.now()-date.getTime()>24*3600000;
  el('rates-freshness').textContent=date?tr('Cotações de ','Cotizaciones del ','Rates from ')+date.toLocaleString(getLocale())+(stale?tr(' • antigas',' • antiguas',' • outdated'):''):tr('Cotações de referência, sem atualização online.','Cotizaciones de referencia, sin actualizar.','Reference rates, no online update.');
  el('rates-freshness').classList.toggle('is-stale',stale);
 }
}

function cardOutlook(card){
  const now=new Date(), start=monthKey(now), currency=card.default_currency;
  const invoices=store.getCardInvoices(card.id,now);
  const rows=Array.from({length:12},(_,i)=>{
    const period=monthKey(addMonthsClamped(periodDate(start),i));
    return {period,value:invoices.find(x=>x.period===period)?.amount||0};
  });
  const peak=Math.max(1,...rows.map(r=>r.value));
  const close=Number(card.closing_day)||18;
  let next=periodDate(start,close);
  if(now.getDate()>next.getDate())next=periodDate(monthKey(addMonthsClamped(periodDate(start),1)),close);
  return `<details class="kr-box"><summary>Próximos 12 meses</summary>
    <p>Próximo fechamento previsto em ${next.toLocaleDateString('pt-BR')}. Confira a data de corte no banco.</p>
    <div class="sensitive-data">${rows.map(r=>`<div class="kr-line"><span>${r.period.slice(5)}/${r.period.slice(2,4)}</span><progress max="${peak}" value="${r.value}"></progress><b>${h(money(r.value,currency))}</b></div>`).join('')}</div></details>`;
}
