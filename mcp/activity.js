import { isDeepStrictEqual } from 'node:util';

function summary(tx) {
  if (!tx) return null;
  const amount = tx.tx_type === 'INCOME' ? tx.amount_to : tx.amount_from;
  const asset = tx.tx_type === 'INCOME' ? tx.asset_to : tx.asset_from;
  return { type: tx.tx_type, note: (tx.note || '').slice(0, 200), amount, asset,
    date: tx.tx_date, ...(tx.tx_type === 'SWAP' ? { received: tx.amount_to, currency: tx.asset_to } : {}) };
}

// The server owns this field. Compare committed snapshots, never the client's actor claims.
export function appendActivity(previous, incoming, actor) {
  const history = previous?.activityLog || [];
  const before = new Map((previous?.transactions || []).map(tx => [tx.id, tx]));
  const after = new Map(incoming.transactions.map(tx => [tx.id, tx]));
  const at = new Date().toISOString();
  const events = [];
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id);
    const b = after.get(id);
    if (isDeepStrictEqual(a, b)) continue;
    events.push({ id, at, actor, action: !a ? 'create' : !b ? 'delete' : 'edit',
      before: summary(a), after: summary(b) });
  }
  return history.concat(events);
}
