import fs from 'node:fs';
import path from 'node:path';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import {withFileLock,readLedger,computeRevision} from './storage.js';

const digest=s=>createHash('sha256').update(s).digest('hex');
const norm=s=>String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const clean=s=>typeof s==='string'?s.trim().replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,'').slice(0,48):'';
const read=(file,empty)=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):empty;
const registry=dir=>path.join(dir,'_integrations.json');
const spaces=dir=>read(path.join(dir,'_spaces.json'),[]);
const users=dir=>read(path.join(dir,'_google_users.json'),{});
function check(ok,message='Acesso negado ou expirado.',status=403){
  if(!ok)throw Object.assign(Error(message),{statusCode:status});
}
function membership(s,sub){
  if(!s||s.archived)return null;
  return s.owner===sub?'owner':s.members.find(m=>m.sub===sub)?.id||null;
}
function granted(s,c){
  const grant=membership(s,c.sub);
  return !!grant && c.grants.some(g=>g.space===s.id&&g.member===grant);
}
function key(s,u){return s.primary?u[s.owner]?.vaultKey:s.key;}
function load(dir){
  const db=read(registry(dir),{connections:[],aliases:[],pending:[]});
  db.pending=db.pending.filter(p=>p.until>Date.now());
  return db;
}
async function update(dir,fn){
  const file=registry(dir);
  return withFileLock(file,async()=>{
    const db=load(dir);
    const result=await fn(db);
    const tmp=file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(tmp,JSON.stringify(db),{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,file);
    return result;
  });
}
const collections=['accounts','people','categories','properties'];
function catalog(state){
  return Object.fromEntries(collections.map(k=>[k,(state?.[k]||[]).filter(r=>!r.archived&&r.status!=='archived'&&r.status!=='sold')
    .map(r=>({id:r.id,name:r.name,currency:r.default_currency}))]));
}
export async function manageConnections(input,sub,resolver){
  const dir=resolver.vaultsDir;
  return update(dir,async db=>{
    const u=users(dir);
    check(u[sub]?.sub===sub);
    const available=spaces(dir).filter(s=>membership(s,sub));
    const chosen=available.find(s=>s.id===input.space);
    const own=c=>c.sub===sub;
    const c=db.connections.find(c=>own(c)&&c.id===input.id);
    const action=input.action;
    let token,items;
    if(action==='create'){
      const name=clean(input.name);
      check(name&&['read','post','full'].includes(input.level)&&[7,30,90,365].includes(input.days),'Confira nome, acesso e validade.',400);
      check(Array.isArray(input.ids)&&input.ids.length&&chosen&&input.ids.includes(chosen.id),'Escolha um espaço padrão autorizado.',400);
      const grants=[...new Set(input.ids)].map(id=>{
        const s=available.find(r=>r.id===id);
        check(s);
        return {space:id,member:membership(s,sub)};
      });
      check(!db.connections.some(x=>own(x)&&norm(x.name)===norm(name)&&x.expires>Date.now()),'Este nome já está em uso.',409);
      token='ki.'+randomBytes(32).toString('base64url');
      db.connections.push({id:randomUUID(),name,sub,grants,level:input.level,primary:chosen.id,
        confirm:input.confirm!==false,expires:Date.now()+input.days*86400000,hash:digest(token)});
    }else if(action==='revoke'){
      check(c);
      db.connections=db.connections.filter(x=>x!==c);
      db.pending=db.pending.filter(p=>p.connection!==c.id);
    }else if(action==='approve'||action==='reject'){
      const p=db.pending.find(r=>r.id===input.request&&r.connection===c?.id);
      check(c&&p&&granted(available.find(s=>s.id===p.space),c)&&c.expires>Date.now());
      p.status=action==='approve'?'approved':'rejected';
    }else if(['catalog','alias','unalias'].includes(action)){
      check(chosen);
      const target=resolver.resolveFileForRequest({},{keyOverride:key(chosen,u)});
      check(target.ok);
      items=catalog((await readLedger(target.filePath)).state);
      const match=a=>a.sub===sub&&a.space===chosen.id;
      if(action==='alias'){
        const name=clean(input.name),kind=input.kind;
        check(name&&collections.includes(kind)&&items[kind].some(r=>r.id===input.target),'Confira o apelido e o cadastro.',400);
        check(!items[kind].some(r=>norm(r.name)===norm(name)||r.id===name)&&!db.aliases.some(a=>match(a)&&a.kind===kind&&norm(a.name)===norm(name)),'Apelido já utilizado.',409);
        db.aliases.push({id:randomUUID(),sub,space:chosen.id,kind,target:input.target,name,member:membership(chosen,sub)});
      }
      if(action==='unalias')db.aliases=db.aliases.filter(a=>!(match(a)&&a.id===input.alias));
    }else check(action==='list','Opção inválida.',400);
    const connections=db.connections.filter(own).map(({id,name,level,expires,last,confirm,primary,grants})=>
      ({id,name,level,expires,last,confirm,primary,ids:grants.filter(g=>membership(available.find(s=>s.id===g.space),sub)===g.member).map(g=>g.space)}));
    const pending=db.pending.filter(p=>connections.some(c=>c.id===p.connection&&c.ids.includes(p.space)&&c.expires>Date.now()))
      .map(({id,connection,space,until,status,description})=>({id,connection,space,until,status,description}));
    return {connections,pending,token,items,aliases:db.aliases.filter(a=>a.sub===sub&&a.space===chosen?.id&&a.member===membership(chosen,sub))};
  });
}

const addTools=['krono_add_transaction','krono_add_batch','krono_add_installments'];
const excluded=['krono_backup','manage_notification_settings','krono_refresh_rates'];
const risky=['krono_delete_transaction','krono_update_transaction','krono_undo_last','krono_manage_account','krono_manage_category','manage_institution_group','manage_subscription','krono_reconcile_balance','krono_import_statement'];
function resolveInput(ctx,input,aliases){
  const items=catalog(ctx.store);
  function resolve(kind,value){
    if(!value)return value;
    const rows=items[kind];
    if(rows.some(r=>r.id===value))return value;
    const ids=new Set(rows.filter(r=>norm(r.name)===norm(value)).map(r=>r.id));
    for(const a of aliases)if(a.kind===kind&&norm(a.name)===norm(value)&&rows.some(r=>r.id===a.target))ids.add(a.target);
    check(ids.size===1,'Nome ausente ou ambíguo. Consulte krono_catalog e use o ID.',400);
    return [...ids][0];
  }
  const result={...input};
  for(const [field,kind] of Object.entries({accountId:'accounts',categoryId:'categories',destination_id:'accounts',account_from_id:'accounts',account_to_id:'accounts',account_id:'accounts',category_id:'categories',asset_id:'properties',person_id:'people'}))
    if(input[field])result[field]=resolve(kind,input[field]);
  if(Array.isArray(input.agreements))result.agreements=input.agreements.map(r=>resolveInput(ctx,r,aliases));
  if(Array.isArray(input.shared_members))result.shared_members=input.shared_members.map(id=>resolve('people',id));
  if(Array.isArray(input.entries))result.entries=input.entries.map(r=>resolveInput(ctx,r,aliases));
  return result;
}

export async function connectionRuntime(token,resolver){
  const dir=resolver.vaultsDir;
  const hash=digest(token);
  function active(db){
    const c=db.connections.find(x=>x.hash===hash);
    check(c&&c.expires>Date.now(),'Integração revogada ou expirada.',401);
    return c;
  }
  const c=await update(dir,db=>{
    const x=active(db);
    check(users(dir)[x.sub]?.sub===x.sub);
    x.last=Date.now();
    return x;
  });
  const allowed=(name,write)=>!excluded.includes(name)&&(!write||c.level==='full'||(c.level==='post'&&addTools.includes(name)));
  function available(){return spaces(dir).filter(s=>granted(s,c));}
  function select(value){
    const all=available();
    const matches=value?all.filter(s=>s.id===value||norm(s.name)===norm(value)):all.filter(s=>s.id===c.primary);
    check(matches.length===1,'Espaço indisponível ou ambíguo. Consulte krono_list_spaces e use o ID.');
    return matches[0];
  }
  async function invoke(name,title,input,write,handler){
    active(load(dir));
    check(allowed(name,write));
    if(name==='krono_list_spaces')return available().map(s=>({id:s.id,name:s.name,default:s.id===c.primary,access:c.level}));
    const {space,operation_id,preview,...args}=input;
    const s=select(space);
    const u=users(dir);
    const vaultKey=key(s,u);
    check(vaultKey&&u[c.sub]);
    const runtime=await resolver.getRuntimeForRequest({},{keyOverride:vaultKey});
    function guard(){
      const db=load(dir);
      active(db);
      const current=select(s.id);
      check(key(current,users(dir))===vaultKey);
      return db.aliases.filter(a=>a.space===s.id&&a.sub===c.sub&&a.member===membership(current,c.sub));
    }
    let resolved;
    const run=async ctx=>{
      const aliases=guard();
      if(name==='krono_catalog')return {...catalog(ctx.store),aliases:aliases.map(({kind,name,target})=>({kind,name,target}))};
      const values=resolveInput(ctx,args,aliases);
      resolved=values;
      if(name==='krono_add_transaction'||name==='krono_add_batch'){
        for(const row of values.entries||[values]){
          check(!(row.tx_type==='INCOME'&&(row.account_from_id||row.amount_from))&&
            !(row.tx_type==='EXPENSE'&&(row.account_to_id||row.amount_to)),'Confira os campos de entrada e saída.',400);
        }
      }
      return handler({...ctx,connectionId:c.id},values);
    };
    let result;
    if(!write)result=await runtime.read(run);
    else{
      check(preview||operation_id,'Envie operation_id único e repita o mesmo ID ao tentar novamente.',400);
      const id=digest(c.id+'|'+operation_id);
      const fingerprint=computeRevision({name,args,space:s.id});
      const approval=c.confirm||risky.includes(name);
      const actor=u[c.sub].name||u[c.sub].email;
      const via='MCP · '+c.name;
      const opts={actor,via,guard,details:()=>JSON.stringify(resolved),receipt:{id,fingerprint,connection:c.id},preview:!!preview};
      if(!preview)opts.approve=async (revision,summary,repeated)=>update(dir,db=>{
        active(db);
        const old=db.pending.find(p=>p.connection===c.id&&p.operation===id);
        check(!old||old.fingerprint===fingerprint,'Use outro operation_id para um pedido diferente.',409);
        if(!old&&!approval&&!repeated)return true;
        if(old?.status==='rejected')throw Error('Pedido recusado no KRONO.');
        if(old?.status==='approved'&&old.revision===revision&&old.summary===digest(summary))return true;
        if(old?.status==='pending'&&old.revision===revision&&old.summary===digest(summary))return false;
        if(old)db.pending=db.pending.filter(p=>p!==old);
        check(db.pending.filter(p=>p.connection===c.id).length<20,'Revise as solicitações pendentes.');
        db.pending.push({id:randomUUID(),connection:c.id,space:s.id,operation:id,fingerprint,revision,
          description:(repeated?'Possível duplicidade · ':'')+title+'\n'+summary,summary:digest(summary),until:Date.now()+600000,status:'pending'});
        return false;
      });
      result=await runtime.write(run,opts);
      if(!preview&&!result?.awaiting_approval&&load(dir).pending.some(p=>p.connection===c.id&&p.operation===id))
        await update(dir,db=>{db.pending=db.pending.filter(p=>p.connection!==c.id||p.operation!==id);});
    }
    return {space:s.name,space_id:s.id,result};
  }
  return {allowed,invoke};
}
