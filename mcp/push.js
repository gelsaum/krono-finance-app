import fs from 'node:fs';
import path from 'node:path';
import webpush from 'web-push';
import {randomUUID} from 'node:crypto';

// Keep device credentials outside the synchronized ledger and exports.
function json(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file,'utf8')); }
  catch(e){if(e.code==='ENOENT')return fallback;throw e;}
}
function write(file,data){
  fs.mkdirSync(path.dirname(file),{recursive:true});
  const tmp=file+'.'+randomUUID();
  fs.writeFileSync(tmp,JSON.stringify(data),{mode:0o600});
  fs.renameSync(tmp,file);
}
export function pushKeys(dir){
  const file=path.join(dir,'.krono-vapid.json');
  const pair=json(file,null);
  if(pair)return pair;
  const keys=webpush.generateVAPIDKeys();
  write(file,keys);
  return keys;
}
export function validDevice(sub){
  try {
    const u=new URL(sub.endpoint);
    const host=u.hostname;
    return u.protocol==='https:'&&!u.port&&!u.username&&!u.password&&u.href===sub.endpoint&&
      ['fcm.googleapis.com','updates.push.services.mozilla.com','web.push.apple.com','wns2-bl2p.notify.windows.com'].some(domain=>host===domain||host.endsWith('.'+domain))&&
      /^[a-zA-Z0-9_-]{87}$/.test(sub.keys.p256dh)&&/^[a-zA-Z0-9_-]{22}$/.test(sub.keys.auth);
  }catch{return false;}
}
export function changeDevice(file,sub,remove,lang){
  if(!validDevice(sub))throw new Error('Invalid push device');
  const target=file+'.push.json';
  const devices=json(target,[]).filter(d=>d.sub.endpoint!==sub.endpoint);
  if(!remove){
    if(devices.length>=15)throw new Error('Too many devices');
    devices.push({sub:{endpoint:sub.endpoint,keys:{auth:sub.keys.auth,p256dh:sub.keys.p256dh}},lang,since:Date.now(),sent:[]});
  }
  write(target,devices);
}
export async function dispatch(file,dir,items,send=webpush.sendNotification){
  const target=file+'.push.json';
  if(!items.length||!fs.existsSync(target))return;
  for(const d of json(target,[])){
    const pending=items.filter(n=>Date.parse(n.created_at)>=d.since&&!d.sent.includes(n.id));
    if(!pending.length)continue;
    const body=d.lang==='en'?'Check your reminders.':d.lang==='es'?'Revisa tus recordatorios.':'Confira seus lembretes.';
    let expired=false;
    try {
      await send(d.sub,JSON.stringify({body}),{TTL:3600,timeout:10000,vapidDetails:{...pushKeys(dir),subject:process.env.KRONO_PUSH_CONTACT||'https://github.com/gelsaum/krono-finance-app'}});
    }catch(e){
      if(![404,410].includes(e.statusCode))continue;
      expired=true;
    }
    const devices=json(target,[]);
    const item=devices.find(v=>v.sub.endpoint===d.sub.endpoint&&v.since===d.since);
    if(!item)continue;
    item.sent=[...item.sent,...pending.map(n=>n.id)].slice(-100);
    write(target,expired?devices.filter(v=>v!==item):devices);
  }
}
export async function sweep(runtime,file,dir){
  const items=await runtime.write(({store})=>{
    store.evaluateNotifications(new Date());
    return store.getNotifications({unreadOnly:true,limit:100}).filter(n=>
      n.type!=='test'&&Date.now()-Date.parse(n.created_at)<3600000);
  },{skipUnchanged:true});
  await dispatch(file,dir,items);
}
