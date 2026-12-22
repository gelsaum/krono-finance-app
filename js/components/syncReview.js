import { compareCopies, combineSelected } from '../utils/conflictReview.js';

export function reviewCopies(local, remote, resolve) {
  const report=compareCopies(local,remote);
  const d=document.createElement('dialog');
  d.id='sync-review';
  d.className='agreement-modal kr-edit';
  d.setAttribute('aria-label','Resolver sincronização');
  d.innerHTML=`<div style="display:flex;align-items:center;justify-content:space-between;position:sticky;top:-18px;background:#12171f;padding:10px 0;z-index:2">
    <h3>Resolver sincronização</h3><button aria-label="Fechar" class="sheet-close-btn">×</button></div>
    <div class="kr-box"><p>O servidor recebeu alterações desde a última sincronização. Confira as duas cópias.</p>
    <div id="reviews"></div>
    <p>A versão do servidor será mantida. Só os lançamentos marcados serão adicionados. Outras diferenças locais ficarão no backup.</p>
    <button class="btn-secondary" id="download-copy">Baixar backup do celular</button>
    <small>O arquivo contém dados financeiros sem senha. Guarde em local seguro.</small>
    <label style="display:flex;align-items:center;gap:10px"><input type="checkbox" id="copy-safe" style="width:22px;height:22px;flex:none">Guardei o backup e conferi as diferenças.</label>
    <div role="alert"></div>
    <button class="btn-primary" id="apply-review" disabled>Usar versão do servidor</button>
    <button class="btn-secondary" id="later">Resolver depois</button></div>`;
  const el=q=>d.querySelector(q);
  const root=el('#reviews');
  const selected=new Set();
  const action=el('#apply-review');
  const ok=el('#copy-safe');
  const privacy=local.settings?.privacyMode;
  function add(parent,tag,text) {
    const node=document.createElement(tag);
    node.textContent=text;
    node.style.overflowWrap='anywhere';
    parent.append(node);
    return node;
  }
  function group(label,rows,render,open=false) {
    if (!rows.length) return;
    const box=add(root,'details','');
    box.style.cssText='padding:12px 0;border-bottom:1px solid #344052';
    add(box,'summary',label+' · '+rows.length);
    box.open=open;
    rows.forEach(row=>render(box,row));
  }
  const amount=(n,c)=>privacy?'••••':Number(n).toLocaleString('pt-BR',{maximumFractionDigits:12})+' '+c;
  function describe(t,state) {
    const side=k=>[state.accounts.find(a=>a.id===t['account_'+k+'_id'])?.name,
      amount(t['amount_'+k],t['asset_'+k])].filter(Boolean).join(' ');
    const value=t.tx_type==='INCOME'?'+ '+side('to'):t.tx_type==='EXPENSE'?'− '+side('from'):side('from')+' → '+side('to');
    return [new Date(t.tx_date).toLocaleDateString('pt-BR'),value,privacy?'':t.note].filter(Boolean).join(' · ');
  }
  const update=()=>{
    action.textContent=selected.size?'Adicionar '+selected.size+' e sincronizar':'Usar versão do servidor';
    action.disabled=!ok.checked;
  };
  ok.onchange=update;
  add(root,'strong','Celular · '+local.transactions.length+(local.transactions.length===1?' lançamento':' lançamentos'));
  add(root,'p','Servidor · '+remote.transactions.length+(remote.transactions.length===1?' lançamento':' lançamentos'));
  add(root,'p',report.additions.length+' só no celular · '+report.remoteOnly.length+' só no servidor · '+report.changed.length+' alterados');
  if(!report.additions.length&&!report.remoteOnly.length&&!report.changed.length)add(root,'p','Os lançamentos conferem. Confira os demais cadastros antes de escolher.');
  if(report.sections.length) add(root,'small','Diferenças em '+report.sections.join(', ')+'.');
  const differences=[...new Set([...local.accounts,...remote.accounts].map(a=>a.id))].filter(id=>{
    const a=local.accounts.find(x=>x.id===id),b=remote.accounts.find(x=>x.id===id);
    return !a||!b||[...new Set([...Object.keys(a.balances),...Object.keys(b.balances)])]
      .some(c=>(a.balances[c]??0)!==(b.balances[c]??0));
  });
  if(!differences.length)add(root,'p','Os saldos por conta e moeda conferem.');
  group('Saldos diferentes',differences,(box,id)=>{
    const get=s=>s.accounts.find(a=>a.id===id);
    const balances=a=>a?Object.entries(a.balances).map(([c,n])=>amount(n,c)).join(' · ')||'0':'Ausente';
    add(box,'p',(get(local)||get(remote)).name);
    add(box,'small','Celular · '+balances(get(local)));
    add(box,'small','Servidor · '+balances(get(remote)));
  });
  if(report.additions.length) add(root,'p','Marque apenas o que deseja recuperar. Confira se algum item já foi lançado com outro nome ou excluído de propósito.');
  group('Só no celular',report.additions,(box,{tx,eligible})=>{
    const label=add(box,'label','');
    label.style.cssText='display:flex;align-items:center;gap:10px;padding:10px 0';
    if(eligible && !privacy){
      const input=add(label,'input','');
      input.type='checkbox';
      input.style.cssText='width:22px;height:22px;flex:none';
      input.onchange=()=>{if(input.checked)selected.add(tx.id);else selected.delete(tx.id);ok.checked=false;update();};
    }
    add(label,'span',describe(tx,local));
    if(!eligible) add(box,'small','Vínculo ou conta incompatível. Preserve no backup e revise manualmente.');
  },true);
  group('Só no servidor',report.remoteOnly,(box,t)=>add(box,'p',describe(t,remote)));
  group('Alterados nos aparelhos',report.changed,(box,[a,b])=>{
    add(box,'p','Celular · '+describe(a,local));add(box,'p','Servidor · '+describe(b,remote));
  });
  el('#download-copy').onclick=()=>document.getElementById('export-json-btn').click();
  if(privacy){
    el('[role=alert]').textContent='Desative o modo privacidade para revisar e confirmar.';
    ok.disabled=true;
    el('#download-copy').disabled=true;
  }
  el('.sheet-close-btn').onclick=el('#later').onclick=()=>d.close();
  d.onclose=()=>d.remove();
  action.onclick=async()=>{
    if (!ok.checked || privacy) return;
    const count=report.additions.length-selected.size;
    if(!confirm('Manter o servidor e adicionar '+selected.size+' lançamento(s)? '+count+' exclusivo(s) deste aparelho ficarão apenas no backup. As demais diferenças locais serão substituídas.'))return;
    d.inert=true;
    d.oncancel=e=>e.preventDefault();
    try{
      await resolve(selected.size?combineSelected(local,remote,selected):null);
      d.close();
    }catch(err){
      el('[role=alert]').textContent=err.message;
      action.disabled=ok.disabled=true;
    }finally{d.inert=false;d.oncancel=null;}
  };
  document.body.append(d);
  d.showModal();
}
