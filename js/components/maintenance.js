import {review,reviewControls,previewTotals} from './review.js';
import { ledgerStorage as localStorage, activeSpace } from '../storage/space.js';
import { APP_VERSION, getReleaseNotes } from '../version.js';
import { store } from '../store.js';
import { ratesEngine } from '../rates.js';
import { addMonthsClamped } from '../finance.js';
import { escapeHtml as h, formatCurrency as money, formatTime, formatTimelineDate, monthKey, parseFlexibleNumber as num } from '../utils/formatters.js';
import { getLanguage, getLocale, tr, t } from '../utils/i18n.js';
import { BUILTIN_BANK_PROFILES, getAllBankProfiles } from '../utils/bankProfiles.js';
import { extractPdfStatement } from '../utils/pdfExtractor.js';
import { guessCategoryId, parseStatementWithProfile, reconcileBatch } from '../utils/statementParser.js';
import { el, optionsHtml as options, fieldHtml as field, sheetHtml as sheet } from '../utils/domHelpers.js';
export class Maintenance {
 constructor(app){this.app=app;this.mount();this.bind();window.dispatchEvent(new Event('krono-ui-ready'));}
 mount(){
  el('modal-backdrop').insertAdjacentHTML('beforeend',[
   sheet('fixed-payment-sheet', 'Pagamento de despesa', `
    <p id="fixed-payment-caption"></p>
    <form id="fixed-payment-default-form" class="enhance-form">
      <label class="form-group">
        <span class="form-label" data-i18n="fixed.default_account">Conta padrão de pagamento</span>
        <select id="fixed-payment-default-account" class="form-select"></select>
      </label>
      <button type="submit" class="btn-secondary" data-i18n="fixed.default_account_save">Salvar conta padrão</button>
    </form>
    <form id="fixed-payment-form" class="enhance-form">
      <label class="form-group">
        <span class="form-label" data-i18n="fixed.this_payment_account">Conta deste pagamento</span>
        <select id="fixed-payment-account" class="form-select" required></select>
      </label>
      ${field('fixed-payment-amount','Valor deste pagamento (na moeda da despesa)','text','inputmode="decimal" required')}
      <button id="fixed-payment-submit" class="btn-primary">Registrar pagamento</button>
    </form>
    <h4 style="margin:18px 0 10px">Pagamentos registrados</h4>
    <div id="fixed-payments-list"></div>
   `),
   sheet('accounts-manager-sheet','Contas e cartões', '<p class="muted">Arquivar tira a conta dos novos lançamentos. Saldos, dívidas e histórico continuam nos cálculos. Você pode reativá-la.</p><div id="accounts-manager-list" class="enhance-list"></div>'),
   sheet('account-edit-sheet','Editar conta ou cartão',`<form id="account-edit-form" class="enhance-form">${field('account-edit-name','Nome da conta / cartão','text','required maxlength="100"')}<label class="form-group"><span class="form-label">Tipo de custódia</span><select id="account-edit-type" class="form-select"><option value="FIAT_BANK">Banco Tradicional</option><option value="CREDIT_CARD">Cartão de Crédito</option><option value="CASH">Espécie / Dinheiro Vivo</option><option value="CRYPTO_WALLET">Carteira Cripto / Exchange</option></select></label><label class="form-group"><span class="form-label">Instituição / Provedor (opcional)</span><select id="account-edit-group" class="form-select"></select></label><label class="form-group"><span class="form-label">Moeda principal</span><select id="account-edit-currency" class="form-select"></select></label><div id="account-edit-card-fields" class="enhance-form" hidden>${field('account-edit-limit','Limite total do cartão','text','inputmode="decimal"')}<div class="form-row">${field('account-edit-closing-day','Dia de fechamento','number','min="1" max="31"')}${field('account-edit-due-day','Dia de vencimento','number','min="1" max="31"')}</div><label id="account-edit-invert-wrap" class="account-check-row" hidden><input type="checkbox" id="account-edit-invert-debt"><span id="account-edit-invert-label"></span></label></div><p id="account-edit-hint" class="muted"></p><button type="submit" class="btn-primary">Salvar alterações</button><div class="account-danger-zone"><button type="button" id="account-edit-archive-btn" class="btn-secondary" style="flex:1">Arquivar</button><button type="button" id="account-edit-delete-btn" class="btn-danger-outline">🗑️ Excluir</button></div></form>`),
   sheet('institution-groups-sheet','Gerenciar Instituições',`<form id="inst-group-form" class="enhance-form"><input type="hidden" id="inst-group-id">${field('inst-group-name','Nome da instituição / corretora *','text','required maxlength="60" placeholder="Ex: Banco GNB, Binance, Atlas"')}<label class="form-group"><span class="form-label">Seção</span><select id="inst-group-category" class="form-select"><option value="FIAT">Contas Tradicionais (Fiat)</option><option value="CRYPTO">Cripto Wallets & Custódia</option><option value="CREDIT_CARD">Cartões de Crédito</option></select></label><div class="stmt-profile-row"><button type="submit" class="btn-primary" style="flex:1">Salvar instituição</button><button type="button" id="inst-group-reset-btn" class="btn-secondary">Limpar</button></div></form><div id="inst-groups-list" class="enhance-list" style="margin-top:14px"></div>`),
   sheet('purchase-manager-sheet','Compra parcelada',`<p id="purchase-caption"></p><p class="muted">Altera ou cancela somente parcelas com data de hoje ou futura. Parcelas anteriores permanecem no histórico. Cancele apenas parcelas que realmente deixaram de ser cobradas.</p><form id="purchase-form" class="enhance-form">${field('purchase-note','Descrição')}${field('purchase-amount','Novo valor de cada parcela (vazio mantém os valores atuais)','text','inputmode="decimal"')}${field('purchase-date','Nova data da primeira parcela restante (opcional)','date')}<button class="btn-primary">Salvar parcelas restantes</button></form><button id="purchase-cancel" class="btn-secondary" style="margin-top:14px">Cancelar parcelas restantes</button><div id="purchase-lines" class="enhance-list"></div>`),
   sheet('import-statement-sheet','Importar Extrato / Fatura (PDF, CSV, OFX)',`<div class="enhance-form"><p class="muted">Envie o extrato PDF (Banco Atlas, GNB, Itaú, etc.), CSV ou OFX. O app identifica o banco automaticamente, evita duplicados e permite criar perfis personalizados.</p><label class="form-group"><span class="form-label">Perfil do Banco</span><div class="stmt-profile-row"><select id="stmt-profile" class="form-select"></select><button type="button" id="open-bank-profiles-btn" class="btn-secondary">⚙️ Perfis</button></div></label><div id="stmt-detected-banner" class="stmt-detected-banner" hidden></div><label class="form-group"><span class="form-label">Conta ou Cartão de destino</span><select id="stmt-account" class="form-select"></select></label><label class="form-group"><span class="form-label">Arquivo PDF, CSV ou OFX</span><input id="stmt-file" type="file" accept=".pdf,.csv,.ofx,.qfx,.txt,application/pdf" class="form-input"></label><label id="stmt-pdf-password-wrap" class="form-group" hidden><span class="form-label">🔒 Senha do PDF protegido</span><input id="stmt-pdf-password" type="password" class="form-input" placeholder="Digite a senha do extrato PDF e clique em Analisar"></label><label class="form-group"><span class="form-label">Texto extraído ou cole CSV / OFX</span><textarea id="stmt-raw" class="form-input" rows="4" placeholder="Selecione um PDF/CSV/OFX acima ou cole o texto do extrato..."></textarea></label><button type="button" id="stmt-analyze-btn" class="btn-secondary">Analisar extrato</button><div id="stmt-preview-summary" class="muted"></div><div id="stmt-preview-list" class="enhance-list"></div><button type="button" id="stmt-commit-btn" class="btn-primary" hidden>Importar selecionados</button></div>`),
   sheet('bank-profiles-sheet','Perfis de Banco (PDF/Extrato)',`<div class="enhance-form"><p class="muted">Crie ou ajuste regras para cada banco ou cartão (Atlas, GNB, Itaú, Ueno, etc.). Ao enviar um arquivo, o KRONO detecta o perfil pelas palavras-chave.</p><form id="bank-profile-form" class="enhance-form"><input type="hidden" id="bp-id">${field('bp-name','Nome do perfil *','text','required placeholder="Ex: Banco GNB — Cartão Mastercard"')}${field('bp-keywords','Palavras-chave para detectar o banco (vírgula)','text','placeholder="Ex: banco atlas, 4043 84, visa clasica sol"')}<label class="form-group"><span class="form-label">Tipo de extrato</span><select id="bp-kind" class="form-select"><option value="BANK_ACCOUNT">Conta bancária (Extrato / Débito e Crédito)</option><option value="CREDIT_CARD">Cartão de crédito (Fatura / Compras)</option></select></label><label class="form-group"><span class="form-label">Formato do extrato</span><select id="bp-parser-format" class="form-select"><option value="AUTO">Automático</option><option value="BANCARD_CARD">Fatura Bancard (Atlas, GNB, etc.)</option><option value="STANDARD">Extrato / Tabela padrão</option></select></label><label class="form-group"><span class="form-label">Conta / Cartão padrão no KRONO</span><select id="bp-account" class="form-select"></select></label><label class="form-group"><span class="form-label">Moeda padrão</span><select id="bp-currency" class="form-select"></select></label><label class="form-group"><span class="form-label">Leitura das colunas de valor</span><select id="bp-amount-mode" class="form-select"><option value="AUTO">Automático (detecta Saldo e Débito/Crédito)</option><option value="LAST_BEFORE_BALANCE">Penúltimo número (último é Saldo)</option><option value="LAST_NUMBER">Último número da linha</option></select></label>${field('bp-expense-kw','Palavras extras de Despesa (vírgula)','text','placeholder="compra, debito, mantenim, seg.de canc"')}${field('bp-income-kw','Palavras extras de Receita (vírgula)','text','placeholder="credito, deposito, reint, reembolso"')}${field('bp-ignore','Linhas a ignorar (vírgula)','text','placeholder="su pago, saldo anterior, saldo final"')}<div class="stmt-profile-row"><button type="submit" class="btn-primary" style="flex:1">Salvar perfil</button><button type="button" id="bp-reset-btn" class="btn-secondary">Limpar</button></div></form><h4 class="bp-section-title">Seus perfis salvos</h4><div id="bp-custom-list" class="enhance-list"></div><h4 class="bp-section-title">Modelos prontos (clique para personalizar)</h4><div id="bp-builtin-list" class="enhance-list"></div></div>`),
   `<div id="changelog-sheet" class="bottom-sheet maintenance-sheet hide"><div class="sheet-header"><h3 data-i18n="changelog.title">${h(t('changelog.title'))}</h3><button type="button" class="sheet-close-btn" aria-label="Fechar">×</button></div><p class="muted" data-i18n="changelog.subtitle">${h(t('changelog.subtitle'))}</p><div id="changelog-list" class="enhance-list"></div></div>`,
   `<div id="account-history-sheet" class="bottom-sheet maintenance-sheet hide"><div class="sheet-header"><h3 id="acc-history-title">${h(t('history.title'))}</h3><button type="button" class="sheet-close-btn" aria-label="Fechar">×</button></div><p id="acc-history-balance" class="muted"></p><div class="timeline-period-bar" style="margin-top:10px"><button type="button" id="acc-history-prev-month" class="period-nav-btn" aria-label="Mês anterior">‹</button><input type="month" id="acc-history-month" class="timeline-month-input" aria-label="Filtrar histórico por mês"><button type="button" id="acc-history-next-month" class="period-nav-btn" aria-label="Próximo mês">›</button><button type="button" id="acc-history-all-btn" class="filter-chip" data-i18n="history.all">${h(t('history.all'))}</button></div><div id="acc-history-summary" class="acc-history-summary"></div><div id="acc-history-list" class="enhance-list"></div></div>`
  ].join(''));
  document.querySelectorAll('.maintenance-sheet .sheet-close-btn').forEach(b=>b.onclick=()=>this.app.modals.closeAll());
  if(el('app-version'))el('app-version').textContent='KRONO '+APP_VERSION;
  if(!el('manage-accounts'))el('open-local-backups').insertAdjacentHTML('beforebegin','<button id="open-statement-import" class="btn-secondary" data-i18n="settings.import_stmt">📄 Importar Extrato (PDF/CSV/OFX)</button><button id="open-bank-profiles-settings" type="button" class="btn-secondary" data-i18n="settings.bank_profiles">🏦 Perfis de Banco (PDF/Extrato)</button><button id="manage-accounts" class="btn-secondary" data-i18n="settings.manage_accounts">Gerenciar contas e cartões</button><section class="sync-vault-card"><strong data-i18n="settings.sync_title">☁️ Sincronização & Isolamento</strong><p id="sync-backup-status" class="muted" role="status"></p><div id="sync-google-box" class="sync-vault-controls"><div id="sync-google-profile" class="google-user-badge" hidden><img id="sync-google-avatar" class="google-user-avatar" alt=""><div class="google-user-meta"><strong id="sync-google-name"></strong><span id="sync-google-email" class="muted"></span></div><button type="button" id="sync-google-logout-btn" class="btn-secondary">Sair</button></div><button type="button" id="sync-google-login-btn" class="btn-google-login" hidden><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"/><path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.09.73-2.48 1.16-4.22 1.16-3.24 0-5.99-2.19-6.97-5.14H1.02v3.14C3.03 21.14 7.21 24 12 24Z"/><path fill="#FBBC05" d="M5.03 14.01c-.25-.73-.39-1.52-.39-2.33s.14-1.6.39-2.33V6.21H1.02A11.98 11.98 0 0 0 0 11.68c0 1.93.46 3.76 1.02 5.47l4.01-3.14Z"/><path fill="#EA4335" d="M12 4.65c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.11 15.3 0 12 0 7.21 0 3.03 2.86 1.02 7.02l4.01 3.14c.98-2.95 3.73-5.51 6.97-5.51Z"/></svg><span>Entrar com Google (Gmail)</span></button></div><div id="sync-multi-disconnected" class="sync-vault-controls" hidden><input id="sync-vault-key-input" class="form-input" type="text" placeholder="Cole sua chave pessoal (ex: krono_...)" data-i18n-placeholder="settings.sync_key_placeholder" autocomplete="off"><button type="button" id="sync-generate-key-btn" class="btn-primary" data-i18n="settings.sync_create_key">🔑 Criar minha chave pessoal (Nuvem)</button><button type="button" id="sync-connect-key-btn" class="btn-secondary" data-i18n="settings.sync_connect_key">🔗 Conectar com chave existente</button></div><div id="sync-multi-connected" class="sync-vault-controls" hidden><p id="sync-vault-key-mask" class="muted"></p><button type="button" id="sync-copy-key-btn" class="btn-secondary" data-i18n="settings.sync_copy_key">📋 Copiar minha chave pessoal</button><button type="button" id="sync-copy-mcp-url-btn" class="btn-secondary" data-i18n="settings.sync_copy_mcp">🤖 Copiar link MCP (Claude celular)</button><button type="button" id="sync-disconnect-key-btn" class="btn-secondary" data-i18n="settings.sync_disconnect">🚪 Desconectar da nuvem</button></div><button id="trigger-daily-pc-backup" class="btn-secondary" data-i18n="settings.sync_daily_backup" hidden>Salvar backup diário no servidor</button></section><p id="backup-export-reminder" class="muted" role="status"></p><section class="update-card"><strong id="app-version">KRONO '+h(APP_VERSION)+'</strong><p id="app-update-status" class="muted" role="status">Verificando atualizações…</p><button id="check-app-update" class="btn-secondary" data-i18n="settings.check_update">Verificar atualização</button><button id="open-changelog-btn" type="button" class="btn-secondary" data-i18n="settings.changelog_btn">✨ Ver novidades da versão</button><button id="open-install-overlay-btn" type="button" class="btn-secondary" data-i18n="settings.install_overlay_btn" hidden>📲 Instalar app no celular</button><button id="apply-app-update" class="btn-primary" data-i18n="settings.apply_update" hidden>Atualizar agora</button></section>');
 }
 bind(){
  const settingsSearch = el('settings-search-input');
  if (settingsSearch) {
   settingsSearch.oninput = () => {
    const q = settingsSearch.value.trim().toLowerCase();
    const stack = el('settings-sheet')?.querySelector('.settings-groups-stack');
    if (!stack) return;
    stack.querySelectorAll('.settings-section-card, .settings-danger-card').forEach(section => {
     if (!q) {
      section.classList.remove('is-filter-hidden');
      section.querySelectorAll('.is-filter-hidden').forEach(node => node.classList.remove('is-filter-hidden'));
      return;
     }
     const titleEl = section.querySelector('.settings-section-title');
     const titleMatches = titleEl && titleEl.textContent.toLowerCase().includes(q);
     const items = section.querySelectorAll('.lang-switcher-card, .settings-subcard, .sync-vault-card, .update-card, .settings-section-actions > button, .settings-section-actions > label, .btn-danger-solid');
     let visibleCount = 0;
     items.forEach(item => {
      const matches = titleMatches || item.textContent.toLowerCase().includes(q);
      item.classList.toggle('is-filter-hidden', !matches);
      if (matches) visibleCount++;
     });
     section.classList.toggle('is-filter-hidden', !titleMatches && visibleCount === 0);
    });
   };
  }
  const submit=(id,fn)=>el(id).onsubmit=e=>{e.preventDefault();try{fn()}catch(error){this.app.showToast(error.message,'error')}};
  el('manage-accounts').onclick=()=>this.openAccounts();
   el('accounts-manager-list').onclick=e=>{const edit=e.target.closest('[data-edit-account]'),archive=e.target.closest('[data-archive-account]');try{if(edit)this.openAccountEdit(edit.dataset.editAccount,{returnToManager:true});if(archive){const a=store.accounts.find(a=>a.id===archive.dataset.archiveAccount);if(!a)return;if(confirm((a.archived?'Reativar ':'Arquivar ')+a.name+'?')){store.archiveAccount(a.id,!a.archived);this.openAccounts();}}}catch(error){this.app.showToast(error.message,'error')}};
   el('account-edit-type').onchange=()=>this.syncAccountEditFields();
   el('account-edit-currency').onchange=()=>this.syncAccountEditFields(true);
   submit('account-edit-form',()=>{const a=store.accounts.find(x=>x.id===this.accountId);if(!a)throw new Error('Conta não encontrada.');const type=el('account-edit-type').value;const curr=el('account-edit-currency').value||a.default_currency;const payload={name:el('account-edit-name').value,type,default_currency:curr,institution_group_id:el('account-edit-group')?.value||null};if(type==='CREDIT_CARD'){payload.credit_limit=num(el('account-edit-limit').value,curr);payload.closing_day=parseInt(el('account-edit-closing-day').value,10);payload.due_day=parseInt(el('account-edit-due-day').value,10);payload.invert_balance_to_debt=el('account-edit-invert-debt').checked;}store.updateAccount(this.accountId,payload);if(this._returnToAccountsManager)this.openAccounts();else this.app.modals.closeAll();this.app.showToast('Conta atualizada.','success')});
  submit('inst-group-form',()=>{const gid=el('inst-group-id').value.trim();const name=el('inst-group-name').value.trim();const category=el('inst-group-category').value;if(gid){store.updateInstitutionGroup(gid,{name,category});this.app.showToast('Instituição atualizada.','success');}else{store.addInstitutionGroup({name,category});this.app.showToast('Instituição criada.','success');}el('inst-group-id').value='';el('inst-group-name').value='';this.renderInstitutionGroups();});
  if(el('inst-group-reset-btn'))el('inst-group-reset-btn').onclick=()=>{el('inst-group-id').value='';el('inst-group-name').value='';};
  if(el('inst-groups-list'))el('inst-groups-list').onclick=e=>{const editBtn=e.target.closest('[data-inst-edit]');const delBtn=e.target.closest('[data-inst-del]');const upBtn=e.target.closest('[data-inst-up]');const downBtn=e.target.closest('[data-inst-down]');if(editBtn){const g=store.getInstitutionGroups().find(x=>x.id===editBtn.dataset.instEdit);if(g){el('inst-group-id').value=g.id;el('inst-group-name').value=g.name;el('inst-group-category').value=g.category;}}else if(delBtn){if(!confirm('Excluir esta instituição? As contas vinculadas serão apenas desvinculadas e mantidas intactas.'))return;store.deleteInstitutionGroup(delBtn.dataset.instDel);this.renderInstitutionGroups();this.app.showToast('Instituição excluída.','info');}else if(upBtn||downBtn){const id=(upBtn||downBtn).dataset[upBtn?'instUp':'instDown'];const all=store.getInstitutionGroups();const idx=all.findIndex(x=>x.id===id);const targetIdx=upBtn?idx-1:idx+1;if(idx>=0&&targetIdx>=0&&targetIdx<all.length){const ids=all.map(x=>x.id);[ids[idx],ids[targetIdx]]=[ids[targetIdx],ids[idx]];store.reorderInstitutionGroups(ids);this.renderInstitutionGroups();}}};
   el('account-edit-archive-btn').onclick=()=>{try{const a=store.accounts.find(x=>x.id===this.accountId);if(!a)return;if(!confirm((a.archived?'Reativar ':'Arquivar ')+a.name+'?'))return;store.archiveAccount(a.id,!a.archived);if(this._returnToAccountsManager)this.openAccounts();else this.app.modals.closeAll();this.app.showToast(a.archived?'Conta arquivada.':'Conta reativada.','success');}catch(error){this.app.showToast(error.message,'error')}};
   el('account-edit-delete-btn').onclick=()=>{try{const a=store.accounts.find(x=>x.id===this.accountId);if(!a)return;const linkedCount=store.transactions.filter(t=>t.account_from_id===a.id||t.account_to_id===a.id).length;const msg=linkedCount>0?`Excluir "${a.name}" e seus ${linkedCount} lançamento(s) permanentemente?\n\nSerá criado um backup local automático antes de apagar.`:`Excluir "${a.name}" permanentemente?`;if(!confirm(msg))return;const res=store.deleteAccount(a.id,{deleteTransactions:linkedCount>0});if(this._returnToAccountsManager)this.openAccounts();else this.app.modals.closeAll();this.app.showToast(res.removedTransactionsCount?`Conta e ${res.removedTransactionsCount} lançamento(s) excluídos.`:'Conta excluída.','success');}catch(error){this.app.showToast(error.message,'error')}};
   const shiftHistoryMonth=delta=>{const base=this._historyMonthFilter||monthKey();const shifted=monthKey(addMonthsClamped(new Date(`${base}-15T12:00:00`),delta));this._historyMonthFilter=shifted;el('acc-history-month').value=shifted;this.renderAccountHistory();};
   el('acc-history-prev-month').onclick=()=>shiftHistoryMonth(-1);
   el('acc-history-next-month').onclick=()=>shiftHistoryMonth(1);
   el('acc-history-month').onchange=e=>{this._historyMonthFilter=e.target.value||'';this.renderAccountHistory();};
   el('acc-history-all-btn').onclick=()=>{this._historyMonthFilter=this._historyMonthFilter?'':(el('acc-history-month').value||monthKey());this.renderAccountHistory();};
   el('acc-history-list').onclick=e=>{const row=e.target.closest('[data-edit-tx]');if(row)this.app.enhancements?.openEdit(row.dataset.editTx);};
   store.subscribe(()=>{if(this.historyAccountId&&!el('account-history-sheet')?.classList.contains('hide'))this.renderAccountHistory();});
   submit('fixed-payment-default-form', () => {
    store.setFixedExpensePaymentAccount(this.fixedId, el('fixed-payment-default-account').value);
    this.openFixedPayment(this.fixedId, this.fixedPeriod);
    this.app.showToast(t('fixed.default_account_saved'), 'success');
   });
   submit('fixed-payment-form',()=>{const item=store.fixedExpenses.find(f=>f.id===this.fixedId),o=item?.occurrences.find(o=>o.period===this.fixedPeriod);store.payFixedExpense(this.fixedId,this.fixedPeriod,el('fixed-payment-account').value,num(el('fixed-payment-amount').value,o?.currency));this.openFixedPayment(this.fixedId,this.fixedPeriod);this.app.showToast('Pagamento registrado.','success')});
   el('fixed-payments-list').onclick=e=>{const btn=e.target.closest('[data-delete-fixed-payment]');if(!btn)return;if(!confirm('Excluir este pagamento e devolver o valor ao saldo da conta?'))return;try{const deleted=store.deleteTransaction(btn.dataset.deleteFixedPayment);this.openFixedPayment(this.fixedId,this.fixedPeriod);this.app.showToast('Pagamento excluído.','info',{label:'Desfazer',action:()=>{store.restoreTransaction(deleted);this.openFixedPayment(this.fixedId,this.fixedPeriod)}})}catch(error){this.app.showToast(error.message,'error')}};
   document.getElementById('timeline-groups-list').addEventListener('click',e=>{const btn=e.target.closest('[data-manage-purchase]');if(btn)this.openPurchase(btn.dataset.managePurchase)});
   submit('purchase-form',()=>{const row=store.transactions.find(t=>t.installment_group===this.purchaseId);if(!row)throw new Error('Compra parcelada não encontrada.');const raw=el('purchase-amount').value.trim();if(!confirm('Aplicar a alteração às parcelas de hoje e futuras desta compra?'))return;store.editInstallmentGroup(this.purchaseId,{note:el('purchase-note').value,amount:raw?num(raw,row.asset_from):null,firstDate:el('purchase-date').value?new Date(el('purchase-date').value+'T12:00:00'):null});this.openPurchase(this.purchaseId);this.app.showToast('Parcelas atualizadas.','success')});
   el('purchase-cancel').onclick=()=>{if(!confirm('Cancelar todas as parcelas de hoje e futuras desta compra? O histórico anterior será mantido.'))return;try{try{store.createLocalBackup('Antes de cancelar parcelas');}catch(err){console.warn('Backup preventivo ignorado:',err);}store.cancelInstallmentGroup(this.purchaseId);this.app.modals.closeAll();this.app.showToast('Parcelas restantes canceladas.','success')}catch(error){this.app.showToast(error.message,'error')}};
   window.addEventListener('krono-exported',()=>this.renderReminder());
   window.addEventListener('krono-sync-status',()=>this.renderReminder());
   el('trigger-daily-pc-backup').onclick=async()=>{try{const res=await this.app.localSync?.triggerDailyBackup();this.renderReminder();this.app.showToast('Backup diário salvo: '+(res?.backup?.fileName||'ok'),'success')}catch(error){this.app.showToast(error.message,'error')}};
   el('sync-generate-key-btn').onclick=async()=>{const btn=el('sync-generate-key-btn');const sync=this.app?.localSync;if(!sync||btn.disabled)return;btn.disabled=true;const key=sync.generateVaultKey();el('sync-vault-key-input').value=key;try{const res=await sync.connectVaultKey(key);this.renderReminder();if(res.enabled){this.app.showToast('Chave pessoal criada e cofre isolado na nuvem ativado!','success');try{await navigator.clipboard?.writeText?.(key);}catch{}}else{this.app.showToast('Não foi possível conectar ao servidor agora.','error');}}catch(error){this.app.showToast(error.message,'error');}finally{btn.disabled=false;}};
   el('sync-connect-key-btn').onclick=async()=>{const btn=el('sync-connect-key-btn');const sync=this.app?.localSync;if(!sync||btn.disabled)return;btn.disabled=true;const key=el('sync-vault-key-input').value.trim();try{const res=await sync.connectVaultKey(key);this.renderReminder();if(res.enabled){this.app.showToast('Conectado ao seu cofre pessoal na nuvem!','success');}else{this.app.showToast('Servidor indisponível para sincronizar agora.','error');}}catch(error){this.app.showToast(error.message,'error');}finally{btn.disabled=false;}};
   el('sync-copy-key-btn').onclick=async()=>{const key=this.app?.localSync?.vaultKey;if(!key)return;try{await navigator.clipboard.writeText(key);copied(el('sync-copy-key-btn'));}catch{prompt('Copie sua chave pessoal do KRONO:',key);}};
   el('sync-copy-mcp-url-btn').onclick=async()=>{const key=this.app?.localSync?.vaultKey;if(!key)return;const url=`${window.location.origin}/mcp/${key}`;try{await navigator.clipboard.writeText(url);copied(el('sync-copy-mcp-url-btn'));}catch{prompt('Copie seu link MCP privado para o Claude:',url);}};
   el('sync-disconnect-key-btn').onclick=()=>{if(!confirm('Desconectar a sincronização na nuvem neste dispositivo? Seus dados atuais continuam salvos localmente.'))return;if(this.app?.localSync?.disconnectVaultKey()===false)return this.app.showToast('Sincronize as alterações antes de desconectar.','error');this.renderReminder();this.app.showToast('Sincronização na nuvem desconectada.','info');};
   if(el('sync-google-login-btn')){
    el('sync-google-login-btn').onclick=()=>{
     const key=this.app?.localSync?.vaultKey;
     if(key){
      document.cookie=`krono_link_vault=${encodeURIComponent(key)}; Path=/; Max-Age=600; SameSite=Lax`;
     }
     window.location.href='/api/auth/google';
    };
   }
   if(el('sync-google-logout-btn')){
    el('sync-google-logout-btn').onclick=async()=>{
     if(!confirm('Desconectar sua conta Google deste aparelho? Seus dados locais continuam salvos aqui.'))return;
     if (await this.app?.localSync?.logoutGoogle() === false) return;
     this.renderReminder();
     this.app.showToast('Conta Google desconectada.','info');
    };
   }
   el('open-statement-import').onclick=()=>this.openStatementImport();
   el('open-bank-profiles-settings').onclick=()=>this.openBankProfiles();
   el('open-bank-profiles-btn').onclick=()=>this.openBankProfiles();
   const tlStmtBtn=el('open-statement-import-timeline');if(tlStmtBtn)tlStmtBtn.onclick=()=>this.openStatementImport();
   el('stmt-account').onchange=()=>{this._stmtAccountTouched=true;if(el('stmt-raw').value.trim())this.analyzeStatement();};
   el('stmt-profile').onchange=()=>{if(el('stmt-raw').value.trim())this.analyzeStatement();};
   el('stmt-raw').oninput=()=>{this._stmtPdfFile=null;this._stmtStructuredLines=null;this._stmtFileName='';};
   el('stmt-file').onchange=async e=>{
    const f=e.target.files?.[0];if(!f)return;
    this._stmtFileName=f.name||'';
    this._stmtAccountTouched=false;
    this._stmtStructuredLines=null;
    this._stmtPdfFile=null;
    const isPdf=/\.pdf$/i.test(f.name)||f.type==='application/pdf';
    if(isPdf){
     this._stmtPdfFile=f;
     el('stmt-raw').value='';
     el('stmt-pdf-password-wrap').hidden=true;
     el('stmt-pdf-password').value='';
     await this.loadPdfFile(f,'');
    }else{
     el('stmt-pdf-password-wrap').hidden=true;
     try{
      el('stmt-raw').value=await f.text();
      this.analyzeStatement();
     }catch(error){
      this.app.showToast('Não foi possível ler o arquivo: '+(error?.message||'erro'),'error');
     }
    }
   };
   el('stmt-analyze-btn').onclick=async()=>{
    if(this._stmtPdfFile&&!el('stmt-raw').value.trim()){
     await this.loadPdfFile(this._stmtPdfFile,el('stmt-pdf-password').value);
    }else{
     this.analyzeStatement();
    }
   };
   el('stmt-preview-list').onchange=e=>{
    const field=e.target.dataset.review;
    if(['asset_id','category_id'].includes(field)){
      this._stmtPlan.toImport[Number(e.target.dataset.idx)][field]=e.target.value||null;
      return;
    }
    const cb=e.target.closest('.stmt-row-check');
    if(!cb||!this._stmtPlan)return;
    const item=this._stmtPlan.toImport[Number(cb.dataset.idx)];
    if(item)item.checked=cb.checked;
    el('kr-totals').textContent=previewTotals(this._stmtPlan);
   };
   el('stmt-preview-list').onclick=e=>{
    const flip=e.target.closest('[data-stmt-flip]');
    if(!flip||!this._stmtPlan)return;
    e.preventDefault();e.stopPropagation();
    const idx=Number(flip.dataset.stmtFlip);
    const item=this._stmtPlan.toImport[idx];
    if(!item)return;
    item.tx_type=item.tx_type==='INCOME'?'EXPENSE':'INCOME';
    item.hints=[];item.asset_id=null;
    item.category_id=guessCategoryId(item.note,item.tx_type,store.categories);
    this.renderStatementPreview();
   };
   el('stmt-commit-btn').onclick=()=>this.commitStatementImport();
   submit('bank-profile-form',()=>{
    const saved=store.saveBankProfile({
     id:el('bp-id').value.trim(),
     name:el('bp-name').value.trim(),
     matchKeywords:el('bp-keywords').value,
     statementKind:el('bp-kind').value,
     parserFormat:el('bp-parser-format').value,
     defaultAccountId:el('bp-account').value,
     defaultCurrency:el('bp-currency').value,
     amountMode:el('bp-amount-mode').value,
     expenseKeywords:el('bp-expense-kw').value,
     incomeKeywords:el('bp-income-kw').value,
     ignoreLines:el('bp-ignore').value
    });
    this.clearBankProfileForm();
    this.renderBankProfiles();
    this.refreshProfileSelect();
    this.app.showToast(`Perfil "${saved.name}" salvo!`,'success');
   });
   el('bp-reset-btn').onclick=()=>this.clearBankProfileForm();
   el('bp-custom-list').onclick=e=>{
    const editBtn=e.target.closest('[data-bp-edit]');
    const delBtn=e.target.closest('[data-bp-delete]');
    if(editBtn){
     const p=store.getBankProfiles().find(x=>x.id===editBtn.dataset.bpEdit);
     if(p)this.fillBankProfileForm(p);
    }else if(delBtn){
     if(!confirm('Excluir este perfil personalizado?'))return;
     try{
      store.deleteBankProfile(delBtn.dataset.bpDelete);
      this.renderBankProfiles();
      this.refreshProfileSelect();
      this.app.showToast('Perfil excluído.','info');
     }catch(error){
      this.app.showToast(error.message,'error');
     }
    }
   };
  el('bp-builtin-list').onclick=e=>{
   const cloneBtn=e.target.closest('[data-bp-clone]');
   if(!cloneBtn)return;
   const p=BUILTIN_BANK_PROFILES.find(x=>x.id===cloneBtn.dataset.bpClone);
   if(p){
    this.fillBankProfileForm({...p,custom:true});
    this.app.showToast(`Editando modelo "${p.name}". Ajuste os campos e salve.`,'info');
   }
  };
  el('settings-btn').addEventListener('click',()=>this.renderReminder());
  el('open-changelog-btn').onclick=()=>this.openChangelog();
  el('open-install-overlay-btn').onclick=()=>{this.app.modals.closeAll();window.dispatchEvent(new Event('krono-open-install-prompt'));};
  this.renderReminder();
  this.checkNewVersionNotice();
 }
 openChangelog(){
  const list=el('changelog-list');
  if(!list)return;
  const notes=getReleaseNotes(getLanguage());
  list.innerHTML=notes.map((rel,idx)=>`<article class="changelog-release"><div class="changelog-release-head"><strong>v${h(rel.version)}${idx===0?` <span class="changelog-badge">${h(t('changelog.current'))}</span>`:''}</strong><span class="muted">${h(rel.date)}</span></div><div style="font-weight:600">${h(rel.title)}</div><ul class="changelog-list">${rel.items.map(item=>`<li>${h(item)}</li>`).join('')}</ul></article>`).join('');
  this.app.modals.openSheet('changelog-sheet');
 }
 checkNewVersionNotice(){
  try{
   const key='krono_seen_version';
   const prev=localStorage.getItem(key);
   localStorage.setItem(key,APP_VERSION);
   if(prev&&prev!==APP_VERSION){
    setTimeout(()=>this.app.showToast(t('changelog.updated_toast',{version:APP_VERSION}),'info',{label:t('changelog.view_btn'),action:()=>this.openChangelog()}),700);
   }
  }catch{}
 }
 refreshProfileSelect(selectedId='auto'){
  const select=el('stmt-profile');if(!select)return;
  const all=getAllBankProfiles(store.getBankProfiles());
  select.innerHTML=`<option value="auto">🤖 Auto-detectar banco</option>`+all.map(p=>`<option value="${h(p.id)}">${p.custom?'⭐ ':''}${h(p.name)}</option>`).join('');
  if([...select.options].some(o=>o.value===selectedId))select.value=selectedId;
 }
 openStatementImport(){
  const active=store.accounts.filter(a=>!a.archived);
  el('stmt-account').innerHTML=options(active.map(a=>[a.id,`${a.name} (${a.default_currency})`]));
  this.refreshProfileSelect('auto');
  el('stmt-file').value='';
  el('stmt-raw').value='';
  el('stmt-pdf-password').value='';
  el('stmt-pdf-password-wrap').hidden=true;
  el('stmt-detected-banner').hidden=true;
  el('stmt-detected-banner').textContent='';
  el('kr-totals')?.remove();
  el('stmt-preview-summary').textContent='';
  el('stmt-preview-list').innerHTML='';
  el('stmt-commit-btn').hidden=true;
  this._stmtPlan=null;
  this._stmtPdfFile=null;
  this._stmtStructuredLines=null;
  this._stmtFileName='';
  this._stmtAccountTouched=false;
  this.app.modals.openSheet('import-statement-sheet');
 }
 async loadPdfFile(file,password=''){
  const seq=(this._pdfLoadSeq=(this._pdfLoadSeq||0)+1);
  el('stmt-preview-summary').textContent='Lendo páginas do PDF…';
  try{
   const extracted=await extractPdfStatement(file,{password});
   if(seq!==this._pdfLoadSeq)return;
   el('stmt-pdf-password-wrap').hidden=true;
   this._stmtStructuredLines=extracted.lines;
   el('stmt-raw').value=extracted.text;
   if(!extracted.text){
    el('stmt-preview-summary').textContent='PDF sem texto selecionável (imagem escaneada). Cole o texto manualmente ou use CSV/OFX.';
    return;
   }
   this.analyzeStatement();
  }catch(error){
   if(seq!==this._pdfLoadSeq)return;
   if(error?.code==='PDF_PASSWORD_REQUIRED'){
    el('stmt-pdf-password-wrap').hidden=false;
    el('stmt-preview-summary').textContent=error.message;
    this.app.showToast(error.message,'info');
    el('stmt-pdf-password').focus();
    return;
   }
   el('stmt-preview-summary').textContent='';
   this.app.showToast(error.message,'error');
  }
 }
 analyzeStatement(){
  try{
   const profileId=el('stmt-profile').value||'auto';
   const raw=el('stmt-raw').value;
   const customProfiles=store.getBankProfiles();
   const parsed=parseStatementWithProfile(raw,{
    format:'auto',
    profileId,
    customProfiles,
    accounts:store.accounts,
    structuredLines:this._stmtStructuredLines,
    fileName:this._stmtFileName||'',
    defaultCurrency:store.accounts.find(a=>a.id===el('stmt-account').value)?.default_currency||store.settings.baseCurrency
   });
   if(profileId==='auto'&&parsed.suggestedAccountId&&!this._stmtAccountTouched){
    const accEl=el('stmt-account');
    if([...accEl.options].some(o=>o.value===parsed.suggestedAccountId))accEl.value=parsed.suggestedAccountId;
   }
   const accountId=el('stmt-account').value;
   const acc=store.accounts.find(a=>a.id===accountId);
   const banner=el('stmt-detected-banner');
   if(parsed.detectedProfile){
    banner.hidden=false;
    const modeLabel=parsed.detectedProfile.statementKind==='CREDIT_CARD'?'Cartão/Fatura':'Conta';
    banner.textContent=`🏦 Banco: ${parsed.detectedProfile.name} (${modeLabel}) • Destino: ${acc?.name||'Selecione'}`;
   }else{
    banner.hidden=true;
   }
   const plan=reconcileBatch(store,parsed.items,{accountId,defaultCurrency:parsed.detectedProfile?.defaultCurrency||acc?.default_currency,dryRun:true});
   plan.inputText=raw;
   review(store,plan);
   this._stmtPlan=plan;
   this.renderStatementPreview();
  }catch(error){
   this.app.showToast(error.message,'error');
  }
 }
 renderStatementPreview(){
  const plan=this._stmtPlan;if(!plan)return;
  el('stmt-preview-summary').textContent=`Encontrados: ${plan.totalParsed} • Novos: ${plan.newCount} • Já lançados: ${plan.duplicateCount} • Tarifas/taxas: ${plan.feeCount}`;
  if(!el('kr-totals'))el('stmt-preview-summary').insertAdjacentHTML('afterend','<strong class="sensitive-data" id="kr-totals"></strong>');
  el('kr-totals').textContent=previewTotals(plan);
  const newHtml=plan.toImport.map((item,idx)=>`<div class="enhance-row"><label style="display:flex;align-items:center;gap:10px;min-width:0;flex:1;cursor:pointer"><input type="checkbox" class="stmt-row-check" data-idx="${idx}" ${item.checked!==false?'checked':''}><div style="min-width:0"><strong>${h(item.note)}${item.isFee?'<span class="stmt-fee-badge">Tarifa</span>':''}</strong><p class="muted">${new Date(item.tx_date).toLocaleDateString('pt-BR')} • ${item.tx_type==='INCOME'?'Receita':'Despesa'}</p></div></label><div style="display:flex;align-items:center;gap:6px"><button type="button" class="stmt-flip-btn ${item.tx_type==='INCOME'?'is-income':''}" data-stmt-flip="${idx}" title="Inverter Despesa/Receita">${item.tx_type==='INCOME'?'+Rec':'-Desp'}</button><strong class="${item.tx_type==='INCOME'?'text-emerald':'text-rose'} sensitive-data">${item.tx_type==='INCOME'?'+':'-'}${h(money(item.amount,item.currency))}</strong></div></div>${reviewControls(store,item,idx)}`).join('');
  const dupHtml=plan.duplicates.map(d=>`<article class="enhance-row" style="opacity:0.55"><div><strong>${h(d.candidate.note)}</strong><p class="muted">Ignorado (já existe: ${h(d.duplicateOf.note)})</p></div><strong>${h(money(d.candidate.amount,d.candidate.currency))}</strong></article>`).join('');
  el('stmt-preview-list').innerHTML=newHtml+dupHtml||'<p class="muted">Nenhuma linha válida encontrada. Ajuste o perfil do banco ou confira o texto acima.</p>';
  el('stmt-commit-btn').hidden=plan.newCount===0;
 }
 openBankProfiles(){
  const active=store.accounts.filter(a=>!a.archived);
  el('bp-account').innerHTML=`<option value="">Selecionar automaticamente</option>`+options(active.map(a=>[a.id,`${a.name} (${a.default_currency})`]));
  const baseCurrs=['PYG','BRL','USD','USDT','EUR'];
  const customCurrs=(store.customCurrencies||[]).map(c=>c.symbol);
  const allCurrs=[...new Set([...baseCurrs,...customCurrs])];
  el('bp-currency').innerHTML=allCurrs.map(c=>`<option value="${h(c)}">${h(c)}</option>`).join('');
  this.clearBankProfileForm();
  this.renderBankProfiles();
  this.app.modals.openSheet('bank-profiles-sheet');
 }
 clearBankProfileForm(){
  el('bp-id').value='';
  el('bp-name').value='';
  el('bp-keywords').value='';
  el('bp-kind').value='BANK_ACCOUNT';
  el('bp-parser-format').value='AUTO';
  el('bp-account').value='';
  el('bp-currency').value=store.settings.baseCurrency||'PYG';
  el('bp-amount-mode').value='AUTO';
  el('bp-expense-kw').value='';
  el('bp-income-kw').value='';
  el('bp-ignore').value='';
 }
 fillBankProfileForm(p){
  el('bp-id').value=p.id||'';
  el('bp-name').value=p.name||'';
  el('bp-keywords').value=(p.matchKeywords||[]).join(', ');
  el('bp-kind').value=p.statementKind||'BANK_ACCOUNT';
  el('bp-parser-format').value=p.parserFormat||'AUTO';
  el('bp-account').value=p.defaultAccountId||'';
  el('bp-currency').value=p.defaultCurrency||'PYG';
  el('bp-amount-mode').value=p.amountMode||'AUTO';
  el('bp-expense-kw').value=(p.expenseKeywords||[]).join(', ');
  el('bp-income-kw').value=(p.incomeKeywords||[]).join(', ');
  el('bp-ignore').value=(p.ignoreLines||[]).join(', ');
 }
 renderBankProfiles(){
  const custom=store.getBankProfiles();
  const cEl=el('bp-custom-list');
  const bEl=el('bp-builtin-list');
  if(cEl){
   cEl.innerHTML=custom.length
    ? custom.map(p=>`<article class="enhance-row"><div style="min-width:0"><strong>⭐ ${h(p.name)}</strong><p class="muted">${p.statementKind==='CREDIT_CARD'?'Cartão':'Conta'} • ${h(p.defaultCurrency)} • ${(p.matchKeywords||[]).slice(0,3).map(h).join(', ')}</p></div><div style="display:flex;gap:6px"><button type="button" class="btn-secondary" data-bp-edit="${h(p.id)}">Editar</button><button type="button" class="btn-secondary" data-bp-delete="${h(p.id)}">Excluir</button></div></article>`).join('')
    : '<p class="muted">Nenhum perfil personalizado ainda. Você pode criar um acima ou personalizar um modelo abaixo.</p>';
  }
  if(bEl){
   bEl.innerHTML=BUILTIN_BANK_PROFILES.filter(p=>p.id!=='generic-auto').map(p=>`<article class="enhance-row"><div style="min-width:0"><strong>${h(p.name)}</strong><p class="muted">${p.statementKind==='CREDIT_CARD'?'Cartão':'Conta'} • ${h(p.defaultCurrency)}</p></div><button type="button" class="btn-secondary" data-bp-clone="${h(p.id)}">Personalizar</button></article>`).join('');
  }
 }
 commitStatementImport(){
  if(!this._stmtPlan)return;
  const btn=el('stmt-commit-btn');
  if(btn?.disabled)return;
  if(el('stmt-raw').value!==this._stmtPlan.inputText||el('stmt-account').value!==this._stmtPlan.account.id)return this.app.showToast('Analise novamente após trocar a conta.','warning');
  const checks=[...document.querySelectorAll('.stmt-row-check')];
  const selected=checks.filter(c=>c.checked).map(c=>this._stmtPlan.toImport[Number(c.dataset.idx)]).filter(Boolean);
  if(!selected.length){this.app.showToast('Selecione ao menos um item para importar.','info');return;}
  const dupCount=this._stmtPlan.duplicateCount;
  if(btn)btn.disabled=true;
  try{
   const res=reconcileBatch(store,selected,{accountId:this._stmtPlan.account.id,dryRun:false});
   this._stmtPlan=null;
   this.app.modals.closeAll();
   this.app.showToast(`Importados ${res.created.length} lançamentos (${dupCount} duplicados ignorados).`,'success');
  }catch(error){
   this.app.showToast(error.message,'error');
  }finally{
   if(btn)btn.disabled=false;
  }
 }
 renderReminder(){
  let last=null;try{last=localStorage.getItem('krono_last_export')}catch{}const days=last?Math.floor((Date.now()-Date.parse(last))/86400000):null;el('backup-export-reminder').textContent=days===null?'Você ainda não exportou um backup neste dispositivo.':days>=7?`Faz ${days} dias desde a última exportação. Exporte um arquivo para guardar fora do app.`:'Última exportação iniciada: '+new Date(last).toLocaleDateString('pt-BR')+'. Confira se o arquivo foi salvo.';
  const sync=this.app?.localSync;const syncEl=el('sync-backup-status');const syncBtn=el('trigger-daily-pc-backup');
  const discBox=el('sync-multi-disconnected');const connBox=el('sync-multi-connected');const keyMask=el('sync-vault-key-mask');
  const googleBtn=el('sync-google-login-btn');const googleProf=el('sync-google-profile');
  if(googleBtn&&googleProf){
   const gUser=sync?.googleUser;
   const gEnabled=Boolean(sync?.googleEnabled);
   googleBtn.hidden=!(gEnabled&&!gUser);
   googleProf.hidden=!gUser;
   if(gUser){
    const av=el('sync-google-avatar');
    if(av){av.src=gUser.picture||'';av.hidden=!gUser.picture;}
    if(el('sync-google-name'))el('sync-google-name').textContent=gUser.name||gUser.email;
    if(el('sync-google-email'))el('sync-google-email').textContent=gUser.email||'';
   }
  }
  if(syncEl&&syncBtn){
   const isMulti=sync?.serverMode==='multi';
   if(discBox)discBox.hidden=!(isMulti&&!sync?.enabled);
   if(connBox)connBox.hidden=!(isMulti&&sync?.enabled);
   if(keyMask&&sync?.vaultKey){
    const tail=sync.vaultKey.slice(-6);
    keyMask.textContent=`Chave ativa: krono_••••${tail} (isolada neste servidor)`;
   }
   if(sync?.status==='error' || sync?.dirty || sync?.status==='syncing'){
    syncEl.textContent=sync.problem || 'Aguardando confirmação do servidor…';
    syncBtn.hidden=true;
   }else if(sync?.enabled){
    const when=sync.lastSyncAt?new Date(sync.lastSyncAt).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):'agora';
    const bkp=sync.lastDailyBackup?`Backup diário: ${sync.lastDailyBackup} (${sync.dailyBackupsCount} salvos)`:'Backup diário automático ativo';
    syncEl.textContent=isMulti
     ? `${activeSpace ? "Espaço" : "Cofre pessoal"} sincronizado na nuvem (${when}) • ${bkp}.`
     : `Sincronizado com o servidor local (${when}) • ${bkp}.`;
    syncBtn.hidden=false;
   }else if(isMulti){
    syncEl.textContent='Modo privado neste aparelho: seus dados não são enviados ao servidor até você criar ou conectar uma chave pessoal.';
    syncBtn.hidden=true;
   }else{
    syncEl.textContent='Modo offline no navegador (sem servidor conectado).';
    syncBtn.hidden=true;
   }
  }
 }
 openAccounts(){const labels={FIAT_BANK:'Banco',CREDIT_CARD:'Cartão',CASH:'Espécie',CRYPTO_WALLET:'Cripto'};el('accounts-manager-list').innerHTML=store.accounts.map(a=>`<article class="enhance-row"><div><strong>${h(a.name)}</strong><p class="muted">${h(labels[a.type]||a.type)} • ${h(a.default_currency)} • ${a.archived?'Arquivada':'Ativa'}</p></div><button class="btn-secondary" data-edit-account="${h(a.id)}">Editar</button><button class="btn-secondary" data-archive-account="${h(a.id)}">${a.archived?'Reativar':'Arquivar'}</button></article>`).join('');this.app.modals.openSheet('accounts-manager-sheet')}
 openInstitutionGroups(){
  el('inst-group-form').reset();
  el('inst-group-id').value='';
  this.renderInstitutionGroups();
  this.app.modals.openSheet('institution-groups-sheet');
  el('institution-groups-sheet').scrollTo(0,0);
 }
 renderInstitutionGroups(){const list=el('inst-groups-list');if(!list)return;const labels={FIAT:'Fiat',CRYPTO:'Cripto',CREDIT_CARD:'Cartão'};const groups=store.getInstitutionGroups();list.innerHTML=groups.length?groups.map(g=>{const cnt=store.accounts.filter(a=>a.institution_group_id===g.id).length;return `<article class="enhance-row"><div><strong>${h(g.name)}</strong><p class="muted">${h(labels[g.category]||g.category)} • ${cnt} conta(s)</p></div><div style="display:flex;gap:4px"><button type="button" class="btn-secondary" data-inst-up="${h(g.id)}" aria-label="Subir">↑</button><button type="button" class="btn-secondary" data-inst-down="${h(g.id)}" aria-label="Descer">↓</button><button type="button" class="btn-secondary" data-inst-edit="${h(g.id)}">Editar</button><button type="button" class="btn-secondary" data-inst-del="${h(g.id)}">✕</button></div></article>`;}).join(''):'<p class="muted">Nenhuma instituição cadastrada ainda.</p>';}
 openAccountEdit(id,{returnToManager=true}={}){this.accountId=id;this._returnToAccountsManager=returnToManager;const a=store.accounts.find(a=>a.id===id);if(!a)return;el('account-edit-name').value=a.name;el('account-edit-type').value=a.type||'FIAT_BANK';el('account-edit-limit').value=a.type==='CREDIT_CARD'?String(a.credit_limit||0):'';el('account-edit-closing-day').value=a.type==='CREDIT_CARD'?String(a.closing_day||8):'';el('account-edit-due-day').value=a.type==='CREDIT_CARD'?String(a.due_day||15):'';el('account-edit-invert-debt').checked=false;const archBtn=el('account-edit-archive-btn');if(archBtn)archBtn.textContent=a.archived?'Reativar':'Arquivar';this.syncAccountEditFields(false,a.default_currency);const grpSel=el('account-edit-group');if(grpSel)grpSel.value=a.institution_group_id||'';this.app.modals.openSheet('account-edit-sheet')}
 syncAccountEditFields(currencyChangedOnly=false,preferredCurrency=null){const a=store.accounts.find(x=>x.id===this.accountId);if(!a)return;const typeSelect=el('account-edit-type');const linkedCount=store.transactions.filter(t=>t.account_from_id===a.id||t.account_to_id===a.id).length;typeSelect.disabled=linkedCount>0;if(linkedCount>0)typeSelect.value=a.type||'FIAT_BANK';const selectedType=typeSelect.value;const grpSel=el('account-edit-group');if(grpSel&&typeof store.getInstitutionGroups==='function'){const prevGrp=grpSel.value||a.institution_group_id||'';const cat=selectedType==='CRYPTO_WALLET'?'CRYPTO':(selectedType==='CREDIT_CARD'?'CREDIT_CARD':'FIAT');const groups=store.getInstitutionGroups(cat);grpSel.innerHTML='<option value="">Sem instituição (avulsa)</option>'+groups.map(g=>`<option value="${h(g.id)}">${h(g.name)}</option>`).join('');grpSel.value=groups.some(g=>g.id===prevGrp)?prevGrp:'';}const currSelect=el('account-edit-currency');const prevCurr=preferredCurrency||currSelect.value||a.default_currency;if(!currencyChangedOnly){const list=store.getAvailableCurrencies(selectedType);const hasAccountCurr=list.some(c=>c.symbol===a.default_currency);const allCurr=hasAccountCurr?list:[...list,{symbol:a.default_currency,name:a.default_currency}];currSelect.innerHTML=allCurr.map(c=>`<option value="${h(c.symbol)}">${h(c.name)}</option>`).join('');currSelect.disabled=linkedCount>0;if(linkedCount>0){currSelect.value=a.default_currency;}else if(allCurr.some(c=>c.symbol===prevCurr)){currSelect.value=prevCurr;}else{currSelect.value=selectedType==='CRYPTO_WALLET'?'BTC':(store.settings.baseCurrency||'PYG');}}const activeCurr=currSelect.value||a.default_currency;const isCard=selectedType==='CREDIT_CARD';el('account-edit-card-fields').hidden=!isCard;if(isCard){if(!el('account-edit-limit').value.trim())el('account-edit-limit').value=activeCurr==='PYG'?'5000000':'5000';if(!el('account-edit-closing-day').value.trim())el('account-edit-closing-day').value=String(a.closing_day||8);if(!el('account-edit-due-day').value.trim())el('account-edit-due-day').value=String(a.due_day||15);}const posBal=Number(a.balances?.[activeCurr])||0;const canInvert=a.type!=='CREDIT_CARD'&&isCard&&posBal>0;el('account-edit-invert-wrap').hidden=!canInvert;if(canInvert){el('account-edit-invert-label').textContent=`Converter saldo positivo (${money(posBal,activeCurr)}) em fatura inicial em aberto.`;}else{el('account-edit-invert-debt').checked=false;}el('account-edit-hint').textContent=linkedCount>0?`Esta conta possui ${linkedCount} lançamento(s). Tipo e moeda ficam travados para preservar o histórico — você ainda pode editar nome${a.type==='CREDIT_CARD'?', limite e datas do cartão':''}, arquivar ou excluir.`:'Sem lançamentos vinculados: você pode alterar nome, tipo, moeda, configurações ou excluir livremente.';}
 openFixedPayment(id, period) {
  store.rollFixedExpenses();
  const item = store.fixedExpenses.find(expense => expense.id === id);
  const occurrence = item?.occurrences.find(candidate => candidate.period === period);
  if (!occurrence) return;
  this.fixedId = id;
  this.fixedPeriod = period;
  const state = store.occurrenceState(item, occurrence);
  const paymentSheet=el('fixed-payment-sheet');
  paymentSheet.querySelector('h3').textContent=tr('Pagamento de despesa','Pago de gasto','Expense payment');
  paymentSheet.querySelector('h4').textContent=tr('Pagamentos registrados','Pagos registrados','Recorded payments');
  el('fixed-payment-amount').closest('label').querySelector('.form-label').textContent=tr('Valor na moeda da despesa','Importe en la moneda del gasto','Amount in expense currency');
  el('fixed-payment-submit').textContent=tr('Registrar pagamento','Registrar pago','Record payment');
  el('fixed-payment-caption').textContent = `${item.name} • ${period} • ${tr("Restante","Restante","Remaining")}: ${money(state.remaining, occurrence.currency)}`;

  const accounts = store.getFixedPaymentAccounts().map(account => [account.id, `${account.name} · ${account.default_currency}`]);
  const savedId = item.payment_account_id || '';
  const unavailable = savedId && !accounts.some(([accountId]) => accountId === savedId);
  const defaultSelect = el('fixed-payment-default-account');
  defaultSelect.innerHTML = options([
   ['', t('fixed.automatic_account')],
   ...accounts,
   ...(unavailable ? [[savedId, t('fixed.default_account_unavailable')]] : [])
  ]);
  defaultSelect.value = savedId;
  const paymentSelect = el('fixed-payment-account');
  paymentSelect.innerHTML = options(unavailable ? [['', t('fixed.choose_account')], ...accounts] : accounts);
  if (savedId) paymentSelect.value = unavailable ? '' : savedId;
  el('fixed-payment-amount').value = String(state.remaining);
  el('fixed-payment-form').hidden = state.paid;

  el('fixed-payments-list').innerHTML = state.paymentIds.map(paymentId => {
   const tx = store.transactions.find(transaction => transaction.id === paymentId);
   if (!tx) return '';
   return `<article class="enhance-row"><div>${h(money(store.fixedPaymentValue(tx, occurrence), occurrence.currency))}<p class="muted">${new Date(tx.tx_date).toLocaleDateString('pt-BR')}</p></div><button type="button" class="btn-secondary" data-delete-fixed-payment="${h(paymentId)}">${tr("Excluir pagamento","Eliminar pago","Delete payment")}</button></article>`;
  }).join('') + (occurrence.legacy_paid_amount > 0
   ? '<p class="muted">Pagamento legado sem lançamento vinculado: ' + h(money(occurrence.legacy_paid_amount, occurrence.currency)) + '</p>' : '');
  this.app.modals.openSheet('fixed-payment-sheet');
 }
 openPurchase(group){this.purchaseId=group;const rows=store.transactions.filter(t=>t.installment_group===group).sort((a,b)=>new Date(a.tx_date)-new Date(b.tx_date));if(!rows.length)return;el('purchase-caption').textContent=rows[0].note||'Compra parcelada';el('purchase-note').value=rows[0].note||'';el('purchase-amount').value='';el('purchase-date').value='';const today=new Date();today.setHours(0,0,0,0);const future=rows.filter(t=>new Date(t.tx_date)>=today);el('purchase-form').hidden=!future.length;el('purchase-cancel').hidden=!future.length;el('purchase-lines').innerHTML=rows.map(t=>`<p>${t.installment_number}/${t.installment_count} • ${new Date(t.tx_date).toLocaleDateString('pt-BR')} • <strong class="sensitive-data">${money(t.amount_from,t.asset_from)}</strong> ${new Date(t.tx_date)<today?'• histórico preservado':''}</p>`).join('');this.app.modals.openSheet('purchase-manager-sheet')}
 openAccountHistory(id){
  const acc=store.accounts.find(a=>a.id===id);
  if(!acc)return;
  this.historyAccountId=id;
  const currentMonth=monthKey();
  this._historyMonthFilter=currentMonth;
  el('acc-history-month').value=currentMonth;
  this.renderAccountHistory();
  this.app.modals.openSheet('account-history-sheet');
 }
 renderAccountHistory(){
  const acc=store.accounts.find(a=>a.id===this.historyAccountId);
  if(!acc)return;
  el('acc-history-title').textContent=acc.name;
  const balEl=el('acc-history-balance');
  if(acc.type==='CREDIT_CARD'){
   const inv=acc.invoice_amount||0;
   const free=Math.max(0,(acc.credit_limit||0)-inv);
   balEl.textContent=`${t('vaults.total_debt')} ${money(inv,acc.default_currency)} • ${t('vaults.free')} ${money(free,acc.default_currency)}`;
  }else if(acc.type==='CRYPTO_WALLET'){
   const parts=Object.entries(acc.balances||{}).map(([ast,val])=>money(val,ast));
   balEl.textContent=parts.length?parts.join(' + '):money(0,acc.default_currency);
  }else{
   balEl.textContent=money(acc.balances?.[acc.default_currency]||0,acc.default_currency);
  }
  const activeMonth=this._historyMonthFilter||'';
  el('acc-history-all-btn').classList.toggle('active',!activeMonth);
  const accMap=new Map(store.accounts.map(a=>[a.id,a]));
  const catMap=new Map(store.categories.map(c=>[c.id,c]));
  const rows=[];
  const inflowByCurr=new Map();
  const outflowByCurr=new Map();
  for(const tx of store.transactions){
   const isFrom=tx.account_from_id===acc.id;
   const isTo=tx.account_to_id===acc.id;
   if(!isFrom&&!isTo)continue;
   const ts=Date.parse(tx.tx_date);
   if(!Number.isFinite(ts))continue;
   if(activeMonth&&monthKey(new Date(ts))!==activeMonth)continue;
   const asset=isTo?tx.asset_to:tx.asset_from;
   const amount=isTo?Number(tx.amount_to||0):(Number(tx.amount_from||0)+(tx.tx_type==='SWAP'?Number(tx.fee_amount||0):0));
   if(!tx.adjustment){
    if(isTo)inflowByCurr.set(asset,(inflowByCurr.get(asset)||0)+amount);
    if(isFrom)outflowByCurr.set(asset,(outflowByCurr.get(asset)||0)+amount);
   }
   rows.push({tx,ts,isFrom,isTo,asset,amount});
  }
  rows.sort((a,b)=>b.ts-a.ts);
  const periodLabel=activeMonth?new Date(`${activeMonth}-15T12:00:00`).toLocaleDateString(getLocale(),{month:'short',year:'numeric'}):t('history.all');
  const fmtMap=(m,sign)=>{const list=[...m.entries()].filter(([,v])=>v>0);return list.length?list.map(([c,v])=>`${sign}${money(v,c)}`).join(' • '):`${sign}${money(0,acc.default_currency)}`;};
  el('acc-history-summary').innerHTML=`<span><strong>${h(periodLabel)}</strong> • ${rows.length} ${h(t('timeline.entries_short'))}</span><span><span class="text-emerald sensitive-data">${h(fmtMap(inflowByCurr,'+'))}</span> <span style="color:var(--text-muted)">/</span> <span class="text-rose sensitive-data">${h(fmtMap(outflowByCurr,'-'))}</span></span>`;
  el('acc-history-list').innerHTML=rows.length?rows.map(({tx,ts,isTo,asset,amount})=>{
   const cat=catMap.get(tx.category_id);
   const icon=tx.tx_type==='SWAP'?'🔄':(cat?cat.icon:(isTo?'💰':'💳'));
   const otherId=isTo?tx.account_from_id:tx.account_to_id;
   const otherAcc=otherId?accMap.get(otherId):null;
   const title=tx.note||(cat?cat.name:(isTo?t('history.inflow'):t('history.outflow')));
   const dateText=`${formatTimelineDate(tx.tx_date)} • ${formatTime(tx.tx_date)}`;
   const sub=otherAcc?`${dateText} • ${isTo?'← ':'→ '}${otherAcc.name}`:dateText;
   const sign=isTo?'+':'-';
   const cls=isTo?'text-emerald':'text-rose';
   return `<article class="acc-history-item" data-edit-tx="${h(tx.id)}"><div class="acc-history-item-main"><span class="acc-history-item-icon">${h(icon)}</span><div class="acc-history-item-info"><strong>${h(title)}</strong><p>${h(sub)}</p></div></div><span class="acc-history-item-val ${cls} sensitive-data">${h(sign+money(amount,asset))}</span></article>`;
  }).join(''):`<p class="muted">${h(activeMonth?t('history.empty_month'):t('history.empty_all'))}</p>`;
 }
}

function copied(btn){
  if(btn.dataset.copied)return;
  const original=btn.textContent;
  btn.dataset.copied='1';btn.textContent='✓ Copiado';
  setTimeout(()=>{btn.textContent=original;delete btn.dataset.copied;},1600);
}
