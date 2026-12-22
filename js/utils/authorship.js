// An installation label is a hint shared with members, never a credential.
export function deviceLabel(){
  if(typeof window==='undefined')return '';
  const ua=navigator.userAgent;
  const platform=/Android/i.test(ua)?'Android':/iPhone|iPad/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':/Macintosh/.test(ua)?'Mac':/Linux/.test(ua)?'Linux':'Web';
  try{
    let label=localStorage.getItem('kr-device-name');
    if(!label){
      label=platform+' '+crypto.getRandomValues(new Uint16Array(1))[0].toString(16).padStart(4,'0').toUpperCase();
      localStorage.setItem('kr-device-name',label);
    }
    return label.slice(0,32);
  }catch{return platform;}
}
export function bindDeviceName(app){
  const button=document.getElementById('kr-device');
  const refresh=()=>button.textContent='Identificar aparelho · '+deviceLabel();
  refresh();
  button.onclick=()=>{
    const value=prompt('Este nome aparecerá para os participantes do espaço nos próximos registros. Exemplo: Celular da Fer. Deixe vazio para voltar ao automático.',deviceLabel());
    if(value===null)return;
    try{
      const name=value.trim().replace(/\s+/g,' ').slice(0,32);
      if(name)localStorage.setItem('kr-device-name',name);
      else localStorage.removeItem('kr-device-name');
      refresh();
    }catch{app.showToast('Não foi possível salvar o nome.','error');}
  };
}
export function byline(t){
  const via=t.registered_via;
  const who=t.created_by_name;
  if(who==='MCP'&&(!via||via==='MCP'))return 'Via MCP · pessoa não identificada';
  if(!who||who==='Acesso por chave')return via?via+' · pessoa não identificada':'Autoria não registrada';
  return 'Registrado por '+who+(via&&via!==who?' · '+via:'');
}
