// Records are patched against one exact revision. The order is the complete
// transaction ID list, so removals and reordering are unambiguous.
export function makePatch(state,baseline) {
  if(!baseline?.rows)return null;
  const {transactions,activity,...rest}=state;
  const rows=transactions.filter(({created_by_name,registered_via,record_rev,sync_status,...t})=>baseline.rows.get(t.id)!==JSON.stringify(t));
  if(rows.length>=transactions.length)return null;
  return {rest,rows,order:transactions.map(t=>t.id)};
}
export function expandPatch(previous,patch) {
  if(!previous || !Array.isArray(patch?.rows)||!Array.isArray(patch.order)||
    !patch.rest||typeof patch.rest!=='object'||Array.isArray(patch.rest))return null;
  const byId=new Map(previous.transactions.map(t=>[t.id,t]));
  for(const row of patch.rows){
    if(!row||typeof row.id!=='string')return null;
    byId.set(row.id,row);
  }
  if(new Set(patch.order).size!==patch.order.length||patch.order.some(id=>!byId.has(id)))return null;
  return {...patch.rest,transactions:patch.order.map(id=>byId.get(id))};
}
