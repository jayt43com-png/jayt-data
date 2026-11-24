import {isDeepStrictEqual} from 'node:util';

// Reconcile already normalized transactions without replacing newer records.
export function mergeConversions(previous, incoming, reconciledAt) {
 if (!Array.isArray(previous) || !Array.isArray(incoming) || typeof reconciledAt !== 'string'
  || !Number.isFinite(Date.parse(reconciledAt))) throw Error('CONVERSIONS_INPUT_INVALID');
 const rows = new Map();
 const accepted = new Set();
 for (const batch of [previous, incoming]) for (const row of batch) {
  if (!row || typeof row.tx_id !== 'string' || !row.tx_id.trim() || typeof row.campaign !== 'string' || !row.campaign.trim()
   || ![0, 1, 2].includes(row.status) || !Number.isFinite(row.amount) || row.amount < 0
   || !Number.isFinite(row.commission) || row.commission < 0 || typeof row.updated_at !== 'string'
   || !Number.isFinite(Date.parse(row.updated_at))) throw Error('CONVERSION_INVALID');
  const old = rows.get(row.tx_id);
  if (!old || Date.parse(row.updated_at) > Date.parse(old.updated_at)) {
   rows.set(row.tx_id, {...row});
   if (batch === incoming) accepted.add(row.tx_id);
  } else if (Date.parse(row.updated_at) === Date.parse(old.updated_at)) {
   // Reconciliation is local metadata, not a change to the source transaction.
   const {reconciled_at: oldReconciled, ...oldTransaction} = old;
   const {reconciled_at: rowReconciled, ...transaction} = row;
   if (!isDeepStrictEqual(transaction, oldTransaction)) throw Error('CONVERSION_CONFLICT');
   if (batch === incoming) accepted.add(row.tx_id);
  }
 }
 return [...rows.values()].map(row => accepted.has(row.tx_id)
  ? {...row, reconciled_at: reconciledAt} : row);
}
