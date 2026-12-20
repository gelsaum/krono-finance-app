import { store } from '../store.js';
import { roundForAsset } from '../finance.js';
import { formatCurrency as money, escapeHtml as h, parseFlexibleNumber as num } from '../utils/formatters.js';

function totals(rows) {
  const map = new Map();
  for (const [currency,value] of rows) map.set(currency,roundForAsset((map.get(currency)||0)+value,currency));
  return [...map].filter(([,v])=>v).map(([c,v])=>money(v,c)).join(' + ') || '0';
}

function summary(terms) {
  return totals(terms.map(r=>[r.currency,r.total_amount]));
}

export function plan(sub) {
  if (!sub.agreements) return '';
  const terms = sub.agreements;
  const names = new Map(store.people.map(p=>[p.id,p.name]));
  const free = terms.filter(r=>!r.total_amount).map(r=>names.get(r.person_id));
  return `<div class="agreement">
    ${terms.filter(r=>r.total_amount).map(r=>`<div><span>${h(names.get(r.person_id))}</span><b class="sensitive-data">${money(r.total_amount,r.currency)}</b></div>`).join('')}
    ${free.length ? `<small>Sem cobrança · ${h(free.join(', '))}</small>` : ''}
    <div class="text-emerald sensitive-data">Combinado por ciclo · ${summary(terms)}</div>
  </div>`;
}

export function history(sub) {
  return [...(sub.occurrences || [])].reverse().filter(o=>o.principal).map((o,i)=>{
    const debts=store.receivables.filter(r=>r.charge_transaction_id===o.transaction_id);
    const pending=debts.filter(r=>r.status!=='cancelled' && r.remaining_amount>0);
    const receipts=debts.flatMap(r=>r.payments).map(p=>store.transactions.find(t=>t.id===p.transaction_id)).filter(Boolean);
    const tx=store.transactions.find(t=>t.id===o.transaction_id);
    const credits=receipts.map(t=>[t.asset_to,t.amount_to]);
    const localCredits=credits.filter(([currency])=>currency===tx?.asset_from);
    const separate=credits.filter(([currency])=>currency!==tx?.asset_from);
    const cost=tx ? roundForAsset(tx.amount_from-localCredits.reduce((sum,[,v])=>sum+v,0),tx.asset_from) : null;
    return `<details class="cycle-box sensitive-data" ${i===0?'open':''}>
      <summary>${h(o.cycle)} · Débito ${h(money(o.amount,o.currency))}</summary>
      <small>Assinatura ${money(o.principal,o.currency)} · IVA ${money(o.iva,o.currency)} · Exterior ${money(o.foreignFee,o.currency)}</small>
      <p>Recebido · ${h(totals(credits))}</p>
      <p>Falta receber · ${h(totals(pending.map(r=>[r.currency,r.remaining_amount])))}</p>
      ${tx ? `<b>${cost<0?'Crédito líquido':'Saída líquida'} · ${h(money(Math.abs(cost),tx.asset_from))}</b>` : ''}
      ${separate.length ? `<br><b class="text-emerald">Entrada em outra moeda · ${h(totals(separate))}</b>` : ''}
    </details>`;
  }).join('');
}

function dialog(title,content,onSave,action) {
  const d=document.createElement('dialog');
  d.className='agreement-modal';
  d.innerHTML=`<form class="enhance-form">
    <div class="sheet-header"><h3>${h(title)}</h3><button type="button" aria-label="Fechar" class="sheet-close-btn">×</button></div>
    ${content}
    <span role="alert"></span>
    <button class="btn-primary" type="submit">${action}</button></form>`;
  document.body.append(d);
  d.querySelector('button').onclick=()=>d.close();
  d.onclose=()=>d.remove();
  d.querySelector('form').onsubmit=e=>{
    e.preventDefault();
    try { onSave(d); d.close(); }
    catch(err){d.querySelector('[role=alert]').textContent=err.message;}
  };
  d.showModal();
  return d;
}

export function editTerms(sub) {
  const contacts=store.people.filter(p=>!p.archived);
  const d=dialog('Acordos por pessoa',`<p>Escolha quem participa. Use zero para quem não paga. As mudanças valem a partir da próxima cobrança.</p>
    ${contacts.map(p=>{
      const row=sub.agreements?.find(r=>r.person_id===p.id);
      return `<div class="term">
        <label><input type="checkbox" value="${h(p.id)}" ${row?'checked':''}> ${h(p.name)} ${h(p.alias||'')}</label>
        <select class="form-select" aria-label="Moeda de ${h(p.name)}">${['PYG','BRL','USD'].map(c=>`<option ${(row?.currency||sub.currency)===c?'selected':''}>${c}</option>`).join('')}</select>
        <input class="form-input" aria-label="Valor de ${h(p.name)}" inputmode="decimal" required value="${row?.total_amount||0}">
        <select class="form-select destination" data-default="${h(row?.destination_id||'')}" aria-label="Conta para receber de ${h(p.name)}"></select>
      </div>`;
    }).join('')||'Cadastre as pessoas em Contas → A receber.'}
    <output></output>`,()=>store.updateSubscription(sub.id,{shared_members:[],agreements:read().length ? read() : null}),'Salvar acordos');
  function read(){
    return [...d.querySelectorAll('.term')].filter(row=>row.querySelector('input').checked).map(row=>{
      const currency=row.querySelector('select').value;
      const destination_id = row.querySelector('.destination').value;
      return {destination_id,person_id:row.querySelector('input').value,currency,total_amount:num(row.querySelector('.form-input').value,currency)};
    });
  }
  d.oninput=()=>{
    for (const row of d.querySelectorAll('.term')) {
      const enabled = row.querySelector('input').checked;
      const currency = row.querySelector('select').value;
      const destination = row.querySelector('.destination');
      const amount = row.querySelector('.form-input');
      row.querySelector('select').disabled = amount.disabled = !enabled;
      destination.hidden = !enabled || !(num(amount.value,currency)>0);
      if (destination.dataset.currency !== currency) {
        const options = store.accounts.filter(a => !a.archived && a.default_currency === currency && a.type !== 'CREDIT_CARD');
        destination.replaceChildren(new Option('Escolher ao receber',''), ...options.map(a=>new Option(a.name,a.id)));
        destination.value = options.find(a=>a.id === destination.dataset.default)?.id || '';
        destination.dataset.currency = currency;
      }
    }
    d.querySelector('output').textContent='A receber · '+summary(read());
  };
  d.oninput();
}

export function charge(sub,expectedDueDate,app) {
  const c=sub.currency;
  const fields=[['amount','Assinatura sem taxas'],['iva','IVA'],['foreignFee','Taxa de compra no exterior']];
  const d=dialog(sub.name,`
    <p>Vencimento ${h(expectedDueDate)} · ${h(c)}<br>Copie os valores do extrato. Se as taxas já estiverem no total, deixe os dois campos extras em zero.</p>
    ${fields.map(([key,label],i)=>`<label class="form-group"><span class="form-label">${label}</span><input class="form-input" name="${key}" inputmode="decimal" ${i?'placeholder="0"':`required value="${sub.amount}"`}></label>`).join('')}
    <output class="text-emerald sensitive-data" aria-live="polite"></output>
    ${plan(sub)}`,()=>{
      const values=read();
      store.confirmSubscriptionCharge(sub.id,{expectedDueDate,...values});
      app.showToast('Cobrança registrada. Confira A receber.','success');
    },'Confirmar este ciclo');
  function read(){
    return Object.fromEntries(fields.map(([key])=>[key,num(d.querySelector(`[name="${key}"]`).value,c)]));
  }
  d.oninput=()=>{
    const values=Object.values(read());
    const ok=values[0]>0 && values.every(v=>Number.isFinite(v)&&v>=0&&v===roundForAsset(v,c));
    d.querySelector('output').textContent=ok?'Débito total · '+money(values.reduce((a,b)=>a+b,0),c):'Confira os valores';
    d.querySelector('[type=submit]').disabled=!ok;
  };
  d.oninput();
}
