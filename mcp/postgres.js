import pg from 'pg';
import {AsyncLocalStorage} from 'node:async_hooks';
import {createHash} from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';

export const usePG=process.env.KRONO_STORAGE==='postgres';
if(process.env.KRONO_STORAGE && !['postgres','json'].includes(process.env.KRONO_STORAGE))throw Error('KRONO_STORAGE inválido');
let pool;
const context=new AsyncLocalStorage();
const key=file=>createHash('sha256').update(path.resolve(file)).digest('hex');
function database(){
  if(!process.env.KRONO_DATABASE_URL)throw Error('Defina KRONO_DATABASE_URL');
  if(!pool){
    pool=new pg.Pool({connectionString:process.env.KRONO_DATABASE_URL,max:6,allowExitOnIdle:true,connectionTimeoutMillis:8000});
    pool.on('error',()=>console.error('KRONO: conexão PostgreSQL interrompida'));
  }
  return pool;
}
export async function closeDB(){if(pool)await pool.end();pool=null;}
export async function install(){
  await database().query(`CREATE TABLE IF NOT EXISTS krono_ledger (
    vault text PRIMARY KEY, revision text NOT NULL, payload json NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now())`);
}
export async function transaction(file,fn){
  const id=key(file);
  if(context.getStore()?.id===id)return fn();
  const client=await database().connect();
  try{
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout='5s'");
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[id]);
    const result=await context.run({id,client},fn);
    await client.query('COMMIT');
    return result;
  }catch(err){await client.query('ROLLBACK').catch(()=>{});throw err;}
  finally{client.release();}
}
export async function fetchLedger(file){
  const scope=context.getStore(),id=key(file);
  const db=scope?.id===id?scope.client:database();
  const {rows}=await db.query('SELECT payload,revision,updated_at FROM krono_ledger WHERE vault=$1',[id]);
  return rows[0];
}
export async function putLedger(file,state,revision){
  return transaction(file,async()=>{
    const client=context.getStore().client;
    await client.query(`INSERT INTO krono_ledger(vault,revision,payload) VALUES($1,$2,$3::json)
      ON CONFLICT(vault) DO UPDATE SET payload=excluded.payload,revision=excluded.revision,updated_at=now()`,
      [key(file),revision,JSON.stringify(state)]);
  });
}
export function ledgerFiles(primary,dir){
  const files=[primary];
  if(fs.existsSync(dir))for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isDirectory() && /^[0-9a-f]{32}$/.test(entry.name))
      files.push(path.join(dir,entry.name,'krono-data.json'));
  }
  return files.filter(f=>fs.existsSync(f));
}
