/* ==========================================================================
   TIMELINE (EXTRATO) VIEW (TIMELINEVIEW.JS)
   Section 2.4 of Architecture: Chronological Timeline with Rate Snapshots
   ========================================================================== */

import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { escapeHtml, formatCurrency, formatTimelineDate, formatTime } from '../utils/formatters.js';

export class TimelineView {
  constructor(app) {
    this.app = app;
    this.searchQuery = '';
    this.activeFilter = 'ALL';
    this._searchTimer = null;
    this.bindEvents();
  }

  bindEvents() {
    // 1. Search Box (debounced 150ms)
    const searchInput = document.getElementById('timeline-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.toLowerCase().trim();
        clearTimeout(this._searchTimer);
        this._searchTimer = setTimeout(() => this.render(), 150);
      });
    }

    // 2. Filter Chips (ALL, EXPENSE, INCOME, SWAP)
    const chips = document.querySelectorAll('.filter-chip');
    chips.forEach(chip => {
      chip.addEventListener('click', () => {
        chips.forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        this.activeFilter = chip.dataset.filter;
        this.render();
      });
    });

    // 3. Delegate Transaction Actions (Delete & Duplicate)
    const listEl = document.getElementById('timeline-groups-list');
    if (listEl) {
      listEl.addEventListener('click', (e) => {
        const editBtn=e.target.closest('.tx-btn-mini.edit');if(editBtn){this.app.enhancements.openEdit(editBtn.dataset.id);return;}
        const deleteBtn = e.target.closest('.tx-btn-mini.delete');
        if (deleteBtn) {
          e.stopPropagation();
          const txId = deleteBtn.dataset.id;
          if (txId) {
            try {
              const deleted = store.deleteTransaction(txId);
              if (deleted) {
                this.app.showToast('Lançamento excluído.', 'info', {action:()=>store.restoreTransaction(deleted),label:'Desfazer'});
              }
            } catch (error) {
              this.app.showToast(error.message, 'error');
            }
          }
          return;
        }

        const duplicateBtn = e.target.closest('.tx-btn-mini.duplicate');
        if (duplicateBtn) {
          e.stopPropagation();
          const txId = duplicateBtn.dataset.id;
          if (txId) {
            if(!confirm('Duplicar este lançamento com a data de hoje? O saldo será alterado novamente.'))return;
            try { store.duplicateTransaction(txId); }
            catch (error) { this.app.showToast(error.message, 'error'); return; }
            this.app.showToast('Lançamento duplicado com sucesso!', 'success');
          }
          return;
        }
      });
    }
  }

  render() {
    const listEl = document.getElementById('timeline-groups-list');
    if (!listEl) return;

    const baseCurr = store.settings.baseCurrency;
    const catMap = new Map(store.categories.map(c => [c.id, c]));
    const accMap = new Map(store.accounts.map(a => [a.id, a]));
    const query = this.searchQuery;

    // Filter transactions in a single pass with O(1) category/account lookups
    const filtered = [];
    for (const tx of store.transactions) {
      if (this.activeFilter !== 'ALL' && tx.tx_type !== this.activeFilter) continue;

      if (query) {
        const noteMatch = (tx.note || '').toLowerCase().includes(query);
        const tagMatch = (tx.tags || []).some(t => t.toLowerCase().includes(query));
        const assetMatch = [tx.asset_from, tx.asset_to].some(asset => (asset || '').toLowerCase().includes(query));
        const cat = catMap.get(tx.category_id);
        const catMatch = cat && cat.name.toLowerCase().includes(query);
        const accFrom = accMap.get(tx.account_from_id);
        const accTo = accMap.get(tx.account_to_id);
        const accMatch = (accFrom && accFrom.name.toLowerCase().includes(query))
          || (accTo && accTo.name.toLowerCase().includes(query));

        if (!noteMatch && !tagMatch && !assetMatch && !catMatch && !accMatch) continue;
      }

      filtered.push({ tx, ts: Date.parse(tx.tx_date) || 0 });
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>
          <p>Nenhuma transação encontrada.</p>
        </div>
      `;
      return;
    }

    // Group transactions by date string using pre-parsed timestamps
    const groups = new Map();
    filtered.sort((a, b) => b.ts - a.ts);
    for (const { tx, ts } of filtered) {
      const dateKey = new Date(ts).toDateString();
      let list = groups.get(dateKey);
      if (!list) {
        list = [];
        groups.set(dateKey, list);
      }
      list.push(tx);
    }

    const parts = [];
    for (const [dateKey, txs] of groups) {
      const groupHeader = formatTimelineDate(dateKey);

      const itemsHtml = txs.map(tx => {
        const isExpense = tx.tx_type === 'EXPENSE';
        const isIncome = tx.tx_type === 'INCOME';
        const isSwap = tx.tx_type === 'SWAP';

        const category = catMap.get(tx.category_id);
        const icon = isSwap ? '🔄' : (category ? category.icon : (isIncome ? '💰' : '💳'));

        const account = accMap.get(tx.account_from_id || tx.account_to_id);
        const accountName = account ? account.name : 'Conta Geral';

        const amountSign = isExpense ? '-' : (isIncome ? '+' : '');
        const amountClass = isExpense ? 'is-expense' : (isIncome ? 'is-income' : 'is-swap');

        const primaryAsset = isIncome ? tx.asset_to : tx.asset_from;
        const primaryAmount = isIncome ? tx.amount_to : tx.amount_from;
        const formattedPrimary = `${amountSign}${escapeHtml(formatCurrency(primaryAmount, primaryAsset))}`;

        // Equivalent in Base Currency if different
        let baseSubText = '';
        if (primaryAsset !== baseCurr) {
          const baseVal = store.getTransactionValue(tx, baseCurr);
          baseSubText = `≈ ${escapeHtml(formatCurrency(baseVal, baseCurr))}`;
        }

        const details = isSwap ? '<div class="tx-transfer-detail sensitive-data">Recebido: '+escapeHtml(formatCurrency(tx.amount_to,tx.asset_to))+' • Câmbio efetivo: 1 '+escapeHtml(tx.asset_from)+' = '+Number(tx.amount_to/tx.amount_from).toLocaleString('pt-BR',{maximumFractionDigits:8})+' '+escapeHtml(tx.asset_to)+(tx.fee_amount>0?' • Tarifa: '+escapeHtml(formatCurrency(tx.fee_amount,tx.asset_from)):'')+'</div>' : '';
        return `
          <div class="tx-card" data-type="${escapeHtml(tx.tx_type)}">
            <div class="tx-left">
              <div class="tx-icon-box">${escapeHtml(icon)}</div>
              <div class="tx-info">
                <div class="tx-title-row">
                  <span class="tx-title">${escapeHtml(tx.note || (category ? category.name : 'Lançamento'))}</span>
                  ${(tx.tags || []).map(t => `<span class="tx-tag-badge">${escapeHtml(t)}</span>`).join('')}
                </div>
                <div class="tx-meta-row">
                  <span class="tx-account-name">${escapeHtml(accountName)}</span>
                  <span>•</span>
                  <span>${escapeHtml(formatTime(tx.tx_date))}</span>
                  ${tx.exchange_rate_snapshot ? `
                    <span>•</span>
                    <span class="tx-rate-snapshot-badge" title="Cotação Histórica Gravada">⚡ ${escapeHtml(tx.exchange_rate_snapshot)}</span>
                  ` : ''}
                </div>
              </div>
            </div>

            <div class="tx-right">
              <div class="tx-amount ${amountClass} sensitive-data">${formattedPrimary}</div>
              ${details}
              ${tx.installment_count ? `<div class="muted">Parcela ${escapeHtml(tx.installment_number)}/${escapeHtml(tx.installment_count)}</div>` : ''}
              ${tx.adjustment ? '<div class="muted">Ajuste de saldo</div>' : ''}
              ${baseSubText ? `<div class="tx-base-val">${baseSubText}</div>` : ''}
              <div class="tx-actions-hover">
                ${tx.installment_group?`<button type="button" class="tx-btn-mini" data-manage-purchase="${escapeHtml(tx.installment_group)}" title="Gerenciar compra parcelada" aria-label="Gerenciar parcelas">☷</button>`:''}
                <button type="button" class="tx-btn-mini edit" data-id="${escapeHtml(tx.id)}" title="Editar lançamento" aria-label="Editar">✎</button>
                <button type="button" class="tx-btn-mini duplicate" data-id="${escapeHtml(tx.id)}" title="Duplicar lançamento" aria-label="Duplicar">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
                </button>
                <button type="button" class="tx-btn-mini delete" data-id="${escapeHtml(tx.id)}" title="Excluir lançamento" aria-label="Excluir">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
              </div>
            </div>
          </div>
        `;
      }).join('');

      parts.push(`
        <div class="timeline-group">
          <div class="group-date-header">${escapeHtml(groupHeader)}</div>
          ${itemsHtml}
        </div>
      `);
    }

    listEl.innerHTML = parts.join('');
  }
}
