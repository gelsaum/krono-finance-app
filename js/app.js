import {bindHub} from './components/hub.js';
import {bindIntegrations} from './components/integrations.js';
import { bindInsights } from './components/insights.js';
import { bindSpaces, prepareSpace } from './components/spacesView.js';
import { ledgerStorage as localStorage, activeSpace } from './storage/space.js';
/* ==========================================================================
   APP COORDINATOR & BOOTSTRAP (APP.JS)
   Zero-Friction Financial App (Fiat + Cripto)
   ========================================================================== */

import {bindDeviceName} from './utils/authorship.js';
import { Home } from './components/home.js';
import { Planner } from './components/planner.js';
import { bindFamily } from './components/familyView.js';
import { store } from './store.js';
import { ratesEngine } from './rates.js';
import { FastPadController } from './components/fastPad.js';
import { VaultsView } from './components/vaultsView.js';
import { DashboardView } from './components/dashboardView.js';
import { TimelineView } from './components/timelineView.js';
import { PayablesView } from './components/payablesView.js';
import { NotificationsCenter } from './components/notificationsCenter.js';
import { SubscriptionsView } from './components/subscriptionsView.js';
import { ModalsController } from './components/modals.js';
import { Enhancements } from './components/enhancements.js';
import { Maintenance } from './components/maintenance.js';
import { LocalSyncClient } from './sync.js';
import { applyTranslations, getLanguage, t } from './utils/i18n.js';

class App {
  constructor() {
    this.currentTab = 'fastpad';
    this.isLocked = false;
    this.isVerifyingPin = false;
    this.enteredPin = '';
    this.init();
  }

  init() {
    // 1. Initialize Modals
    this.modals = new ModalsController(this);

    // 2. Initialize Views
    this.fastPad = new FastPadController(this);
    this.vaultsView = new VaultsView(this);
    this.dashboardView = new DashboardView(this);
    this.timelineView = new TimelineView(this);
    this.payablesView = new PayablesView(this);
    this.notificationsCenter = new NotificationsCenter(this);
    this.subscriptionsView = new SubscriptionsView(this);

    this.enhancements = new Enhancements(this);
    this.maintenance = new Maintenance(this);
    this.planner = new Planner(this);
    this.home = new Home(this);
    bindDeviceName(this);
    bindIntegrations(this);

    // 3. Bind Global Navigation, Top Bar, Language Switcher & Lock Screen
    this.bindViewportLock();
    this.bindNavigation();
    this.bindTopBar();
    this.bindLanguageSwitcher();
    this.bindLockScreen();
    bindFamily(this);
    bindInsights(this);
    bindSpaces(this);
    this.hub=bindHub(this);
    this.bindKeyboardShortcuts();

    // 4. Check if App is Protected by PIN
    const initiallyProtected = store.isAuthRequired();
    if (initiallyProtected) {
      this.lockApp();
    }

    // 5. Subscribe to Store updates
    store.subscribe(() => {
      this.refreshCurrentView();
      this.updateOfflineSyncIndicator();
    });

    // 6. Subscribe to Live Exchange Rate updates
    ratesEngine.subscribe(() => {
      this.refreshCurrentView();
    });

    window.addEventListener('krono-language-change', () => {
      this.syncLanguageUI();
    });

    // 7. Apply Initial Language & Render
    this.syncLanguageUI();

    // 8. Hybrid Local Sync & IndexedDB Migration
    void (activeSpace ? Promise.resolve() : store.initIndexedDB()).then(() => {
      if (!initiallyProtected && store.isAuthRequired()) this.lockApp();
      this.localSync = new LocalSyncClient(this);
      if (activeSpace && !this.isLocked && !store.accounts.length) this.switchTab('vaults');
      this.notificationsCenter.runEvaluation();
      this.notificationsCenter.openRequested();
      this.localSync.ready.then(()=>this.hub.wizard.auto());
    });
    window.addEventListener('online', () => this.updateOfflineSyncIndicator());
    window.addEventListener('offline', () => this.updateOfflineSyncIndicator());
    this.updateOfflineSyncIndicator();
    if(this.home.start)this.switchTab("home");
  }

  updateOfflineSyncIndicator() {
    const pill = document.getElementById('sync-status-pill');
    if (!pill || typeof navigator === 'undefined') return;
    if (!navigator.onLine) {
      const dirty = localStorage.getItem('krono_sync_dirty') === '1';
      pill.textContent = dirty ? 'Offline • alterações pendentes' : 'Offline';
      pill.classList.remove('hide');
    }
  }

  bindViewportLock() {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
    const syncViewport = () => {
      if (window.innerWidth > 520) {
        document.documentElement.style.removeProperty('--app-height');
        return;
      }
      const innerH = Math.round(window.innerHeight || 0);
      const vvH = window.visualViewport ? Math.round(window.visualViewport.height) : innerH;
      const el = document.activeElement;
      const isInput = el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
      const keyboardOpen = Boolean(isInput && vvH > 0 && innerH > 0 && (innerH - vvH) > 140);
      if (keyboardOpen) return;
      if (window.scrollY !== 0 || document.documentElement.scrollTop !== 0) {
        window.scrollTo(0, 0);
      }
      const targetH = Math.min(innerH || vvH, vvH || innerH);
      if (targetH > 200) {
        document.documentElement.style.setProperty('--app-height', `${targetH}px`);
      }
    };
    syncViewport();
    requestAnimationFrame(syncViewport);
    setTimeout(syncViewport, 150);
    setTimeout(syncViewport, 450);
    setTimeout(syncViewport, 1000);
    window.addEventListener('resize', syncViewport);
    window.addEventListener('orientationchange', syncViewport);
    window.addEventListener('pageshow', syncViewport);
    window.addEventListener('load', syncViewport);
    window.addEventListener('focus', syncViewport);
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) syncViewport();
    });
    document.addEventListener('focusout', () => setTimeout(syncViewport, 120));
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewport);
      window.visualViewport.addEventListener('scroll', syncViewport);
    }
  }

  bindNavigation() {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
      item.addEventListener('click', () => {
        const targetTab = item.dataset.tab;
        this.switchTab(targetTab);
      });
    });
  }

  switchTab(tabId) {
    this.currentTab = tabId;
    document.querySelector('.main-content').scrollTop=0;

    // Update bottom nav buttons
    document.querySelectorAll('.nav-item').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tabId);
      if(btn.dataset.tab===tabId)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');
    });

    // Update tab panes
    document.querySelectorAll('.tab-pane').forEach(pane => {
      pane.classList.remove('active');
    });

    const activePane = document.getElementById(`tab-${tabId}`);
    if (activePane) {
      activePane.classList.add('active');
    }

    // Toda vez que entrar em Safe-Spend (ou Carteiras), atualiza as cotações
    if (tabId === 'dashboard') {
      this.refreshRates(false);
    }

    this.refreshCurrentView();
  }

  async refreshRates(manual = false) {
    const headerBtn = document.getElementById('refresh-rates-header-btn');
    const heroBtn = document.getElementById('refresh-rates-hero-btn');
    const headerIcon = headerBtn ? headerBtn.querySelector('.refresh-icon') : null;
    const heroIcon = heroBtn ? heroBtn.querySelector('.refresh-icon') : null;
    const heroLabel = document.getElementById('refresh-rates-label');

    if (headerIcon) headerIcon.classList.add('spinning');
    if (heroIcon) heroIcon.classList.add('spinning');
    if (heroLabel) heroLabel.textContent = 'Atualizando...';

    const updated = await ratesEngine.fetchLiveRates({ force: manual });

    if (headerIcon) headerIcon.classList.remove('spinning');
    if (heroIcon) heroIcon.classList.remove('spinning');
    if (heroLabel) heroLabel.textContent = t('dash.refresh');

    if (manual && !updated) {
      this.showToast(navigator.onLine?'Cotações indisponíveis. Usando referência salva.':'Sem conexão. Usando referência salva.', 'error',
        {label:'Tentar de novo', action:()=>this.refreshRates(true)});
    }
  }

  refreshCurrentView() {
    document.body.classList.toggle('privacy-mode', Boolean(store.settings.privacyMode));
    if (this.currentTab === 'home') this.home.render();
    else if (this.currentTab === 'fastpad') {
      this.fastPad.render();
    } else if (this.currentTab === 'vaults') {
      this.vaultsView.render();
      this.dashboardView.renderMarketTicker();
    } else if (this.currentTab === 'dashboard') {
      const cached = this.dashboardView.render();
      this.enhancements?.renderReports(cached);

    } else if (this.currentTab === 'timeline') {
      this.timelineView.render();
    } else if (this.currentTab === 'payables') {
      this.payablesView.render();
      this.planner.renderAgenda();
    }
  }

  bindTopBar() {
    // Live Rates Refresh Button
    const refreshBtn = document.getElementById('refresh-rates-header-btn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        this.refreshRates(true);
      });
    }

    // Privacy Mode (Eye toggle)
    const privacyBtn = document.getElementById('privacy-toggle-btn');
    if (privacyBtn) {
      privacyBtn.addEventListener('click', () => {
        const isPrivate = store.togglePrivacyMode();
        document.body.classList.toggle('privacy-mode', isPrivate);
        privacyBtn.classList.toggle('active', isPrivate);
        privacyBtn.setAttribute('aria-pressed', String(isPrivate));
      });
    }

    // Settings / Backup button
    const settingsBtn = document.getElementById('settings-btn');
    if (settingsBtn) {
      settingsBtn.addEventListener('click', () => {
        this.modals.openSettingsModal();
      });
    }
  }

  // --- Lock Screen & Authentication Engine ---
  lockApp() {
    this.isLocked = true;
    this.activeToast?.dismiss();
    document.querySelectorAll('.kr-edit[open]').forEach(d=>d.close());
    document.getElementById('move-picker')?.close();
    document.getElementById('insights')?.close();
    document.getElementById('spaces-dialog')?.close();
    document.getElementById('family-dialog')?.close();
    this.enteredPin = '';
    const lockScreen = document.getElementById('lock-screen');
    const errorMsg = document.getElementById('lock-error-msg');
    const lockout = store.getPinLockoutStatus();
    if (errorMsg) {
      if (lockout.locked) {
        errorMsg.textContent = `Muitas tentativas incorretas. Aguarde ${lockout.remainingSec}s.`;
        errorMsg.classList.remove('hide');
      } else {
        errorMsg.classList.add('hide');
      }
    }
    this.updatePinDots();
    if (lockScreen) lockScreen.classList.remove('hide');
  }

  unlockApp() {
    this.isLocked = false;
    if(this.currentTab==='home')this.home.render();
    this.enteredPin = '';
    const lockScreen = document.getElementById('lock-screen');
    if (lockScreen) lockScreen.classList.add('hide');
    void this.localSync?.init();
    this.notificationsCenter.runEvaluation();
    this.notificationsCenter.openRequested();

  }

  updatePinDots() {
    const dots = document.querySelectorAll('.pin-dot');
    dots.forEach((dot, index) => {
      dot.classList.toggle('filled', index < this.enteredPin.length);
    });
  }

  async handlePinInput(digit) {
    if (!this.isLocked || this.isVerifyingPin) return;

    const errorMsg = document.getElementById('lock-error-msg');
    const lockoutBefore = store.getPinLockoutStatus();
    if (lockoutBefore.locked) {
      if (errorMsg) {
        errorMsg.textContent = `Muitas tentativas incorretas. Aguarde ${lockoutBefore.remainingSec}s.`;
        errorMsg.classList.remove('hide');
      }
      return;
    }
    if (errorMsg) errorMsg.classList.add('hide');

    if (digit === 'BACKSPACE') {
      this.enteredPin = this.enteredPin.slice(0, -1);
      this.updatePinDots();
      return;
    }

    if (this.enteredPin.length < 4 && /^\d$/.test(digit)) {
      clearTimeout(this._pinClearTimer);
      this.enteredPin += digit;
      this.updatePinDots();

      if (this.enteredPin.length === 4) {
        this.isVerifyingPin = true;
        try {
          const isValid = await store.verifyPin(this.enteredPin);
          if (isValid) {
            this.unlockApp();
          } else {
            const lockoutAfter = store.getPinLockoutStatus();
            if (errorMsg) {
              errorMsg.textContent = lockoutAfter.locked
                ? `Muitas tentativas incorretas. Aguarde ${lockoutAfter.remainingSec}s.`
                : 'PIN incorreto. Tente novamente.';
              errorMsg.classList.remove('hide');
            }
            const dotsContainer = document.getElementById('pin-dots-container');
            if (dotsContainer) {
              dotsContainer.style.animation = 'shakeLock 0.4s ease-in-out';
              setTimeout(() => {
                if (dotsContainer) dotsContainer.style.animation = '';
              }, 450);
            }
            clearTimeout(this._pinClearTimer);
            this._pinClearTimer = setTimeout(() => {
              this.enteredPin = '';
              this.updatePinDots();
            }, 600);
          }
        } catch (error) {
          console.error('PIN verification error:', error);
          this.enteredPin = '';
          this.updatePinDots();
          this.showToast('Não foi possível verificar o PIN.', 'error');
        } finally {
          this.isVerifyingPin = false;
        }
      }
    }
  }

  bindLockScreen() {
    const keypad = document.getElementById('pin-keypad-grid');
    if (keypad) {
      keypad.addEventListener('click', (e) => {
        const btn = e.target.closest('.pin-key-btn');
        if (!btn || !btn.dataset.key) return;
        this.handlePinInput(btn.dataset.key);
      });
    }

    window.addEventListener('keydown', (e) => {
      if (!this.isLocked) return;
      if (/^\d$/.test(e.key)) {
        this.handlePinInput(e.key);
      } else if (e.key === 'Backspace') {
        this.handlePinInput('BACKSPACE');
      }
    });
  }

  bindKeyboardShortcuts() {
    window.addEventListener('keydown', (e) => {
      // If locked, shortcuts are blocked
      if (this.isLocked) return;

      if (document.querySelector('dialog[open]')) return;
      // Escape closes modals
      if (e.key === 'Escape') {
        this.modals.closeAll();
        return;
      }

      if (document.getElementById('modal-backdrop')?.classList.contains('active')) return;

      const active = document.activeElement;
      const isEditing = active && (['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName) || active.isContentEditable);
      if (this.currentTab === 'fastpad' && !isEditing) {
        if (/^[0-9]$/.test(e.key)) {
          e.preventDefault();
          this.fastPad.handleKeyPress(e.key);
        } else if (e.key === '.' || e.key === ',') {
          e.preventDefault();
          this.fastPad.handleKeyPress('.');
        } else if (e.key === 'k' || e.key === 'K') {
          e.preventDefault();
          this.fastPad.handleKeyPress('000');
        } else if (e.key === 'Backspace') {
          e.preventDefault();
          this.fastPad.handleKeyPress('BACKSPACE');
        } else if (e.key === 'Enter' && active?.tagName!=='BUTTON') {
          e.preventDefault();
          this.fastPad.submitTransaction();
        }
      }
    });
  }

  bindLanguageSwitcher() {
    document.querySelectorAll('.lang-btn[data-lang]').forEach(btn => {
      btn.addEventListener('click', () => {
        store.setLanguage(btn.dataset.lang);
        this.showToast(t('toast.language_changed'), 'success');
      });
    });
  }

  syncLanguageUI() {
    const lang = getLanguage();
    document.querySelectorAll('.lang-btn[data-lang]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.lang === lang);
    });
    applyTranslations(document);
    this.planner.labels();
    this.timelineView.renderState();
    this.fastPad?.setTxTypeLabel?.();
    this.refreshCurrentView();
    this.maintenance?.renderReminder?.();
  }

  // Helper delegates to modals
  openAccountPicker(cb) {
    this.modals.openAccountPicker(cb);
  }

  openCurrencyPicker(codes, cb) {
    this.modals.openCurrencyPicker(codes, cb);
  }

  openAddAccountModal() {
    this.modals.openAddAccountModal();
  }

  openSwapModal() {
    this.fastPad.setTxType('SWAP');
  }

  openAddFixedExpenseModal() {
    this.modals.openAddFixedExpenseModal();
  }

  openCategoryManagerModal() {
    this.modals.openCategoryManagerModal();
  }

  showToast(message, type = 'success', options = {}) {
    const container = document.getElementById('toast-container');
    if (!container) return;
    if(this.isLocked && !String(message).includes('PIN'))return;
    const priorities={info:0,success:0,warning:1,error:2};
    if(this.activeToast && priorities[this.activeToast.type]>priorities[type]) return;
    this.activeToast?.dismiss();
    container.replaceChildren();
    const toast = document.createElement('div');
    toast.className = 'toast toast-' + type;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    Object.assign(toast.style, {display:'flex', alignItems:'center', gap:'8px', width:'100%', maxWidth:'100%', boxSizing:'border-box', touchAction:'none', pointerEvents:'auto', borderRadius:'20px', position:'relative', overflow:'hidden'});
    const icon = document.createElement('span');
    icon.textContent = type === 'error' ? '✕' : type === 'info' ? 'ℹ' : type === 'warning' ? '!' : '✓';
    const label = document.createElement('span');
    label.textContent = String(message);
    label.style.cssText = 'flex:1;min-width:0;overflow-wrap:anywhere';
    if (/Gs\.|\$|[0-9]+ [A-Z]{3}/.test(message)) label.className = 'sensitive-data';
    toast.append(icon,label);
    let timer, started, remaining = options.duration || (options.action ? 10000 : type === 'error' ? 6000 : type === 'warning' ? 4000 : 2000);
    const dismiss = () => { clearTimeout(timer); toast.remove(); if (this.activeToast?.element === toast) this.activeToast = null; };
    const line=document.createElement('i');
    line.className='kr-progress';toast.append(line);
    const progress=line.animate?.([{transform:'scaleX(1)'},{transform:'scaleX(0)'}],{duration:remaining,fill:'forwards'});
    const resume = () => { progress?.play();clearTimeout(timer); started = performance.now(); timer = setTimeout(dismiss, Math.max(0,remaining)); };
    const pause = () => { progress?.pause();clearTimeout(timer); if(started != null) remaining -= performance.now()-started; started = null; };
    if(options.action) {
      const btn = document.createElement('button');
      btn.type='button'; btn.className='toast-action'; btn.textContent=options.label||'Desfazer';
      btn.onclick=async()=>{dismiss();try{await options.action()}catch(error){this.showToast(error.message,'error')}};
      toast.append(btn);
    }
    const close = document.createElement('button');
    close.type='button'; close.textContent='×'; close.setAttribute('aria-label','Fechar notificação');
    close.style.cssText='flex:none;width:36px;height:36px;background:transparent;border:0;color:inherit;font-size:22px;cursor:pointer';
    close.onclick=dismiss; toast.append(close);
    let origin;
    toast.addEventListener('pointerdown', e=>{if(e.target.closest('button'))return;origin={x:e.clientX,y:e.clientY};toast.setPointerCapture(e.pointerId);pause()});
    toast.addEventListener('pointermove', e=>{if(!origin)return;const x=e.clientX-origin.x,y=Math.min(0,e.clientY-origin.y);toast.style.transform='translate('+x+'px,'+y+'px)'});
    const finish = e=>{if(!origin)return;const x=e.clientX-origin.x,y=e.clientY-origin.y;origin=null;if(Math.abs(x)>65||y< -45){dismiss();return}toast.style.transform='';resume()};
    toast.addEventListener('pointerup',finish);
    toast.addEventListener('pointercancel',()=>{origin=null;toast.style.transform='';resume()});
    toast.addEventListener('focusin',pause);
    toast.addEventListener('focusout',()=>{if(!origin)resume()});
    container.appendChild(toast);
    this.activeToast={element:toast,type,dismiss};
    resume();
  }
}

// Instantiate on DOM ready
document.addEventListener('DOMContentLoaded', async () => {
  if (activeSpace && !await prepareSpace(store)) return;
  window.app = new App();
  const launch = document.querySelector('.krono-launch');
  if (!launch) return;
  // Only show the short intro on a cold start of the installed app.
  const standalone = navigator.standalone || window.matchMedia('(display-mode: standalone)').matches;
  if (!standalone || performance.getEntriesByType('navigation')[0]?.type === 'reload' ||
      window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    launch.remove();
    return;
  }
  launch.classList.add('is-ready');
  launch.addEventListener('animationend', event => {
    if (event.target === launch) launch.remove();
  });
});

