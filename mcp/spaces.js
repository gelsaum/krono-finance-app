import {manageConnections} from './integrations.js';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { withFileLock, writeStateFileAtomic, readLedger } from './storage.js';

const email = s => String(s || '').trim().toLowerCase();
function requireThat(ok, message='Sem acesso a este espaço.', status=403) {
  if (!ok) throw Object.assign(Error(message), {spaceStatus:status});
}
function role(space,sub) {
  if (!space || space.archived) return null;
  if (space.owner === sub) return 'owner';
  return space.members.some(m=>m.sub===sub) ? 'admin' : null;
}

async function parse(req) {
  requireThat(req.method==='POST' && req.headers['x-krono-spaces']==='1'
    && req.headers['content-type']?.startsWith('application/json')
    && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site']==='same-origin'));
  let raw='';
  req.setEncoding('utf8');
  for await (const part of req) {
    raw+=part;
    requireThat(raw.length<=4096,'Pedido muito longo.',413);
  }
  try { return JSON.parse(raw); } catch { return null; }
}

export function createSpaces({dir,resolver,readUsers,sendJson}) {
  const file=path.join(dir,'_spaces.json');
  const read=()=>fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
  function save(rows) {
    const temp=file+'.'+randomUUID()+'.tmp';
    fs.writeFileSync(temp,JSON.stringify(rows),{mode:0o600,flag:'wx'});
    fs.renameSync(temp,file);
  }
  const keyFor=(s,users)=>s.primary ? users[s.owner]?.vaultKey : s.key;
  function lookup(req,space,users) {
    const key=keyFor(space,users);
    requireThat(key);
    const target=resolver.resolveFileForRequest(req,{keyOverride:key});
    requireThat(target.ok);
    return target.filePath;
  }
  return async (req,res,session,next)=>{
    try {
      requireThat(resolver?.mode==='multi','Espaços exigem servidor multiusuário.',400);
      const users=readUsers();
      const user=users[session?.sub];
      requireThat(user && user.sub===session?.sub,'Entre com o Google em Configurações.',401);
      const sub=user.sub;
      const route=req.url.split('?')[0];
      if(route==='/api/auth/integrations'){
        const input=await parse(req);
        requireThat(input?.action,'Pedido inválido.',400);
        res.setHeader('Cache-Control','no-store');
        return sendJson(res,200,await manageConnections(input,sub,resolver));
      }
      if (route!=='/api/auth/spaces') {
        const id=req.headers['x-krono-space'];
        requireThat(['/api/krono/health','/api/krono/state','/api/krono/backups'].includes(route));
        const space=read().find(s=>s.id===id);
        const permission=role(space,sub);
        requireThat(permission && req.headers['x-krono-member']===sub);
        const key=keyFor(space,users);
        requireThat(key);
        req.headers['x-krono-vault']=key;
        req.kronoSpace={permission,actor:user.name||user.email,authorized:()=>Boolean(role(read().find(s=>s.id===id),sub))};
        return await next();
      }
      const input=await parse(req);
      requireThat(input?.action,'Pedido inválido.',400);
      const result=await withFileLock(file,async()=>{
        const rows=read();
        const own=rows.filter(s=>s.owner===sub);
        const make=(name,primary)=>({id:randomUUID(),owner:sub,name,primary,members:[],
          ...(primary?{}:{key:'krono_'+randomBytes(32).toString('hex')})});
        const invited=rows.some(s=>!s.archived && s.members.some(m=>m.email===email(user.email)));
        const home=own.find(s=>s.primary) || make(invited?'Pessoal':'Família',true);
        if(!own.includes(home)) {rows.push(home);save(rows);}
        const {id,action}=input;
        const space=rows.find(s=>s.id===id);
        const permission=role(space,sub);
        const name=String(input.name||'').trim();
        const member=space?.members.find(m=>m.id===input.member);
        const match=m=>!m.sub && m.email===email(user.email) && m.expires>Date.now();
        if(action==='create' || action==='rename'){
          requireThat(action==='create'||permission==='owner');
          requireThat(name && name.length<=40 && !rows.some(s=>s.owner===sub && s.id!==(action==='rename'?id:null)
            && !s.archived && s.name.toLowerCase()===name.toLowerCase()),'Escolha um nome diferente, de até 40 caracteres.',400);
          if(action==='rename') space.name=name;
          else {
            const fresh=make(name,false);
            await writeStateFileAtomic(lookup(req,fresh,users),{accounts:[],transactions:[],settings:{baseCurrency:'PYG'}});
            rows.push(fresh);
          }
        } else if(action==='invite-policy'){
          requireThat(permission==='owner');
          space.ownerInvitesOnly=!space.ownerInvitesOnly;
        } else if(action==='invite'){
          requireThat(permission && (permission==='owner'||!space.ownerInvitesOnly));
          const address=email(input.email);
          requireThat(address.length<=254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)
            && address!==email(users[space.owner]?.email)
            && !space.members.some(m=>m.email===address && (m.sub || m.expires>Date.now())),
            'E-mail inválido, já convidado ou já participante.',400);
          requireThat((await readLedger(lookup(req,space,users))).exists,'Sincronize o espaço antes de convidar.',409);
          space.members.push({id:randomUUID(),email:address,expires:Date.now()+7*86400000});
        } else if(action==='accept'||action==='decline'){
          requireThat(space && !space.archived && member && match(member) && !permission);
          requireThat(session.verifiedEmail===member.email,'Confirme seu e-mail com o Google.',401);
          if(action==='accept') member.sub=sub;
          else space.members=space.members.filter(m=>m!==member);
        } else if(action==='remove'){
          requireThat(permission && member && (permission==='owner'||member.sub===sub||(!member.sub&&!space.ownerInvitesOnly)));
          space.members=space.members.filter(m=>m!==member);
        } else if(action==='archive'){
          requireThat(permission==='owner' && !space.primary);
          space.archived=true;
          space.members=[];
        } else requireThat(action==='list','Operação inválida.',400);
        if(action!=='list') save(rows);
        const spaces=rows.filter(s=>role(s,sub)).map(s=>({
          id:s.id,name:s.name,home:s.id===home.id,ownerInvitesOnly:!!s.ownerInvitesOnly,ownerName:users[s.owner]?.name,owner:users[s.owner]?.email,role:role(s,sub),
          members:s.members.map(m=>({id:m.id,email:m.email,name:m.sub?users[m.sub]?.name:null,active:!!m.sub,self:m.sub===sub,expired:!m.sub&&m.expires<=Date.now()}))
        }));
        const invites=rows.filter(s=>!s.archived&&!role(s,sub)).flatMap(s=>s.members.filter(match).map(m=>({
          id:s.id,member:m.id,name:s.name,owner:users[s.owner]?.email,verify:session.verifiedEmail!==m.email
        })));
        return {spaces,invites,sub,email:user.email};
      });
      sendJson(res,200,result);
    } catch(error){
      if(!res.headersSent&&[400,401,403,409].includes(error.statusCode))return sendJson(res,error.statusCode,{error:error.message});
      if(!res.headersSent)sendJson(res,error.spaceStatus||500,{error:error.spaceStatus?error.message:'Falha ao acessar os espaços.'});
    }
  };
}
