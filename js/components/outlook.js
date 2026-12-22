import {store} from '../store.js';
import {ratesEngine} from '../rates.js';
import {agenda,dayKey} from '../planning.js';
import {escapeHtml as h, formatCurrency as money, generateUUID, parseFlexibleNumber as parse} from '../utils/formatters.js';
import {roundForAsset} from '../finance.js';

const el=id=>document.getElementById(id);
const eligible=a=>!a.archived&&['FIAT_BANK','CASH'].includes(a.type)&&a.include_in_daily_balance!==false;
const choices=()=>store.accounts.filter(eligible).flatMap(a=>store.getAccountCurrencies(a).map(c=>({a,c})));
const fmt=(v,c)=>`<b class="sensitive-data">${h(money(v,c))}</b>`;
const applies=g=>choices().some(({a,c})=>a.id===g.account&&c===g.currency);
export function outlook(start,cash,rows,base,days,includeIncome){
  const day=new Date(start), result=[];
  let i=0;
  for(let n=0;n<days;n++,day.setDate(day.getDate()+1)){
    const date=dayKey(day), items=[];
    while(i<rows.length && rows[i].date<=date){
      const row=rows[i++], income=row.kind==='income';
      if(income && (!includeIncome||row.date<dayKey(start)))continue;
      const value=ratesEngine.convert(row.amount,row.currency,base,base==='PYG'?(income?'buy':'sell'):'mid');
      cash+=income?value:-value;
      items.push(row);
    }
    result.push({date,items,cash:roundForAsset(cash,base)});
  }
  return result;
}
const dateLabel=d=>d.slice(8)+'/'+d.slice(5,7);
function goalHint(g,now) {
  if(g.saved>=g.target)return '<small>Meta alcançada</small>';
  if(!/^\d{4}-\d{2}-\d{2}$/.test(g.deadline||''))return '';
  const limit=new Date(g.deadline+'T12:00:00');
  const label=h(g.deadline.split('-').reverse().join('/'));
  if(g.deadline<dayKey(now))return '<small>Prazo encerrado em '+label+' · revise a meta</small>';
  const months=(limit.getFullYear()-now.getFullYear())*12+limit.getMonth()-now.getMonth()+1;
  const factor=g.currency==='PYG'?1:['BRL','USD','EUR','USDT','USDC'].includes(g.currency)?100:1e8;
  const contribution=Math.ceil((g.target-g.saved)*factor/months-1e-8)/factor;
  return '<small>Até '+label+' · '+fmt(contribution,g.currency)+'/mês a partir deste mês</small>';
}
export function renderOutlook(now,cash,held,plan){
  const base=store.settings.baseCurrency;
  if(!el('outlook')){
    document.querySelector('.daily-allowance-bar').insertAdjacentHTML('beforebegin','<div id="kr-horizon" class="kr-box"></div>');
    document.querySelector('.daily-allowance-bar').insertAdjacentHTML('beforebegin','<div id="goal-total" class="kr-line"></div>');
    document.querySelector('.safe-spend-hero').insertAdjacentHTML('afterend',`<section id="outlook" class="kr-box">
      <div class="kr-line"><h3>Projeção de saldo</h3><select aria-label="Prazo da projeção" id="kr-term" class="form-select">${[7,15,30,90].map(n=>`<option value="${n}" ${n===30?'selected':''}>${n} dias</option>`).join('')}</select></div>
      <label><input type="checkbox" id="kr-income"> Incluir contas a receber no prazo</label>
      <div id="kr-estimate"></div>
      <details><summary>Ver compromissos por dia</summary><div id="kr-days"></div></details>
      <details id="kr-goals"><summary>Caixinhas e metas</summary><div id="kr-list"></div><button class="btn-secondary" id="kr-add">Criar caixinha</button></details>
    </section>`);
    el('kr-term').onchange=el('kr-income').onchange=()=>window.app.dashboardView.render();
    el('kr-add').onclick=()=>editGoal();
    el('kr-list').onclick=e=>{const b=e.target.closest('[data-goal]');if(b)editGoal(store.goals.find(g=>g.id===b.dataset.goal))};
  }
  const info=el('kr-horizon');
  info.innerHTML=plan.mode==='payday'?'<small>Até '+dateLabel(plan.end)+', véspera da renda prevista. A renda ainda não entrou no saldo.</small>':'';
  if(plan.undated.length)info.innerHTML+='<details><summary>Fora da projeção · '+plan.undated.length+' sem vencimento</summary>'+
    plan.undated.map(p=>'<div class="kr-line"><span>'+h(p.title)+'</span>'+fmt(p.remaining_amount,p.currency)+'</div>').join('')+'</details>';
  info.style.display=info.innerHTML?'grid':'none';
  const days=Number(el('kr-term').value),until=new Date(now);
  until.setDate(until.getDate()+days-1);
  const rows=agenda(store,now,dayKey(until));
  const values=outlook(now,cash-held,rows,base,days,el('kr-income').checked);
  const deficit=values.find(d=>d.cash<0), last=values.at(-1);
  el('goal-total').innerHTML=`<span>Reservado em caixinhas</span>${fmt(held,base)}`;
  el('kr-estimate').innerHTML=`<div class="kr-line"><span>Saldo em ${dateLabel(last.date)}</span>${fmt(last.cash,base)}</div>
    ${deficit?`<p class="text-rose">Primeiro déficit em ${dateLabel(deficit.date)} · ${fmt(-deficit.cash,base)}</p>`:''}
    <small>Saldo líquido de caixinhas, com faturas por vencimento e saídas pendentes da agenda. Sem gastos futuros não cadastrados ou renda estimada.</small>`;
  el('kr-days').innerHTML=values.filter(d=>d.items.length).map(d=>`<div class="kr-line"><span>${dateLabel(d.date)} · ${d.items.map(r=>h(r.name)).join(', ')}</span>${fmt(d.cash,base)}</div>`).join('')||'Sem vencimentos no período.';
  el('kr-list').innerHTML=(store.goals||[]).map(g=>{
    const a=store.accounts.find(x=>x.id===g.account);
    const assigned=store.goals.filter(x=>x.account===g.account&&x.currency===g.currency).reduce((s,x)=>s+x.saved,0);
    return `<button class="kr-goal" data-goal="${h(g.id)}"><strong>${h(g.name)}</strong> · ${h(a?.name||'Conta indisponível')}
      <progress class="sensitive-data" value="${g.saved}" max="${g.target}"></progress>${fmt(g.saved,g.currency)} de ${fmt(g.target,g.currency)}
      ${goalHint(g,now)}
      ${!applies(g)?'<small>Fora do saldo livre. Revise a conta.</small>':assigned>(a.balances?.[g.currency]||0)?'<small class="text-rose sensitive-data">Reservas acima do saldo da conta</small>':''}</button>`;
  }).join('');
}
function editGoal(g){
  const list=choices(),before=JSON.stringify(g);
  const dialog=document.createElement('dialog');
  dialog.className='agreement-modal kr-edit';
  dialog.innerHTML=`<form><div class="kr-line"><h3>${g?'Editar caixinha':'Nova caixinha'}</h3><button type="button" aria-label="Fechar">×</button></div>
    <label>Nome<input class="form-input" name="title" required maxlength="50" value="${h(g?.name||'')}" placeholder="Manutenção do carro"></label>
    <label>Conta e moeda<select name="account" class="form-select" required><option value="">Selecione uma conta do Saldo Livre</option>${list.map(({a,c},i)=>`<option value="${i}" ${a.id===g?.account&&g.currency===c?'selected':''}>${h(a.name)} · ${h(c)}</option>`).join('')}</select></label>
    <label>Meta<input class="form-input" name="targetAmount" required inputmode="decimal" value="${g?.target??''}"></label>
    <label>Total já reservado<input class="form-input" name="saved" required inputmode="decimal" value="${g?.saved??0}"></label>
    <label>Data da meta (opcional)<input class="form-input" name="deadline" type="date" value="${h(g?.deadline||'')}"></label>
    <small>Reserva virtual. Reduz o Saldo Livre sem alterar seu extrato. Ao trocar a moeda, informe os novos valores.</small>
    <p role="alert" class="text-rose"></p><button class="btn-primary">Salvar</button>
    ${g?'<button type="button" class="btn-secondary">Liberar e excluir</button>':''}</form>`;
  document.body.append(dialog);
  const form=dialog.querySelector('form'),error=form.querySelector('p');
  dialog.onclose=()=>dialog.remove();
  dialog.querySelector('button').onclick=()=>dialog.close();
  const current=()=>JSON.stringify(store.goals.find(x=>x.id===g?.id))===before;
  if(g)form.lastElementChild.onclick=()=>{
    if(!current())return error.textContent='A caixinha mudou. Reabra para revisar.';
    if(confirm('Liberar a reserva e excluir a caixinha?')){
      store.goals=store.goals.filter(x=>x.id!==g.id);store.save();dialog.close();
    }
  };
  form.onsubmit=e=>{
    e.preventDefault();
    const data=Object.fromEntries(new FormData(form)),item=list[data.account];
    const live=choices().find(x=>x.a.id===item?.a.id&&x.c===item.c);
    if(!live||!current())return error.textContent='Os dados mudaram. Reabra a caixinha.';
    const {a,c}=live,name=data.title.trim(),target=parse(data.targetAmount,c),saved=parse(data.saved,c);
    if(!name||![target,saved].every(n=>Number.isFinite(n)&&n>=0&&roundForAsset(n,c)===n)||target<=0)return error.textContent='Confira o nome, a meta e os valores.';
    const rest=store.goals.filter(x=>x.id!==g?.id);
    const used=rest.filter(x=>x.account===a.id&&x.currency===c).reduce((s,x)=>s+x.saved,0);
    if(saved>0&&roundForAsset(used+saved,c)>(a.balances?.[c]||0))return error.textContent='Saldo insuficiente após as outras reservas.';
    store.goals=[...rest,{id:g?.id||generateUUID(),name,target,saved,account:a.id,currency:c,...(data.deadline?{deadline:data.deadline}:{})}];
    store.save();dialog.close();
  };
  dialog.showModal();
}
