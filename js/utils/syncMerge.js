/* ==========================================================================
   SYNC CONFLICT MERGE (SYNCMERGE.JS)
   Merges two devices' diverging snapshots after a 409 Conflict, so entries
   typed at the same time on different devices are never lost.
   ========================================================================== */

import {forServer} from './syncPolicy.js';
import { validateBackup } from './backup.js';

const COUPLED_FIELDS = ['trash','goals', 'properties', 'payables', 'people', 'receivables', 'subscriptions', 'notificationSettings'];

function comparableFields(state) {
  return Object.fromEntries(COUPLED_FIELDS.map(field => [field, state[field] ?? (field === 'notificationSettings' ? null : [])]));
}

function groupAssignments(state) {
  return Object.fromEntries(state.accounts.filter(account => account.institution_group_id)
    .map(account => [account.id, account.institution_group_id]).sort(([a], [b]) => a.localeCompare(b)));
}

function fixedPaymentAccounts(state) {
  return new Map((state.fixedExpenses || []).map(expense => [expense.id, expense.payment_account_id || null]));
}

export function captureMergeBaseline(state) {
  return {
    // Metadata edited concurrently needs review. Balance movements are handled by transaction deltas.
    catalog: JSON.stringify([
      state.accounts.map(({balances,invoice_amount,institution_group_id,...a})=>a),
      state.categories||[],(state.customCurrencies||[]).map(({priceUsd,...c})=>c),
      (state.fixedExpenses||[]).map(({payment_account_id,...f})=>f)
    ]),
    preferences: JSON.stringify(forServer(state).settings),
    rows: new Map(state.transactions.map(({created_by_name,registered_via,record_rev,sync_status,...t})=>[t.id,JSON.stringify(t)])),
    coupled: JSON.stringify(comparableFields(state)),
    groups: JSON.stringify([state.institutionGroups || [], groupAssignments(state)]),
    fixedPaymentAccounts: fixedPaymentAccounts(state)
  };
}

function touchCard(account) {
  if (account?.type === 'CREDIT_CARD') {
    account.invoice_amount = Math.max(0, -(account.balances?.[account.default_currency] || 0));
  }
}

/**
 * Applies (sign = 1) or reverts (sign = -1) a transaction's balance effect,
 * only on accounts that existed in the remote snapshot.
 */
export function applyDelta(accountsById, remoteAccIds, tx, sign) {
  const shift = (accountId, asset, amount) => {
    if (!accountId || !remoteAccIds.has(accountId)) return;
    const acc = accountsById.get(accountId);
    if (!acc) return;
    if (!acc.balances) acc.balances = {};
    acc.balances[asset] = (acc.balances[asset] || 0) + sign * amount;
    touchCard(acc);
  };

  if (tx.tx_type === 'EXPENSE') {
    shift(tx.account_from_id, tx.asset_from, -tx.amount_from);
  } else if (tx.tx_type === 'INCOME') {
    shift(tx.account_to_id, tx.asset_to, tx.amount_to);
  } else if (tx.tx_type === 'SWAP') {
    shift(tx.account_from_id, tx.asset_from, -(tx.amount_from + (tx.fee_amount || 0)));
    shift(tx.account_to_id, tx.asset_to, tx.amount_to);
  }
}

function mergeById(target, source, key = 'id') {
  const known = new Set(target.map(row => row?.[key]));
  let added = 0;
  for (const row of source || []) {
    if (row && row[key] != null && !known.has(row[key])) {
      target.push(structuredClone(row));
      known.add(row[key]);
      added++;
    }
  }
  return added;
}

/**
 * @param {object} remoteState  Snapshot currently stored on the server.
 * @param {object} localState   Snapshot of this device (with unsynced edits).
 * @param {Set<string>} knownSyncedTxIds  Transaction ids both sides had at the last successful sync.
 */
export function mergeConflictingStates(remoteState, localState, knownSyncedTxIds = new Set(), baseline = null) {
  if (!remoteState || !localState
    || !Array.isArray(remoteState.accounts) || !Array.isArray(remoteState.transactions)
    || !Array.isArray(localState.accounts) || !Array.isArray(localState.transactions)) {
    return { ok: false, reason: 'invalid_input' };
  }

  const merged = structuredClone(remoteState);
  const remote = captureMergeBaseline(remoteState);
  const local = captureMergeBaseline(localState);
  if(baseline?.catalog && local.catalog!==remote.catalog)return {ok:false,reason:'catalog_changed'};
  for(const [id,value] of local.rows){
    if(!knownSyncedTxIds.has(id)&&remote.rows.has(id)&&remote.rows.get(id)!==value)
      return {ok:false,reason:'concurrent_edits'};
  }
  const takeLocal = {};
  for (const section of ['coupled', 'groups', 'preferences']) {
    if (local[section] === remote[section] || local[section] === baseline?.[section]) continue;
    if (remote[section] !== baseline?.[section]) return { ok: false, reason: 'concurrent_edits' };
    takeLocal[section] = true;
  }

  if (takeLocal.preferences) merged.settings=forServer(localState).settings;
  if (takeLocal.coupled) Object.assign(merged, structuredClone(comparableFields(localState)));

  const remoteAccIds = new Set(remoteState.accounts.map(a => a.id));
  const remoteTxIds = new Set(remoteState.transactions.map(t => t.id));
  const localTxIds = new Set(localState.transactions.map(t => t.id));

  const mergedAccountsCount = mergeById(merged.accounts, localState.accounts);
  if (takeLocal.groups) {
    merged.institutionGroups = structuredClone(localState.institutionGroups || []);
    const assignments = groupAssignments(localState);
    for (const account of merged.accounts) {
      account.institution_group_id = Object.hasOwn(assignments, account.id) ? assignments[account.id] : null;
    }
  }
  const accountsById = new Map(merged.accounts.map(a => [a.id, a]));

  // Preserve edits to individual transactions. Never silently replace a competing edit.
  let edited=false;
  const byId=new Map(localState.transactions.map(t=>[t.id,t]));
  for(const id of knownSyncedTxIds) {
    const before=baseline?.rows?.get(id);
    if(!before || local.rows.get(id)===before || local.rows.get(id)===remote.rows.get(id)) continue;
    if(remote.rows.get(id)!==before) return {ok:false,reason:'concurrent_edits'};
    if(!byId.has(id)) continue;
    const index=merged.transactions.findIndex(t=>t.id===id);
    if(index<0) return {ok:false,reason:'concurrent_edits'};
    applyDelta(accountsById,remoteAccIds,merged.transactions[index],-1);
    merged.transactions[index]=structuredClone(byId.get(id));
    applyDelta(accountsById,remoteAccIds,merged.transactions[index],1);
    edited=true;
  }

  // Transactions deleted on this device after the last sync must not be resurrected.
  const deletedLocally = remoteState.transactions.filter(t => knownSyncedTxIds.has(t.id) && !localTxIds.has(t.id));
  for (const tx of deletedLocally) {
    applyDelta(accountsById, remoteAccIds, tx, -1);
  }
  const deletedIds = new Set(deletedLocally.map(t => t.id));
  merged.transactions = merged.transactions.filter(t => !deletedIds.has(t.id));

  // Transactions created on this device since the last sync.
  const newLocal = localState.transactions.filter(t => t?.id && !remoteTxIds.has(t.id) && !knownSyncedTxIds.has(t.id));
  for (const tx of newLocal) {
    const fromMissing = tx.account_from_id && !accountsById.has(tx.account_from_id);
    const toMissing = tx.account_to_id && !accountsById.has(tx.account_to_id);
    if (fromMissing || toMissing) return { ok: false, reason: 'missing_account' };
    merged.transactions.unshift(structuredClone(tx));
    applyDelta(accountsById, remoteAccIds, tx, 1);
  }
  merged.transactions.sort((a, b) => Date.parse(b.tx_date) - Date.parse(a.tx_date));

  merged.categories = merged.categories || [];
  merged.fixedExpenses = merged.fixedExpenses || [];
  merged.customCurrencies = merged.customCurrencies || [];
  let fixedPaymentAccountChanged = false;
  for (const expense of merged.fixedExpenses) {
    if (!local.fixedPaymentAccounts.has(expense.id)) continue;
    const localAccount = local.fixedPaymentAccounts.get(expense.id);
    const remoteAccount = remote.fixedPaymentAccounts.get(expense.id);
    const baseAccount = baseline?.fixedPaymentAccounts?.get(expense.id);
    if (localAccount === remoteAccount || localAccount === baseAccount) continue;
    if (remoteAccount !== baseAccount) return { ok: false, reason: 'concurrent_edits' };
    expense.payment_account_id = localAccount;
    fixedPaymentAccountChanged = true;
  }
  const extras = mergeById(merged.categories, localState.categories)
    + mergeById(merged.fixedExpenses, localState.fixedExpenses)
    + mergeById(merged.customCurrencies, localState.customCurrencies, 'symbol');

  if (!validateBackup(merged)) return { ok: false, reason: 'invalid_backup' };

  const mergedTransactionsCount = newLocal.length;
  const removedTransactionsCount = deletedLocally.length;
  return {
    ok: true,
    merged,
    mergedTransactionsCount,
    removedTransactionsCount,
    mergedAccountsCount,
    changed: Boolean(edited || mergedTransactionsCount || removedTransactionsCount || mergedAccountsCount || extras
      || fixedPaymentAccountChanged || takeLocal.coupled || takeLocal.groups || takeLocal.preferences)
  };
}
