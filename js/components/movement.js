import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { ledgerStorage } from '../storage/space.js';
import { roundForAsset as round } from '../finance.js';
import { escapeHtml as h, formatCurrency, parseFlexibleNumber, formatTypingNumber } from '../utils/formatters.js';

const el=id=>document.getElementById('mv-'+id);
const fiat=c=>['BRL','USD','PYG','EUR'].includes(c);
const places=c=>c==='PYG'?0:fiat(c)||['USDT','USDC'].includes(c)?2:8;
const number=n=>n.toLocaleString('pt-BR',{maximumFractionDigits:10});
const money=(n,c)=>fiat(c)?formatCurrency(n,c):number(n)+' '+c;
const balance=a=>Number(a.account.balances?.[a.code]||0);
const signature=a=>JSON.stringify([a.account.id,a.code]);
const routes=()=>store.accounts.filter(a=>!a.archived).flatMap(account=>
  store.getAccountCurrencies(account).map(code=>({account,code})));
const routeKey=(a,b)=>JSON.stringify([signature(a),signature(b)]);
const favKey='krono_move_routes_v1';
function favorites(){
  try { const list=JSON.parse(ledgerStorage.getItem(favKey)); return Array.isArray(list)?list:[]; } catch {return [];}
}
function kind(a,b){
  if(b.account.type==='CREDIT_CARD') return 'Pagamento de fatura';
  if(a.code===b.code) {
    if(b.account.type==='CASH'&&a.account.type!=='CASH') return 'Saque';
    if(a.account.type==='CASH'&&b.account.type!=='CASH') return 'Depósito';
    return 'Transferência';
  }
  if(!fiat(b.code)) return fiat(a.code)?'Compra de cripto':'Conversão de cripto';
  return fiat(a.code)?'Câmbio':'Venda de cripto';
}

// Quote one unit of the stronger currency in the other currency, including inverse routes.
export function quoteFor(from,to) {
  if(from===to) return {rate:1,inverse:false,label:''};
  const direct=ratesEngine.getPairQuote(from+'_'+to);
  const reverse=ratesEngine.getPairQuote(to+'_'+from);
  const pair=direct||reverse;
  if(pair && ['yrendague','manual'].includes(pair.source)){
    const inverse=!!reverse;
    const side=inverse?'sell':'buy';
    const stamp=new Date(pair.updatedAt);
    const saved=pair.stale || Date.now()-stamp.getTime()>30*60*1000;
    const label=pair.manual?'Manual':`Yrendague · Nueva Esperanza · ${inverse?'venda':'compra'} · ${pair.demo?'amostra · ':saved?'salva · ':''}${stamp.toLocaleString('pt-BR',{timeZone:'America/Asuncion',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}`;
    return {rate:pair[side],inverse,label};
  }
  const x=ratesEngine.getAssetPriceInUSD(from), y=ratesEngine.getAssetPriceInUSD(to);
  const inverse=from==='PYG'||(to!=='PYG' && (fiat(from)&&!fiat(to)||x<y));
  const rate=x>0&&y>0?(inverse?y/x:x/y):0;
  return {inverse,rate,label:rate?(fiat(from)&&fiat(to)?'Referência geral · agência indisponível':'Referência cripto · confira o valor líquido'):'Sem referência · informe os dois valores'};
}

export class Movement {
  constructor(pad){
    this.pad=pad;
    const root=this.root=document.createElement('section');
    root.id='movement';
    root.hidden=true;
    const leg=(id,title)=>`<div class="mv-leg">
      <button data-pick="${id}"><small>${title}</small><strong id="mv-${id}-name"></strong><small class="sensitive-data" id="mv-${id}-balance"></small></button>
      <button class="mv-value sensitive-data" data-input="${id}" id="mv-${id}"></button></div>`;
    root.innerHTML=`<div class="mv-strip"><strong id="mv-kind"></strong><button id="mv-routes">Recentes</button><button id="mv-star" aria-label="Favoritar rota">☆</button></div>
      ${leg('from','Sai de')}
      <div class="mv-strip"><div class="mv-chips">${[25,50,75,100].map(n=>`<button data-part="${n}">${n===100?'Tudo':n+'%'}</button>`).join('')}</div><button id="mv-flip" aria-label="Inverter contas">⇅</button></div>
      ${leg('to','Entra em')}
      <div id="mv-fx"><div class="mv-strip"><button id="mv-rate" data-input="rate"></button><button id="mv-auto">Usar referência</button><button id="mv-lock" aria-label="Fixar cotação">Fixar</button></div>
      <small id="mv-source"></small><small id="mv-diff"></small></div>
      <label id="mv-card">Fatura<select class="form-select" id="mv-period"></select></label>
      <details id="mv-more"><summary>Tarifa e observação</summary>
        <div class="mv-fees"><select class="form-select" id="mv-fee-type" aria-label="Como a tarifa foi debitada"><option value="plus">Tarifa adicional</option><option value="inside">Incluída no débito</option></select>
        <input class="form-input" aria-label="Tarifa na moeda de origem" inputmode="decimal" id="mv-fee"></div>
        <small id="mv-hint"></small>
        <input class="form-input" id="mv-note" maxlength="160" aria-label="Observação" placeholder="Observação opcional"></details>
      <div id="mv-review" aria-live="polite" class="sensitive-data"></div>`;
    document.getElementById('keypad-grid').before(root);
    root.querySelectorAll('button').forEach(b=>b.type='button');
    root.onclick=e=>this.action(e.target.closest('button'));
    root.oninput=()=>this.paint();
    this.picker=document.createElement('dialog');
    this.picker.className='agreement-modal';
    this.picker.id='move-picker';
    document.body.append(this.picker);
  }
  enter(){
    const list=routes();
    const a=list.find(r=>r.account.id===this.pad.selectedAccountId&&r.code===this.pad.selectedCurrency)||list[0];
    const b=list.find(r=>r.account.id!==a?.account.id&&r.account.type!=='CREDIT_CARD')||list.find(r=>r.account.id!==a?.account.id);
    this.root.hidden=false;
    this.root.parentNode.classList.add('moving');
    el('note').value=this.pad.noteText;
    this.setRoute(a,b,a?.code===this.pad.selectedCurrency?this.pad.getNumericAmount():0);
    ratesEngine.fetchLiveRates();
  }
  exit(){
    this.root.hidden=true;
    this.root.parentNode.classList.remove('moving');
    document.getElementById('fastpad-submit-btn').disabled=false;
  }
  setRoute(a,b,value=0){
    this.lastCard=null;
    this.a=a;this.b=b;this.focus='from';this.anchor='from';this.mode='auto';this.locked=false;
    this.values={from:value,to:0,rate:0};this.raw=null;
    el('fee').value='';el('fee-type').value='plus';el('more').open=!!el('note').value;
    this.refresh();
  }
  refresh(){
    if(this.root.hidden)return;
    const list=routes();
    for(const key of ['a','b']) {
      if(this[key]) this[key]=list.find(r=>signature(r)===signature(this[key]));
    }
    if(!this.a||!this.b){
      if(list.some(r=>r.account.id!==list[0].account.id)){
        return this.setRoute(list[0],list.find(r=>r.account.id!==list[0].account.id));
      }
      this.root.classList.add('mv-empty');
      el('review').textContent='Adicione duas contas em Carteiras para movimentar.';
      document.getElementById('fastpad-submit-label').textContent='Adicionar conta';
      document.getElementById('fastpad-submit-btn').disabled=false;
      return;
    }
    this.root.classList.remove('mv-empty');
    this.ref=quoteFor(this.a.code,this.b.code);
    const card=this.b.account.type==='CREDIT_CARD';
    el('card').hidden=!card;
    this.invoices=card?store.getCardInvoices(this.b.account.id).filter(i=>i.amount>0):[];
    const period=this.lastCard===this.b.account.id?el('period').value:'';
    this.lastCard=this.b.account.id;
    el('period').replaceChildren(...this.invoices.map(i=>new Option(i.period+' · '+money(i.amount,this.b.code),i.period)));
    if(this.invoices.some(i=>i.period===period)) el('period').value=period;
    this.paint();
  }
  calculate(){
    const {a,b,values:v,ref}=this;
    const fee=parseFlexibleNumber(el('fee').value,a.code);
    const included=el('fee-type').value==='inside';
    const discount=included?fee:0;
    if(this.mode==='auto') v.rate=ref.rate;
    const rate=v.rate;
    if(this.mode==='actual'){
      const principal=v.from-discount;
      v.rate=v.to>0&&principal>0?(ref.inverse?principal/v.to:v.to/principal):0;
    }else if(this.anchor==='to'){
      v.from=rate>0?round((ref.inverse?v.to*rate:v.to/rate)+discount,a.code):0;
    }else{
      v.to=rate>0?round(Math.max(0,v.from-discount)*(ref.inverse?1/rate:rate),b.code):0;
    }
    const principal=round(v.from-discount,a.code),debit=round(principal+fee,a.code);
    const invoice=this.invoices.find(i=>i.period===el('period').value);
    let error='';
    if(!Number.isFinite(fee)||fee<0||round(fee,a.code)!==fee) error='Confira a tarifa.';
    else if(discount>0&&principal<=0) error='O débito deve superar a tarifa.';
    else if(this.b.account.type==='CREDIT_CARD'&&(!invoice||v.to>invoice.amount)) error=invoice?'Valor acima da fatura.':'Sem fatura em aberto.';
    else if(![v.to,principal,debit,v.rate].every(n=>n>0&&Number.isFinite(n))) error='Informe os valores da movimentação.';
    return {principal,fee,debit,error,invoice};
  }
  paint(){
    if(!this.a||!this.b)return;
    const {a,b,ref,values:v}=this;
    const {error,debit,fee}=this.calculate();
    const same=a.code===b.code;
    if(same && !fee && this.focus==='to'){this.focus=this.anchor='from';this.raw=null;}
    el('kind').textContent=kind(a,b);
    el('star').textContent=favorites().includes(routeKey(a,b))?'★':'☆';
    for(const [id,r] of [['from',a],['to',b]]){
      el(id+'-name').textContent=r.account.name+' ▾';
      el(id+'-balance').textContent='Saldo '+money(balance(r),r.code);
      el(id).textContent=this.focus===id&&this.raw!==null?formatTypingNumber(this.raw,r.code)+' '+r.code:money(v[id],r.code);
      el(id).setAttribute('aria-pressed',this.focus===id);
    }
    el('fx').hidden=same;
    el('to').hidden=same && !fee;
    const unit=ref.inverse?b.code:a.code, counter=ref.inverse?a.code:b.code;
    el('rate').textContent='1 '+unit+' = '+(this.focus==='rate'&&this.raw!==null?formatTypingNumber(this.raw,'BRL'):number(v.rate))+' '+counter+' ✎';
    el('rate').setAttribute('aria-pressed',this.focus==='rate');
    el('auto').textContent=this.mode==='auto'?'Automática':'Usar referência';
    el('lock').textContent=this.locked?'Fixada':'Fixar';
    el('lock').setAttribute('aria-pressed',this.locked);
    el('source').textContent=ref.label+(this.mode!=='auto'&&ref.rate?' · Ref. '+number(ref.rate):'');
    el('diff').textContent='';
    if(!same&&!error&&(fee||this.mode!=='auto')){
      const effective=ref.inverse?debit/v.to:v.to/debit;
      const diff=ref.rate?(ref.inverse?effective/ref.rate:ref.rate/effective)-1:0;
      el('diff').textContent='Efetiva '+number(effective)+' '+counter+'/'+unit+(ref.rate?' · '+(diff>0?'+':'')+number(round(diff*100,'BRL'))+'% de custo vs. referência':'');
    }
    el('fee').placeholder='0 '+a.code;
    el('hint').textContent=el('fee-type').value==='inside'?'A saída já inclui a tarifa em '+a.code+'.':'A tarifa em '+a.code+' será somada à saída.';
    const after=round(balance(a)-debit,a.code);
    const review=el('review');
    review.textContent=error||'Após · '+money(after,a.code)+' → '+money(round(balance(b)+v.to,b.code),b.code);
    review.classList.toggle('warning',!error&&after<0);
    document.getElementById('fastpad-submit-label').textContent='Registrar '+kind(a,b).toLowerCase()+(fee>0&&!error?' · '+money(debit,a.code):'');
    document.getElementById('fastpad-submit-btn').disabled=!!error;
  }

  action(button){
    if(!button||!this.a||!this.b)return;
    const {a,b}=this, {pick,input,part}=button.dataset;
    if(pick) return this.choose(pick);
    if(button===el('routes')) return this.choose('routes');
    if(button===el('star')){
      const key=routeKey(a,b),list=favorites();
      ledgerStorage.setItem(favKey,JSON.stringify(list.includes(key)?list.filter(x=>x!==key):[key,...list]));
    }
    if(button===el('flip'))return this.setRoute(b,a,this.values.to);
    if(input) {this.focus=input;this.raw=null;}
    if(button===el('lock')&&this.values.rate>0){
      this.locked=!this.locked;
      this.mode='manual';this.raw=null;
    }
    if(button===el('auto')) {this.locked=false;this.mode='auto';this.raw=null;this.focus=this.anchor;}
    if(part){
      const fee=el('fee-type').value==='plus'?parseFlexibleNumber(el('fee').value,a.code):0;
      this.values.from=round(Math.max(0,balance(a)*Number(part)/100-fee),a.code);
      this.focus=this.anchor='from';this.raw=null;
      if(this.mode==='actual')this.mode='auto';
    }
    this.paint();
  }
  key(key){
    if(!this.a||!this.b)return;
    const field=this.focus, v=this.values;
    const max=field==='rate'?10:places(field==='from'?this.a.code:this.b.code);
    let raw=this.raw??(key==='BACKSPACE'?v[field].toFixed(max).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,''):'');
    if(key==='BACKSPACE') raw=raw.slice(0,-1);
    else if(key==='CLEAR')raw='';
    else if(key==='.'&&max&&!raw.includes('.')) raw=(raw||'0')+'.';
    else if(/^\d+$/.test(key))raw+=key;
    else return;
    if(raw.length>17||(raw.split('.')[1]?.length||0)>max)return;
    raw=raw.replace(/^0+(?=\d)/,'')||'0';
    if(this.raw===null){
      if(field==='rate')this.mode='manual';
      else if(!this.locked && this.a.code!==this.b.code && field!==this.anchor && v[this.anchor]>0) this.mode='actual';
      else if(this.mode==='actual' && this.locked)this.mode='manual';
      if(field!=='rate'&&this.mode!=='actual')this.anchor=field;
    }
    this.raw=raw;v[field]=Number(raw);this.paint();
  }
  choose(side){
    const d=this.picker, list=routes(), route=side==='routes';
    d.innerHTML=`<div class="sheet-header"><h3>${route?'Rotas':side==='from'?'Sai de':'Entra em'}</h3><button class="sheet-close-btn" aria-label="Fechar">×</button></div>
      <input type="search" class="form-input" placeholder="Buscar conta ou moeda" aria-label="Buscar conta ou moeda"><div class="mv-list"></div>`;
    d.querySelector('button').onclick=()=>d.close();
    const input=d.querySelector('input');
    const rows=d.querySelector('.mv-list');
    const fav=favorites();
    const recent=store.transactions.filter(t=>t.tx_type==='SWAP').map(t=>JSON.stringify([JSON.stringify([t.account_from_id,t.asset_from]),JSON.stringify([t.account_to_id,t.asset_to])]));
    const pairs=[...new Set([...fav,...recent])].map(key=>{
      const ids=JSON.parse(key);
      return ids.map(id=>list.find(a=>signature(a)===id));
    }).filter(pair=>pair[0]&&pair[1]&&pair[0].account.id!==pair[1].account.id);
    const matches=s=>s.toLowerCase().includes(input.value.trim().toLowerCase());
    const title=r=>r.account.name+' · '+r.code;
    input.oninput=()=>{
      rows.replaceChildren();
      function option(text,sub,action) {
        const btn=document.createElement('button');
        btn.innerHTML=`<strong>${h(text)}</strong><small class="sensitive-data">${h(sub)}</small>`;
        btn.onclick=()=>{d.close();action();};
        rows.append(btn);
      }
      if(route){
        for(const [a,b] of pairs) if(matches(title(a)+' '+title(b)))
          option(title(a)+' → '+title(b),fav.includes(routeKey(a,b))?'★ Favorita':'Recente',()=>this.setRoute(a,b,a.code===this.a.code?this.values.from:0));
      }else{
        for(const item of list){
          if(!matches(title(item))||item.account.id===(side==='from'?this.b:this.a).account.id)continue;
          option(title(item),money(balance(item),item.code),()=>side==='from'?
            this.setRoute(item,this.b,item.code===this.a.code?this.values.from:0):this.setRoute(this.a,item,this.values.from));
        }
      }
      if(!rows.childElementCount)rows.textContent=route?'Nenhuma rota encontrada. Use ☆ para adicionar uma favorita.':'Nenhuma outra conta encontrada.';
    };
    input.oninput();d.showModal();
  }
  submit(){
    if(!this.a||!this.b)return this.pad.app.openAddAccountModal();
    const {principal,fee,error,invoice}=this.calculate();
    if(error)return this.pad.app.showToast(error,'error');
    const {a,b,values:v}=this;
    const description=kind(a,b);
    const note=el('note').value.trim()||description+' · '+a.code+' → '+b.code;
    try{
      store.addTransaction({tx_type:'SWAP',account_from_id:a.account.id,account_to_id:b.account.id,
        asset_from:a.code,asset_to:b.code,amount_from:principal,amount_to:v.to,fee_amount:fee,
        card_payment_period:invoice?.period||null,note,tags:invoice?['#fatura']:['#swap']});
    }catch(err){return this.pad.app.showToast(err.message,'error');}
    this.pad.rawAmountStr='0';this.pad.pygExactOverride=false;
    this.pad.noteText='';document.getElementById('fastpad-note-input').value='';
    el('note').value='';this.setRoute(a,b);
    this.pad.app.showToast('Movimentação registrada.','success',{label:'Ver extrato',action:()=>this.pad.app.switchTab('timeline')});
  }
}
