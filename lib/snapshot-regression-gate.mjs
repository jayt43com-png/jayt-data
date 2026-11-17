// Snapshot regression gate: compares the snapshot about to be published with the last one that WAS published (state/out/snapshot-live.json).
// FAIL = do not publish, the previous live row stays. Born 17/11 after a build published an empty voucher shelf for ~4 hours and no gate noticed.
export const MAX_PAYLOAD_BYTES = 5.5 * 1024 * 1024, HARD_PAYLOAD_BYTES = 8.5 * 1024 * 1024, MIN_DEALS = 40, MAX_DROP = 0.5, PAYLOAD_GROWTH_LIMIT = 1.05;

const count = (snapshot, match) => (snapshot?.shelves ?? []).filter(shelf => match(String(shelf?.id))).reduce((sum, shelf) => sum + (Array.isArray(shelf.items) ? shelf.items.length : 0), 0);
export const countsOf = snapshot => ({vouchers: count(snapshot, id => id.startsWith('vouchers-')), deals: count(snapshot, id => id === 'deals'), books: count(snapshot, id => id === 'books')});

// previous: {counts:{vouchers,deals,books}, payload_bytes} or null (first run: only the absolute rules apply).
export const STALE_LIVE_MS = 6 * 3600000;
export function snapshotRegressionGate(snapshot, previous, {payloadBytes, maxBytes = MAX_PAYLOAD_BYTES, hardBytes = HARD_PAYLOAD_BYTES, now = Date.now()} = {}) {
 const now_counts = countsOf(snapshot), before = previous?.counts ?? null, rows = [], failures = [];
 const row = (name, value, rule, ok, note = '') => { rows.push({name, value, rule, ok, ...(note ? {note} : {})}); if (!ok) failures.push(name); };
 row('vouchers>0', now_counts.vouchers, '> 0', now_counts.vouchers > 0);
 row('deals>=40', now_counts.deals, '>= ' + MIN_DEALS, now_counts.deals >= MIN_DEALS);
 for (const key of ['vouchers', 'deals', 'books']) if (before && before[key] > 0)
  row(key + '_drop', now_counts[key] + ' (was ' + before[key] + ')', 'not below ' + MAX_DROP * 100 + '% of previous', now_counts[key] >= before[key] * (1 - MAX_DROP));
 if (Number.isFinite(payloadBytes)) {
  const grew = !(previous?.payload_bytes > 0) || payloadBytes > previous.payload_bytes * PAYLOAD_GROWTH_LIMIT;
  // Over the 5.5 MB design cap blocks only when the row is not shrinking (the live row is already over cap until the resolver is slimmed, and a hard freeze would stop every update);
  // above the 8.5 MB D1 limit it always blocks.
  row('payload', Math.round(payloadBytes), '<= ' + hardBytes + ' and (<= ' + Math.round(maxBytes) + ' or not growing)', payloadBytes <= hardBytes && (payloadBytes <= maxBytes || !grew),
   payloadBytes > maxBytes ? 'OVER_DESIGN_CAP' : '');
 }
 // A books-only drop must not freeze every other update forever: once the live row is older than 6 h the books drop is let through (flagged), everything else still blocks.
 const liveAge = now - Date.parse(previous?.generatedAt);
 if (failures.length && failures.every(name => name === 'books_drop') && liveAge > STALE_LIVE_MS) {
  const note = rows.find(r => r.name === 'books_drop'); note.ok = true; note.note = 'ALLOWED_LIVE_OLDER_THAN_6H';
  return {status: 'PASS', failures: [], rows, counts: now_counts, allowed: ['books_drop']};
 }
 return {status: failures.length ? 'FAIL' : 'PASS', failures, rows, counts: now_counts};
}
export const tableOf = result => result.rows.map(r => `${r.ok ? 'OK  ' : 'FAIL'} ${r.name}: ${r.value} (${r.rule})${r.note ? ' ' + r.note : ''}`).join(' | ');
