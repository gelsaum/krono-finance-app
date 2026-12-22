/* ==========================================================================
   TIMELINE (EXTRATO) VIEW (TIMELINEVIEW.JS)
   Section 2.4 of Architecture: Chronological Timeline with Rate Snapshots
   ========================================================================== */

import {byline} from '../utils/authorship.js';
import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { addMonthsClamped } from '../finance.js';
import { escapeHtml, formatCurrency, formatTimelineDate, formatTime, monthKey } from '../utils/formatters.js';
import { getLocale, t, tr } from '../utils/i18n.js';

export class TimelineView {
  constructor(app) {
    this.app = app;
    this.searchQuery = '';
    this.activeFilter = 'ALL';
    this.selectedMonth = monthKey();
    this.scope='past';
    this._searchTimer = null;
    this.bindEvents();
    document.getElementById('timeline-month-input').value=this.selectedMonth;
    document.getElementById('timeline-all-dates-btn').classList.remove('active');
    document.getElementById('timeline-state').onclick=e=>{
      if(!e.target.dataset.scope)return;
      this.scope=e.target.dataset.scope;
      this.renderState();
      this.setMonthFilter(this.scope==='future'?'':monthKey());
    };
  }

  renderState(){
    document.getElementById('timeline-state').innerHTML=['past','future'].map((s,i)=>
      `<button data-scope="${s}" aria-pressed="${this.scope===s}">${i?tr('Previstos','Previstos','Upcoming'):tr('Realizados','Realizados','Recorded')}</button>`).join('');
  }

  setMonthFilter(period) {
    const clean = typeof period === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(period) ? period : '';
    this.selectedMonth = clean;
    const monthInput = document.getElementById('timeline-month-input');
    const allBtn = document.getElementById('timeline-all-dates-btn');
    if (monthInput) monthInput.value = this.selectedMonth;
    if (allBtn) allBtn.classList.toggle('active', !this.selectedMonth);
    this.render();
  }

  stepMonth(delta) {
    const base = this.selectedMonth || monthKey();
    const nextDate = addMonthsClamped(new Date(`${base}-15T12:00:00`), delta);
    this.setMonthFilter(monthKey(nextDate));
  }

  bindEvents() {
    // 1. Search Box (debounced 150ms)
    const searchInput = document.getElementById('timeline-search-input');
    if (searchInput) {
      const fav=document.createElement('details');
      fav.className='kr-filters';
      fav.innerHTML='<summary>Buscas salvas</summary><button class="btn-create">Salvar busca atual</button><div></div>';
      document.getElementById('timeline-state').after(fav);
      const list=fav.querySelector('div');
      const save=items=>{store.settings.savedSearches=items;store.save({deviceOnly:true});};
      const load=()=>{try{const items=store.settings.savedSearches;return Array.isArray(items)?items.filter(s=>typeof s==='string').slice(0,12):[];}catch{return []}};
      const draw=()=>{
        list.replaceChildren();
        for(const term of load()){
          const row=document.createElement('div'),use=document.createElement('button'),remove=document.createElement('button');
          row.className='kr-line';use.className='btn-create sensitive-data';use.textContent=term;
          use.onclick=()=>{searchInput.value=term;searchInput.dispatchEvent(new Event('input'));fav.open=false;};
          remove.textContent='Remover';remove.className='btn-create';
          remove.onclick=()=>{save(load().filter(t=>t!==term));draw();};
          row.append(use,remove);list.append(row);
        }
      };
      fav.ontoggle=draw;
      fav.querySelector('button').onclick=()=>{
        const term=searchInput.value.trim();
        if(!term)return this.app.showToast('Digite uma busca no extrato.','info');
        save([...new Set([term,...load()])].slice(0,12));draw();
      };
      searchInput.addEventListener('input', (e) => {
        this.searchQuery = e.target.value.toLowerCase().trim();
        clearTimeout(this._searchTimer);
        this._searchTimer = setTimeout(() => this.render(), 150);
      });
    }

    // 1b. Month / History Jump Bar
    const monthInput = document.getElementById('timeline-month-input');
    const prevBtn = document.getElementById('timeline-prev-month');
    const nextBtn = document.getElementById('timeline-next-month');
    const allDatesBtn = document.getElementById('timeline-all-dates-btn');
    if (monthInput) {
      monthInput.addEventListener('change', (e) => {
        this.setMonthFilter(e.target.value);
      });
    }
    if (prevBtn) prevBtn.addEventListener('click', () => this.stepMonth(-1));
    if (nextBtn) nextBtn.addEventListener('click', () => this.stepMonth(1));
    if (allDatesBtn) allDatesBtn.addEventListener('click', () => this.setMonthFilter(''));

    // 2. Filter Chips (ALL, EXPENSE, INCOME, SWAP)
    const chips = document.querySelectorAll('.filter-tabs-row .filter-chip[data-filter]');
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
    const selectedMonth = this.selectedMonth || '';
    const summaryEl = document.getElementById('timeline-period-summary');

    // Filter transactions in a single pass with O(1) category/account lookups
    const filtered = [];
    let periodIncome = 0;
    let periodExpense = 0;
    const tomorrow=new Date();tomorrow.setHours(24,0,0,0);
    for (const tx of store.transactions) {
      const parsedTs = Date.parse(tx.tx_date);
      const ts = Number.isFinite(parsedTs) ? parsedTs : 0;
      if(this.scope && (ts>=tomorrow)!==(this.scope==="future"))continue;
      const txDate = new Date(ts);
      if (selectedMonth && (!Number.isFinite(parsedTs) || monthKey(txDate) !== selectedMonth)) continue;
      if (this.activeFilter !== 'ALL' && tx.tx_type !== this.activeFilter) continue;

      if (query) {
        const noteMatch = (tx.note || '').toLowerCase().includes(query);
        const tagMatch = (tx.tags || []).some(t => t.toLowerCase().includes(query));
        const assetMatch = [tx.asset_from, tx.asset_to].some(asset => (asset || '').toLowerCase().includes(query));
        const amountMatch = [tx.amount_from, tx.amount_to].some(val => val != null && String(val).toLowerCase().includes(query));
        const dayStr = String(txDate.getDate()).padStart(2, '0');
        const monStr = String(txDate.getMonth() + 1).padStart(2, '0');
        const yearStr = String(txDate.getFullYear());
        const dateMatch = Number.isFinite(ts) && (
          `${dayStr}/${monStr}/${yearStr}`.includes(query)
          || `${yearStr}-${monStr}-${dayStr}`.includes(query)
        );
        const cat = catMap.get(tx.category_id);
        const catMatch = cat && cat.name.toLowerCase().includes(query);
        const accFrom = accMap.get(tx.account_from_id);
        const accTo = accMap.get(tx.account_to_id);
        const accMatch = (accFrom && accFrom.name.toLowerCase().includes(query))
          || (accTo && accTo.name.toLowerCase().includes(query));

        const linked=[tx.responsible,tx.created_by_name,tx.registered_via,store.properties.find(a=>a.id===tx.asset_id)?.name].some(s=>String(s||'').toLowerCase().includes(query));
        if (!linked && !noteMatch && !tagMatch && !assetMatch && !amountMatch && !dateMatch && !catMatch && !accMatch) continue;
      }

      if (!tx.adjustment) {
        const val = store.getTransactionValue(tx, baseCurr);
        if (tx.tx_type === 'INCOME') periodIncome += val;
        else if (tx.tx_type === 'EXPENSE') periodExpense += val;
        else if (tx.tx_type === 'SWAP' && tx.fee_amount > 0) {
          periodExpense += (tx.base_currency === baseCurr && Number.isFinite(tx.fee_base_value))
            ? tx.fee_base_value
            : ratesEngine.convert(tx.fee_amount, tx.asset_from, baseCurr);
        }
      }

      filtered.push({ tx, ts });
    }

    if (summaryEl) {
      summaryEl.classList?.toggle?.('hide', false);
      const label = selectedMonth
        ? new Date(`${selectedMonth}-15T12:00:00`).toLocaleDateString(getLocale(), { month: 'short', year: 'numeric' })
        : t('timeline.all');
      summaryEl.innerHTML =
        `<span class="period-summary-title">${escapeHtml(label)} • ${filtered.length} ${escapeHtml(t('timeline.entries_short'))}</span>` +
        `<span class="period-summary-vals">` +
          `<span class="text-emerald sensitive-data">+${escapeHtml(formatCurrency(periodIncome, baseCurr))}</span>` +
          `<span class="text-rose sensitive-data">-${escapeHtml(formatCurrency(periodExpense, baseCurr))}</span>` +
        `</span>`;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor"><circle cx="12" cy="12" r="10"/><path d="M8 12h8"/></svg>
          <p>${escapeHtml(selectedMonth ? t('timeline.empty_month') : t('timeline.empty'))}</p>
        </div>
      `;
      return;
    }

    // Group transactions by date string using pre-parsed timestamps
    const groups = new Map();
    filtered.sort((a, b) => this.scope==="future"?a.ts-b.ts:b.ts-a.ts);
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
    const currentYear = new Date().getFullYear();
    for (const [dateKey, txs] of groups) {
      const baseHeader = formatTimelineDate(dateKey);
      const groupYear = new Date(dateKey).getFullYear();
      const groupHeader = (groupYear !== currentYear && baseHeader !== t('date.today') && baseHeader !== t('date.yesterday'))
        ? `${baseHeader} ${groupYear}`
        : baseHeader;

      const itemsHtml = txs.map(tx => {
        const isExpense = tx.tx_type === 'EXPENSE';
        const isIncome = tx.tx_type === 'INCOME';
        const isSwap = tx.tx_type === 'SWAP';

        const category = catMap.get(tx.category_id);
        const icon = isSwap ? '🔄' : (category ? category.icon : (isIncome ? '💰' : '💳'));

        const accFrom = accMap.get(tx.account_from_id);
        const accTo = accMap.get(tx.account_to_id);
        const accountName = isSwap && accFrom && accTo
          ? `${accFrom.name} → ${accTo.name}`
          : (accFrom || accTo)?.name || t('timeline.general_account');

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

        const totalDebit=tx.amount_from+(tx.fee_amount||0);
        const inverse=tx.asset_from==='PYG'||(tx.asset_from==='BRL'&&tx.asset_to==='USD');
        const effective=inverse?totalDebit/tx.amount_to:tx.amount_to/totalDebit;
        const quote=isSwap&&tx.asset_from!==tx.asset_to
          ? ` • ${escapeHtml(t('timeline.fx_effective'))} 1 ${escapeHtml(inverse?tx.asset_to:tx.asset_from)} = ${effective.toLocaleString(getLocale(),{maximumFractionDigits:10})} ${escapeHtml(inverse?tx.asset_from:tx.asset_to)}` : '';
        const details = isSwap ? `<div class="tx-transfer-detail sensitive-data">${escapeHtml(t('timeline.received'))} ${escapeHtml(formatCurrency(tx.amount_to,tx.asset_to))}${quote}${tx.fee_amount>0?` • ${escapeHtml(t('timeline.fee'))} ${escapeHtml(formatCurrency(tx.fee_amount,tx.asset_from))} • Débito total ${escapeHtml(formatCurrency(totalDebit,tx.asset_from))}`:''}</div>` : '';
        const extraBadges = [
          details,
          tx.exchange_rate_snapshot ? `<span class="tx-rate-snapshot-badge" title="Cotação Histórica Gravada">⚡ ${escapeHtml(tx.exchange_rate_snapshot)}</span>` : ''
        ].filter(Boolean).join('');

        return `
          <div class="tx-card" data-type="${escapeHtml(tx.tx_type)}">
            <div class="tx-row-main">
              <div class="tx-left">
                <div class="tx-icon-box">${escapeHtml(icon)}</div>
                <div class="tx-main-info">
                  <div class="tx-title">${escapeHtml(tx.note || (category ? category.name : 'Lançamento'))}</div>
                  <div class="tx-submeta">
                    <span class="tx-account-name">${escapeHtml(accountName)}</span>
                    ${category ? `<span>•</span><span class="tx-category-name">${escapeHtml(category.name)}</span>` : ''}
                    <span>•</span>
                    <span>${escapeHtml(formatTime(tx.tx_date))}</span>
                    ${tx.asset_id ? `<span> · ${escapeHtml(store.properties.find(a=>a.id===tx.asset_id)?.name)}</span>` : ''}
                    ${tx.responsible ? `<span> · ${tx.tx_type==='INCOME'?'Recebeu':'Pagou'}: ${escapeHtml(tx.responsible)}</span>` : ''}
                    ${tx.installment_count ? `<span>• Parcela ${escapeHtml(tx.installment_number)}/${escapeHtml(tx.installment_count)}</span>` : ''}
                    ${tx.adjustment ? '<span>• Ajuste de saldo</span>' : ''}
                  </div>
                </div>
              </div>
              <div class="tx-amount-col">
                <div class="tx-amount ${amountClass} sensitive-data">${formattedPrimary}</div>
                ${baseSubText ? `<div class="tx-base-val">${baseSubText}</div>` : ''}
              </div>
            </div>
            <div class="tx-byline">${escapeHtml(byline(tx))}</div>
            ${extraBadges ? `<div class="tx-extra-row">${extraBadges}</div>` : ''}
            <details class="tx-row-footer tx-menu"><summary aria-label="${tr('Ações','Acciones','Actions')}">•••</summary>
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
            </details>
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
