// Shared by the app, sync server and MCP. Never aggregate different currencies.
export function periodOf(tx) {
  const d=new Date(tx.tx_date);
  return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
}
export function movements(transactions, month, assetId) {
  return transactions.filter(t=>!t.adjustment && ['EXPENSE','INCOME'].includes(t.tx_type)
    && (!month || periodOf(t)===month) && (!assetId || t.asset_id===assetId))
    .sort((a,b)=>Date.parse(b.tx_date)-Date.parse(a.tx_date));
}
export function totals(rows,group=()=>null) {
  const groups=new Map();
  for(const t of rows) {
    const income=t.tx_type==='INCOME';
    const currency=income?t.asset_to:t.asset_from;
    const label=group(t);
    const key=JSON.stringify([label,currency]);
    const bucket=groups.get(key)||{label,currency,income:0,expense:0};
    if(income) bucket.income+=t.amount_to;
    else bucket.expense+=t.amount_from;
    groups.set(key,bucket);
  }
  return [...groups.values()];
}
function snapshot(t) {
  if(!t) return null;
  const income=t.tx_type==='INCOME';
  return {type:t.tx_type,note:String(t.note||'').slice(0,140),amount:income?t.amount_to:t.amount_from,
    currency:income?t.asset_to:t.asset_from,account:t.account_from_id||null,to:t.account_to_id||null,
    received:t.amount_to??null,target:t.asset_to||null,fee:t.fee_amount||0,date:t.tx_date,
    category:t.category_id||null,asset:t.asset_id||null,person:t.responsible||null};
}
// Derive history from persisted versions under the same lock as the ledger write.
export function recordChanges(previous,next,actor,makeId = () => globalThis.crypto.randomUUID(),via='') {
  const old=new Map((previous?.transactions||[]).map(t=>[t.id,t]));
  const deleted=new Map((previous?.trash||[]).map(item=>[item.tx.id,item.tx]));
  const events=[];
  const at=new Date().toISOString();
  function log(id,before,after) {
    if(events.length>=300) return;
    events.push({id:makeId(),at,actor,via,transaction:id,before,after});
  }
  for(const t of next.transactions) {
    const existing=old.get(t.id);
    const original=existing||deleted.get(t.id);
    if(original){
      for(const key of ['created_by_name','registered_via']){
        if(original[key])t[key]=original[key];
        else delete t[key];
      }
    }else if(previous){
      t.created_by_name=actor;
      t.registered_via=via;
    }
    const comparable=({record_rev,sync_status,created_by_name,registered_via,...fields})=>JSON.stringify(Object.entries(fields).sort(([a],[b])=>a.localeCompare(b)));
    const rev=Number.isSafeInteger(existing?.record_rev)?existing.record_rev:0;
    t.record_rev=existing && comparable(existing)===comparable(t)?Math.max(1,rev):rev+1;
    const before=snapshot(existing), after=snapshot(t);
    if(previous && JSON.stringify(before)!==JSON.stringify(after)) log(t.id,before,after);
    old.delete(t.id);
  }
  for(const entry of next.trash||[]){
    const original=old.get(entry.tx.id)||deleted.get(entry.tx.id);
    if(original)for(const k of ['created_by_name','registered_via']){
      if(original[k])entry.tx[k]=original[k];
      else delete entry.tx[k];
    }
  }
  for(const t of old.values()) log(t.id,snapshot(t),null);
  next.activity=[...events,...(previous?.activity||[])].slice(0,300);
  return next.activity;
}
