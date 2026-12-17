import test from 'node:test';
import assert from 'node:assert/strict';

const memory = new Map();
globalThis.localStorage = {
  getItem: key => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, String(value)),
  removeItem: key => memory.delete(key)
};
const { store } = await import('../js/store.js');
const { ratesEngine } = await import('../js/rates.js');
const { advanceDueDate, cycleKeyForDate } = await import('../js/subscriptions.js');
const { deliverBrowserNotification, getZonedDateTimeParts } = await import('../js/notifications.js');

function ledgerForTest(t) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date('2026-12-11T15:00:00Z') });
  memory.clear();
  const ledger = new store.constructor();
  ledger.clearAllData('PYG', { empty: true });
  const account = ledger.addAccount({ name: 'Conta', type: 'CASH', default_currency: 'PYG', initial_balance: 200000 });
  return { ledger, account, accountId: account.id };
}

test('partial open bills track charges, debit sell-side FX and round-trip through reversal and undo', t => {
  const { ledger, account, accountId } = ledgerForTest(t);
  const bill = ledger.createPayable({ title: 'Internet', currency: 'USD', total_amount: 12, due_date: '2026-12-10' });
  ledger.updatePayable(bill.id, { title: ' Internet e telefone ', notes: ' fatura de dezembro ' });
  ledger.addPayableCharge(bill.id, { amount: 2, note: 'Taxa' });
  const before = ledger.getPayablesSummary();
  assert.equal(before.overdueTotal, ratesEngine.convert(14, 'USD', 'PYG', 'sell'));
  assert.deepEqual(ledger.getPayables({ status: 'overdue' }).map(row => row.id), [bill.id]);
  assert.throws(() => ledger.payPayable(bill.id, { accountId, amount: 15 }), /saldo restante/);
  assert.equal(account.balances.PYG, 200000);

  const { transaction } = ledger.payPayable(bill.id, { accountId, amount: 5, note: 'Abatimento', date: '2026-12-11' });
  const debit = ratesEngine.convert(5, 'USD', 'PYG', 'sell');
  assert.equal(transaction.amount_from, debit);
  assert.equal(account.balances.PYG, 200000 - debit);
  assert.equal(bill.remaining_amount, 9);
  assert.equal(bill.status, 'partially_paid');
  const deleted = ledger.deleteTransaction(transaction.id);
  assert.equal(bill.remaining_amount, 14);
  assert.equal(account.balances.PYG, 200000);
  ledger.restoreTransaction(deleted);
  ledger.restoreTransaction(deleted);
  assert.equal(ledger.getPayables({ status: 'open' })[0].remaining_amount, 9);
  assert.equal(account.balances.PYG, 200000 - debit);
  assert.equal(ledger.transactions.length, 1);
});

test('reminders use the local calendar, distinguish installments and open bills, and deduplicate a retry', t => {
  const { ledger } = ledgerForTest(t);
  const yesterday = ledger.createPayable({ title: 'Aluguel', total_amount: 100, due_date: '2026-12-09' });
  const today = ledger.createPayable({ title: 'Telefone', total_amount: 100, due_date: '2026-12-10' });
  const overdueInstallment = ledger.createPayable({ title: 'Móvel', type: 'installment', total_amount: 100, due_date: '2026-12-09' });
  const upcomingInstallment = ledger.createPayable({ title: 'Curso', type: 'installment', total_amount: 100, due_date: '2026-12-11' });
  const cancelled = ledger.createPayable({ title: 'Seguro', total_amount: 100, due_date: '2026-12-10' });
  ledger.cancelPayable(cancelled.id);
  const now = new Date('2026-12-11T01:00:00Z');
  assert.deepEqual(ledger.evaluateNotifications(now), []);
  const settings = ledger.updateNotificationSettings({
    timezone: 'America/Sao_Paulo', due_reminder_enabled: true, due_days_before: [1, 0, 1, -1, 61],
    daily_log_reminder_enabled: true, daily_log_times: ['22:00', '22:00', 'invalid'], push_subscription: null
  });
  assert.deepEqual(settings.due_days_before, [0, 1]);
  assert.deepEqual(settings.daily_log_times, ['22:00']);
  assert.deepEqual(getZonedDateTimeParts(now, settings.timezone), {
    dateStr: '2026-12-10', timeStr: '22:00', timezone: 'America/Sao_Paulo'
  });
  const created = ledger.evaluateNotifications(now);
  assert.deepEqual(new Map(created.map(entry => [entry.payable_id, entry.type])), new Map([
    [upcomingInstallment.id, 'due_soon'], [overdueInstallment.id, 'overdue'],
    [today.id, 'due_soon'], [yesterday.id, 'overdue'], [null, 'daily_entry']
  ]));
  assert.equal(created.find(entry => entry.payable_id === upcomingInstallment.id).installment_id, upcomingInstallment.installments[0].id);
  assert.deepEqual(ledger.evaluateNotifications(now), []);
  assert.equal(ledger.markNotificationRead('unknown'), false);
  assert.equal(ledger.markNotificationRead(created[0].id), true);
  assert.equal(ledger.getNotifications({ unreadOnly: true }).length, 4);
  assert.equal(ledger.markAllNotificationsRead(), 4);
  assert.equal(ledger.markAllNotificationsRead(), 0);
  assert.equal(ledger.getNotifications({ limit: 2 }).length, 2);
  assert.equal(ledger.clearNotifications(), 5);
  assert.deepEqual(ledger.getNotifications(), []);
  assert.deepEqual(ledger.evaluateNotifications(now), []);
  assert.equal(ledger.clearNotifications(), 0);
  ledger.addNotification({ type: 'test', title: 'Novo alerta', body: '' });
  assert.equal(ledger.getNotifications({ unreadOnly: true }).length, 1);
});

test('browser reminders respect notification permission and pass a stable tag to the service worker', async t => {
  const entry = { id: '42', idempotency_key: 'daily:22:00:2026-12-10', title: 'KRONO', body: 'Lembrete' };
  const previousNotification = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
  const previousNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  t.after(() => {
    if (previousNotification) Object.defineProperty(globalThis, 'Notification', previousNotification);
    else delete globalThis.Notification;
    if (previousNavigator) Object.defineProperty(globalThis, 'navigator', previousNavigator);
    else delete globalThis.navigator;
  });
  const fallback = t.mock.fn(function () {});
  Object.defineProperty(globalThis, 'Notification', { configurable: true, value: fallback });
  fallback.permission = 'denied';
  assert.equal(await deliverBrowserNotification(entry), false);
  const showNotification = t.mock.fn();
  const navigator = { serviceWorker: { ready: Promise.resolve({ showNotification }) } };
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: navigator });
  fallback.permission = 'granted';
  assert.equal(await deliverBrowserNotification(entry), true);
  assert.deepEqual(showNotification.mock.calls[0].arguments, ['KRONO', {
    body: 'Lembrete', icon: './icons/krono-192.png', tag: entry.idempotency_key
  }]);
  navigator.serviceWorker.ready = Promise.resolve(null);
  assert.equal(await deliverBrowserNotification(entry), true);
  assert.equal(fallback.mock.callCount(), 1);
  navigator.serviceWorker.ready = Promise.reject(new Error('Registration failed'));
  assert.equal(await deliverBrowserNotification(entry), false);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  navigator.serviceWorker.ready = new Promise(() => {});
  const withoutWorker = deliverBrowserNotification(entry);
  t.mock.timers.tick(1500);
  assert.equal(await withoutWorker, true);
  assert.equal(fallback.mock.callCount(), 2);
});

test('installments allocate rounding, project unpaid amounts by month, and preserve paid history on cancellation', t => {
  const { ledger, accountId } = ledgerForTest(t);
  const bill = ledger.createPayable({ title: 'Celular', type: 'installment', installment_count: 3, total_amount: 100, due_date: '2026-10-31' });
  assert.deepEqual(bill.installments.map(row => row.due_date), ['2026-10-31', '2026-11-30', '2026-12-31']);
  assert.equal(bill.installments.reduce((total, row) => total + row.amount, 0), 100);
  const paid = ledger.payPayable(bill.id, { accountId });
  assert.throws(() => ledger.payPayable(bill.id, { accountId, installmentId: paid.installment.id }), /já foi paga/);
  assert.throws(() => ledger.addPayableCharge(bill.id, { amount: 1 }), /Acréscimo/);
  const summary = ledger.getPayablesSummary();
  assert.equal(summary.overdueTotal, bill.installments[1].amount);
  assert.equal(summary.dueThisMonth, bill.installments[2].amount);
  assert.equal(summary.upcomingCount, 1);
  assert.deepEqual(summary.monthlyProjection, { '2026-11': bill.installments[1].amount, '2026-12': bill.installments[2].amount });
  ledger.cancelPayable(bill.id);
  assert.deepEqual(bill.installments.map(row => row.status), ['paid', 'cancelled', 'cancelled']);
  assert.equal(ledger.getPayablesSummary().totalOpen, 0);
  assert.equal(ledger.transactions.length, 1);
  assert.throws(() => ledger.payPayable(bill.id, { accountId }), /cancelada/);
});

test('partial receivables credit buy-side FX and preserve original pending amount through reversal', t => {
  const { ledger, account, accountId } = ledgerForTest(t);
  const refund = ledger.createReceivable({ title: 'Reembolso', currency: 'USD', total_amount: 10, due_date: '2026-12-05' });
  assert.throws(() => ledger.receiveReceivable(refund.id, { accountId, amount: 11 }), /saldo restante/);
  assert.throws(() => ledger.receiveReceivable(refund.id, { accountId, amount: 0 }), /valor de recebimento/);
  ledger.updateReceivable(refund.id, { title: ' Viagem ', debtor: ' Ana ', notes: ' hotel ' });
  assert.equal(refund.debtor, 'Ana');
  const { transaction } = ledger.receiveReceivable(refund.id, { accountId, amount: 3, date: '2026-12-11', note: 'Transferência' });
  const credit = ratesEngine.convert(3, 'USD', 'PYG', 'buy');
  assert.equal(transaction.amount_to, credit);
  assert.equal(account.balances.PYG, 200000 + credit);
  assert.equal(refund.remaining_amount, 7);
  assert.deepEqual(ledger.getReceivablesSummary('USD'), {
    currency: 'USD', totalToReceive: 7, expectedThisMonth: 7, overdueTotal: 7, pendingCount: 1
  });
  const deleted = ledger.deleteTransaction(transaction.id);
  assert.equal(refund.status, 'open');
  assert.equal(refund.remaining_amount, 10);
  assert.equal(account.balances.PYG, 200000);
  ledger.restoreTransaction(deleted);
  ledger.cancelReceivable(refund.id);
  assert.deepEqual(ledger.getReceivables({ status: 'open' }), []);
  assert.equal(ledger.getReceivables({ status: 'cancelled' })[0].payments.length, 1);
  assert.throws(() => ledger.receiveReceivable(refund.id, { accountId }), /cancelada/);
});

test('subscription cycles cross year and month boundaries, pause correctly, and reverse the latest charge', t => {
  const { ledger, account, accountId } = ledgerForTest(t);
  assert.equal(cycleKeyForDate('2027-01-01', 'weekly'), '2026-W53');
  assert.equal(cycleKeyForDate('2027-01-04', 'weekly'), '2027-W01');
  assert.equal(advanceDueDate('2026-12-31', 'weekly'), '2027-01-07');
  assert.equal(advanceDueDate('2026-01-31'), '2026-02-28');
  assert.equal(advanceDueDate('2026-12-31', 'yearly'), '2027-12-31');
  assert.equal(advanceDueDate('2028-02-29', 'yearly'), '2029-02-28');
  const weekly = ledger.addSubscription({ name: 'Semanal', frequency: 'weekly', amount: 30, account_id: accountId, next_due_date: '2026-12-11' });
  const annual = ledger.addSubscription({ name: 'Anual', frequency: 'yearly', amount: 1200, account_id: accountId, next_due_date: '2027-01-01' });
  assert.equal(ledger.getSubscriptionsSummary().total_monthly_base, 230);
  ledger.toggleSubscriptionStatus(annual.id);
  assert.equal(ledger.getSubscriptionsSummary().total_monthly_base, 130);
  assert.throws(() => ledger.confirmSubscriptionCharge(annual.id), /Reative/);
  assert.throws(() => ledger.updateSubscription(weekly.id, { name: 'Inválido', currency: 'USD', amount: -1 }), /Valor/);
  assert.equal(weekly.name, 'Semanal');
  assert.equal(weekly.currency, 'PYG');
  ledger.updateSubscription(weekly.id, { name: ' Plano semanal ', notes: ' Alterado ', amount: 36 });
  const due = weekly.next_due_date;
  const { transaction } = ledger.confirmSubscriptionCharge(weekly.id, { expectedDueDate: due, date: due });
  assert.equal(weekly.next_due_date, '2026-12-18');
  assert.equal(account.balances.PYG, 199964);
  assert.throws(() => ledger.confirmSubscriptionCharge(weekly.id, { expectedDueDate: due }), /vencimento/);
  const deleted = ledger.deleteTransaction(transaction.id);
  assert.equal(weekly.next_due_date, due);
  assert.equal(account.balances.PYG, 200000);
  ledger.restoreTransaction(deleted);
  assert.equal(account.balances.PYG, 199964);
  assert.equal(ledger.getSubscriptions()[0].occurrences.length, 1);
  assert.equal(ledger.deleteSubscription(weekly.id), true);
  assert.equal(ledger.deleteSubscription(weekly.id), false);
  assert.equal(ledger.transactions.length, 1);
});

test('a backup with the old weekly key does not block the following billing cycle', t => {
  const { ledger, accountId } = ledgerForTest(t);
  const subscription = ledger.addSubscription({ name: 'Semanal', amount: 10, frequency: 'weekly', account_id: accountId, next_due_date: '2027-01-04' });
  const { transaction, occurrence } = ledger.confirmSubscriptionCharge(subscription.id);
  transaction.subscription_cycle = occurrence.cycle = '2027-W02';
  assert.equal(ledger.importJSON(ledger.exportJSON()), true);
  const next = ledger.confirmSubscriptionCharge(subscription.id, { expectedDueDate: '2027-01-11' });
  assert.equal(next.occurrence.cycle, '2027-W02');
  assert.equal(next.subscription.occurrences.length, 2);
});

test('invalid subscription dates do not create a charge or change the active schedule', t => {
  const { ledger, account, accountId } = ledgerForTest(t);
  const subscription = ledger.addSubscription({ name: 'Plano', amount: 20, account_id: accountId, next_due_date: '2027-02-28' });
  assert.throws(() => ledger.updateSubscription(subscription.id, { next_due_date: '2027-02-29' }), /Data inválida/);
  assert.throws(() => ledger.confirmSubscriptionCharge(subscription.id, { date: '2027-99-01' }), /Data inválida/);
  assert.equal(subscription.next_due_date, '2027-02-28');
  assert.deepEqual(subscription.occurrences, []);
  assert.deepEqual(ledger.transactions, []);
  assert.equal(account.balances.PYG, 200000);
});
