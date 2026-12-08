// Snapshot regression gate: compares the snapshot about to be published with the last one that WAS published (state/out/snapshot-live.json).
// FAIL = do not publish, the previous live row stays. Born 17/11 after a build published an empty voucher shelf for ~4 hours and no gate noticed.
export const MAX_PAYLOAD_BYTES = 5.5 * 1024 * 1024, HARD_PAYLOAD_BYTES = 8.5 * 1024 * 1024, MIN_DEALS = 40, MAX_DROP = 0.5, PAYLOAD_GROWTH_LIMIT = 1.05;

const count = (snapshot, match) => (snapshot?.shelves ?? []).filter(shelf => match(String(shelf?.id))).reduce((sum, shelf) => sum + (Array.isArray(shelf.items) ? shelf.items.length : 0), 0);
// 29/11: per-shelf counts too. A build kept 52 Shopee vouchers (total "not below 50%") while vouchers-lazada/tiki/tiktokshop/cellphones fell to 0 and 11 ideas failed.
const shelfCounts = snapshot => Object.fromEntries((snapshot?.shelves ?? []).filter(shelf => /^(vouchers-|danang-)/.test(String(shelf?.id))).map(shelf => [String(shelf.id), Array.isArray(shelf.items) ? shelf.items.length : 0]));
export const countsOf = snapshot => ({vouchers: count(snapshot, id => id.startsWith('vouchers-')), deals: count(snapshot, id => id === 'deals'), books: count(snapshot, id => id === 'books'), shelves: shelfCounts(snapshot)});

// previous: {counts:{vouchers,deals,books}, payload_bytes} or null (first run: only the absolute rules apply).
export const STALE_LIVE_MS = 6 * 3600000;
export function snapshotRegressionGate(snapshot, previous, {payloadBytes, maxBytes = MAX_PAYLOAD_BYTES, hardBytes = HARD_PAYLOAD_BYTES, now = Date.now()} = {}) {
 const now_counts = countsOf(snapshot), before = previous?.counts ?? null, rows = [], failures = [];
 const row = (name, value, rule, ok, note = '') => { rows.push({name, value, rule, ok, ...(note ? {note} : {})}); if (!ok) failures.push(name); };
 row('vouchers>0', now_counts.vouchers, '> 0', now_counts.vouchers > 0);
 row('deals>=40', now_counts.deals, '>= ' + MIN_DEALS, now_counts.deals >= MIN_DEALS);
 for (const key of ['vouchers', 'deals', 'books']) if (before && before[key] > 0)
  row(key + '_drop', now_counts[key] + ' (was ' + before[key] + ')', 'not below ' + MAX_DROP * 100 + '% of previous', now_counts[key] >= before[key] * (1 - MAX_DROP));
 // A voucher or Da Nang shelf that was live must not empty out (each platform's tickets are their own promise to the customer).
 for (const [id, was] of Object.entries(before?.shelves ?? {})) if (was > 0)
  row(id + '_empty', (now_counts.shelves[id] ?? 0) + ' (was ' + was + ')', '> 0 when it was live', (now_counts.shelves[id] ?? 0) > 0);
 if (Number.isFinite(payloadBytes)) {
  const grew = !(previous?.payload_bytes > 0) || payloadBytes > previous.payload_bytes * PAYLOAD_GROWTH_LIMIT;
  // 08/12 Chairman: deals first, size later. Growth that comes with more deals is allowed up to the hard limit.
  const moreDeals = before?.deals > 0 && now_counts.deals > before.deals;
  // Over the 5.5 MB design cap blocks only when the row is not shrinking (the live row is already over cap until the resolver is slimmed, and a hard freeze would stop every update);
  // above the 8.5 MB D1 limit it always blocks.
  row('payload', Math.round(payloadBytes), '<= ' + hardBytes + ' and (<= ' + Math.round(maxBytes) + ' or not growing)', payloadBytes <= hardBytes && (payloadBytes <= maxBytes || !grew || moreDeals),
   payloadBytes > maxBytes ? 'OVER_DESIGN_CAP' : '');
 }
 return {status: failures.length ? 'FAIL' : 'PASS', failures, rows, counts: now_counts};
}
export const tableOf = result => result.rows.map(r => `${r.ok ? 'OK  ' : 'FAIL'} ${r.name}: ${r.value} (${r.rule})${r.note ? ' ' + r.note : ''}`).join(' | ');
