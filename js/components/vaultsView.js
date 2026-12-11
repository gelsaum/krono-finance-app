/* ==========================================================================
   VAULTS VIEW (CARTEIRAS & BANCOS) (VAULTSVIEW.JS)
   Section 2.2 of Architecture: Multi-currency, Crypto & Credit Cards
   ========================================================================== */

import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { escapeHtml, formatCurrency } from '../utils/formatters.js';
import { t } from '../utils/i18n.js';

export class VaultsView {
  constructor(app) {
    this.app = app;
    this.expandedGroups = new Set();
    this.bindEvents();
  }

  bindEvents() {
    // 1-Click Base Currency Toggle
    const currButtons = document.querySelectorAll('.curr-toggle-btn');
    currButtons.forEach(btn => {
      btn.addEventListener('click', () => {
        const curr = btn.dataset.curr;
        store.setBaseCurrency(curr);
      });
    });

    // Add Account Button
    const addBtn = document.getElementById('add-account-btn');
    if (addBtn) {
      addBtn.addEventListener('click', () => {
        this.app.openAddAccountModal();
      });
    }

    // Quick Add Bank Button in Fiat group header
    const quickAddBank = document.getElementById('btn-quick-add-bank');
    if (quickAddBank) {
      quickAddBank.addEventListener('click', () => {
        this.app.openAddAccountModal();
      });
    }

    const onboardStep1 = document.getElementById('vaults-onboard-step1');
    if (onboardStep1) {
      onboardStep1.addEventListener('click', () => this.app.openAddAccountModal());
    }
    const onboardStep2 = document.getElementById('vaults-onboard-step2');
    if (onboardStep2) {
      onboardStep2.addEventListener('click', () => this.app.modals.openCategoryManagerModal());
    }

    const vaultsTab = document.getElementById('tab-vaults');
    if (vaultsTab) {
      vaultsTab.addEventListener('click', (e) => {
        const toggleHeader = e.target.closest('[data-toggle-group]');
        if (toggleHeader) {
          const gid = toggleHeader.dataset.toggleGroup;
          if (this.expandedGroups.has(gid)) this.expandedGroups.delete(gid);
          else this.expandedGroups.add(gid);
          this.render();
          return;
        }
        const quickBtn = e.target.closest('[data-quick-add-type]');
        if (quickBtn) {
          this.app.modals.openAddAccountModal(quickBtn.dataset.quickAddType);
        }
      });
    }

    const manageInstBtn = document.getElementById('manage-institutions-btn');
    if (manageInstBtn) {
      manageInstBtn.addEventListener('click', () => {
        this.app.maintenance?.openInstitutionGroups();
      });
    }
  }

  render() {
    const onboardingBanner = document.getElementById('vaults-onboarding-banner');
    if (onboardingBanner) {
      onboardingBanner.hidden = store.accounts.length > 0;
    }

    const baseCurr = store.settings.baseCurrency;

    // Update active currency toggle button
    document.querySelectorAll('.curr-toggle-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.curr === baseCurr);
    });

    // Calculate Net Worth and Group Totals
    let totalPortfolioBase = 0;
    let cryptoTotal = 0;
    const fiatTotalsByCurrency = new Map();
    const creditTotalsByCurrency = new Map();

    const fiatAccounts = [];
    const cryptoAccounts = [];
    const creditAccounts = [];

    const assetSide = baseCurr === 'PYG' ? 'buy' : 'mid';
    const debtSide = baseCurr === 'PYG' ? 'sell' : 'mid';

    store.accounts.forEach(acc => {
      // Calculate account value in base currency once
      let accValueBase = 0;
      const tokenValues = {};
      if (acc.balances) {
        Object.entries(acc.balances).forEach(([asset, bal]) => {
          const side = acc.type === 'CREDIT_CARD' || bal < 0 ? debtSide : assetSide;
          const converted = ratesEngine.convert(bal, asset, baseCurr, side);
          tokenValues[asset] = converted;
          accValueBase += converted;
        });
      }

      if (acc.type === 'FIAT_BANK' || acc.type === 'CASH') {
        Object.entries(acc.balances || {}).forEach(([asset, bal]) => {
          fiatTotalsByCurrency.set(asset, (fiatTotalsByCurrency.get(asset) || 0) + (Number(bal) || 0));
        });
        totalPortfolioBase += accValueBase;
        fiatAccounts.push({ ...acc, totalBase: accValueBase });
      } else if (acc.type === 'CRYPTO_WALLET') {
        // If it's a long-term hold and liquidity switch is OFF, we still show in portfolio total, but can distinguish in daily balance
        cryptoTotal += accValueBase;
        totalPortfolioBase += accValueBase;
        cryptoAccounts.push({ ...acc, totalBase: accValueBase, tokenValues });
      } else if (acc.type === 'CREDIT_CARD') {
        const invoice = acc.invoice_amount || 0;
        const limit = acc.credit_limit || 0;
        const available = Math.max(0, limit - invoice);
        const invoiceBase = ratesEngine.convert(invoice, acc.default_currency, baseCurr);
        const positiveCredit = Math.max(0, acc.balances?.[acc.default_currency] || 0);
        const positiveCreditBase = positiveCredit > 0 ? ratesEngine.convert(positiveCredit, acc.default_currency, baseCurr) : 0;
        const currBucket = creditTotalsByCurrency.get(acc.default_currency) || { invoice: 0, available: 0 };
        currBucket.invoice += invoice;
        currBucket.available += available;
        creditTotalsByCurrency.set(acc.default_currency, currBucket);
        // Credit cards are liabilities (or positive credit if overpaid)
        totalPortfolioBase += positiveCreditBase - invoiceBase;
        creditAccounts.push({ ...acc, available, invoice, limit });
      }
    });

    // Render Hero Card
    const heroBalanceEl = document.getElementById('vaults-hero-total');
    if (heroBalanceEl) {
      heroBalanceEl.textContent = formatCurrency(totalPortfolioBase, baseCurr);
    }

    // Calculate Real Monthly Net Delta (%)
    const monthly = store.monthSummary();
    const monthlyIncome = monthly.income;
    const monthlyExpense = monthly.expense;

    const netFlowMonth = monthlyIncome - monthlyExpense;
    const startOfMonthNetWorth = totalPortfolioBase - netFlowMonth;

    let deltaPercent = 0;
    if (startOfMonthNetWorth > 0) {
      deltaPercent = (netFlowMonth / startOfMonthNetWorth) * 100;
    } else if (netFlowMonth > 0) {
      deltaPercent = 100;
    } else if (netFlowMonth < 0) {
      deltaPercent = -100;
    }

    const deltaBadgeEl = document.getElementById('vaults-hero-delta');
    const deltaCaptionEl = document.getElementById('vaults-hero-delta-caption');

    if (deltaBadgeEl) {
      deltaBadgeEl.classList.remove('negative', 'neutral');
      if (deltaPercent > 0.05) {
        deltaBadgeEl.textContent = `▲ ${t('vaults.this_month', { sign: '+', pct: deltaPercent.toFixed(2) })}`;
      } else if (deltaPercent < -0.05) {
        deltaBadgeEl.classList.add('negative');
        deltaBadgeEl.textContent = `▼ ${t('vaults.this_month', { sign: '', pct: deltaPercent.toFixed(2) })}`;
      } else {
        deltaBadgeEl.classList.add('neutral');
        deltaBadgeEl.textContent = t('vaults.zero_month');
      }
    }

    if (deltaCaptionEl) {
      if (netFlowMonth !== 0) {
        const sign = netFlowMonth > 0 ? '+' : '';
        deltaCaptionEl.textContent = t('vaults.net_flow', { sign, val: formatCurrency(netFlowMonth, baseCurr) });
      } else {
        deltaCaptionEl.textContent = t('vaults.no_movement');
      }
    }

    // Render Groups
    this.renderFiatGroup(fiatAccounts, fiatTotalsByCurrency, baseCurr);
    this.renderCryptoGroup(cryptoAccounts, cryptoTotal, baseCurr);
    this.renderCreditGroup(creditAccounts, creditTotalsByCurrency, baseCurr);
  }

  _renderGroupedList(accounts, category, renderCardFn, computeGroupTotalFn, icon) {
    const groups = typeof store.getInstitutionGroups === 'function'
      ? store.getInstitutionGroups(category)
      : [];
    const groupMap = new Map(groups.map(g => [g.id, g]));
    const byGroup = new Map();
    const ungrouped = [];

    for (const acc of accounts) {
      if (acc.institution_group_id && groupMap.has(acc.institution_group_id)) {
        const list = byGroup.get(acc.institution_group_id) || [];
        list.push(acc);
        byGroup.set(acc.institution_group_id, list);
      } else {
        ungrouped.push(acc);
      }
    }

    const groupHtml = groups
      .filter(g => (byGroup.get(g.id) || []).length > 0)
      .map(g => {
        const children = byGroup.get(g.id) || [];
        const isExpanded = this.expandedGroups.has(g.id);
        const totalDisplay = computeGroupTotalFn(children);
        const countLabel = children.length === 1 ? '1 conta' : `${children.length} contas`;
        return `
          <div class="institution-group-card${isExpanded ? ' is-expanded' : ''}" data-group-id="${escapeHtml(g.id)}">
            <button type="button" class="institution-group-header" data-toggle-group="${escapeHtml(g.id)}" aria-expanded="${isExpanded}">
              <div class="institution-group-left">
                <div class="account-icon-wrapper">${escapeHtml(icon)}</div>
                <div style="min-width: 0;">
                  <h3 class="institution-group-title">${escapeHtml(g.name)}</h3>
                  <span class="institution-group-count">${escapeHtml(countLabel)}</span>
                </div>
              </div>
              <div class="institution-group-right">
                <span class="institution-group-balance sensitive-data">${totalDisplay}</span>
                <span class="institution-group-chevron" aria-hidden="true">▼</span>
              </div>
            </button>
            <div class="institution-group-children" ${isExpanded ? '' : 'hidden'}>
              ${children.map(renderCardFn).join('')}
            </div>
          </div>
        `;
      }).join('');

    return groupHtml + ungrouped.map(renderCardFn).join('');
  }

  renderFiatGroup(accounts, totalsByCurrency, baseCurr) {
    const totalEl = document.getElementById('fiat-group-total');
    if (totalEl) {
      const entries = [...totalsByCurrency.entries()].filter(([, val]) => Math.abs(val) > 1e-8 || totalsByCurrency.size === 1);
      totalEl.textContent = entries.length
        ? entries.map(([curr, val]) => formatCurrency(val, curr)).join(' • ')
        : formatCurrency(0, baseCurr);
    }

    const listEl = document.getElementById('fiat-accounts-list');
    if (!listEl) return;

    if (accounts.length === 0) {
      listEl.innerHTML = `<button type="button" class="vault-empty-cta" data-quick-add-type="FIAT_BANK">${escapeHtml(t('vaults.empty_add_fiat'))}</button>`;
      return;
    }

    const editIconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';

    const renderFiatCard = acc => {
      const icon = acc.type === 'CASH' ? '💵' : '🏦';
      const balanceEntries = Object.entries(acc.balances || {});
      const primaryBal = acc.balances?.[acc.default_currency] || 0;
      const otherEntries = balanceEntries.filter(([ast, val]) => ast !== acc.default_currency && Math.abs(val) > 1e-8);

      const typeLabel = acc.type === 'CASH' ? t('vaults.type_cash') : t('vaults.type_bank');
      return `
        <div class="account-card${acc.archived ? ' is-archived' : ''}" data-id="${escapeHtml(acc.id)}">
          <div class="card-main-row">
            <div class="account-brand-info">
              <div class="account-icon-wrapper">${escapeHtml(icon)}</div>
              <div class="account-name-group">
                <h3>${escapeHtml(acc.name)}</h3>
                <span class="account-type-tag">${escapeHtml(typeLabel)}${acc.archived ? ` • ${escapeHtml(t('vaults.archived'))}` : ''}</span>
              </div>
            </div>
            <div class="account-balance-group">
              <div class="account-balance-val sensitive-data">${escapeHtml(formatCurrency(primaryBal, acc.default_currency))}</div>
              ${otherEntries.length > 0 ? `
                <div class="account-balance-sub">${otherEntries.map(([ast, bal]) => escapeHtml(formatCurrency(bal, ast))).join(' + ')}</div>
              ` : ''}
            </div>
          </div>
          <div class="account-card-actions">
            ${!acc.archived ? `<button type="button" class="btn-secondary account-action" data-reconcile="${escapeHtml(acc.id)}">${escapeHtml(t('vaults.reconcile'))}</button>` : ''}
            <button type="button" class="btn-secondary account-edit-btn" data-edit-account="${escapeHtml(acc.id)}" aria-label="${escapeHtml(t('vaults.edit_label'))} ${escapeHtml(acc.name)}">${editIconSvg}<span>${escapeHtml(t('vaults.edit_label'))}</span></button>
          </div>
        </div>
      `;
    };

    listEl.innerHTML = this._renderGroupedList(
      accounts,
      'FIAT',
      renderFiatCard,
      children => escapeHtml(formatCurrency(children.reduce((s, c) => s + (c.totalBase || 0), 0), baseCurr)),
      '🏛️'
    );
  }

  renderCryptoGroup(accounts, total, baseCurr) {
    const totalEl = document.getElementById('crypto-group-total');
    if (totalEl) totalEl.textContent = formatCurrency(total, baseCurr);

    const listEl = document.getElementById('crypto-accounts-list');
    if (!listEl) return;

    if (accounts.length === 0) {
      listEl.innerHTML = `<button type="button" class="vault-empty-cta" data-quick-add-type="CRYPTO_WALLET">${escapeHtml(t('vaults.empty_add_crypto'))}</button>`;
      return;
    }

    const editIconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';

    const renderCryptoCard = acc => {
      const isCold = !acc.include_in_daily_balance;
      const icon = isCold ? '🔒' : '🪙';
      const balanceEntries = Object.entries(acc.balances || {});

      const cryptoLabel = isCold ? t('vaults.type_cold') : t('vaults.type_hot');
      return `
        <div class="account-card${acc.archived ? ' is-archived' : ''}" data-id="${escapeHtml(acc.id)}">
          <div class="card-main-row">
            <div class="account-brand-info">
              <div class="account-icon-wrapper">${escapeHtml(icon)}</div>
              <div class="account-name-group">
                <h3>${escapeHtml(acc.name)}</h3>
                <span class="account-type-tag">${escapeHtml(cryptoLabel)}${acc.archived ? ` • ${escapeHtml(t('vaults.archived'))}` : ''}</span>
              </div>
            </div>
            <div class="account-balance-group">
              <div class="account-balance-val sensitive-data">${escapeHtml(formatCurrency(acc.totalBase, baseCurr))}</div>
              <div class="account-balance-sub text-cyan">${escapeHtml(t('vaults.tokens', { count: balanceEntries.length }))}</div>
            </div>
          </div>
          <div class="token-breakdown-row">
            ${balanceEntries.map(([token, amount]) => {
              const fiatEquivalent = acc.tokenValues?.[token] ?? ratesEngine.convert(amount, token, baseCurr);
              return `
                <div class="token-pill">
                  <span class="token-name">${escapeHtml(token)}</span>
                  <span class="token-qty">${escapeHtml(formatCurrency(amount, token, false))}</span>
                  <span class="token-fiat">≈ ${escapeHtml(formatCurrency(fiatEquivalent, baseCurr))}</span>
                </div>
              `;
            }).join('')}
          </div>
          <div class="account-card-actions">
            ${!acc.archived ? `<button type="button" class="btn-secondary account-action" data-reconcile="${escapeHtml(acc.id)}">${escapeHtml(t('vaults.reconcile'))}</button>` : ''}
            <button type="button" class="btn-secondary account-edit-btn" data-edit-account="${escapeHtml(acc.id)}" aria-label="${escapeHtml(t('vaults.edit_label'))} ${escapeHtml(acc.name)}">${editIconSvg}<span>${escapeHtml(t('vaults.edit_label'))}</span></button>
          </div>
        </div>
      `;
    };

    listEl.innerHTML = this._renderGroupedList(
      accounts,
      'CRYPTO',
      renderCryptoCard,
      children => escapeHtml(formatCurrency(children.reduce((s, c) => s + (c.totalBase || 0), 0), baseCurr)),
      '🪙'
    );
  }

  renderCreditGroup(accounts, totalsByCurrency, baseCurr) {
    const totalEl = document.getElementById('credit-group-total');
    if (totalEl) {
      const entries = [...totalsByCurrency.entries()];
      totalEl.innerHTML = entries.length
        ? entries.map(([curr, vals]) => `
            <span class="text-rose">${escapeHtml(formatCurrency(vals.invoice, curr))}</span>
            <span style="font-size: 0.72rem; color: var(--emerald-neon); font-weight: 600; margin-left: 4px;">(${escapeHtml(t('vaults.free'))} ${escapeHtml(formatCurrency(vals.available, curr))})</span>
          `).join(' <span style="color:var(--text-muted)">•</span> ')
        : `<span class="text-rose">${escapeHtml(formatCurrency(0, baseCurr))}</span>`;
    }

    const listEl = document.getElementById('credit-accounts-list');
    if (!listEl) return;

    if (accounts.length === 0) {
      listEl.innerHTML = `<button type="button" class="vault-empty-cta" data-quick-add-type="CREDIT_CARD">${escapeHtml(t('vaults.empty_add_credit'))}</button>`;
      return;
    }

    const editIconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';

    const renderCreditCard = acc => {
      const invoice = acc.invoice !== undefined ? acc.invoice : (acc.invoice_amount || 0);
      const limit = acc.limit !== undefined ? acc.limit : (acc.credit_limit || 0);
      const available = Math.max(0, limit - invoice);
      const percentUsed = limit > 0 ? Math.min(100, Math.round((invoice / limit) * 100)) : 0;
      const percentFree = 100 - percentUsed;

      const closingText = acc.closing_day ? t('vaults.closes_day', { day: acc.closing_day }) : null;
      const dueText = acc.due_day ? t('vaults.due_day', { day: acc.due_day }) : (acc.due_date ? t('vaults.due_label', { date: acc.due_date }) : t('vaults.due_day', { day: 15 }));
      const datesDisplay = closingText ? `${closingText} • ${dueText}` : dueText;

      return `
        <div class="account-card${acc.archived ? ' is-archived' : ''}" data-id="${escapeHtml(acc.id)}">
          <div class="card-main-row">
            <div class="account-brand-info">
              <div class="account-icon-wrapper" style="background: rgba(244, 63, 94, 0.12); color: var(--rose-neon);">💳</div>
              <div class="account-name-group">
                <div style="display: flex; align-items: center; flex-wrap: wrap; gap: 6px;">
                  <h3 style="margin: 0;">${escapeHtml(acc.name)}</h3>
                  ${acc.archived ? `<span class="account-type-tag">${escapeHtml(t('vaults.archived'))}</span>` : ''}
                </div>
                <div style="font-size: 0.74rem; color: var(--text-muted); margin-top: 3px;">
                  ${escapeHtml(t('vaults.total_limit'))} <strong style="color: var(--text-secondary);">${escapeHtml(formatCurrency(limit, acc.default_currency))}</strong>
                </div>
              </div>
            </div>
            <div class="account-balance-group" style="text-align: right;">
              <div style="font-size: 0.68rem; text-transform: uppercase; letter-spacing: 0.6px; color: var(--emerald-neon); font-weight: 700;">
                ${escapeHtml(t('vaults.available_free'))}
              </div>
              <div class="account-balance-val text-emerald sensitive-data" style="font-size: 1.18rem; font-weight: 800; color: #10b981; line-height: 1.2;">
                ${escapeHtml(formatCurrency(available, acc.default_currency))}
              </div>
              <div class="account-balance-sub text-rose sensitive-data" style="font-size: 0.74rem; font-weight: 600; margin-top: 2px;">
                ${escapeHtml(t('vaults.total_debt'))} ${escapeHtml(formatCurrency(invoice, acc.default_currency))}
              </div>
            </div>
          </div>
          <div class="account-card-actions">
            ${!acc.archived ? `<button type="button" class="btn-secondary account-action" data-open-invoices="${escapeHtml(acc.id)}">${escapeHtml(t('vaults.view_invoices'))}</button>` : ''}
            <button type="button" class="btn-secondary account-edit-btn" data-edit-account="${escapeHtml(acc.id)}" aria-label="${escapeHtml(t('vaults.edit_label'))} ${escapeHtml(acc.name)}">${editIconSvg}<span>${escapeHtml(t('vaults.edit_label'))}</span></button>
          </div>
          <div class="card-limit-progress-bar" style="height: 7px; background: rgba(16, 185, 129, 0.18); border-radius: 999px; overflow: hidden; margin-top: 8px; border: 1px solid rgba(255,255,255,0.06);">
            <div class="card-limit-fill" style="width: ${percentUsed}%; background: linear-gradient(90deg, #f43f5e, #fb7185); height: 100%; border-radius: 999px;"></div>
          </div>
          <div class="card-dates-row" style="margin-top: 6px; font-size: 0.73rem;">
            <span>
              <span style="color: var(--text-muted);">${escapeHtml(t('vaults.spent'))}</span> <strong style="color: ${percentUsed > 80 ? 'var(--rose-neon)' : 'var(--text-secondary)'};">${percentUsed}%</strong>
            </span>
            <span style="color: var(--text-muted); font-weight: 500;">${escapeHtml(datesDisplay)}</span>
          </div>
        </div>
      `;
    };

    listEl.innerHTML = this._renderGroupedList(
      accounts,
      'CREDIT_CARD',
      renderCreditCard,
      children => {
        const totalDebt = children.reduce((s, c) => s + ratesEngine.convert(c.invoice ?? c.invoice_amount ?? 0, c.default_currency, baseCurr, baseCurr === 'PYG' ? 'sell' : 'mid'), 0);
        return `<span class="text-rose">${escapeHtml(formatCurrency(totalDebt, baseCurr))}</span>`;
      },
      '💳'
    );
  }
}
