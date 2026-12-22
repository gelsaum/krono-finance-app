// Validate all data before replacing the user's saved state.
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const text = x => typeof x === 'string';
const currency = x => text(x) && /^[A-Z0-9]{2,20}$/.test(x);
const number = x => typeof x === 'number' && Number.isFinite(x);
const optionalText = x => x == null || text(x);
const unique = rows => rows.every(x => object(x) && text(x.id)) && new Set(rows.map(x => x.id)).size === rows.length;
export function validateBackup(data) {
  if (!object(data) || !Array.isArray(data.accounts) || !Array.isArray(data.transactions)) return false;
  if(data.trash!=null && (!Array.isArray(data.trash)||!data.trash.every(d=>
    object(d)&&number(d.deletedAt)&&Number.isInteger(d.index)&&d.index>=0&&
    object(d.tx)&&validateBackup({accounts:[],transactions:[{...d.tx,asset_id:null}]})&&Array.isArray(d.related)&&
    d.related.every(r=>object(r)&&['subscriptions','payables','receivables'].includes(r.field)&&object(r.before)&&text(r.before.id)&&text(r.after)))))return false;
  if (data.goals != null && (!Array.isArray(data.goals) || !unique(data.goals)
    || !data.goals.every(g=>g.id && text(g.name) && g.name.trim() && text(g.account) && currency(g.currency)
      && number(g.target) && g.target>0 && number(g.saved) && g.saved>=0))) return false;
  if (data.properties != null && (!Array.isArray(data.properties) || !unique(data.properties)
    || !data.properties.every(a=>a.id && text(a.name) && a.name.trim() && text(a.kind) && currency(a.currency)
      && [a.value,a.purchase].every(n=>n==null || (number(n)&&n>=0)) && optionalText(a.notes) && optionalText(a.date)
      && ['active','archived','sold'].includes(a.status)))) return false;
  if (data.activity != null && (!Array.isArray(data.activity) || data.activity.length>300 || !unique(data.activity)
    || !data.activity.every(e=>text(e.at) && text(e.actor) && (object(e.before)||object(e.after))))) return false;
  const properties=new Set((data.properties||[]).map(a=>a.id));
  for(const rows of [data.transactions,data.subscriptions,data.payables,data.fixedExpenses]) {
    if(Array.isArray(rows) && rows.some(t=>!object(t) || (t.asset_id!=null && !properties.has(t.asset_id)) || !optionalText(t.responsible))) return false;
  }
  if (!unique(data.accounts) || !unique(data.transactions)) return false;
  if (!data.accounts.every(a => text(a.name) && ['FIAT_BANK','CASH','CRYPTO_WALLET','CREDIT_CARD'].includes(a.type)
    && currency(a.default_currency) && object(a.balances)
    && (a.archived==null||typeof a.archived==='boolean')
    && optionalText(a.institution_group_id)
    && Object.entries(a.balances).every(([k,v]) => currency(k) && number(v))
    && (a.invoice_opening == null || number(a.invoice_opening))
    && (a.invoice_opening_period == null || /^\d{4}-(0[1-9]|1[0-2])$/.test(a.invoice_opening_period))
    && ['invoice_amount','initial_invoice','credit_limit','due_day','closing_day'].every(k => a[k] == null || number(a[k])))) return false;
  const validSide = (t, side) => text(t['account_' + side + '_id'])
    && currency(t['asset_' + side]) && number(t['amount_' + side]) && t['amount_' + side] > 0;
  if (!data.transactions.every(t => ['EXPENSE','INCOME','SWAP'].includes(t.tx_type)
    && text(t.tx_date) && Number.isFinite(Date.parse(t.tx_date))
    && (t.tx_type === 'INCOME' || validSide(t, 'from'))
    && (t.tx_type === 'EXPENSE' || validSide(t, 'to'))
    && (t.fixed_paid_value==null||(number(t.fixed_paid_value)&&t.fixed_paid_value>=0&&currency(t.fixed_paid_currency)))
    && (t.fee_amount == null || (number(t.fee_amount) && t.fee_amount>=0))
    && (t.adjustment == null || typeof t.adjustment === 'boolean')
    && (t.installment_count == null || (Number.isInteger(t.installment_count)&&t.installment_count>=1&&t.installment_count<=36&&Number.isInteger(t.installment_number)&&t.installment_number>=1&&t.installment_number<=t.installment_count))
    && (t.card_payment_period == null || /^\d{4}-(0[1-9]|1[0-2])$/.test(t.card_payment_period))
    && optionalText(t.note) && optionalText(t.exchange_rate_snapshot)
    && optionalText(t.payable_id) && optionalText(t.payable_installment_id)
    && optionalText(t.subscription_id) && optionalText(t.subscription_cycle)
    && optionalText(t.receivable_id)
    && (t.tags == null || (Array.isArray(t.tags) && t.tags.every(text)))
    && ['from','to'].every(side => (t['asset_'+side] == null || currency(t['asset_'+side]))
      && (t['amount_'+side] == null || number(t['amount_'+side])))
    && (t.base_currency == null || currency(t.base_currency))
    && (t.base_currency_value == null || number(t.base_currency_value)))) return false;
  const validOccurrence = o => object(o) && /^\d{4}-(0[1-9]|1[0-2])$/.test(o.period)
    && number(o.amount) && o.amount>=0 && currency(o.currency) && number(o.due_day) && o.due_day>=1 && o.due_day<=31
    && (o.legacy_paid_amount==null || (number(o.legacy_paid_amount)&&o.legacy_paid_amount>=0));
  const validFixed = f => (f.archived==null||typeof f.archived==='boolean') && text(f.name) && number(f.amount) && f.amount>=0 && currency(f.currency)
    && number(f.due_day) && f.due_day>=1 && f.due_day<=31 && typeof f.paid==='boolean'
    && optionalText(f.payment_account_id)
    && (f.occurrences==null || (Array.isArray(f.occurrences) && f.occurrences.every(validOccurrence)
      && new Set(f.occurrences.map(o=>o.period)).size===f.occurrences.length));
  if(data.fixedExpenses!=null && (!Array.isArray(data.fixedExpenses)||!unique(data.fixedExpenses)||!data.fixedExpenses.every(validFixed)))return false;
  if (data.categories != null && (!Array.isArray(data.categories) || !unique(data.categories)
    || !data.categories.every(c => text(c.name) && text(c.icon) && number(c.budget) && c.budget >= 0
      && (c.currency == null || currency(c.currency))))) return false;
  if (data.customCurrencies != null && (!Array.isArray(data.customCurrencies)
    || !data.customCurrencies.every(c => object(c) && currency(c.symbol) && text(c.name)
      && number(c.priceUsd) && c.priceUsd > 0 && !['USD','BRL','PYG','EUR'].includes(c.symbol)))) return false;
  if (data.institutionGroups != null && (!Array.isArray(data.institutionGroups) || !unique(data.institutionGroups)
    || !data.institutionGroups.every(g => text(g.name) && g.name.trim().length > 0
      && ['FIAT', 'CRYPTO', 'CREDIT_CARD'].includes(g.category)
      && (g.sort_order == null || number(g.sort_order))
      && optionalText(g.created_at) && optionalText(g.updated_at)))) return false;
  if (data.payables != null && (!Array.isArray(data.payables) || !unique(data.payables)
    || !data.payables.every(p => text(p.title) && ['open_balance', 'installment'].includes(p.type)
      && currency(p.currency) && number(p.total_amount) && p.total_amount >= 0
      && number(p.remaining_amount) && p.remaining_amount >= 0
      && ['open', 'partially_paid', 'paid', 'cancelled'].includes(p.status)
      && optionalText(p.due_date) && optionalText(p.notes)
      && (p.installments == null || Array.isArray(p.installments))
      && (p.payments == null || Array.isArray(p.payments))))) return false;
  if (data.notificationSettings != null && (!object(data.notificationSettings)
    || ['due_reminder_enabled', 'daily_log_reminder_enabled'].some(k => data.notificationSettings[k] != null && typeof data.notificationSettings[k] !== 'boolean')
    || (data.notificationSettings.due_days_before != null && (!Array.isArray(data.notificationSettings.due_days_before) || !data.notificationSettings.due_days_before.every(d => Number.isInteger(d) && d >= 0 && d <= 60)))
    || (data.notificationSettings.daily_log_times != null && (!Array.isArray(data.notificationSettings.daily_log_times) || !data.notificationSettings.daily_log_times.every(tm => text(tm) && /^\d{2}:\d{2}$/.test(tm))))
    || optionalText(data.notificationSettings.timezone) === false)) return false;
  if (data.notifications != null && (!Array.isArray(data.notifications) || !unique(data.notifications)
    || !data.notifications.every(n => text(n.type) && ['due_soon', 'overdue', 'daily_entry', 'test'].includes(n.type)
      && text(n.title) && text(n.body) && optionalText(n.idempotency_key) && optionalText(n.read_at)
      && optionalText(n.dismissed_at) && text(n.created_at)))) return false;
  if (data.people != null && (!Array.isArray(data.people) || !unique(data.people)
    || !data.people.every(p => p.id.trim() && text(p.name) && p.name.trim() && optionalText(p.alias)
      && (p.archived == null || typeof p.archived === 'boolean')))) return false;
  const people = new Set((data.people || []).map(p => p.id));
  if (data.subscriptions != null && (!Array.isArray(data.subscriptions) || !unique(data.subscriptions)
    || !data.subscriptions.every(s => text(s.name) && ['weekly', 'monthly', 'yearly'].includes(s.frequency)
      && (s.agreements == null || (Array.isArray(s.agreements) && !s.shared_members?.length
        && s.agreements.every(r => object(r) && optionalText(r.destination_id) && people.has(r.person_id) && ['PYG','BRL','USD'].includes(r.currency) && number(r.total_amount) && r.total_amount >= 0)
        && new Set(s.agreements.map(r=>r.person_id)).size === s.agreements.length))
      && (s.shared_members == null || (Array.isArray(s.shared_members)
        && new Set(s.shared_members).size === s.shared_members.length && s.shared_members.every(id => people.has(id))))
      && number(s.amount) && s.amount > 0 && currency(s.currency)
      && optionalText(s.account_id) && optionalText(s.category_id)
      && text(s.next_due_date) && ['active', 'paused'].includes(s.status)
      && (s.occurrences == null || Array.isArray(s.occurrences))))) return false;
  if (data.receivables != null && (!Array.isArray(data.receivables) || !unique(data.receivables)
    || !data.receivables.every(r => text(r.title) && currency(r.currency)
      && optionalText(r.destination_id) && optionalText(r.charge_transaction_id) && optionalText(r.subscription_id) && optionalText(r.subscription_cycle)
      && (r.person_id == null || people.has(r.person_id))
      && number(r.total_amount) && r.total_amount >= 0
      && number(r.remaining_amount) && r.remaining_amount >= 0
      && ['open', 'partially_paid', 'received', 'cancelled'].includes(r.status)
      && optionalText(r.due_date) && optionalText(r.notes)
      && (r.payments == null || Array.isArray(r.payments))))) return false;
  if (data.settings?.incomeForecast != null && (!object(data.settings.incomeForecast) || !number(data.settings.incomeForecast.amount) || data.settings.incomeForecast.amount<0 || !currency(data.settings.incomeForecast.currency) || !text(data.settings.incomeForecast.date) || (data.settings.incomeForecast.amount>0&&!/^\d{4}-\d{2}-\d{2}$/.test(data.settings.incomeForecast.date)))) return false;
  if (data.settings != null && (!object(data.settings) || !currency(data.settings.baseCurrency)
    || ['privacyMode','includeCryptoHold','authEnabled'].some(k => data.settings[k] != null && typeof data.settings[k] !== 'boolean')
    || (data.settings.language != null && !['pt-BR','es','en'].includes(data.settings.language))
    || (data.settings.pinHash != null && !(/^[a-f0-9]{64}$/.test(data.settings.pinHash) || String(data.settings.pinHash).startsWith('pbkdf2$'))))) return false;
  return true;
}
