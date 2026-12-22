import {escapeHtml as h,formatCurrency as money} from '../utils/formatters.js';
const key=s=>String(s||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
export function review(store,plan){
  const history=new Map(),seen=new Set();
  for(const t of store.transactions){
    if(t.adjustment||t.tx_type==='SWAP')continue;
    const k=JSON.stringify([t.tx_type,t.account_from_id||t.account_to_id,key(t.note)]);
    const arr=history.get(k)||[];
    if(arr.length<3)arr.push(t);
    history.set(k,arr);
  }
  for(const item of plan.toImport){
    const note=key(item.note), date=item.tx_date.slice(0,10);
    const id=JSON.stringify([item.tx_type,date,item.amount,item.currency,note]);
    const hints=[];
    const prior=history.get(JSON.stringify([item.tx_type,plan.account.id,note]))||[];
    const prev=prior[0];
    if(note.length>=4&&prior.length>=2&& !['despesa','receita','extrato'].includes(note)){
      if(prev.category_id&&prior.every(t=>t.category_id===prev.category_id)&&store.categories.some(c=>c.id===prev.category_id)){
        item.category_id=prev.category_id;hints.push('Categoria pelo histórico');
      }
      if(prev.asset_id&&prior.every(t=>t.asset_id===prev.asset_id)&&store.properties.some(a=>a.id===prev.asset_id&&a.status==='active')){
        item.asset_id=prev.asset_id;hints.push('Bem pelo histórico');
      }
    }
    if(seen.has(id))hints.push('Repetido no arquivo');
    const income=item.tx_type==='INCOME',side=income?'to':'from';
    const match=store.transactions.some(t=>t.tx_type==='SWAP'&&t['account_'+side+'_id']===plan.account.id&&t['asset_'+side]===item.currency&&Math.abs(t['amount_'+side]+(income?0:t.fee_amount||0)-item.amount)<1e-7&&Math.abs(Date.parse(t.tx_date)-Date.parse(item.tx_date))<=48*3600000);
    if(match)hints.push('Possível movimentação já registrada');
    if(/\b(iva|impuesto|iof)\b/.test(note))hints.push('Imposto');
    if(/exterior|internacional/.test(note))hints.push('Compra ou tarifa internacional');
    if(store.subscriptions.some(s=>key(s.name).length>=4&&note.includes(key(s.name)))) hints.push('Possível assinatura');
    item.checked=!match&&!seen.has(id);
    item.hints=hints;
    seen.add(id);
  }
}
export function reviewControls(store,item,i){
  const select=(field,label,options)=>`<select class="form-select" aria-label="${label}" data-review="${field}" data-idx="${i}"><option value="">${label}</option>${options.map(o=>`<option value="${h(o.id)}" ${o.id===item[field]?'selected':''}>${h(o.name)}</option>`).join('')}</select>`;
  return `<div class="kr-review">${item.hints?.length?`<small>${h(item.hints.join(' · '))}</small>`:''}
    ${select('category_id','Categoria sugerida',store.categories)}
    ${select('asset_id','Sem bem',store.properties.filter(a=>a.status==='active'))}</div>`;
}
export function previewTotals(plan){
  const sums=new Map();
  for(const x of plan.toImport.filter(x=>x.checked)){
    sums.set(x.currency,(sums.get(x.currency)||0)+(x.tx_type==='INCOME'?1:-1)*x.amount);
  }
  return [...sums].map(([c,v])=>`${c} · ${money(plan.account.balances?.[c]||0,c)} → ${money((plan.account.balances?.[c]||0)+v,c)}`).join(' | ');
}
