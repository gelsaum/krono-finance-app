import {forServer} from './syncPolicy.js';
import { validateBackup } from './backup.js';
import { applyDelta } from './syncMerge.js';

function stable(x) {
  if (Array.isArray(x)) return x.map(stable);
  if (!x || typeof x!=='object') return x;
  return Object.fromEntries(Object.keys(x).sort().map(k=>[k,stable(x[k])]));
}
const different=(a,b)=>JSON.stringify(stable(a))!==JSON.stringify(stable(b));
const byId=rows=>new Map(rows.map(x=>[x.id,x]));
const linked=['fixed_expense_id','payable_id','receivable_id','subscription_id','installment_group',
  'installment_count','card_payment_period','adjustment','external_id'];

export function compareCopies(local,remote) {
  if (!validateBackup(remote) || !validateBackup(local)) throw Error('Cópia inválida. Preserve o backup.');
  const here=byId(local.transactions), there=byId(remote.transactions);
  const accounts=byId(remote.accounts);
  const changed=[], additions=[];
  for (const tx of here.values()) {
    const other=there.get(tx.id);
    if (other) {
      const {created_by_name:a,registered_via:v1,record_rev:r1,sync_status:b,...l}=tx;
      const {created_by_name:c,registered_via:v2,record_rev:r2,sync_status:d,...r}=other;
      if (different(l,r)) changed.push([tx,other]);
      continue;
    }
    const ids=[tx.account_from_id,tx.account_to_id].filter(Boolean);
    const eligible=ids.length>0 && ids.every(id=>accounts.has(id) && !accounts.get(id).archived
        && accounts.get(id).type!=='CREDIT_CARD')
      && !linked.some(k=>tx[k])
      && (!tx.asset_id || remote.properties?.some(a=>a.id===tx.asset_id))
      && (!tx.category_id || remote.categories?.some(a=>a.id===tx.category_id))
      && (!tx.base_currency || tx.base_currency===remote.settings?.baseCurrency);
    additions.push({tx,eligible});
  }
  const filtered=s=>({...forServer(s),customCurrencies:(s.customCurrencies||[]).map(({priceUsd,...c})=>c)});
  const l=filtered(local),r=filtered(remote);
  const sections=Object.entries({accounts:'Contas e saldos',institutionGroups:'Instituições',goals:'Metas',
    properties:'Bens',people:'Pessoas',subscriptions:'Assinaturas',categories:'Categorias',
    payables:'A pagar',receivables:'A receber',fixedExpenses:'Fixas',settings:'Preferências',
    customCurrencies:'Moedas',notificationSettings:'Lembretes'})
    .filter(([k])=>different(l[k]??[],r[k]??[])).map(([,label])=>label);
  return {changed,additions,sections,remoteOnly:remote.transactions.filter(t=>!here.has(t.id))};
}

// No common ancestor after a restart. Only reapply explicitly selected, independent entries.
export function combineSelected(local,remote,selected) {
  const {additions}=compareCopies(local,remote);
  const result=structuredClone(remote);
  const accounts=byId(result.accounts), ids=new Set(accounts.keys());
  const rows=additions.filter(({tx,eligible})=>eligible && selected.has(tx.id));
  if (rows.length!==selected.size) throw Error('Seleção inválida. Confira os lançamentos.');
  for (const {tx} of rows) {
    applyDelta(accounts,ids,tx,1);
    result.transactions.push(structuredClone(tx));
  }
  result.transactions.sort((a,b)=>Date.parse(b.tx_date)-Date.parse(a.tx_date));
  if (!validateBackup(result)) throw Error('Confira os dados antes de combinar.');
  return result;
}
