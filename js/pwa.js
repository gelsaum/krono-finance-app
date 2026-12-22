import { APP_VERSION } from './version.js';
import { t, tr } from './utils/i18n.js';
let installPrompt = null;
let registration = null;
let applyingUpdate = false, manual = false;
const INSTALL_DISMISSED_KEY = 'krono_install_dismissed';
const button = () => document.getElementById('install-app-btn');
const status = () => document.getElementById('install-app-status');
const overlay = () => document.getElementById('install-prompt-overlay');
const settingsInstallBtn = () => document.getElementById('open-install-overlay-btn');
const installed = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
const isIOS = () =>
  (/iPhone|iPad|iPod/i.test(navigator.userAgent || '')
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
  && !window.MSStream;
const isMobileDevice = () =>
  /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '') ||
  window.matchMedia?.('(pointer: coarse)')?.matches === true;

function closeInstallOverlay(rememberSession = false) {
  if (rememberSession) {
    try {
      sessionStorage.setItem(INSTALL_DISMISSED_KEY, '1');
    } catch {}
  }
  overlay()?.classList.add('hide');
}

function updateInstallOverlayContent() {
  const cta = document.getElementById('install-overlay-cta');
  const steps = document.getElementById('install-overlay-steps');
  const desc = document.getElementById('install-overlay-desc');
  if (!cta || !steps || !desc) return;

  if (installPrompt) {
    cta.hidden = false;
    steps.classList.add('hide');
    desc.textContent =
      'Instale em 1 toque para abrir direto da tela inicial em tela cheia, funcionar offline e manter seus dados privados neste aparelho.';
    return;
  }

  cta.hidden = true;
  steps.classList.remove('hide');
  if (isIOS()) {
    desc.textContent = 'No iPhone/iPad (Safari), adicione à tela inicial em 3 passos simples:';
    steps.innerHTML =
      '<div><strong>1.</strong> Toque no botão <strong>Compartilhar ⬆️</strong> na barra inferior do Safari.</div>' +
      '<div><strong>2.</strong> Role e toque em <strong>Adicionar à Tela de Início ➕</strong>.</div>' +
      '<div><strong>3.</strong> Toque em <strong>Adicionar</strong> no canto superior direito.</div>';
  } else {
    desc.textContent = 'Instale o KRONO na tela inicial do seu celular pelo navegador:';
    steps.innerHTML =
      '<div><strong>1.</strong> Toque no menu <strong>⋮</strong> (ou ícone de compartilhar) do navegador.</div>' +
      '<div><strong>2.</strong> Escolha <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.</div>';
  }
}

function openInstallOverlay(force = false) {
  if (installed()) {
    closeInstallOverlay(false);
    return;
  }
  const urlRequested = new URLSearchParams(window.location.search).get('installPrompt') === '1';
  if (!force) {
    if (navigator.webdriver && !urlRequested) return;
    try {
      if (sessionStorage.getItem(INSTALL_DISMISSED_KEY) === '1' && !urlRequested) return;
    } catch {}
    if (!isMobileDevice() && !installPrompt && !urlRequested) return;
  }
  updateInstallOverlayContent();
  overlay()?.classList.remove('hide');
}

function renderInstall() {
  const btn = button(), info = status(), cfgBtn = settingsInstallBtn();
  if (cfgBtn) cfgBtn.hidden = installed();
  if (installed()) closeInstallOverlay(false);
  if (!btn || !info) return;
  btn.hidden = installed() || !installPrompt;
  info.textContent = installed()
    ? t('pwa.installed')
    : !window.isSecureContext
      ? t('pwa.https_required')
      : t('pwa.install_hint');
}
function renderUpdate(message=null){
  const version=document.getElementById('app-version'),info=document.getElementById('app-update-status'),apply=document.getElementById('apply-app-update'),check=document.getElementById('check-app-update');
  if(!info||!apply||!check)return;
  if(version)version.textContent='KRONO '+APP_VERSION;
  apply.hidden=!registration?.waiting;
  check.disabled=!registration;
  info.textContent=message||(registration?.waiting?t('pwa.update_ready'):!import.meta.env.PROD?t('pwa.dev_mode'):registration?t('pwa.up_to_date'):t('pwa.preparing'));
  check.onclick=async()=>{check.disabled=true;info.textContent=t('pwa.checking');try{await registration.update();renderUpdate();}catch{renderUpdate(t('pwa.check_error'))}finally{check.disabled=false}};
  apply.onclick=()=>{if(!registration?.waiting)return;const sync=window.app?.localSync;
    if(sync?.isSyncing){info.textContent='Aguarde a sincronização terminar e tente de novo.';return;}
    const note=sync?.dirty?'Há alterações pendentes. Antes de atualizar, exporte um backup completo. Continuar com a atualização?':'Atualizar o KRONO agora? Salve os formulários abertos e feche outras janelas do app antes de continuar.';
    if(!confirm(note)||!registration.waiting)return;manual=true;applyingUpdate=true;apply.disabled=true;registration.waiting.postMessage({type:'ACTIVATE_UPDATE'});};
}
window.addEventListener('beforeinstallprompt',event=>{event.preventDefault();installPrompt=event;renderInstall();openInstallOverlay(false);});
window.addEventListener('appinstalled',()=>{installPrompt=null;closeInstallOverlay(false);renderInstall();});
window.addEventListener('krono-ui-ready',()=>{renderInstall();renderUpdate();});
window.addEventListener('krono-language-change',()=>{renderInstall();renderUpdate();});
window.addEventListener('krono-open-install-prompt',()=>openInstallOverlay(true));
document.addEventListener('DOMContentLoaded',()=>{
  renderInstall();renderUpdate();
  const triggerInstallPrompt=async()=>{const prompt=installPrompt;if(!prompt)return;installPrompt=null;renderInstall();try{await prompt.prompt();const choice=await prompt.userChoice;if(choice?.outcome==='accepted')closeInstallOverlay(false);else updateInstallOverlayContent();}catch(error){console.warn('Não foi possível abrir a instalação.',error)}};
  button()?.addEventListener('click',triggerInstallPrompt);
  document.getElementById('install-overlay-cta')?.addEventListener('click',triggerInstallPrompt);
  document.getElementById('install-overlay-dismiss')?.addEventListener('click',()=>closeInstallOverlay(true));
  setTimeout(()=>{if(!installed()&&(isMobileDevice()||new URLSearchParams(window.location.search).get('installPrompt')==='1'))openInstallOverlay(false);},1200);
  if(import.meta.env.PROD&&window.isSecureContext&&'serviceWorker' in navigator){
    watchUpdates();
  }
});

// Only an already controlled page needs a refresh. A first installation
// also fires controllerchange when the worker claims its clients.
function watchUpdates(){
  const sw=navigator.serviceWorker;
  let controller=sw.controller;
  let changed=false,reloading=false,announced=false;
  let timer,ready=false,initializing=false,checking=false,lastCheck=0,lastInput=0;
  const later=(delay=1200)=>{
    clearTimeout(timer);
    timer=setTimeout(consider,delay);
  };
  function consider(){
    if(reloading||document.hidden||(!changed&&!registration?.waiting))return;
    const app=window.app,sync=app?.localSync,pad=app?.fastPad;
    if(!sync||!pad)return later();
    if(!ready){
      if(!initializing){
        initializing=true;
        sync.ready.then(()=>{ready=true;consider();}).catch(()=>{initializing=false;});
      }
      return;
    }
    const editing=document.querySelector('dialog[open],#modal-backdrop.active,input:focus,textarea:focus,select:focus,[contenteditable=true]:focus')||
      pad.txType==='SWAP'||pad.rawAmountStr!=='0'||pad.noteText||pad.links?.asset_id||pad.links?.responsible||
      document.getElementById('ai-nlp-input')?.value;
    if(sync.isSyncing||sync.isApplyingRemote||sync.dirty||sync.hasConflict||editing||Date.now()-lastInput<1800){
      if(!announced&&!app.isLocked){
        announced=true;
        app.showToast(tr('Atualização pronta. Vamos aplicá-la após concluir a edição e a sincronização.','Actualización lista. Se aplicará al terminar la edición y la sincronización.','Update ready. It will apply after editing and syncing finish.'),'info');
      }
      return later(2000);
    }
    if(changed)return reload();
    if(!applyingUpdate&&registration.waiting?.state==='installed'){
      applyingUpdate=true;
      registration.waiting.postMessage({type:'ACTIVATE_UPDATE'});
    }
  }
  function reload(){
    if(reloading)return;
    reloading=true;
    clearTimeout(timer);
    window.location.reload();
  }
  function observe(worker){
    if(!worker)return;
    worker.addEventListener('statechange',()=>{
      if(worker.state==='installed'){renderUpdate();later(50);}
      if(worker.state==='redundant'){applyingUpdate=false;manual=false;later();}
    });
  }
  async function check(force=false){
    if(document.hidden)return;
    consider();
    if(!registration||checking||registration.installing||registration.waiting||!navigator.onLine||
      (!force&&Date.now()-lastCheck<15000))return;
    checking=true;
    lastCheck=Date.now();
    try{await registration.update();}
    catch{lastCheck=0;}
    finally{checking=false;renderUpdate();consider();}
  }
  for(const event of ['pointerdown','keydown','input'])document.addEventListener(event,()=>{lastInput=Date.now();},{capture:true,passive:true});
  sw.addEventListener('controllerchange',()=>{
    const previous=controller;
    controller=sw.controller;
    if(!previous||!controller||previous===controller)return;
    changed=true;
    if(manual)return reload();
    consider();
  });
  sw.register(new URL('sw.js',document.baseURI).href,{updateViaCache:'none'}).then(value=>{
    registration=value;
    registration.addEventListener('updatefound',()=>observe(registration.installing));
    observe(registration.installing);
    renderUpdate();
    document.addEventListener('visibilitychange',()=>check());
    window.addEventListener('pageshow',()=>check());
    window.addEventListener('online',()=>check(true));
    window.addEventListener('focus',()=>check());
    check(true);
  }).catch(error=>{renderUpdate('Não foi possível preparar atualizações offline.');console.warn('Não foi possível preparar o modo offline.',error)});
}
