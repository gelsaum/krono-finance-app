// Preserve personal settings across remote imports. Never strip financial preferences.
import {validateBackup} from './backup.js';
const deviceKeys=['language','privacyMode','savedSearches','authEnabled','pinHash','pinSalt'];
function shared(settings={}) {
  const result={includeCryptoHold:false,bankProfiles:[],...settings};
  for(const key of deviceKeys)delete result[key];
  return result;
}
export function forServer(state) {
  const copy={...state,settings:shared(state.settings)};
  delete copy.notifications;
  delete copy.mcpReceipts;
  return copy;
}
export function forDevice(state,store,sameVault) {
  const settings=shared(state.settings);
  settings.language=store.settings.language;
  settings.privacyMode=Boolean(store.settings.privacyMode);
  if(sameVault && Array.isArray(store.settings.savedSearches)) settings.savedSearches=store.settings.savedSearches;
  const copy={...state,settings};
  if(!sameVault)return copy;
  const key=n=>n.idempotency_key||n.id;
  const local=new Map((store.notifications||[]).map(n=>[key(n),n]));
  const notices=(state.notifications||[]).map(n=>{
    const own=local.get(key(n));
    local.delete(key(n));
    return own?{...n,read_at:own.read_at||null,dismissed_at:n.dismissed_at||own.dismissed_at||null}:n;
  });
  const ids=new Set(notices.map(n=>n.id));
  copy.notifications=[...notices,...[...local.values()].filter(n=>!ids.has(n.id))]
    .sort((a,b)=>b.created_at.localeCompare(a.created_at)).filter((n,i)=>i<100||n.agenda_key);
  return copy;
}
function stable(value) {
  if(Array.isArray(value))return value.map(stable);
  if(!value || typeof value!=='object')return value;
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,stable(value[k])]));
}
function comparable(state) {
  const s=forServer(state);
  for(const k of ['exportedAt','activity','version'])delete s[k];
  for(const k of ['trash','goals','properties','institutionGroups','subscriptions','people','receivables','payables','fixedExpenses'])s[k]??=[];
  s.transactions=s.transactions.map(({created_by_name,registered_via,record_rev,sync_status,...t})=>t);
  s.trash=s.trash.map(({tx:{created_by_name,registered_via,record_rev,sync_status,...tx},...entry})=>({...entry,tx}));
  s.customCurrencies=(s.customCurrencies||[]).map(({priceUsd,...c})=>c);
  return JSON.stringify(stable(s));
}
export function sameLedger(a,b) {
  return validateBackup(a)&&validateBackup(b)&&comparable(a)===comparable(b);
}
