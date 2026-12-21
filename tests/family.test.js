import { createSyncMiddleware } from '../mcp/syncServer.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { createGoogleAuthMiddleware } from '../mcp/googleAuth.js';
import { createVaultResolver } from '../mcp/vaultManager.js';
import { writeStateFileAtomic, readStateFile } from '../mcp/storage.js';

test('Google family invitations isolate accounts, roles, receipts and revocation', async t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'krono-test-'));
  const resolver=createVaultResolver({mode:'multi',vaultsDir:dir});
  const previous=[process.env.GOOGLE_CLIENT_ID,process.env.GOOGLE_CLIENT_SECRET];
  process.env.GOOGLE_CLIENT_ID='test';
  process.env.GOOGLE_CLIENT_SECRET='test';
  const middleware=createGoogleAuthMiddleware({vaultsDir:dir,resolver,fetchImpl:async (url,options)=>{
    if (url.includes('/token')) return Response.json({access_token:new URLSearchParams(options.body).get('code')});
    const sub=options.headers.Authorization.split(' ')[1];
    return Response.json({sub,email:sub+'@example.org',email_verified:sub!=='unverified',name:sub});
  }});
  const sync=createSyncMiddleware({vaultResolver:resolver});
  const server=http.createServer((req,res)=>middleware(req,res,()=>sync(req,res)));
  t.after(()=>{
    server.close();
    fs.rmSync(dir,{recursive:true,force:true});
    ['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET'].forEach((key,i)=>{
      if(previous[i]==null) delete process.env[key]; else process.env[key]=previous[i];
    });
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+server.address().port+'/api/auth/';
  async function login(code){
    const start=await fetch(base+'google',{redirect:'manual'});
    const state=new URL(start.headers.get('location')).searchParams.get('state');
    const end=await fetch(base+'google/callback?code='+code+'&state='+state,{
      redirect:'manual',headers:{cookie:start.headers.get('set-cookie').split(';')[0]}
    });
    return end.headers.getSetCookie().find(s=>s.startsWith('krono_session=')).split(';')[0];
  }
  async function call(cookie,action,params={},status=200){
    const r=await fetch(base+'family',{method:'POST',headers:{cookie,'X-Krono-Family':'1','Content-Type':'application/json'},body:JSON.stringify({action,...params})});
    const data=await r.json();
    assert.equal(r.status,status,data.error);
    return data;
  }
  const owner=await login('owner'), member=await login('member'), other=await login('other');
  const {vaultKey}=await (await fetch(base+'me',{headers:{cookie:owner}})).json();
  const file=resolver.resolveFileForRequest({},{keyOverride:vaultKey}).filePath;
  await writeStateFileAtomic(file,{accounts:['shared','secret'].map(id=>({id,name:id,type:'CASH',default_currency:'BRL',balances:{BRL:100}})),
    transactions:[],settings:{baseCurrency:'PYG'}});
  const invite={email:'member@example.org',accounts:['shared'],role:'viewer'};
  await call('','list',{},401);
  const {spaces:[{id}]}=await call(owner,'invite',invite);
  await call(other,'accept',{id},403);
  await call(member,'view',{id},403);
  await call(member,'accept',{id});
  const view=await call(member,'view',{id});
  assert.deepEqual(view.accounts.map(a=>a.id),['shared']);
  assert.ok(!JSON.stringify(view).includes(vaultKey));
  const entry={id,account:'shared',type:'EXPENSE',currency:'BRL',note:'Mercado',amount:30,requestId:randomUUID()};
  await call(member,'add',entry,403);
  await call(member,'change',{...invite,id,role:'editor'},403);
  await call(owner,'change',{...invite,id,role:'editor'});
  await call(member,'add',{...entry,account:'secret'},403);
  await call(member,'add',entry);
  const result=await call(member,'add',entry);
  assert.equal(result.transactions.length,1);
  assert.equal(result.transactions[0].author,'member');
  assert.equal(result.accounts[0].balances.BRL,70);
  assert.equal(readStateFile(file).state.accounts[1].balances.BRL,100);
  assert.equal((await call(member,'list')).accounts.length,0);
  await call(owner,'remove',{id});
  await call(member,'view',{id},403);
  await call(member,'add',entry,403);
  const unverified=await login('unverified');
  const pending=await call(owner,'invite',{...invite,email:'unverified@example.org'});
  await call(unverified,'accept',{id:pending.spaces[0].id},401);

  await t.test('Full spaces preserve the original vault, isolate new spaces and enforce revocation',async()=>{
    async function spaces(cookie,action,params={},status=200) {
      const r=await fetch(base+'spaces',{method:'POST',headers:{cookie,'X-Krono-Spaces':'1','Content-Type':'application/json'},
        body:JSON.stringify({action,...params})});
      const data=await r.json();
      assert.equal(r.status,status,data.error);
      assert.ok(!JSON.stringify(data).includes(vaultKey));
      return data;
    }
    const home=(await spaces(owner,'list')).spaces[0];
    const access={id:home.id};
    const state=(cookie,sub,space=home.id,body)=>fetch(new URL('/api/krono/state',base),{
      method:body?'PUT':'GET',headers:{cookie,'X-Krono-Space':space,'X-Krono-Member':sub,'Content-Type':'application/json'},
      body:body && JSON.stringify(body)
    });
    assert.equal((await state(member,'member')).status,403);
    const created=await spaces(owner,'create',{name:'CodeArt'});
    const extra=created.spaces.find(s=>!s.home);
    assert.deepEqual((await (await state(owner,'owner',extra.id)).json()).state.accounts,[]);
    await spaces(owner,'archive',access,403);
    await spaces(owner,'invite',{...access,email:'member@example.org'});
    const invitation=(await spaces(member,'list')).invites[0];
    const target={...access,member:invitation.member};
    await spaces(other,'accept',target,403);
    assert.equal((await state(member,'member')).status,403);
    await spaces(member,'accept',target);
    assert.equal((await state(member,'owner')).status,403);
    assert.equal((await state(member,'member',extra.id)).status,403);
    await spaces(member,'archive',access,403);
    const {state:shared,revision}=await (await state(member,'member')).json();
    assert.deepEqual(shared,readStateFile(file).state);
    assert.equal(shared.accounts.length,2);
    const write=(name)=>state(member,'member',home.id,{state:{...shared,accounts:shared.accounts.map(a=>({...a,name}))},baseRevision:revision,force:true});
    const results=await Promise.all([write('A'),write('B')]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    assert.equal(readStateFile(file).state.transactions.length,1);
    await spaces(owner,'remove',target);
    assert.equal((await state(member,'member')).status,403);
    assert.equal((await write('C')).status,403);
    await spaces(owner,'archive',{id:extra.id});
    assert.equal((await state(owner,'owner',extra.id)).status,403);
  });
});
