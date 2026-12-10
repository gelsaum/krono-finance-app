/* ==========================================================================
   INTERNATIONALIZATION (I18N.JS) — Português (pt-BR), Español (es), English (en)
   ========================================================================== */

export const SUPPORTED_LANGUAGES = ['pt-BR', 'es', 'en'];
const LANG_STORAGE_KEY = 'krono_lang';

const LOCALE_MAP = {
  'pt-BR': 'pt-BR',
  es: 'es-PY',
  en: 'en-US'
};

export const TRANSLATIONS = {
  'pt-BR': {
    'app.title': 'KRONO | App Financeiro Zero-Friction (Fiat + Cripto)',
    'lock.subtitle': 'Digite seu PIN de 4 dígitos para desbloquear',
    'lock.error': 'PIN incorreto. Tente novamente.',
    'install.badge': 'PWA • ACESSO RÁPIDO NO CELULAR',
    'install.title': 'Instale o KRONO no seu celular',
    'install.desc': 'Abra direto da tela inicial em tela cheia, funcione mesmo sem internet e mantenha seus dados privados neste aparelho.',
    'install.cta': '📲 Instalar aplicativo agora',
    'install.dismiss': 'Continuar no navegador por enquanto',
    'header.refresh_title': 'Atualizar Cotações Cripto & Moedas',
    'header.privacy_title': 'Modo Privacidade (Ocultar Saldos)',
    'header.settings_title': 'Backup & Configurações',
    'header.sync_title': 'Sincronização local ativa',
    'nav.fastpad': 'Fast Pad',
    'nav.vaults': 'Carteiras',
    'nav.dashboard': 'Safe-Spend',
    'nav.timeline': 'Extrato',
    'fastpad.type_expense': 'Despesa',
    'fastpad.type_income': 'Receita',
    'fastpad.type_swap': 'Troca',
    'fastpad.nlp_placeholder': "Digite ou fale: 'Almoço 45 mil guaranis banco Atlas'...",
    'fastpad.note_placeholder': 'Nota rápida ou descrição...',
    'fastpad.voice_title': 'Falar comando de voz',
    'fastpad.currency_title': 'Alterar Moeda',
    'fastpad.submit_expense': 'Registrar Despesa',
    'fastpad.submit_income': 'Registrar Receita',
    'fastpad.submit_swap': 'Transferência / Swap',
    'fastpad.submit_default': 'Registrar Lançamento',
    'vaults.hero_label': 'Patrimônio Líquido Total',
    'vaults.fiat_group': '🏦 Contas Tradicionais',
    'vaults.quick_add_bank': '＋ Novo Banco',
    'vaults.crypto_group': '🪙 Cripto Wallets & Custódia',
    'vaults.credit_group': '💳 Cartões de Crédito',
    'vaults.credit_badge': 'Faturas',
    'vaults.liquidity_title': 'Switch de Liquidez',
    'vaults.liquidity_desc': 'Incluir stablecoins de carteiras Hold no saldo livre',
    'vaults.add_account': 'Nova Conta, Carteira ou Cartão',
    'vaults.type_bank': 'Banco Fiduciário',
    'vaults.type_cash': 'Espécie / Físico',
    'vaults.type_cold': 'Cold Storage (Hold)',
    'vaults.type_hot': 'Hot Wallet / Cripto Giro',
    'vaults.archived': 'Arquivada',
    'vaults.reconcile': 'Conferir saldo',
    'vaults.edit': '✏️ Editar',
    'vaults.view_invoices': 'Ver faturas e registrar pagamento',
    'vaults.free_pct': '{pct}% Livre',
    'vaults.total_limit': 'Limite Total:',
    'vaults.available_free': 'Disponível (Livre)',
    'vaults.total_debt': 'Dívida total:',
    'vaults.spent': 'Gasto:',
    'vaults.free': 'Livre:',
    'vaults.closes_day': 'Fecha dia {day}',
    'vaults.due_day': 'Vence dia {day}',
    'vaults.due_label': 'Vencimento: {date}',
    'vaults.tokens': '{count} tokens',
    'vaults.this_month': '{sign}{pct}% este mês',
    'vaults.zero_month': '● 0.00% este mês',
    'vaults.net_flow': 'Fluxo líquido: {sign}{val}',
    'vaults.no_movement': 'Sem movimentação no mês',
    'dash.safe_badge': '🛡️ Safe-to-Spend (Saldo Livre Real)',
    'dash.refresh': 'Atualizar',
    'dash.formula': '(Fiat + Stablecoins) − Fixos Pendentes − Faturas',
    'dash.fiat_balance': 'Saldo Fiat',
    'dash.stable_balance': 'Stablecoins Giro',
    'dash.fixed_month': 'Fixos do Mês ⚙️',
    'dash.card_invoices': 'Faturas de cartões',
    'dash.daily_limit': 'Limite seguro sugerido:',
    'dash.income_month': 'Entradas Mês',
    'dash.expense_month': 'Saídas Mês',
    'dash.savings_rate': 'Taxa de Poupança (Savings Rate)',
    'dash.savings_goal': 'Meta saudável: > 25%',
    'dash.fixed_title': '📌 Despesas Fixas do Mês',
    'dash.fixed_pending': 'Pendente: {val}',
    'dash.add_fixed': '＋ Nova Fixa',
    'dash.top_categories': '📊 Top 5 Categorias de Gasto',
    'dash.manage_categories': '📂 Gerenciar Categorias',
    'dash.market_ticker': 'Cotações de Mercado Disponíveis',
    'timeline.search_placeholder': 'Buscar descrição, valor, conta, #tag ou data (ex: 04/12)...',
    'timeline.all': 'Todos',
    'timeline.expenses': 'Despesas',
    'timeline.incomes': 'Receitas',
    'timeline.swaps': 'Swaps',
    'timeline.import': '📄 Importar',
    'timeline.prev_month': 'Mês anterior',
    'timeline.next_month': 'Próximo mês',
    'timeline.all_history': 'Mostrar todo o histórico',
    'timeline.entries_short': 'lanç.',
    'timeline.empty_month': 'Nenhum lançamento neste mês.',
    'timeline.empty': 'Nenhuma transação encontrada.',
    'timeline.general_account': 'Conta Geral',
    'timeline.received': 'Recebido:',
    'timeline.fx_effective': 'Câmbio efetivo:',
    'timeline.fee': 'Tarifa:',
    'settings.title': 'Configurações & Backup',
    'settings.language': '🌐 Idioma do aplicativo',
    'settings.install_section': 'Instalar no celular',
    'settings.install_btn': 'Instalar KRONO',
    'settings.privacy_note': 'Seus lançamentos ficam neste dispositivo. Após a primeira abertura online da versão publicada, o app pode abrir offline. Exporte um backup antes de mudar de endereço ou dispositivo.',
    'settings.pin_title': '🔐 Proteção por PIN',
    'settings.pin_desc': 'Exige PIN numérico para abrir o app no navegador e visualizar seus saldos e despesas.',
    'settings.pin_config': 'Configurar PIN',
    'settings.pin_lock_now': '🔒 Bloquear',
    'settings.manage_crypto': '🪙 Gerenciar Criptomoedas & Ativos',
    'settings.manage_categories': '📂 Gerenciar Categorias & Orçamentos',
    'settings.export_json': 'Exportar Backup Completo (JSON)',
    'settings.restore_json': 'Restaurar Backup (JSON)',
    'settings.clear_all': '🗑️ Limpar Tudo (Iniciar do Zero)',
    'settings.reset_demo': 'Restaurar Dados Padrão de Demonstração',
    'settings.import_stmt': '📄 Importar Extrato (PDF/CSV/OFX)',
    'settings.bank_profiles': '🏦 Perfis de Banco (PDF/Extrato)',
    'settings.manage_accounts': 'Gerenciar contas e cartões',
    'settings.sync_title': '☁️ Sincronização & Isolamento',
    'settings.sync_create_key': '🔑 Criar minha chave pessoal (Nuvem)',
    'settings.sync_connect_key': '🔗 Conectar com chave existente',
    'settings.sync_copy_key': '📋 Copiar minha chave pessoal',
    'settings.sync_copy_mcp': '🤖 Copiar link MCP (Claude celular)',
    'settings.sync_disconnect': '🚪 Desconectar da nuvem',
    'settings.sync_daily_backup': 'Salvar backup diário no servidor',
    'settings.check_update': 'Verificar atualização',
    'settings.changelog_btn': '✨ Ver novidades da versão',
    'settings.install_overlay_btn': '📲 Instalar app no celular',
    'settings.apply_update': 'Atualizar agora',
    'date.today': 'Hoje',
    'date.yesterday': 'Ontem',
    'toast.language_changed': 'Idioma alterado para Português.'
  },
  es: {
    'app.title': 'KRONO | App Financiera Zero-Friction (Fiat + Cripto)',
    'lock.subtitle': 'Ingresa tu PIN de 4 dígitos para desbloquear',
    'lock.error': 'PIN incorrecto. Inténtalo de nuevo.',
    'install.badge': 'PWA • ACCESO RÁPIDO EN EL CELULAR',
    'install.title': 'Instala KRONO en tu celular',
    'install.desc': 'Ábrelo en pantalla completa desde tu inicio, úsalo incluso sin internet y mantén tus datos privados en este dispositivo.',
    'install.cta': '📲 Instalar aplicación ahora',
    'install.dismiss': 'Seguir en el navegador por ahora',
    'header.refresh_title': 'Actualizar Cotizaciones Cripto & Divisas',
    'header.privacy_title': 'Modo Privacidad (Ocultar Saldos)',
    'header.settings_title': 'Respaldo & Configuración',
    'header.sync_title': 'Sincronización activa',
    'nav.fastpad': 'Fast Pad',
    'nav.vaults': 'Billeteras',
    'nav.dashboard': 'Saldo Libre',
    'nav.timeline': 'Extracto',
    'fastpad.type_expense': 'Gasto',
    'fastpad.type_income': 'Ingreso',
    'fastpad.type_swap': 'Cambio',
    'fastpad.nlp_placeholder': "Escribe o habla: 'Almuerzo 45 mil guaraníes banco Atlas'...",
    'fastpad.note_placeholder': 'Nota rápida o descripción...',
    'fastpad.voice_title': 'Dictar comando de voz',
    'fastpad.currency_title': 'Cambiar Moneda',
    'fastpad.submit_expense': 'Registrar Gasto',
    'fastpad.submit_income': 'Registrar Ingreso',
    'fastpad.submit_swap': 'Transferencia / Swap',
    'fastpad.submit_default': 'Registrar Movimiento',
    'vaults.hero_label': 'Patrimonio Neto Total',
    'vaults.fiat_group': '🏦 Cuentas Tradicionales',
    'vaults.quick_add_bank': '＋ Nuevo Banco',
    'vaults.crypto_group': '🪙 Billeteras Cripto & Custodia',
    'vaults.credit_group': '💳 Tarjetas de Crédito',
    'vaults.credit_badge': 'Resúmenes',
    'vaults.liquidity_title': 'Switch de Liquidez',
    'vaults.liquidity_desc': 'Incluir stablecoins de billeteras Hold en el saldo libre',
    'vaults.add_account': 'Nueva Cuenta, Billetera o Tarjeta',
    'vaults.type_bank': 'Banco Tradicional',
    'vaults.type_cash': 'Efectivo / Físico',
    'vaults.type_cold': 'Cold Storage (Hold)',
    'vaults.type_hot': 'Hot Wallet / Cripto Giro',
    'vaults.archived': 'Archivada',
    'vaults.reconcile': 'Conciliar saldo',
    'vaults.edit': '✏️ Editar',
    'vaults.view_invoices': 'Ver facturas y registrar pago',
    'vaults.free_pct': '{pct}% Libre',
    'vaults.total_limit': 'Límite Total:',
    'vaults.available_free': 'Disponible (Libre)',
    'vaults.total_debt': 'Deuda total:',
    'vaults.spent': 'Gastado:',
    'vaults.free': 'Libre:',
    'vaults.closes_day': 'Cierra día {day}',
    'vaults.due_day': 'Vence día {day}',
    'vaults.due_label': 'Vencimiento: {date}',
    'vaults.tokens': '{count} tokens',
    'vaults.this_month': '{sign}{pct}% este mes',
    'vaults.zero_month': '● 0.00% este mes',
    'vaults.net_flow': 'Flujo neto: {sign}{val}',
    'vaults.no_movement': 'Sin movimientos este mes',
    'dash.safe_badge': '🛡️ Saldo Libre Real (Safe-to-Spend)',
    'dash.refresh': 'Actualizar',
    'dash.formula': '(Fiat + Stablecoins) − Fijos Pendientes − Tarjetas',
    'dash.fiat_balance': 'Saldo Fiat',
    'dash.stable_balance': 'Stablecoins Giro',
    'dash.fixed_month': 'Fijos del Mes ⚙️',
    'dash.card_invoices': 'Facturas de tarjetas',
    'dash.daily_limit': 'Límite diario sugerido:',
    'dash.income_month': 'Ingresos Mes',
    'dash.expense_month': 'Gastos Mes',
    'dash.savings_rate': 'Tasa de Ahorro (Savings Rate)',
    'dash.savings_goal': 'Meta saludable: > 25%',
    'dash.fixed_title': '📌 Gastos Fijos del Mes',
    'dash.fixed_pending': 'Pendiente: {val}',
    'dash.add_fixed': '＋ Nuevo Fijo',
    'dash.top_categories': '📊 Top 5 Categorías de Gasto',
    'dash.manage_categories': '📂 Gestionar Categorías',
    'dash.market_ticker': 'Cotizaciones de Mercado Disponibles',
    'timeline.search_placeholder': 'Buscar descripción, monto, cuenta, #tag o fecha (ej: 04/12)...',
    'timeline.all': 'Todos',
    'timeline.expenses': 'Gastos',
    'timeline.incomes': 'Ingresos',
    'timeline.swaps': 'Swaps',
    'timeline.import': '📄 Importar',
    'timeline.prev_month': 'Mes anterior',
    'timeline.next_month': 'Próximo mes',
    'timeline.all_history': 'Mostrar todo el historial',
    'timeline.entries_short': 'mov.',
    'timeline.empty_month': 'No hay movimientos en este mes.',
    'timeline.empty': 'No se encontraron transacciones.',
    'timeline.general_account': 'Cuenta General',
    'timeline.received': 'Recibido:',
    'timeline.fx_effective': 'Tipo de cambio:',
    'timeline.fee': 'Comisión:',
    'settings.title': 'Configuración & Respaldo',
    'settings.language': '🌐 Idioma de la aplicación',
    'settings.install_section': 'Instalar en el celular',
    'settings.install_btn': 'Instalar KRONO',
    'settings.privacy_note': 'Tus movimientos se guardan en este dispositivo. Tras abrirlo una vez en línea, la app funciona sin conexión. Exporta un respaldo antes de cambiar de dispositivo o dirección.',
    'settings.pin_title': '🔐 Protección por PIN',
    'settings.pin_desc': 'Solicita un PIN numérico al abrir la app para ver tus saldos y movimientos.',
    'settings.pin_config': 'Configurar PIN',
    'settings.pin_lock_now': '🔒 Bloquear',
    'settings.manage_crypto': '🪙 Gestionar Criptomonedas & Activos',
    'settings.manage_categories': '📂 Gestionar Categorías & Presupuestos',
    'settings.export_json': 'Exportar Respaldo Completo (JSON)',
    'settings.restore_json': 'Restaurar Respaldo (JSON)',
    'settings.clear_all': '🗑️ Borrar Todo (Empezar de Cero)',
    'settings.reset_demo': 'Restaurar Datos de Demostración',
    'settings.import_stmt': '📄 Importar Extracto (PDF/CSV/OFX)',
    'settings.bank_profiles': '🏦 Perfiles de Banco (PDF/Extracto)',
    'settings.manage_accounts': 'Gestionar cuentas y tarjetas',
    'settings.sync_title': '☁️ Sincronización & Aislamiento',
    'settings.sync_create_key': '🔑 Crear mi clave personal (Nube)',
    'settings.sync_connect_key': '🔗 Conectar con clave existente',
    'settings.sync_copy_key': '📋 Copiar mi clave personal',
    'settings.sync_copy_mcp': '🤖 Copiar enlace MCP (Claude celular)',
    'settings.sync_disconnect': '🚪 Desconectar de la nube',
    'settings.sync_daily_backup': 'Guardar respaldo diario en el servidor',
    'settings.check_update': 'Buscar actualización',
    'settings.changelog_btn': '✨ Ver novedades de la versión',
    'settings.install_overlay_btn': '📲 Instalar app en el celular',
    'settings.apply_update': 'Actualizar ahora',
    'date.today': 'Hoy',
    'date.yesterday': 'Ayer',
    'toast.language_changed': 'Idioma cambiado a Español.'
  },
  en: {
    'app.title': 'KRONO | Zero-Friction Finance App (Fiat + Crypto)',
    'lock.subtitle': 'Enter your 4-digit PIN to unlock',
    'lock.error': 'Incorrect PIN. Please try again.',
    'install.badge': 'PWA • FAST MOBILE ACCESS',
    'install.title': 'Install KRONO on your phone',
    'install.desc': 'Launch full-screen from your home screen, use offline anytime, and keep your financial data private on this device.',
    'install.cta': '📲 Install app now',
    'install.dismiss': 'Continue in browser for now',
    'header.refresh_title': 'Refresh Crypto & FX Rates',
    'header.privacy_title': 'Privacy Mode (Hide Balances)',
    'header.settings_title': 'Backup & Settings',
    'header.sync_title': 'Sync active',
    'nav.fastpad': 'Fast Pad',
    'nav.vaults': 'Wallets',
    'nav.dashboard': 'Safe-Spend',
    'nav.timeline': 'History',
    'fastpad.type_expense': 'Expense',
    'fastpad.type_income': 'Income',
    'fastpad.type_swap': 'Swap',
    'fastpad.nlp_placeholder': "Type or speak: 'Lunch 45k guaranies Banco Atlas'...",
    'fastpad.note_placeholder': 'Quick note or description...',
    'fastpad.voice_title': 'Speak voice command',
    'fastpad.currency_title': 'Change Currency',
    'fastpad.submit_expense': 'Record Expense',
    'fastpad.submit_income': 'Record Income',
    'fastpad.submit_swap': 'Transfer / Swap',
    'fastpad.submit_default': 'Save Entry',
    'vaults.hero_label': 'Total Net Worth',
    'vaults.fiat_group': '🏦 Bank & Cash Accounts',
    'vaults.quick_add_bank': '＋ New Bank',
    'vaults.crypto_group': '🪙 Crypto Wallets & Custody',
    'vaults.credit_group': '💳 Credit Cards',
    'vaults.credit_badge': 'Statements',
    'vaults.liquidity_title': 'Liquidity Switch',
    'vaults.liquidity_desc': 'Include Hold wallet stablecoins in available balance',
    'vaults.add_account': 'New Account, Wallet or Card',
    'vaults.type_bank': 'Bank Account',
    'vaults.type_cash': 'Cash / Physical',
    'vaults.type_cold': 'Cold Storage (Hold)',
    'vaults.type_hot': 'Hot Wallet / Liquid Crypto',
    'vaults.archived': 'Archived',
    'vaults.reconcile': 'Reconcile',
    'vaults.edit': '✏️ Edit',
    'vaults.view_invoices': 'View statements & pay invoice',
    'vaults.free_pct': '{pct}% Free',
    'vaults.total_limit': 'Total Limit:',
    'vaults.available_free': 'Available (Free)',
    'vaults.total_debt': 'Total balance:',
    'vaults.spent': 'Used:',
    'vaults.free': 'Free:',
    'vaults.closes_day': 'Closes day {day}',
    'vaults.due_day': 'Due day {day}',
    'vaults.due_label': 'Due: {date}',
    'vaults.tokens': '{count} tokens',
    'vaults.this_month': '{sign}{pct}% this month',
    'vaults.zero_month': '● 0.00% this month',
    'vaults.net_flow': 'Net cash flow: {sign}{val}',
    'vaults.no_movement': 'No activity this month',
    'dash.safe_badge': '🛡️ Safe-to-Spend (True Free Cash)',
    'dash.refresh': 'Refresh',
    'dash.formula': '(Fiat + Stablecoins) − Pending Bills − Statements',
    'dash.fiat_balance': 'Fiat Balance',
    'dash.stable_balance': 'Liquid Stables',
    'dash.fixed_month': 'Monthly Bills ⚙️',
    'dash.card_invoices': 'Card statements',
    'dash.daily_limit': 'Suggested daily limit:',
    'dash.income_month': 'Monthly Income',
    'dash.expense_month': 'Monthly Spend',
    'dash.savings_rate': 'Savings Rate',
    'dash.savings_goal': 'Healthy target: > 25%',
    'dash.fixed_title': '📌 Recurring Monthly Bills',
    'dash.fixed_pending': 'Pending: {val}',
    'dash.add_fixed': '＋ New Bill',
    'dash.top_categories': '📊 Top 5 Spending Categories',
    'dash.manage_categories': '📂 Manage Categories',
    'dash.market_ticker': 'Live Market Rates',
    'timeline.search_placeholder': 'Search note, amount, account, #tag or date (e.g. 04/12)...',
    'timeline.all': 'All',
    'timeline.expenses': 'Expenses',
    'timeline.incomes': 'Income',
    'timeline.swaps': 'Swaps',
    'timeline.import': '📄 Import',
    'timeline.prev_month': 'Previous month',
    'timeline.next_month': 'Next month',
    'timeline.all_history': 'Show full history',
    'timeline.entries_short': 'items',
    'timeline.empty_month': 'No transactions in this month.',
    'timeline.empty': 'No transactions found.',
    'timeline.general_account': 'General Account',
    'timeline.received': 'Received:',
    'timeline.fx_effective': 'Effective rate:',
    'timeline.fee': 'Fee:',
    'settings.title': 'Settings & Backup',
    'settings.language': '🌐 App language',
    'settings.install_section': 'Install on phone',
    'settings.install_btn': 'Install KRONO',
    'settings.privacy_note': 'Your entries stay on this device. After opening online once, the app works offline. Export a backup before switching URLs or devices.',
    'settings.pin_title': '🔐 PIN Lock',
    'settings.pin_desc': 'Require a 4-digit PIN when opening the app to view balances and transactions.',
    'settings.pin_config': 'Configure PIN',
    'settings.pin_lock_now': '🔒 Lock now',
    'settings.manage_crypto': '🪙 Manage Cryptocurrencies & Assets',
    'settings.manage_categories': '📂 Manage Categories & Budgets',
    'settings.export_json': 'Export Full Backup (JSON)',
    'settings.restore_json': 'Restore Backup (JSON)',
    'settings.clear_all': '🗑️ Clear All (Start Fresh)',
    'settings.reset_demo': 'Restore Demo Data',
    'settings.import_stmt': '📄 Import Statement (PDF/CSV/OFX)',
    'settings.bank_profiles': '🏦 Bank Profiles (PDF/Statement)',
    'settings.manage_accounts': 'Manage accounts & cards',
    'settings.sync_title': '☁️ Cloud Sync & Isolation',
    'settings.sync_create_key': '🔑 Create my personal key (Cloud)',
    'settings.sync_connect_key': '🔗 Connect existing key',
    'settings.sync_copy_key': '📋 Copy my personal key',
    'settings.sync_copy_mcp': '🤖 Copy MCP link (Claude mobile)',
    'settings.sync_disconnect': '🚪 Disconnect from cloud',
    'settings.sync_daily_backup': 'Save daily backup on server',
    'settings.check_update': 'Check for update',
    'settings.changelog_btn': '✨ View release notes',
    'settings.install_overlay_btn': '📲 Install mobile app',
    'settings.apply_update': 'Update now',
    'date.today': 'Today',
    'date.yesterday': 'Yesterday',
    'toast.language_changed': 'Language changed to English.'
  }
};

export function normalizeLanguage(lang) {
  const raw = String(lang || '').trim().toLowerCase();
  if (raw.startsWith('es')) return 'es';
  if (raw.startsWith('en')) return 'en';
  return 'pt-BR';
}

function readStoredLanguage() {
  try {
    const val = typeof localStorage !== 'undefined' ? localStorage.getItem(LANG_STORAGE_KEY) : null;
    if (val && SUPPORTED_LANGUAGES.includes(val)) return val;
  } catch {
    // ignore storage read error
  }
  return 'pt-BR';
}

let currentLanguage = readStoredLanguage();

export function getLanguage() {
  return currentLanguage;
}

export function getLocale(lang = currentLanguage) {
  return LOCALE_MAP[normalizeLanguage(lang)] || 'pt-BR';
}

export function setLanguage(lang) {
  const normalized = normalizeLanguage(lang);
  currentLanguage = normalized;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LANG_STORAGE_KEY, normalized);
    }
  } catch {
    // ignore storage write error
  }
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = normalized;
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent('krono-language-change', { detail: { language: normalized } }));
  }
  return normalized;
}

export function t(key, vars = {}) {
  const dict = TRANSLATIONS[currentLanguage] || TRANSLATIONS['pt-BR'];
  let text = dict[key] ?? TRANSLATIONS['pt-BR'][key] ?? key;
  for (const [k, v] of Object.entries(vars)) {
    text = text.replaceAll(`{${k}}`, String(v ?? ''));
  }
  return text;
}

export function applyTranslations(root = typeof document !== 'undefined' ? document : null) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  if (typeof document !== 'undefined') {
    document.title = t('app.title');
    if (document.documentElement) {
      document.documentElement.lang = currentLanguage;
    }
  }
  root.querySelectorAll('[data-i18n]').forEach(el => {
    const key = el.dataset.i18n;
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
    const key = el.dataset.i18nPlaceholder;
    if (key) el.setAttribute('placeholder', t(key));
  });
  root.querySelectorAll('[data-i18n-title]').forEach(el => {
    const key = el.dataset.i18nTitle;
    if (key) el.setAttribute('title', t(key));
  });
  root.querySelectorAll('[data-i18n-aria]').forEach(el => {
    const key = el.dataset.i18nAria;
    if (key) el.setAttribute('aria-label', t(key));
  });
}
