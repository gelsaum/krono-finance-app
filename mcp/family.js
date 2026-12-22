import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { createKronoRuntime, readLedger, withFileLock } from './storage.js';
import { roundForAsset } from '../js/finance.js';

const normalize = email => String(email || '').trim().toLowerCase();
function check(ok, message = 'Acesso indisponível.', status = 403) {
  if (!ok) throw Object.assign(new Error(message), { familyStatus: status });
}

function load(file) {
  if (!fs.existsSync(file)) return [];
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('Invalid family data');
  return rows;
}
function save(file, rows) {
  const temp = file + '.' + randomUUID() + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(rows), { mode: 0o600, flag: 'wx' });
  fs.renameSync(temp, file);
}

async function readInput(req) {
  check(req.method === 'POST' && req.headers['x-krono-family'] === '1'
    && req.headers['content-type']?.startsWith('application/json')
    && (!req.headers['sec-fetch-site'] || req.headers['sec-fetch-site'] === 'same-origin'));
  let data = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    data += chunk;
    check(data.length <= 32768, 'Pedido muito grande.', 413);
  }
  try { return JSON.parse(data); } catch { check(false, 'Pedido inválido.', 400); }
}

function snapshot(state, ids) {
  const accounts = state.accounts.filter(a => !a.archived && ids.includes(a.id));
  const allowed = new Set(accounts.map(a => a.id));
  const transactions = state.transactions.filter(tx => {
    const sides = [tx.account_from_id, tx.account_to_id].filter(Boolean);
    return sides.length && sides.every(id => allowed.has(id));
  });
  return {
    accounts: accounts.map(({ id, name, default_currency, balances, type }) =>
      ({ id, name, currency: default_currency, balances, type })),
    transactions: transactions.map(tx => ({
      date: tx.tx_date, note: tx.note, author: tx.created_by_name,
      from: tx.account_from_id, to: tx.account_to_id,
      debit: tx.amount_from, credit: tx.amount_to, fee: tx.fee_amount,
      sourceCurrency: tx.asset_from, targetCurrency: tx.asset_to
    }))
  };
}

export function familyHandler({ dir, resolver, readUsers, sendJson }) {
  const file = path.join(dir, '_family.json');
  return async (req, res, session) => {
    try {
      check(resolver?.mode === 'multi', 'O servidor precisa estar em modo multiusuário.', 400);
      check(session?.sub, 'Entre com o Google nas configurações.', 401);
      const input = await readInput(req);
      check(typeof input?.action === 'string', 'Pedido inválido.', 400);
      const result = await withFileLock(file, async () => {
        const users = readUsers();
        const me = users[session.sub];
        check(me && me.sub === session.sub);
        const rows = load(file);
        const target = user => {
          const resolved = resolver.resolveFileForRequest(req, {keyOverride:user?.vaultKey});
          check(resolved.ok);
          return resolved.filePath;
        };
        const mine = async () => (await readLedger(target(me))).state || {accounts:[], transactions:[]};
        const role = input.role;
        const id = input.id;
        const row = rows.find(r => r.id === id);
        const owner = row && row.owner === me.sub;
        const guest = r => r.member ? r.member === me.sub :
          r.email === normalize(me.email) && r.expires > Date.now();
        const actions = ['invite','change'];
        if (actions.includes(input.action)) {
          check(input.action === 'invite' || owner);
          const email = owner ? row.email : normalize(input.email);
          check(email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
            && email !== normalize(me.email), 'Informe o e-mail Google de outra pessoa.', 400);
          check(['editor','viewer'].includes(role), 'Permissão inválida.', 400);
          const accounts = (await mine()).accounts;
          check(Array.isArray(input.accounts) && input.accounts.length && input.accounts.every(id =>
            accounts.some(a=>a.id===id && !a.archived)), 'Escolha contas ativas e sincronizadas.', 400);
          if (input.action === 'invite') {
            check(!rows.some(r=>r.owner===me.sub && r.email===email), 'Já existe um convite. Edite ou revogue o anterior.', 409);
            rows.push({id:randomUUID(),owner:me.sub,email,role,accounts:input.accounts,expires:Date.now()+7*86400000});
          } else {
            row.role = role;
            row.accounts = input.accounts;
          }
          save(file,rows);
        } else if (input.action === 'accept') {
          check(row && guest(row) && !row.member && !owner);
          check(session.verifiedEmail === row.email, 'Confirme seu e-mail entrando novamente com o Google.', 401);
          row.member = me.sub;
          save(file,rows);
        } else if (input.action === 'remove') {
          check(row && (owner || guest(row)));
          save(file,rows.filter(r=>r!==row));
        } else if (input.action === 'view' || input.action === 'add') {
          check(row && (owner || row.member === me.sub));
          const host = users[row.owner];
          check(host && host.sub === row.owner);
          const dataFile = target(host);
          if (input.action === 'add') {
            check(owner || row.role === 'editor');
            const runtime = await createKronoRuntime({dataFile});
            await runtime.write(({store})=>{
              const account = store.accounts.find(a=>a.id===input.account && !a.archived && row.accounts.includes(a.id));
              check(account && account.default_currency === input.currency);
              const income = input.type === 'INCOME';
              const amount = input.amount;
              const note = String(input.note || '').trim();
              check((income || input.type === 'EXPENSE') && note && note.length <= 150 &&
                Number.isFinite(amount) && amount > 0 && roundForAsset(amount,input.currency)===amount &&
                typeof input.requestId==='string' && /^[a-f0-9-]{36}$/.test(input.requestId), 'Confira valor e descrição.',400);
              const external_id = 'family:' + me.sub + ':' + input.requestId;
              if (store.transactions.some(t=>t.external_id===external_id)) return;
              const side = income ? 'to' : 'from';
              const tx = store.addTransaction({tx_type:input.type,note,external_id,source:'family',
                ['account_'+side+'_id']:account.id,['amount_'+side]:amount,['asset_'+side]:input.currency});
              tx.created_by_name = me.name || me.email;
            }, {skipUnchanged:true,via:'App · Família',actor:me.name||me.email});
          }
          const state= (await readLedger(dataFile)).state;
          check(state,'Aguarde a sincronização do titular.',409);
          return { ...snapshot(state,row.accounts), role:owner?'admin':row.role, name:host.name };
        } else check(input.action === 'list','Operação inválida.',400);
        const accounts = (await mine()).accounts.filter(a=>!a.archived).map(({id,name,default_currency})=>({id,name,currency:default_currency}));
        return {email:me.email,accounts,spaces:rows.filter(r=>r.owner===me.sub || guest(r)).map(r=>{
          const admin=r.owner===me.sub;
          return {id:r.id,admin,role:r.role,active:!!r.member,expired:!r.member && r.expires<=Date.now(),
            email:admin?r.email:users[r.owner]?.email,accounts:admin?r.accounts:undefined,
            verify:!admin && !r.member && session.verifiedEmail!==r.email};
        })};
      });
      sendJson(res,200,result);
    } catch (error) {
      sendJson(res,error.familyStatus || 500,{error:error.familyStatus ? error.message : 'Não foi possível acessar o espaço familiar.'});
    }
  };
}
