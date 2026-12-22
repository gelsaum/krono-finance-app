import {ledgerStorage} from '../storage/space.js';
import { Movement } from './movement.js';
/* ==========================================================================
   FAST PAD CONTROLLER (FASTPAD.JS)
   Section 2.1 of Architecture: Input-First, < 3s Fast Logger
   ========================================================================== */

import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { escapeHtml, formatCurrency, formatTypingNumber } from '../utils/formatters.js';
import { NLPParser } from '../nlp.js';
import { tr, t } from '../utils/i18n.js';

/**
 * Enables smooth mouse drag-to-scroll and horizontal mouse wheel on any container
 */
function makeScrollableWithDrag(container) {
  if (!container) return;

  let isDown = false;
  let startX = 0;
  let scrollLeft = 0;
  let offsetLeft = 0;
  let hasMoved = false;
  let pendingX = null;
  let rafId = 0;

  container.addEventListener('mousedown', (e) => {
    isDown = true;
    hasMoved = false;
    offsetLeft = container.offsetLeft;
    startX = e.pageX - offsetLeft;
    scrollLeft = container.scrollLeft;
  });

  window.addEventListener('mouseup', () => {
    isDown = false;
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    pendingX = null;
  });

  container.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    pendingX = e.pageX;
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (!isDown || pendingX === null) return;
      const x = pendingX - offsetLeft;
      const walk = (x - startX) * 1.5;
      if (Math.abs(walk) > 4) {
        hasMoved = true;
      }
      container.scrollLeft = scrollLeft - walk;
    });
  });

  // Convert vertical mouse wheel into horizontal scroll
  container.addEventListener('wheel', (e) => {
    if (e.deltaY !== 0) {
      e.preventDefault();
      container.scrollLeft += e.deltaY * 0.9;
    }
  }, { passive: false });

  // Prevent selection click if user was dragging
  container.addEventListener('click', (e) => {
    if (hasMoved) {
      e.stopImmediatePropagation();
      hasMoved = false;
    }
  }, true);
}

const DEFAULT_QUICK_TAGS = ['#almoço', '#uber', '#mercado', '#viagem', '#combustível', '#trabalho'];
const SYSTEM_TAGS = new Set(['#ajuste', '#fatura', '#auto', '#extrato', '#gpay', '#gmail', '#swap', '#tarifa']);

export class FastPadController {
  constructor(app) {
    this.app = app;
    this.txType = 'EXPENSE';
    this.rawAmountStr = '0';
    this.pygExactOverride = false;
    this.selectedCurrency = store.settings.baseCurrency || 'PYG';
    this.selectedAccountId = null;
    this.selectedCategoryId = null;
    this.selectedTags = new Set();
    this.noteText = '';

    this.autoThousands=true;
    try { this.autoThousands=ledgerStorage.getItem('kr-auto-pyg')!=='off'; } catch {}
    const lang=document.querySelector('#settings-sheet .lang-switcher-card');
    if(lang){
      const box=document.createElement('label');
      box.className='settings-subcard';
      box.innerHTML='<span class="settings-subcard-title"><input id="auto-pyg" type="checkbox"> Multiplicar por 1.000 em guaranis</span><small class="muted">No teclado de Lançar, 25 vira Gs. 25.000. Desative para digitar valores exatos neste aparelho.</small>';
      lang.after(box);
      const toggle=box.querySelector('input');
      toggle.checked=this.autoThousands;
      toggle.onchange=()=>{
        if(this.selectedCurrency==='PYG' && Number(this.rawAmountStr)>0){
          toggle.checked=this.autoThousands;
          this.app.showToast('Limpe o valor digitado antes de mudar o teclado.','info');
          return;
        }
        try{ledgerStorage.setItem('kr-auto-pyg',toggle.checked?'on':'off');this.autoThousands=toggle.checked;}
        catch{toggle.checked=this.autoThousands;this.app.showToast('Não foi possível salvar a preferência.','error');}
      };
    }
    this.movement = new Movement(this);
    this.initDefaultAccount();
    this.bindEvents();
    this.render();
  }

  initDefaultAccount() {
    const defaultAcc = store.accounts.find(a => !a.archived && a.default_currency === this.selectedCurrency) || store.accounts.find(a=>!a.archived);
    this.selectedAccountId = defaultAcc?.id ?? null;
  }

  getSelectedAccount() {
    return store.accounts.find(a => a.id === this.selectedAccountId && !a.archived);
  }

  bindEvents() {
    // 1. Transaction Type Toggle
    const typeButtons = document.querySelectorAll('.tx-type-btn');
    typeButtons.forEach(btn => {
      btn.addEventListener('click', (e) => {
        const type = btn.dataset.type;
        this.setTxType(type);
      });
    });

    // 2. Numeric Keypad Buttons
    const keypad = document.getElementById('keypad-grid');
    if (keypad) {
      keypad.addEventListener('click', (e) => {
        const btn = e.target.closest('.keypad-btn');
        if (!btn) return;
        const key = btn.dataset.key;
        this.handleKeyPress(key);
      });
    }

    // 3. Category Carousel & Drag / Wheel Scroll
    document.getElementById('fastpad-manage-categories-btn')?.addEventListener('click', () => {
      this.app.modals.openCategoryManagerModal({ create: true });
    });
    const catCarousel = document.getElementById('category-carousel');
    if (catCarousel) {
      catCarousel.addEventListener('click', (e) => {
        const item = e.target.closest('.category-item');
        if (!item || !item.dataset.id) return;
        this.selectedCategoryId = item.dataset.id;
        catCarousel.querySelectorAll('.category-item[data-id]').forEach(el => {
          el.classList.toggle('active', el.dataset.id === this.selectedCategoryId);
        });
        item.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      });

      // Enable drag-to-scroll with mouse and mouse wheel
      makeScrollableWithDrag(catCarousel);

      // Arrow navigation buttons
      const scrollLeftBtn = document.getElementById('cat-scroll-left-btn');
      const scrollRightBtn = document.getElementById('cat-scroll-right-btn');
      if (scrollLeftBtn) {
        scrollLeftBtn.addEventListener('click', () => {
          catCarousel.scrollBy({ left: -180, behavior: 'smooth' });
        });
      }
      if (scrollRightBtn) {
        scrollRightBtn.addEventListener('click', () => {
          catCarousel.scrollBy({ left: 180, behavior: 'smooth' });
        });
      }
    }

    // Enable drag & wheel scroll on tag chips and delegate clicks for dynamic ordering
    const tagChipsRow = document.querySelector('.tag-chips-row');
    if (tagChipsRow) {
      makeScrollableWithDrag(tagChipsRow);
      tagChipsRow.addEventListener('click', (e) => {
        const chip = e.target.closest('.tag-chip');
        if (!chip) return;
        const tag = chip.dataset.tag;
        if (!tag) return;
        const tagLower = tag.toLowerCase();
        const existing = [...this.selectedTags].find(t => t.toLowerCase() === tagLower);
        if (existing) {
          this.selectedTags.delete(existing);
          chip.classList.remove('active');
        } else {
          this.selectedTags.add(tag);
          chip.classList.add('active');
        }
      });
    }

    // Toggle exact sub-1000 PYG mode when user taps the Auto ×1.000 hint
    const conversionEl = document.getElementById('visor-sub-conversion');
    if (conversionEl) {
      conversionEl.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('.pyg-exact-toggle');
        if (!toggleBtn) return;
        this.pygExactOverride = !this.pygExactOverride;
        this.renderVisor();
      });
    }

    // 5. Note Input
    const noteInput = document.getElementById('fastpad-note-input');
    if (noteInput) {
      noteInput.addEventListener('input', (e) => {
        this.noteText = e.target.value;
      });
    }

    // 6. Currency Selector Trigger
    const currencyBtn = document.getElementById('visor-currency-btn');
    if (currencyBtn) {
      currencyBtn.addEventListener('click', () => {
        const account = this.getSelectedAccount();
        if (!account) {
          this.app.openAddAccountModal();
          return;
        }
        this.app.openCurrencyPicker(store.getAccountCurrencies(account), (curr) => {
          if (!store.getAccountCurrencies(this.getSelectedAccount()).includes(curr)) return false;
          this.selectedCurrency = curr;
          this.pygExactOverride = false;
          this.renderVisor();
        });
      });
    }

    // 7. Account Pill Trigger
    const accountPill = document.getElementById('fastpad-account-pill');
    if (accountPill) {
      accountPill.addEventListener('click', () => {
        if (!store.accounts.some(a => !a.archived)) {
          this.app.openAddAccountModal();
          return;
        }
        this.app.openAccountPicker((acc) => {
          this.selectedAccountId = acc.id;
          this.selectedCurrency = acc.default_currency;
          this.pygExactOverride = false;
          this.renderContext();
          this.renderVisor();
        });
      });
    }

    // 8. Instant Submit Button
    const submitBtn = document.getElementById('fastpad-submit-btn');
    if (submitBtn) {
      submitBtn.addEventListener('click', () => this.submitTransaction());
    }

    // 9. NLP Input and Voice Button
    const nlpInput = document.getElementById('ai-nlp-input');
    if (nlpInput) {
      nlpInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          this.processNLP(nlpInput.value);
        }
      });
    }

    const micBtn = document.getElementById('mic-voice-btn');
    if (micBtn) {
      micBtn.addEventListener('click', () => this.handleVoiceInput());
    }

    const onboardStep1 = document.getElementById('fastpad-onboard-step1');
    if (onboardStep1) {
      onboardStep1.addEventListener('click', () => this.app.openAddAccountModal());
    }
    const onboardStep2 = document.getElementById('fastpad-onboard-step2');
    if (onboardStep2) {
      onboardStep2.addEventListener('click', () => this.app.modals.openCategoryManagerModal());
    }
  }

  setTxTypeLabel() {
    const labelEl = document.getElementById('fastpad-submit-label');
    if (!labelEl) return;
    if (this.txType === 'EXPENSE') labelEl.textContent = t('fastpad.submit_expense');
    else if (this.txType === 'INCOME') labelEl.textContent = t('fastpad.submit_income');
    else if (this.txType === 'SWAP') this.movement.refresh();
    else labelEl.textContent = t('fastpad.submit_default');
  }

  setTxType(type) {
    if(type==='SWAP' && this.txType==='SWAP')return;
    if(this.txType==='SWAP') this.movement.exit();
    this.txType = type;
    document.querySelectorAll('.tx-type-btn').forEach(b => {
      b.classList.toggle('active', b.dataset.type === type);
    });

    const submitBtn = document.getElementById('fastpad-submit-btn');
    if (submitBtn) {
      submitBtn.classList.remove('btn-expense', 'btn-income', 'btn-swap');
      if (type === 'EXPENSE') submitBtn.classList.add('btn-expense');
      else if (type === 'SWAP') submitBtn.classList.add('btn-swap');
    }
    if(type==='SWAP') return this.movement.enter();
    this.setTxTypeLabel();
    this.renderVisor();
    this.renderContext();
  }

  handleKeyPress(key) {
    if(this.txType==='SWAP') return this.movement.key(key);
    // Tactile vibration if supported
    if (navigator.vibrate) navigator.vibrate(12);

    if (key === 'BACKSPACE') {
      if (this.rawAmountStr.length <= 1) {
        this.rawAmountStr = '0';
        this.pygExactOverride = false;
      } else {
        this.rawAmountStr = this.rawAmountStr.slice(0, -1);
      }
    } else if (key === 'CLEAR') {
      this.rawAmountStr = '0';
      this.pygExactOverride = false;
    } else if (key === '.') {
      if (this.selectedCurrency === 'PYG') return;
      if (!this.rawAmountStr.includes('.')) {
        this.rawAmountStr += '.';
      }
    } else if (key === '000') {
      if (this.rawAmountStr !== '0' && this.rawAmountStr.length < 13) {
        if (!this.rawAmountStr.includes('.')) {
          this.rawAmountStr += '000';
        } else {
          const val = parseFloat(this.rawAmountStr) || 0;
          const scaled = Number((val * 1000).toPrecision(12));
          this.rawAmountStr = String(scaled);
        }
      }
    } else if (key === '00') {
      if (this.rawAmountStr !== '0' && this.rawAmountStr.length < 13) {
        this.rawAmountStr += '00';
      }
    } else {
      // Numbers 0-9
      if (this.rawAmountStr === '0') {
        this.rawAmountStr = key;
      } else if (this.rawAmountStr.length < 15) {
        this.rawAmountStr += key;
      }
    }

    this.renderVisor();
  }

  isAutoPygThousands() {
    if (!this.autoThousands || this.selectedCurrency !== 'PYG' || this.pygExactOverride || this.rawAmountStr.includes('.')) {
      return false;
    }
    const raw = parseFloat(this.rawAmountStr) || 0;
    return raw > 0 && raw < 1000;
  }

  getNumericAmount() {
    const raw = parseFloat(this.rawAmountStr) || 0;
    return this.isAutoPygThousands() ? raw * 1000 : raw;
  }

  renderVisor() {
    const visorEl = document.getElementById('visor-amount-text');
    const currencyEl = document.getElementById('visor-currency-label');
    const conversionEl = document.getElementById('visor-sub-conversion');

    if (currencyEl) currencyEl.textContent = this.selectedCurrency;

    const autoPyg = this.isAutoPygThousands();
    if (visorEl) {
      // Format with thousand separator points for readability while typing!
      const typedFormatted = formatTypingNumber(this.rawAmountStr, this.selectedCurrency);
      if (autoPyg) {
        visorEl.innerHTML = `${escapeHtml(typedFormatted)}<span class="visor-ghost-zeros">.000</span>`;
      } else {
        visorEl.textContent = typedFormatted;
      }
      visorEl.className = 'visor-amount sensitive-data';
      if (this.txType === 'EXPENSE') visorEl.classList.add('active-expense');
      else if (this.txType === 'INCOME') visorEl.classList.add('active-income');
      else visorEl.classList.add('active-swap');
    }

    if (conversionEl) {
      const num = this.getNumericAmount();
      const raw = parseFloat(this.rawAmountStr) || 0;
      if (this.selectedCurrency !== store.settings.baseCurrency && num > 0) {
        const converted = ratesEngine.convert(num, this.selectedCurrency, store.settings.baseCurrency);
        const exactBtn = autoPyg ? ' <button type="button" class="pyg-exact-toggle">Auto ×1.000 (exato)</button>' : '';
        conversionEl.innerHTML = `≈ ${formatCurrency(converted, store.settings.baseCurrency)} <span class="badge-mini">Cotação Atual</span>${exactBtn}`;
        conversionEl.classList.remove('hide');
      } else if (autoPyg) {
        conversionEl.innerHTML = `<button type="button" class="pyg-exact-toggle">Auto ×1.000 • tocar p/ exato (Gs. ${escapeHtml(String(raw))})</button>`;
        conversionEl.classList.remove('hide');
      } else if (this.autoThousands && this.selectedCurrency === 'PYG' && this.pygExactOverride && raw > 0 && raw < 1000) {
        conversionEl.innerHTML = `<button type="button" class="pyg-exact-toggle">Valor exato • tocar p/ usar ×1.000</button>`;
        conversionEl.classList.remove('hide');
      } else {
        conversionEl.classList.add('hide');
      }
    }
  }

  renderContext() {
    this.recentEntries();
    const hasActiveAccount = store.accounts.some(a => !a.archived);
    const onboardingBanner = document.getElementById('fastpad-onboarding-banner');
    if (onboardingBanner) {
      onboardingBanner.hidden = hasActiveAccount;
    }
    const submitBtn = document.getElementById('fastpad-submit-btn');
    if (submitBtn) {
      submitBtn.classList.toggle('is-muted', !hasActiveAccount);
    }

    const pill = document.getElementById('fastpad-account-name');
    const installmentControl=document.getElementById('installment-control');
    if(installmentControl) installmentControl.hidden=this.txType!=='EXPENSE'||store.accounts.find(a=>a.id===this.selectedAccountId)?.type!=='CREDIT_CARD';
    const acc = store.accounts.find(a => a.id === this.selectedAccountId);
    if (pill) {
      if (!acc) {
        pill.textContent = t('fastpad.create_account');
      } else if (acc.type === 'CREDIT_CARD') {
        const limit = acc.credit_limit || 0;
        const invoice = acc.invoice_amount || 0;
        const available = Math.max(0, limit - invoice);
        pill.textContent = store.settings.privacyMode?acc.name:`${acc.name} • ${t('vaults.free')} ${formatCurrency(available, acc.default_currency)}`;
      } else {
        pill.textContent = acc.name;
      }
    }
  }

  getCategoryUsageMap() {
    const counts = new Map();
    for (const tx of store.transactions) {
      if (tx.adjustment || !tx.category_id) continue;
      counts.set(tx.category_id, (counts.get(tx.category_id) || 0) + 1);
    }
    return counts;
  }

  getSortedTags() {
    const counts = new Map();
    const displayLabels = new Map();
    const order = new Map();
    let seq = 0;

    for (const def of DEFAULT_QUICK_TAGS) {
      const key = def.toLowerCase();
      counts.set(key, 0);
      displayLabels.set(key, def);
      order.set(key, seq++);
    }

    for (const tx of store.transactions) {
      if (tx.adjustment || !Array.isArray(tx.tags)) continue;
      for (const raw of tx.tags) {
        const clean = String(raw || '').trim();
        if (!clean) continue;
        const normalized = (clean.startsWith('#') ? clean : `#${clean}`).toLowerCase();
        if (SYSTEM_TAGS.has(normalized)) continue;
        if (!displayLabels.has(normalized)) {
          displayLabels.set(normalized, clean.startsWith('#') ? clean : `#${clean}`);
          order.set(normalized, seq++);
        }
        counts.set(normalized, (counts.get(normalized) || 0) + 1);
      }
    }

    for (const sel of this.selectedTags) {
      const key = sel.toLowerCase();
      if (!displayLabels.has(key)) {
        displayLabels.set(key, sel);
        counts.set(key, 0);
        order.set(key, seq++);
      }
    }

    return [...displayLabels.keys()]
      .sort((a, b) => (counts.get(b) - counts.get(a)) || (order.get(a) - order.get(b)))
      .slice(0, 12)
      .map(key => displayLabels.get(key));
  }

  renderTags() {
    const row = document.querySelector('.tag-chips-row');
    if (row) row.innerHTML = '';
  }

  renderCategories() {
    const container = document.getElementById('category-carousel');
    if (!container) return;

    if (!store.categories.some(c => c.id === this.selectedCategoryId)) {
      this.selectedCategoryId = store.categories[0]?.id || null;
    }

    const usage = this.getCategoryUsageMap();
    const sortedCategories = store.categories
      .map((cat, idx) => ({ cat, idx, count: usage.get(cat.id) || 0 }))
      .sort((a, b) => (b.count - a.count) || (a.idx - b.idx))
      .map(entry => entry.cat);

    const itemsHtml = sortedCategories.map(cat => `
      <button type="button" class="category-item ${cat.id === this.selectedCategoryId ? 'active' : ''}" data-id="${escapeHtml(cat.id)}">
        <span class="cat-icon">${escapeHtml(cat.icon)}</span>
        <span>${escapeHtml(cat.name)}</span>
      </button>
    `).join('');

    container.innerHTML = itemsHtml;
  }

  submitTransaction() {
    if (this.txType === 'SWAP') {
      this.movement.submit();
      return;
    }
    const account = this.getSelectedAccount();
    if (!account) {
      this.app.showToast(t('fastpad.need_account'), 'info');
      this.app.openAddAccountModal();
      return;
    }
    if (!store.getAccountCurrencies(account).includes(this.selectedCurrency)) {
      this.app.showToast(t('fastpad.currency_unavailable', { currency: this.selectedCurrency, account: account.name }), 'error');
      return;
    }
    const amount = this.getNumericAmount();
    if (!Number.isFinite(amount) || amount <= 0) {
      this.app.showToast('Digite um valor maior que zero!', 'error');
      return;
    }

    const txData = {
      ...this.links,
      tx_type: this.txType,
      account_from_id: this.txType === 'INCOME' ? null : this.selectedAccountId,
      account_to_id: this.txType === 'INCOME' ? this.selectedAccountId : null,
      asset_from: this.selectedCurrency,
      amount_from: amount,
      asset_to: this.selectedCurrency,
      amount_to: amount,
      category_id: store.categories.find(c => c.id === this.selectedCategoryId)?.id || null,
      tags: [],
      note: this.noteText || (this.txType === 'INCOME' ? 'Receita' : 'Despesa')
    };

    if(txData.litres&&(this.txType!=='EXPENSE'||Number(document.getElementById('fastpad-installments')?.value||1)>1||!txData.asset_id)){
      return this.app.showToast('Confira o abastecimento. Use uma despesa à vista vinculada ao veículo.','warning');
    }
    let saved;
    try {
      const count=Number(document.getElementById('fastpad-installments')?.value||1);
      if(account.type==='CREDIT_CARD'&&this.txType==='EXPENSE'&&count>1)store.addInstallments(txData,count);else saved=store.addTransaction(txData);
      const selector=document.getElementById('fastpad-installments');if(selector)selector.value='1';
    }
    catch (error) { this.app.showToast(error.message, 'error'); return; }

    // Reset Fast Pad to 0 in < 3 seconds
    this.rawAmountStr = '0';
    this.pygExactOverride = false;
    this.noteText = '';
    this.selectedTags.clear();
    const noteInput = document.getElementById('fastpad-note-input');
    this.resetLinks?.();
    if (noteInput) noteInput.value = '';
    this.renderCategories();
    this.renderTags();
    this.renderVisor();

    // Haptic & Success Toast
    if (navigator.vibrate) navigator.vibrate([30, 50, 30]);
    this.app.showToast(tr('Lançamento salvo.','Movimiento guardado.','Entry saved.'), 'success',saved?this.undoEntry(saved):{label:'Ver parcelas',action:()=>this.app.switchTab('timeline')});
  }

  undoEntry(tx){
    const snapshot=JSON.stringify(tx);
    return {label:tr('Desfazer','Deshacer','Undo'), action:()=>{
      if(JSON.stringify(store.transactions.find(t=>t.id===tx.id))!==snapshot)throw Error('O lançamento mudou. Confira o extrato.');
      store.deleteTransaction(tx.id);
      this.app.showToast('Lançamento desfeito.');
    }};
  }

  processNLP(text) {
    if (!text.trim()) return;
    const parsed = NLPParser.parse(text);
    if (!parsed) return;

    const account = parsed.account_from_id
      ? store.accounts.find(a => a.id === parsed.account_from_id && !a.archived)
      : this.getSelectedAccount();
    const currency = parsed.asset_from || (parsed.account_from_id ? account?.default_currency : this.selectedCurrency);
    if (parsed.tx_type !== 'SWAP') {
      if (!account) {
        this.app.showToast(t('fastpad.need_account'), 'info');
        return;
      }
      if (!store.getAccountCurrencies(account).includes(currency)) {
        this.app.showToast(t('fastpad.currency_unavailable', { currency, account: account.name }), 'error');
        return;
      }
    }
    if (parsed.tx_type && parsed.tx_type!=='SWAP') this.setTxType(parsed.tx_type);
    if (account && store.getAccountCurrencies(account).includes(currency)) {
      this.selectedCurrency = currency;
    }
    if (parsed.amount_from) {
      const amtStr = parsed.amount_from < 1e-6 || String(parsed.amount_from).includes('e')
        ? parsed.amount_from.toFixed(8).replace(/0+$/, '').replace(/\.$/, '')
        : String(parsed.amount_from);
      this.rawAmountStr = amtStr;
      this.pygExactOverride = this.selectedCurrency === 'PYG' && parsed.amount_from > 0 && parsed.amount_from < 1000;
    }
    if (parsed.account_from_id) {
      this.selectedAccountId = parsed.account_from_id;
    }
    if (parsed.category_id) {
      this.selectedCategoryId = parsed.category_id;
    }
    if (parsed.tags && parsed.tags.length > 0) {
      parsed.tags.forEach(t => this.selectedTags.add(t));
    }
    if (parsed.note) {
      this.noteText = parsed.note;
      const noteInput = document.getElementById('fastpad-note-input');
      if (noteInput) noteInput.value = parsed.note;
    }

    if(parsed.tx_type==='SWAP') return this.setTxType('SWAP');
    this.renderCategories();
    this.renderTags();
    this.renderContext();
    this.renderVisor();

    this.app.showToast('Comando de voz/texto interpretado com sucesso!', 'info');
  }

  handleVoiceInput() {
    const micBtn = document.getElementById('mic-voice-btn');
    const nlpInput = document.getElementById('ai-nlp-input');

    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;

    if (!SpeechRecognition) {
      // Fallback demo simulator: pick one of realistic prompts
      const prompts = [
        "Almoço 45 mil guaranis banco Atlas",
        "Gasolina 50 dólares no Itaú #viagem",
        "Uber 32 reais no Nubank #trabalho",
        "Recebi 4200 reais de salario no Itau"
      ];
      const randomPrompt = prompts[Math.floor(Math.random() * prompts.length)];
      if (nlpInput) nlpInput.value = randomPrompt;
      this.processNLP(randomPrompt);
      return;
    }

    try {
      const recognition = new SpeechRecognition();
      recognition.lang = 'pt-BR';
      recognition.interimResults = false;

      micBtn.classList.add('recording');
      this.app.showToast('Ouvindo comando de voz...', 'info');

      recognition.onresult = (event) => {
        micBtn.classList.remove('recording');
        const transcript = event.results[0][0].transcript;
        if (nlpInput) nlpInput.value = transcript;
        this.processNLP(transcript);
      };

      recognition.onerror = () => {
        micBtn.classList.remove('recording');
        this.app.showToast('Microfone não capturou áudio. Usando simulação.', 'error');
        this.processNLP("Almoço 45 mil guaranis banco Atlas");
      };

      recognition.onend = () => {
        micBtn.classList.remove('recording');
      };

      recognition.start();
    } catch (e) {
      micBtn.classList.remove('recording');
      this.processNLP("Almoço 45 mil guaranis banco Atlas");
    }
  }

  recentEntries(){
    let list=document.getElementById('kr-recent');
    if(!list){
      list=document.createElement('div');list.id='kr-recent';
      document.querySelector('.ai-nlp-bar').after(list);
    }
    list.replaceChildren();
    const seen=new Set();
    for(const tx of store.transactions){
      if(tx.tx_type!==this.txType||tx.adjustment||tx.installment_group||tx.subscription_id||tx.fixed_expense_id||tx.payable_id||tx.receivable_id)continue;
      const income=tx.tx_type==='INCOME', account=income?tx.account_to_id:tx.account_from_id;
      const currency=income?tx.asset_to:tx.asset_from, value=income?tx.amount_to:tx.amount_from;
      if(account!==this.selectedAccountId||currency!==this.selectedCurrency||!value||!tx.note||seen.has(tx.note))continue;
      seen.add(tx.note);
      const btn=document.createElement('button');
      btn.type='button';btn.textContent=tx.note+' · '+formatCurrency(value,currency);
      btn.onclick=()=>{
        this.resetLinks?.();
        this.rawAmountStr=String(value);this.pygExactOverride=currency==='PYG'&&value<1000;
        this.noteText=tx.note;document.getElementById('fastpad-note-input').value=tx.note;
        if(store.categories.some(c=>c.id===tx.category_id))this.selectedCategoryId=tx.category_id;
        if(this.links&&store.properties.some(p=>p.id===tx.asset_id&&p.status==='active')){
          this.links.asset_id=tx.asset_id;
          this.refreshLinks?.();
        }
        this.renderCategories();this.renderVisor();
      };
      list.append(btn);if(seen.size===3)break;
    }
  }

  render() {
    if(this.txType==='SWAP')return this.movement.refresh();
    if (!this.getSelectedAccount()) this.initDefaultAccount();
    const account = this.getSelectedAccount();
    if (account && !store.getAccountCurrencies(account).includes(this.selectedCurrency)) {
      this.selectedCurrency = account.default_currency;
      this.rawAmountStr = '0';
      this.pygExactOverride = false;
    }
    this.renderCategories();
    this.renderTags();
    this.renderContext();
    this.renderVisor();
  }
}
