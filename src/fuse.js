export function holdReason(payload, previous) {
 if (payload.records.length === 0) return 'ZERO_RECORDS';
 if (payload.pagination_complete !== true || payload.complete !== true) return 'PAGINATION_INCOMPLETE';
 if (previous && payload.records.length < previous.records * 0.5) return 'BELOW_HALF_PREVIOUS_PUBLISHED';
 return null;
}

export async function saveSnapshot(db, payload, startedAt, finishedAt) {
 const reason = holdReason(payload, null);
 const records = payload.records.length;
 if (reason) {
  await db.prepare('INSERT INTO data_runs (started_at, finished_at, status, reason, records) VALUES (?, ?, ?, ?, ?)').bind(startedAt, finishedAt, 'HELD', reason, records).run();
  return {status:'HELD', reason, records};
 }
 // D1 batch is transactional. Compare against the latest publication inside the
 // INSERT, so overlapping cron invocations cannot bypass the 50% fuse.
 const results = await db.batch([
  db.prepare("INSERT INTO coupon_snapshots (created_at, status, records, payload) SELECT ?, 'PUBLISHED', ?, ? WHERE ? * 2 >= COALESCE((SELECT records FROM coupon_snapshots WHERE status = 'PUBLISHED' ORDER BY id DESC LIMIT 1), 0)").bind(finishedAt, records, JSON.stringify(payload), records),
  db.prepare("INSERT INTO data_runs (started_at, finished_at, status, reason, records) SELECT ?, ?, CASE WHEN changes() = 1 THEN 'PUBLISHED' ELSE 'HELD' END, CASE WHEN changes() = 1 THEN NULL ELSE 'BELOW_HALF_PREVIOUS_PUBLISHED' END, ?").bind(startedAt, finishedAt, records),
  db.prepare("DELETE FROM coupon_snapshots WHERE (SELECT status FROM data_runs ORDER BY id DESC LIMIT 1) = 'PUBLISHED' AND id NOT IN (SELECT id FROM coupon_snapshots ORDER BY id DESC LIMIT 14)")
 ]);
 const published = results[0].meta.changes === 1;
 return {status:published ? 'PUBLISHED' : 'HELD', reason:published ? null : 'BELOW_HALF_PREVIOUS_PUBLISHED', records};
}

export async function saveFailure(db, startedAt, finishedAt, code = 'UNEXPECTED') {
 // A fixed reason keeps provider messages, URLs and credentials out of D1.
 const reason = 'COLLECTION_OR_NORMALIZATION_FAILED:' + code;
 await db.prepare('INSERT INTO data_runs (started_at, finished_at, status, reason, records) VALUES (?, ?, ?, ?, ?)').bind(startedAt, finishedAt, 'HELD', reason, 0).run();
 return {status:'HELD', reason, records:0};
}

export async function savePriceSnapshot(db, candidate) {
 const fields = ['product_id', 'spid', 'requested_at', 'received_at', 'observed_at', 'source_url', 'source_date', 'source_age_seconds', 'expires_at', 'seller', 'price_vnd', 'listing_price_vnd', 'reason', 'baseline'];
 // Compare with the last accepted price inside the transaction. A HELD attempt
 // never becomes the baseline, even when cron invocations overlap.
 const previous = "(SELECT price_vnd FROM price_history WHERE product_id = c.product_id AND spid = c.spid AND status = 'PUBLISHED' ORDER BY id DESC LIMIT 1)";
 const results = await db.batch([
  db.prepare(`WITH candidate (${fields.join(', ')}) AS (VALUES (${fields.map(() => '?').join(', ')})), checked AS (
   SELECT c.*, CASE
    WHEN c.reason IS NOT NULL THEN c.reason
    WHEN NOT EXISTS (SELECT 1 FROM tiki_products t WHERE t.product_id = c.product_id AND t.spid = c.spid AND t.enabled = 1 AND t.baseline = c.baseline) THEN 'PRODUCT_CONFIG_CHANGED'
    WHEN c.requested_at < COALESCE((SELECT requested_at FROM prices p WHERE p.product_id = c.product_id AND p.spid = c.spid), '') THEN 'OUT_OF_ORDER'
    WHEN c.price_vnd * 2 < ${previous} OR c.price_vnd * 2 > ${previous} * 3 THEN 'PRICE_JUMP'
    ELSE NULL END AS hold_reason FROM candidate c
   ) INSERT INTO price_history (product_id, spid, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, status, reason)
   SELECT product_id, spid, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, CASE WHEN hold_reason IS NULL THEN 'PUBLISHED' ELSE 'HELD' END, hold_reason FROM checked`).bind(...fields.map(field => candidate[field] ?? null)),
  db.prepare(`INSERT INTO prices (product_id, spid, history_id, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, price_vnd, listing_price_vnd, status, reason)
   SELECT product_id, spid, id, requested_at, received_at, observed_at, source_url, source_date, source_age_seconds, expires_at, seller, CASE WHEN status = 'PUBLISHED' THEN price_vnd END, CASE WHEN status = 'PUBLISHED' THEN listing_price_vnd END, status, reason FROM price_history WHERE id = last_insert_rowid()
   ON CONFLICT (product_id, spid) DO UPDATE SET history_id = excluded.history_id, requested_at = excluded.requested_at, received_at = excluded.received_at, observed_at = excluded.observed_at, source_url = excluded.source_url, source_date = excluded.source_date, source_age_seconds = excluded.source_age_seconds, expires_at = excluded.expires_at, seller = excluded.seller, price_vnd = excluded.price_vnd, listing_price_vnd = excluded.listing_price_vnd, status = excluded.status, reason = excluded.reason
   WHERE excluded.requested_at >= prices.requested_at`),
  db.prepare('UPDATE tiki_products SET last_attempt_at = MAX(COALESCE(last_attempt_at, ?), ?) WHERE product_id = ? AND spid = ?').bind(candidate.requested_at, candidate.requested_at, candidate.product_id, candidate.spid),
  db.prepare('SELECT status, reason, product_id, spid FROM price_history WHERE id = last_insert_rowid()')
 ]);
 return results[3].results[0];
}
