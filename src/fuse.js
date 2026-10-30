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
