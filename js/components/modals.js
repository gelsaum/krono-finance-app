import { accountStorage as localStorage, cloudMode, familyId } from '../storage/account.js';
/* ==========================================================================
   MODALS CONTROLLER (MODALS.JS)
   Account Picker, Currency Picker, New Account, Swap, Categories & Backup
   ========================================================================== */

import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { escapeHtml, formatCurrency, parseFlexibleNumber } from '../utils/formatters.js';
import { t } from '../utils/i18n.js';
import { optionsHtml } from '../utils/domHelpers.js';

/**
 * Attaches real-time thousand separator dots to a text/number input
 * e.g. typing 2500000 formats dynamically to 2.500.000
 */
function attachThousandSeparator(inputEl) {
  if (!inputEl) return;
  inputEl.addEventListener('input', (e) => {
    const rawDigits = e.target.value.replace(/\D/g, '');
    if (!rawDigits) {
      e.target.value = '';
      return;
    }
    e.target.value = rawDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  });
}

function parseFormattedNumber(val) {
  if (!val) return 0;
  return parseFloat(String(val).replace(/\./g, '')) || 0;
}

export class ModalsController {
  constructor(app) {
    this.app = app;
    this.bindBackdropEvents();
    this.bindAddAccountForm();
    this.bindSwapForm();
    this.bindSettingsModal();
    this.bindSetPinForm();
    this.bindCustomCryptoManager();
    this.bindFixedExpenseForm();
    this.bindCategoryForm();
  }

  bindBackdropEvents() {
    const backdrop = document.getElementById('modal-backdrop');
    if (backdrop) {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          this.closeAll();
        }
      });
    }

    document.querySelectorAll('.sheet-close-btn').forEach(btn => {
      btn.addEventListener('click', () => this.closeAll());
    });
  }

  openSheet(sheetId) {
    clearTimeout(this.closeTimer);
    const backdrop = document.getElementById('modal-backdrop');
    document.querySelectorAll('.bottom-sheet').forEach(s => s.classList.add('hide'));
    const target = document.getElementById(sheetId);
    if (target) {
      target.classList.remove('hide');
      backdrop.classList.add('active');
    }
  }

  closeAll() {
    clearTimeout(this.closeTimer);
    const backdrop = document.getElementById('modal-backdrop');
    if (backdrop) backdrop.classList.remove('active');
    this.closeTimer = setTimeout(() => {
      document.querySelectorAll('.bottom-sheet').forEach(s => s.classList.add('hide'));
    }, 250);
  }

  // --- 1. Account Picker ---
  openAccountPicker(onSelect) {
    const container = document.getElementById('account-picker-list');
    if (!container) return;

    // Direct button at top of picker to register a new account/bank
    const headerBtnHtml = `
      <button id="btn-picker-add-account" class="btn-primary" style="grid-column: span 2; margin-bottom: 6px; padding: 10px 14px; font-size: 0.86rem; gap: 6px;">
        <span>＋</span> <span>${escapeHtml(t('modals.add_new_account'))}</span>
      </button>
    `;

    container.innerHTML = headerBtnHtml + store.accounts.filter(a=>!a.archived).map(acc => {
      let balanceDisplay = '';
      if (acc.type === 'CREDIT_CARD') {
        const limit = acc.credit_limit || 0;
        const invoice = acc.invoice_amount || 0;
        const available = Math.max(0, limit - invoice);
        balanceDisplay = `<span style="color: var(--emerald-neon); font-weight: 700;">${escapeHtml(t('modals.free_label'))} ${formatCurrency(available, acc.default_currency)}</span> • <span style="color: var(--rose-neon);">${escapeHtml(t('modals.invoice_label'))} ${formatCurrency(invoice, acc.default_currency)}</span>`;
      } else {
        const balanceEntries = Object.entries(acc.balances || {});
        balanceDisplay = balanceEntries[0] ? formatCurrency(balanceEntries[0][1], balanceEntries[0][0]) : '';
      }

      return `
        <button type="button" class="picker-item-btn" data-id="${escapeHtml(acc.id)}" style="width: 100%; text-align: left; font: inherit;">
          <div class="account-icon-wrapper" style="width: 32px; height: 32px; font-size: 0.9rem;">
            ${acc.type === 'CRYPTO_WALLET' ? '🪙' : (acc.type === 'CREDIT_CARD' ? '💳' : '🏦')}
          </div>
          <div>
            <div style="font-weight: 700; font-size: 0.85rem;">${escapeHtml(acc.name)}</div>
            <div style="font-size: 0.72rem; color: var(--text-muted);">${balanceDisplay}</div>
          </div>
        </button>
      `;
    }).join('');

    container.onclick = (e) => {
      const addBtn = e.target.closest('#btn-picker-add-account');
      if (addBtn) {
        this.openAddAccountModal();
        return;
      }
      const item = e.target.closest('.picker-item-btn');
      if (!item) return;
      const acc = store.accounts.find(a => a.id === item.dataset.id);
      if (acc && onSelect) {
        if (onSelect(acc) === false) return;
        this.closeAll();
      }
    };

    this.openSheet('account-picker-sheet');
  }

  // --- 2. Currency Picker ---
  openCurrencyPicker(codes, onSelect) {
    const container = document.getElementById('currency-picker-list');
    if (!container || !codes.length) return;

    const currencies = [
      { code: 'PYG', name: 'Guarani Paraguaio', sym: 'Gs.' },
      { code: 'USD', name: 'Dólar Americano', sym: '$' },
      { code: 'BRL', name: 'Real Brasileiro', sym: 'R$' },
      { code: 'EUR', name: 'Euro', sym: '€' },
      { code: 'USDT', name: 'Tether USD', sym: 'USDT' },
      { code: 'BTC', name: 'Bitcoin', sym: '₿' },
      { code: 'ETH', name: 'Ethereum', sym: 'Ξ' },
      { code: 'SOL', name: 'Solana', sym: 'SOL' }
    ];

    const options = codes.map(code => currencies.find(currency => currency.code === code) || {
      code, name: store.customCurrencies.find(currency => currency.symbol === code)?.name || code, sym: ''
    });
    container.innerHTML = options.map(c => `
      <div class="picker-item-btn" data-code="${escapeHtml(c.code)}">
        <div style="font-family: var(--font-mono); font-weight: 800; font-size: 1.1rem; color: var(--cyan-neon);">${escapeHtml(c.code)}</div>
        <div>
          <div style="font-weight: 600; font-size: 0.85rem;">${escapeHtml(c.name)}</div>
          <div style="font-size: 0.72rem; color: var(--text-muted);">${escapeHtml(c.sym)}</div>
        </div>
      </div>
    `).join('');

    container.onclick = (e) => {
      const item = e.target.closest('.picker-item-btn');
      if (!item) return;
      const code = item.dataset.code;
      if (!codes.includes(code) || onSelect(code) === false) return;
      this.closeAll();
    };

    this.openSheet('currency-picker-sheet');
  }

  // --- 3. Add Account Form ---
  updateAccountCurrencyOptions(type = 'FIAT_BANK') {
    const currSelect = document.getElementById('new-acc-currency');
    if (!currSelect) return;

    const list = store.getAvailableCurrencies(type);
    let html = list.map(c => `<option value="${escapeHtml(c.symbol)}">${escapeHtml(c.name)}</option>`).join('');

    if (type === 'CRYPTO_WALLET') {
      html += `<option value="__NEW_CRYPTO__">➕ Criar Nova Criptomoeda...</option>`;
    }

    currSelect.innerHTML = html;

    // Se for fiat e tiver moeda base do usuário, seleciona como padrão
    if (type !== 'CRYPTO_WALLET') {
      currSelect.value = store.settings.baseCurrency || 'PYG';
    } else {
      currSelect.value = 'BTC';
    }
  }

  bindAddAccountForm() {
    const form = document.getElementById('add-account-form');
    if (!form) return;

    const balanceInput = document.getElementById('new-acc-balance');
    const typeSelect = document.getElementById('new-acc-type');
    const currSelect = document.getElementById('new-acc-currency');
    const limitGroup = document.getElementById('new-acc-credit-card-fields');
    const balanceLabel = document.getElementById('new-acc-balance-label');
    const customFields = document.getElementById('new-crypto-custom-fields');
    const btnFetchPrice = document.getElementById('btn-fetch-crypto-price');

    // Ao mudar o tipo de conta (Banco, Cripto, Cartão, Dinheiro)
    if (typeSelect) {
      typeSelect.addEventListener('change', () => {
        const type = typeSelect.value;
        const isCard = type === 'CREDIT_CARD';
        this.updateAccountCurrencyOptions(type);
        this.updateAccountGroupOptions(type);

        if (limitGroup) {
          limitGroup.classList.toggle('hide', !isCard);
        }

        if (balanceLabel) {
          balanceLabel.textContent = isCard ? 'Fatura Atual / Valor Devedor' : 'Saldo Inicial';
        }

        if (customFields) {
          customFields.classList.add('hide');
        }

        if (balanceInput) {
          if (isCard) balanceInput.placeholder = 'Ex: 0 ou 1.250.000';
          else if (type === 'CRYPTO_WALLET') balanceInput.placeholder = 'Ex: 0,0058';
          else balanceInput.placeholder = 'Ex: 1.500.000';
        }

        const balanceHint = document.getElementById('new-acc-balance-hint');
        if (balanceHint) {
          if (isCard) balanceHint.textContent = t('account.hint_card');
          else if (type === 'CRYPTO_WALLET') balanceHint.textContent = t('account.hint_crypto');
          else balanceHint.textContent = t('account.hint_fiat');
        }
      });
    }

    // Ao mudar a moeda selecionada
    if (currSelect) {
      currSelect.addEventListener('change', () => {
        const isNewCrypto = currSelect.value === '__NEW_CRYPTO__';
        if (customFields) {
          customFields.classList.toggle('hide', !isNewCrypto);
        }
        if (isNewCrypto) {
          const symInput = document.getElementById('custom-crypto-symbol');
          if (symInput) symInput.focus();
        }
      });
    }

    // Buscar cotação em tempo real na Binance
    if (btnFetchPrice) {
      btnFetchPrice.addEventListener('click', async () => {
        const symInput = document.getElementById('custom-crypto-symbol');
        const priceInput = document.getElementById('custom-crypto-price');
        const sym = (symInput?.value || '').trim().toUpperCase();

        if (!/^[A-Z0-9]{2,20}$/.test(sym)) {
          this.app.showToast('Digite o Ticker da moeda (ex: ADA, NEAR, XRP) para buscar!', 'error');
          return;
        }

        btnFetchPrice.disabled = true;
        btnFetchPrice.textContent = 'Buscando na Binance...';
        let price = null;
        try {
          price = await ratesEngine.fetchSingleCryptoPrice(sym, { silent: true });
        } finally {
          btnFetchPrice.disabled = false;
          btnFetchPrice.textContent = '🔍 Buscar Preço na Binance';
        }

        if (price) {
          if (priceInput) {
            priceInput.value = price >= 1 ? price.toFixed(2) : price.toFixed(6);
          }
          this.app.showToast(`Preço encontrado na Binance: $${price} USD!`, 'success');
        } else {
          this.app.showToast(`Não encontramos ${sym}USDT na Binance. Digite a cotação estimada em USD.`, 'info');
        }
      });
    }

    // Submissão do formulário
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('new-acc-name').value.trim();
      const type = typeSelect ? typeSelect.value : 'FIAT_BANK';
      let currency = currSelect ? currSelect.value : 'BRL';
      const balance = parseFlexibleNumber(document.getElementById('new-acc-balance').value, currency);
      const creditLimit = parseFlexibleNumber(document.getElementById('new-acc-limit')?.value || '5000000');
      const dueDay = parseInt(document.getElementById('new-acc-due-day')?.value, 10) || 15;
      const closingDay = parseInt(document.getElementById('new-acc-closing-day')?.value, 10) || (dueDay > 7 ? dueDay - 7 : 28);

      if (!name) return;
      if (!Number.isFinite(balance) || balance < 0 || !Number.isFinite(creditLimit) || creditLimit <= 0) {
        this.app.showToast('Informe valores válidos para saldo e limite.', 'error');
        return;
      }

      // Se for criação de nova criptomoeda
      if (currency === '__NEW_CRYPTO__' || (customFields && !customFields.classList.contains('hide'))) {
        const sym = (document.getElementById('custom-crypto-symbol')?.value || '').trim().toUpperCase();
        const cryptoName = (document.getElementById('custom-crypto-name')?.value || '').trim() || sym;
        const cryptoPrice = parseFlexibleNumber(document.getElementById('custom-crypto-price')?.value, 'USD');

        if (!/^[A-Z0-9]{2,20}$/.test(sym) || ['USD','BRL','PYG','EUR'].includes(sym)) {
          this.app.showToast('Informe o símbolo/ticker da nova criptomoeda (ex: ADA)!', 'error');
          return;
        }

        if (!Number.isFinite(cryptoPrice) || cryptoPrice <= 0) {
          this.app.showToast('Informe um preço válido.', 'error');
          return;
        }
        store.addCustomCurrency({
          symbol: sym,
          name: cryptoName,
          priceUsd: cryptoPrice
        });

        currency = sym;
      }

      store.addAccount({
        name,
        type,
        default_currency: currency,
        initial_balance: balance,
        credit_limit: creditLimit,
        due_day: dueDay,
        closing_day: closingDay,
        institution_group_id: document.getElementById('new-acc-group')?.value || null
      });

      form.reset();
      if (customFields) customFields.classList.add('hide');
      if (limitGroup) limitGroup.classList.add('hide');
      this.closeAll();
      this.app.showToast(`Conta "${name}" cadastrada com sucesso!`, 'success');
    });
  }

  updateAccountGroupOptions(type) {
    const groupSelect = document.getElementById('new-acc-group');
    if (!groupSelect || typeof store.getInstitutionGroups !== 'function') return;
    const cat = type === 'CRYPTO_WALLET' ? 'CRYPTO' : (type === 'CREDIT_CARD' ? 'CREDIT_CARD' : 'FIAT');
    const groups = store.getInstitutionGroups(cat);
    groupSelect.innerHTML = '<option value="">Sem instituição (avulsa)</option>' + groups.map(g => `<option value="${escapeHtml(g.id)}">${escapeHtml(g.name)}</option>`).join('');
  }

  openAddAccountModal(defaultType = null) {
    const typeSelect = document.getElementById('new-acc-type');
    if (typeSelect && defaultType) {
      typeSelect.value = defaultType;
    }
    const type = typeSelect ? typeSelect.value : 'FIAT_BANK';
    this.updateAccountCurrencyOptions(type);
    this.updateAccountGroupOptions(type);

    const customFields = document.getElementById('new-crypto-custom-fields');
    if (customFields) customFields.classList.add('hide');

    const limitGroup = document.getElementById('new-acc-credit-card-fields');
    if (limitGroup) limitGroup.classList.toggle('hide', type !== 'CREDIT_CARD');

    const balanceLabel = document.getElementById('new-acc-balance-label');
    if (balanceLabel) balanceLabel.textContent = type === 'CREDIT_CARD' ? 'Fatura Atual / Valor Devedor' : 'Saldo Inicial';

    const balanceInput = document.getElementById('new-acc-balance');
    if (balanceInput) {
      balanceInput.value = '0';
      if (type === 'CREDIT_CARD') balanceInput.placeholder = 'Ex: 0 ou 1.250.000';
      else if (type === 'CRYPTO_WALLET') balanceInput.placeholder = 'Ex: 0,0058';
      else balanceInput.placeholder = 'Ex: 1.500.000';
    }

    const balanceHint = document.getElementById('new-acc-balance-hint');
    if (balanceHint) {
      if (type === 'CREDIT_CARD') balanceHint.textContent = t('account.hint_card');
      else if (type === 'CRYPTO_WALLET') balanceHint.textContent = t('account.hint_crypto');
      else balanceHint.textContent = t('account.hint_fiat');
    }

    this.openSheet('add-account-sheet');
  }

  // --- 4. Swap / Transfer Modal ---
  bindSwapForm() {
    const form = document.getElementById('swap-modal-form');
    if (!form) return;

    const fromAccSelect = document.getElementById('swap-from-account');
    const toAccSelect = document.getElementById('swap-to-account');
    const fromAmountInput = document.getElementById('swap-from-amount');
    const quoteLabel = document.getElementById('swap-quote-label');
    const toAmountPreview = document.getElementById('swap-to-amount-preview');

    const swapSideForPair = (fromAsset, toAsset) => {
      if (toAsset === 'PYG' && ['USD', 'USDT', 'BRL'].includes(fromAsset)) return 'buy';
      if (fromAsset === 'PYG' && ['USD', 'USDT', 'BRL'].includes(toAsset)) return 'sell';
      return 'mid';
    };

    const updateQuote = () => {
      const fromAccId = fromAccSelect?.value;
      const toAccId = toAccSelect?.value;
      const fromAcc = store.accounts.find(a => a.id === fromAccId);
      const toAcc = store.accounts.find(a => a.id === toAccId);
      const amount = parseFlexibleNumber(fromAmountInput?.value, fromAcc?.default_currency);

      if (fromAcc && toAcc && amount > 0) {
        const fromAsset = fromAcc.default_currency;
        const toAsset = toAcc.default_currency;
        const side = swapSideForPair(fromAsset, toAsset);
        const converted = ratesEngine.convert(amount, fromAsset, toAsset, side);
        const unitRate = ratesEngine.convert(1, fromAsset, toAsset, side);
        const pairKey = (fromAsset === 'BRL' || toAsset === 'BRL') ? 'BRL_PYG' : 'USD_PYG';
        const pairQuote = (fromAsset === 'PYG' || toAsset === 'PYG') ? ratesEngine.getPairQuote(pairKey) : null;
        if (quoteLabel) {
          if (pairQuote && side !== 'mid') {
            const originLabel = pairQuote.source === 'manual' ? 'Manual' : (pairQuote.source === 'cambios_chaco' ? 'Cambios Chaco' : 'Referência');
            quoteLabel.textContent = `${originLabel} (${side === 'buy' ? 'Compra' : 'Venda'}): Compra Gs. ${pairQuote.buy.toLocaleString('es-PY')} / Venda Gs. ${pairQuote.sell.toLocaleString('es-PY')}`;
          } else {
            quoteLabel.textContent = `Estimativa: 1 ${fromAsset} ≈ ${unitRate.toFixed(4)} ${toAsset}. ` + (ratesEngine.lastUpdated ? 'Cotação salva em '+ratesEngine.lastUpdated.toLocaleString('pt-BR') : 'Cotação de referência, ainda sem atualização online.');
          }
        }
        if (toAmountPreview) toAmountPreview.textContent = formatCurrency(converted, toAsset);
      } else {
        if (toAmountPreview) toAmountPreview.textContent = '0';
      }
    };

    if (fromAmountInput) {
      fromAmountInput.addEventListener('input', (e) => {
        updateQuote();
      });
    }

    if (fromAccSelect) fromAccSelect.addEventListener('change', updateQuote);
    if (toAccSelect) toAccSelect.addEventListener('change', updateQuote);

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const fromAccId = fromAccSelect.value;
      const toAccId = toAccSelect.value;
      const amount = parseFlexibleNumber(fromAmountInput.value, store.accounts.find(a => a.id === fromAccId)?.default_currency);

      if (!Number.isFinite(amount) || amount <= 0 || !fromAccId || !toAccId || fromAccId === toAccId) {
        this.app.showToast('Selecione contas distintas e valor válido!', 'error');
        return;
      }

      const fromAcc = store.accounts.find(a => a.id === fromAccId);
      const toAcc = store.accounts.find(a => a.id === toAccId);
      const manual=document.getElementById('swap-net-received').value.trim();
      const side = swapSideForPair(fromAcc.default_currency, toAcc.default_currency);
      const toAmount = manual ? parseFlexibleNumber(manual,toAcc.default_currency) : ratesEngine.convert(amount, fromAcc.default_currency, toAcc.default_currency, side);
      const fee=parseFlexibleNumber(document.getElementById('swap-fee').value,fromAcc.default_currency);
      if(!Number.isFinite(toAmount)||toAmount<=0||!Number.isFinite(fee)||fee<0){this.app.showToast('Confira valor recebido e tarifa.','error');return;}

      store.addTransaction({
        tx_type: 'SWAP',
        account_from_id: fromAcc.id,
        account_to_id: toAcc.id,
        asset_from: fromAcc.default_currency,
        amount_from: amount,
        asset_to: toAcc.default_currency,
        amount_to: toAmount,
        fee_amount: fee,
        category_id: null,
        tags: ['#swap'],
        note: `Conversão ${fromAcc.default_currency} ➔ ${toAcc.default_currency}`
      });

      this.closeAll();
      this.app.showToast('Swap / Transferência executada!', 'success');
    });
  }

  openSwapModal() {
    const fromSelect = document.getElementById('swap-from-account');
    const toSelect = document.getElementById('swap-to-account');

    if (fromSelect && toSelect) {
      const optionsHtml = store.accounts.filter(a=>!a.archived).map(a => `
        <option value="${escapeHtml(a.id)}">${escapeHtml(a.name)} (${escapeHtml(a.default_currency)})</option>
      `).join('');

      fromSelect.innerHTML = optionsHtml;
      toSelect.innerHTML = optionsHtml;
      if (store.accounts.filter(a=>!a.archived).length > 1) {
        toSelect.selectedIndex = 1;
      }
    }

    document.getElementById('swap-net-received').value='';
    document.getElementById('swap-fee').value='0';
    this.openSheet('swap-sheet');
  }

  // --- 5. Settings & Backup Modal ---
  bindSettingsModal() {
    const exportBtn = document.getElementById('export-json-btn');
    if (exportBtn) {
      exportBtn.addEventListener('click', () => {
        const json = store.exportJSON();
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `krono-finance-backup-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        localStorage.setItem('krono_last_export',new Date().toISOString());
        window.dispatchEvent(new Event('krono-exported'));
        URL.revokeObjectURL(url);
        this.app.showToast('Backup JSON exportado com sucesso!', 'success');
      });
    }

    const importInput = document.getElementById('import-json-input');
    if (cloudMode && importInput) {
      const label = importInput.closest("label");
      label.hidden = Boolean(familyId);
      const title = label.querySelector("span");
      title.removeAttribute("data-i18n");
      title.textContent = "Copiar backup local para o cofre pessoal";
      importInput.onchange = async () => {
        const file = importInput.files[0];
        importInput.value = "";
        if (file && !familyId) {
          const { reviewMigration } = await import("../migration.js");
          await reviewMigration(this.app, file);
        }
      };
    }
    if (importInput && !cloudMode) {
      importInput.addEventListener('change', (e) => {
        const file = e.target.files[0];
        e.target.value = '';
        if (!file) return;
        const reader = new FileReader();
        reader.onerror = () => {
          this.app.showToast('Não foi possível ler o arquivo selecionado.', 'error');
        };
        reader.onload = (evt) => {
          try { store.createLocalBackup('Antes de importar'); } catch (error) { console.warn('Cópia preventiva ignorada:', error); }
          const success = store.importJSON(evt.target.result);
          if (success) {
            this.app.showToast('Dados restaurados com sucesso!', 'success');
            this.closeAll();
          } else {
            this.app.showToast('Arquivo JSON inválido ou sem espaço para importar.', 'error');
          }
        };
        reader.readAsText(file);
      });
    }

    const clearAllBtn = document.getElementById('clear-all-data-btn');
    if (clearAllBtn) {
      clearAllBtn.addEventListener('click', () => {
        const confirmed = confirm('ATENÇÃO: Deseja realmente ZERAR TODOS OS DADOS?\n\nIsso apagará todas as transações, despesas fixas e contas de demonstração, deixando o app 100% limpo com saldo zero para você cadastrar seus dados reais.');
        if (confirmed) {
          try { store.createLocalBackup('Antes de limpar'); } catch (err) { console.warn('Cópia preventiva ignorada:', err); }
          try {
            store.clearAllData(store.settings.baseCurrency, { empty: true, preserveLocalPin: true });
            this.closeAll();
            this.app.showToast('App reiniciado do zero! Pronto para seus dados reais.', 'success');
          } catch (error) {
            this.app.showToast(error.message, 'error');
          }
        }
      });
    }

    const resetBtn = document.getElementById('reset-data-btn');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        if (confirm('Atenção: Isso redefinirá todas as contas e transações para os dados iniciais de demonstração. Continuar?')) {
          try { store.createLocalBackup('Antes dos dados de demonstração'); } catch (err) { console.warn('Cópia preventiva ignorada:', err); }
          try {
            store.resetData();
            this.closeAll();
            this.app.showToast('Dados reinicializados para padrão!', 'info');
          } catch (error) {
            this.app.showToast(error.message, 'error');
          }
        }
      });
    }

    // Trigger PIN configuration from settings
    const btnConfigPin = document.getElementById('btn-config-pin');
    if (btnConfigPin) {
      btnConfigPin.addEventListener('click', () => {
        this.openSetPinModal();
      });
    }

    // Lock screen now button
    const btnLockNow = document.getElementById('btn-lock-now');
    if (btnLockNow) {
      btnLockNow.addEventListener('click', () => {
        this.closeAll();
        this.app.lockApp();
      });
    }

    // Trigger category manager from settings
    const catSettingsBtn = document.getElementById('open-categories-settings-btn');
    if (catSettingsBtn) {
      catSettingsBtn.addEventListener('click', () => {
        this.openCategoryManagerModal();
      });
    }
  }

  // --- 5.1 PIN Protection Handlers ---
  bindSetPinForm() {
    const form = document.getElementById('set-pin-form');
    if (!form) return;

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const pin = document.getElementById('new-pin-input').value.trim();
      const confirmPin = document.getElementById('confirm-pin-input').value.trim();

      if (!/^\d{4}$/.test(pin)) {
        this.app.showToast('O PIN deve conter exatamente 4 números!', 'error');
        return;
      }

      if (pin !== confirmPin) {
        this.app.showToast('Os PINs digitados não coincidem!', 'error');
        return;
      }

      try {
        await store.setPin(pin);
        form.reset();
        this.closeAll();
        this.app.showToast('PIN de segurança ativado com sucesso!', 'success');
        this.updateSettingsPinStatus();
      } catch (error) {
        this.app.showToast(error.message || 'Erro ao configurar PIN.', 'error');
      }
    });

    const removeBtn = document.getElementById('btn-remove-pin');
    if (removeBtn) {
      removeBtn.addEventListener('click', async () => {
        if (confirm('Deseja realmente remover a proteção por PIN? Qualquer pessoa com acesso ao link poderá abrir o app.')) {
          try {
            await store.setPin(null);
            form.reset();
            this.closeAll();
            this.app.showToast('Proteção por PIN desativada.', 'info');
            this.updateSettingsPinStatus();
          } catch (error) {
            this.app.showToast(error.message || 'Erro ao remover PIN.', 'error');
          }
        }
      });
    }
  }

  openSetPinModal() {
    const removeBtn = document.getElementById('btn-remove-pin');
    const titleEl = document.getElementById('set-pin-title');
    const hasPin = store.isAuthRequired();

    if (removeBtn) removeBtn.classList.toggle('hide', !hasPin);
    if (titleEl) titleEl.textContent = hasPin ? 'Alterar PIN de Acesso' : 'Configurar PIN de Acesso';
    this.openSheet('set-pin-sheet');
  }

  updateSettingsPinStatus() {
    const badge = document.getElementById('pin-status-badge');
    const configBtn = document.getElementById('btn-config-pin');
    const lockBtn = document.getElementById('btn-lock-now');
    const hasPin = store.isAuthRequired();

    if (badge) {
      badge.textContent = hasPin ? t('settings.pin_active') : t('settings.pin_inactive');
      badge.style.background = hasPin ? 'rgba(0, 242, 150, 0.15)' : 'rgba(255, 255, 255, 0.08)';
      badge.style.color = hasPin ? 'var(--emerald-neon)' : 'var(--text-muted)';
      badge.style.borderColor = hasPin ? 'rgba(0, 242, 150, 0.3)' : 'var(--border-subtle)';
    }

    if (configBtn) {
      configBtn.textContent = hasPin ? t('settings.pin_change') : t('settings.pin_config');
    }

    if (lockBtn) {
      lockBtn.style.display = hasPin ? 'inline-flex' : 'none';
    }
  }

  openSettingsModal() {
    this.updateSettingsPinStatus();
    const searchInput = document.getElementById('settings-search-input');
    if (searchInput && searchInput.value) {
      searchInput.value = '';
      searchInput.dispatchEvent(new Event('input'));
    }
    this.openSheet('settings-sheet');
  }

  // --- 6. Fixed Expense Modal ---
  bindFixedExpenseForm() {
    const form = document.getElementById('add-fixed-expense-form');
    if (!form) return;

    // Preserve decimal input for currencies such as BRL and USD.

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('new-fixed-name').value;
      const amount = parseFlexibleNumber(document.getElementById('new-fixed-amount').value, document.getElementById('new-fixed-currency').value);
      const currency = document.getElementById('new-fixed-currency').value;
      const dueDay = parseInt(document.getElementById('new-fixed-due-day').value) || 10;
      const categoryId = document.getElementById('new-fixed-category').value;

      if (!name.trim() || !Number.isFinite(amount) || amount <= 0) {
        this.app.showToast('Informe nome e valor válido!', 'error');
        return;
      }

      try {
        store.addFixedExpense({
          name,
          amount,
          currency,
          due_day: dueDay,
          category_id: categoryId,
          payment_account_id: document.getElementById('new-fixed-payment-account').value
        });
      } catch (error) {
        this.app.showToast(error.message, 'error');
        return;
      }

      form.reset();
      this.closeAll();
      this.app.showToast(`Despesa fixa "${name}" cadastrada!`, 'success');
    });
  }

  openAddFixedExpenseModal() {
    const currSelect = document.getElementById('new-fixed-currency');
    if (currSelect) currSelect.value = store.settings.baseCurrency || 'PYG';

    const catSelect = document.getElementById('new-fixed-category');
    if (catSelect) {
      catSelect.innerHTML = store.categories.map(c => `
        <option value="${escapeHtml(c.id)}">${escapeHtml(c.icon)} ${escapeHtml(c.name)}</option>
      `).join('');
    }
    const accountSelect = document.getElementById('new-fixed-payment-account');
    if (accountSelect) {
      accountSelect.innerHTML = optionsHtml([
        ['', t('fixed.automatic_account')],
        ...store.getFixedPaymentAccounts().map(account => [account.id, `${account.name} · ${account.default_currency}`])
      ]);
    }

    this.openSheet('add-fixed-expense-sheet');
  }

  // --- 7. Category Management Modal ---
  bindCategoryForm() {
    const form = document.getElementById('add-category-form');
    if (!form) return;

    document.getElementById('btn-show-category-form')?.addEventListener('click', () => {
      this.setCategoryFormOpen(form.classList.contains('hide'));
    });

    attachThousandSeparator(document.getElementById('new-cat-budget'));

    // Emoji picker buttons
    const emojiGrid = document.getElementById('category-emoji-picker');
    if (emojiGrid) {
      emojiGrid.addEventListener('click', (e) => {
        const btn = e.target.closest('.emoji-btn');
        if (!btn) return;
        emojiGrid.querySelectorAll('.emoji-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        const hiddenInput = document.getElementById('new-cat-icon');
        if (hiddenInput) hiddenInput.value = btn.dataset.emoji;
      });
    }

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = document.getElementById('new-cat-name').value;
      const icon = document.getElementById('new-cat-icon').value || '🏷️';
      const color = document.getElementById('new-cat-color').value || '#00f296';
      const budget = parseFormattedNumber(document.getElementById('new-cat-budget').value) || 1000000;

      if (!name.trim()) return;

      store.addCategory({ name, icon, color, budget });
      form.reset();
      this.renderCategoryManagerList();
      this.app.showToast(`Categoria "${name}" criada com sucesso!`, 'success');
    });

    // Delete category
    const listEl = document.getElementById('categories-manage-list');
    if (listEl) {
      listEl.addEventListener('click', (e) => {
        const delBtn = e.target.closest('.cat-btn-delete');
        if (delBtn) {
          const id = delBtn.dataset.id;
          store.deleteCategory(id);
          this.renderCategoryManagerList();
          this.app.showToast('Categoria removida!', 'info');
        }
      });
    }
  }

  renderCategoryManagerList() {
    const listEl = document.getElementById('categories-manage-list');
    if (!listEl) return;

    listEl.innerHTML = store.categories.map(c => `
      <div class="category-manage-item">
        <div class="cat-manage-info">
          <span style="font-size: 1.25rem;">${escapeHtml(c.icon)}</span>
          <div>
            <div style="font-weight: 700; color: var(--text-primary); font-size: 0.88rem;">${escapeHtml(c.name)}</div>
            <div style="font-size: 0.72rem; color: var(--text-muted); font-family: var(--font-mono);">
              Orçamento: ${formatCurrency(ratesEngine.convert(c.budget, c.currency || 'PYG', store.settings.baseCurrency), store.settings.baseCurrency)}
            </div>
          </div>
        </div>
        <button class="tx-btn-mini delete cat-btn-delete" data-id="${escapeHtml(c.id)}" title="Excluir Categoria">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="pointer-events: none;"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
        </button>
      </div>
    `).join('');
  }

  setCategoryFormOpen(open) {
    document.getElementById('add-category-form')?.classList.toggle('hide', !open);
    document.getElementById('btn-show-category-form')?.setAttribute('aria-expanded', String(open));
    if (open) document.getElementById('new-cat-name')?.focus();
  }

  openCategoryManagerModal({ create = false } = {}) {
    this.renderCategoryManagerList();
    this.openSheet('categories-sheet');
    document.getElementById('categories-sheet')?.scrollTo(0, 0);
    this.setCategoryFormOpen(create);
  }

  // --- 8. Custom Crypto Manager Modal ---
  bindCustomCryptoManager() {
    const openBtn = document.getElementById('open-crypto-manager-btn');
    if (openBtn) {
      openBtn.addEventListener('click', () => {
        this.openCustomCryptoModal();
      });
    }

    const btnFetch = document.getElementById('standalone-btn-fetch');
    if (btnFetch) {
      btnFetch.addEventListener('click', async () => {
        const symInput = document.getElementById('standalone-crypto-symbol');
        const priceInput = document.getElementById('standalone-crypto-price');
        const sym = (symInput?.value || '').trim().toUpperCase();

        if (!sym) {
          this.app.showToast('Digite o Ticker da criptomoeda (ex: NEAR, AVAX, KAS)!', 'error');
          return;
        }

        btnFetch.disabled = true;
        btnFetch.textContent = 'Buscando...';
        let price = null;
        try {
          price = await ratesEngine.fetchSingleCryptoPrice(sym, { silent: true });
        } finally {
          btnFetch.disabled = false;
          btnFetch.textContent = '🔍 Buscar Preço na Binance';
        }

        if (price) {
          if (priceInput) priceInput.value = price >= 1 ? price.toFixed(2) : price.toFixed(6);
          this.app.showToast(`Preço encontrado na Binance: $${price} USD!`, 'success');
        } else {
          this.app.showToast(`Não encontramos ${sym}USDT na Binance. Digite a cotação estimada em USD.`, 'info');
        }
      });
    }

    const form = document.getElementById('standalone-add-crypto-form');
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const sym = (document.getElementById('standalone-crypto-symbol')?.value || '').trim().toUpperCase();
        const name = (document.getElementById('standalone-crypto-name')?.value || '').trim() || sym;
        const price = parseFlexibleNumber(document.getElementById('standalone-crypto-price')?.value, 'USD');

        if (!/^[A-Z0-9]{2,20}$/.test(sym) || ['USD','BRL','PYG','EUR'].includes(sym) || !Number.isFinite(price) || price <= 0) {
          this.app.showToast('Informe ticker e preço válidos.', 'error');
          return;
        }

        store.addCustomCurrency({ symbol: sym, name, priceUsd: price });
        form.reset();
        this.renderCustomCryptoList();
        this.app.showToast(`Criptomoeda ${sym} adicionada com sucesso!`, 'success');
      });
    }
  }

  renderCustomCryptoList() {
    const listEl = document.getElementById('custom-crypto-list');
    if (!listEl) return;

    const baseCryptos = [
      { symbol: 'BTC', name: 'Bitcoin' },
      { symbol: 'ETH', name: 'Ethereum' },
      { symbol: 'SOL', name: 'Solana' },
      { symbol: 'USDT', name: 'Tether' }
    ];

    const all = [
      ...baseCryptos.map(b => ({
        ...b,
        priceUsd: ratesEngine.getAssetPriceInUSD(b.symbol),
        isBase: true
      })),
      ...store.customCurrencies.map(c => ({
        ...c,
        priceUsd: ratesEngine.getAssetPriceInUSD(c.symbol) || c.priceUsd,
        isBase: false
      }))
    ];

    listEl.innerHTML = all.map(item => `
      <div style="display: flex; align-items: center; justify-content: space-between; padding: 10px 12px; background: var(--bg-surface-elevated); border: 1px solid var(--border-subtle); border-radius: var(--radius-sm);">
        <div style="display: flex; align-items: center; gap: 10px;">
          <span style="font-size: 1.2rem;">🪙</span>
          <div>
            <div style="font-weight: 700; color: #fff; font-size: 0.88rem;">${escapeHtml(item.name)} (${escapeHtml(item.symbol)})</div>
            <div style="font-size: 0.72rem; color: var(--text-muted); font-family: var(--font-mono);">
              1 ${escapeHtml(item.symbol)} ≈ $${item.priceUsd ? (item.priceUsd >= 1 ? item.priceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 4 }) : item.priceUsd.toFixed(6)) : '1.00'} USD
            </div>
          </div>
        </div>
        <span class="brand-badge" style="font-size: 0.65rem;">
          ${item.isBase ? 'Nativa' : 'Personalizada'}
        </span>
      </div>
    `).join('');
  }

  openCustomCryptoModal() {
    this.renderCustomCryptoList();
    this.openSheet('custom-crypto-sheet');
  }
}
