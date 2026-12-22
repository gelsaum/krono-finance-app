import { splitAmount } from '../finance.js';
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
  const names = new Map(store.people.map(p=>[p.id,p.alias ? p.name+' · '+p.alias : p.name]));
  const free = terms.filter(r=>!r.total_amount).map(r=>names.get(r.person_id));
  const content=`<div class="agreement">
    ${terms.filter(r=>r.total_amount).map(r=>`<div><span>${h(names.get(r.person_id))}</span><b class="sensitive-data">${money(r.total_amount,r.currency)}</b></div>`).join('')}
    ${free.length ? `<small>Sem cobrança · ${h(free.join(', '))}</small>` : ''}
    <div class="text-emerald sensitive-data">Combinado por ciclo · ${summary(terms)}</div>
  </div>`;
  return terms.length>4 ? `<details class="cycle-box"><summary>${terms.length} participantes · ${h(summary(terms))}</summary>${content}</details>` : content;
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

// Both entry points keep a private draft until the containing form is saved.
export function splitEditor(root, sub, base) {
  const names = new Map(store.people.map(p=>[p.id,p.alias ? p.name+' · '+p.alias : p.name]));
  const selected = new Set(sub?.agreements?.map(r=>r.person_id) ?? sub?.shared_members ?? []);
  const drafts = new Map((sub?.agreements||[]).map(r=>[r.person_id,{
    currency:r.currency, raw:String(r.total_amount), free:r.total_amount===0, destination:r.destination_id||''
  }]));
  let custom=!!sub?.agreements, page=0, expanded='';
  const fold=s=>s.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
  const label=id=>names.get(id)||'Pessoa indisponível';
  const perPage=4;
  root.innerHTML=`<div class="split-modes">
    <button type="button" data-mode="equal">Dividir igualmente</button>
    <button type="button" data-mode="custom">Valores por pessoa</button>
    </div>
    <p class="split-help"></p>
    <div class="split-selected"></div>
    <button type="button" class="split-add" aria-expanded="false">+ Adicionar pessoa</button>
    <div class="split-picker" hidden>
      <input type="search" autocomplete="off" class="form-input" aria-label="Buscar pessoa por nome ou apelido" placeholder="Nome ou apelido">
      <div class="split-results"></div>
    </div>
    <output class="sensitive-data" aria-live="polite"></output>`;
  const find=selector=>root.querySelector(selector);
  const search=find('[type=search]');
  const picker=find('.split-picker');
  const add=find('.split-add');
  function results(){
    const matches=store.people.filter(p=>!p.archived && !selected.has(p.id) && fold(label(p.id)).includes(fold(search.value)))
      .sort((a,b)=>label(a.id).localeCompare(label(b.id),'pt-BR'));
    const pages=Math.ceil(matches.length/perPage);
    page=Math.max(0,Math.min(page,pages-1));
    find('.split-results').innerHTML=matches.slice(page*perPage,(page+1)*perPage)
      .map(p=>`<button type="button" data-add-person="${h(p.id)}"><span>${h(label(p.id))}</span> ＋</button>`).join('')+
      (pages>1?`<div class="split-pages"><button type="button" data-step="-1" ${page===0?'disabled':''}>Anterior</button>
      <small>${page+1} / ${pages}</small><button type="button" data-step="1" ${page===pages-1?'disabled':''}>Próxima</button></div>`:'')+
      (!matches.length?`<p>${!store.people.some(p=>!p.archived)?'Cadastre pessoas em A receber → Central de Pessoas.':search.value?'Nenhuma outra pessoa encontrada.':'Todas as pessoas já foram adicionadas.'}</p>`:'');
  }
  function showPicker(open){
    picker.hidden=!open;
    add.setAttribute('aria-expanded',String(open));
    add.textContent=open?'Fechar busca':'+ Adicionar pessoa';
    if(open){search.value='';page=0;results();search.focus();}
  }
  function amounts(){
    const {amount,currency}=base();
    try {return splitAmount(amount,selected.size+1,currency);} catch {return [];}
  }
  function seed() {
    const shares=amounts();
    [...selected].forEach((id,i)=>{
      if(!drafts.has(id)) drafts.set(id,{raw:String(shares[i+1]??''),currency:base().currency,free:false,destination:''});
    });
  }
  function read(){
    if(!custom||!selected.size) return {shared_members:[...selected],agreements:null};
    const agreements=[...selected].map(person_id=>{
      const r=drafts.get(person_id);
      const value=r.free?0:num(r.raw,r.currency);
      if(!r.free && (!(value>0)||roundForAsset(value,r.currency)!==value)) throw Error('Informe o valor de '+label(person_id)+' ou marque Sem cobrança.');
      return {person_id,currency:r.currency,total_amount:value,destination_id:r.free?'':r.destination};
    });
    return {shared_members:[],agreements};
  }
  function preview(){
    const {currency,amount}=base();
    const out=find('output');
    const title=root.closest('details')?.querySelector('summary');
    if(title) title.textContent=selected.size?'Rateio · '+selected.size+(selected.size===1?' pessoa':' pessoas'):'Dividir com outras pessoas';
    if(!selected.size){out.textContent='';return;}
    if(!custom){
      const [own,...shares]=amounts();
      out.textContent=own==null?'Confira o valor da assinatura.':'Sua parte '+money(own,currency)+' · A receber '+money(amount-own,currency);
      root.querySelectorAll('[data-share]').forEach((node,i)=>node.textContent=shares[i]==null?'—':money(shares[i],currency));
      return;
    }
    try {
      const rows=read().agreements;
      out.textContent=rows.some(r=>r.total_amount)?'A receber · '+summary(rows):'Todos sem cobrança';
    } catch(err){out.textContent=err.message;}
  }
  function fields(r){
    const currencies=['PYG','BRL','USD'];
    const accounts=store.accounts.filter(a=>!a.archived&&a.type!=='CREDIT_CARD'&&a.default_currency===r.currency);
    return `<div class="split-fields">
      <label><input type="checkbox" data-field="free" ${r.free?'checked':''}> Sem cobrança</label>
      ${r.free?'':`<div class="split-value">
        <label>Moeda<select class="form-select" data-field="currency">${currencies.map(c=>`<option ${c===r.currency?'selected':''}>${c}</option>`).join('')}</select></label>
        <label>Valor<input class="form-input" data-field="raw" inputmode="decimal" autocomplete="off" placeholder="Valor" value="${h(r.raw)}"></label>
      </div><label>Receber em<select class="form-select" data-field="destination">
      <option value="">Escolher ao receber</option>${accounts.map(a=>`<option value="${h(a.id)}" ${r.destination===a.id?'selected':''}>${h(a.name)}</option>`).join('')}</select></label>`}
    </div>`;
  }
  function render(){
    root.querySelectorAll('[data-mode]').forEach(b=>b.setAttribute('aria-pressed',String(custom===(b.dataset.mode==='custom'))));
    find('.split-help').textContent=custom?'Toque em um participante para ajustar valor, moeda e conta. Quem não paga pode ficar no grupo.':'Você entra na divisão automaticamente. O valor acompanha a cobrança de cada ciclo.';
    find('.split-selected').innerHTML=[...selected].map(id=>{
      const r=drafts.get(id);
      const value=custom?num(r.raw,r.currency):0;
      const text=custom?(r.free?'Sem cobrança':value>0?money(value,r.currency):'Definir valor'):'';
      const tag=custom?'button':'div';
      return `<div class="split-person" data-person-id="${h(id)}">
        <div class="split-line">
          <${tag} class="split-name" ${custom?`type="button" data-edit-person aria-expanded="${expanded===id}"`:''}>
            <span>${h(label(id))}</span><strong class="sensitive-data" ${custom?'':'data-share'}>${h(text)}</strong>${custom?(expanded===id?'▴':'▾'):''}
          </${tag}>
          <button type="button" data-remove-person aria-label="Remover ${h(label(id))}">×</button>
        </div>${custom&&expanded===id?fields(r):''}</div>`;
    }).join('');
    preview();
  }
  root.onclick=e=>{
    const btn=e.target.closest('button');
    if(!btn)return;
    const id=btn.closest('[data-person-id]')?.dataset.personId;
    if(btn===add)return showPicker(picker.hidden);
    if(btn.dataset.step){page+=Number(btn.dataset.step);return results();}
    if(btn.dataset.addPerson){
      const key=btn.dataset.addPerson;
      selected.add(key);
      if(custom&&!drafts.has(key)) drafts.set(key,{currency:base().currency,raw:'',destination:'',free:false});
      expanded=custom?key:'';
      showPicker(false);
    }else if(btn.hasAttribute('data-remove-person')){
      selected.delete(id);
      drafts.delete(id);
      if(expanded===id) expanded='';
    }else if(btn.dataset.mode){
      custom=btn.dataset.mode==='custom';
      if(custom) seed();
      expanded=custom?[...selected][0]||'':'';
    }else if(btn.hasAttribute('data-edit-person')) expanded=expanded===id?'':id;
    else return;
    render();
    if(!picker.hidden) results();
    if(expanded && (btn.dataset.addPerson || btn.hasAttribute('data-edit-person')))
      find('.split-fields')?.scrollIntoView({block:'nearest'});
  };
  search.oninput=()=>{page=0;results();};
  search.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();find('[data-add-person]')?.click();}};
  root.oninput=e=>{
    const field=e.target.dataset.field;
    if(!field)return;
    const row=e.target.closest('[data-person-id]');
    const r=drafts.get(row.dataset.personId);
    r[field]=field==='free'?e.target.checked:e.target.value;
    if(field==='currency'){r.destination='';r.raw='';}
    if(field==='free'||field==='currency'){render();return;}
    if(field==='raw'){
      const amount=num(r.raw,r.currency);
      row.querySelector('strong').textContent=amount>0?money(amount,r.currency):'Definir valor';
    }
    preview();
  };
  render();
  return {read,preview};
}

export function editTerms(sub) {
  let editor;
  const d=dialog('Rateio · '+sub.name,
    '<div class="split-editor"></div><p>As mudanças valem para as próximas cobranças.</p>',
    ()=>store.updateSubscription(sub.id,editor.read()),'Salvar rateio');
  d.classList.add('split-modal');
  editor=splitEditor(d.querySelector('.split-editor'),sub,()=>sub);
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
