import {savedPriceCandidates, savedAlertInsert, alertDay, ALERT_TABLES} from '../lib/saved-price-alerts.mjs';
import {pushConfigured, validPushSubscription, sendWebPush} from '../lib/web-push.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';

const silent = () => ({status: 'SILENT', queued: 0, sent: 0});
const json = (data, status = 200) => new Response(JSON.stringify(data), {status,
 headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store'}});
async function tables(db) {
 // D1 exec is used only for idempotent schema, never user-provided text.
 await db.exec(ALERT_TABLES);
}

// Separate routing record from saved facts. The save body contains only these
// two fields; a random bearer token routes the device, never an account or IP.
export async function savedPushFetch(request, env, {now = Date.now()} = {}) {
 const path = new URL(request.url).pathname;
 if (!['/studio-api/saved-push/channel', '/studio-api/saved-push/item'].includes(path)) return null;
 if (!pushConfigured(env) || !env?.JAYT_DATA_DB) return json(silent());
 if (!['POST', 'DELETE'].includes(request.method)) return json({error: 'METHOD_NOT_ALLOWED'}, 405);
 if (request.headers.get('Origin') !== new URL(request.url).origin) return json({error: 'ORIGIN_INVALID'}, 403);
 const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('Authorization') ?? '')?.[1];
 if (!token) return json({error: 'TOKEN_INVALID'}, 400);
 try {
  const text = await request.text();
  if (text.length > 4096) return json({error: 'BODY_TOO_LARGE'}, 413);
  const body = JSON.parse(text), db = env.JAYT_DATA_DB;
  await tables(db);
  if (path.endsWith('/channel')) {
   if (request.method === 'DELETE') {
    await db.batch([db.prepare('DELETE FROM saved_push_items WHERE token=?').bind(token),
     db.prepare('DELETE FROM saved_push_channels WHERE token=?').bind(token)]);
   } else {
    if (!validPushSubscription(body)) return json({error: 'SUBSCRIPTION_INVALID'}, 400);
    await db.prepare('INSERT INTO saved_push_channels VALUES (?,?) ON CONFLICT(token) DO UPDATE SET subscription=excluded.subscription')
     .bind(token, JSON.stringify(body)).run();
   }
  } else {
   if (Object.keys(body).sort().join() !== 'item_id,saved_price_vnd' || typeof body.item_id !== 'string' || body.item_id.length > 200 ||
       !Number.isSafeInteger(body.saved_price_vnd) || body.saved_price_vnd <= 0) return json({error: 'ITEM_INVALID'}, 400);
   if (request.method === 'DELETE') await db.prepare('DELETE FROM saved_push_items WHERE token=? AND item_id=?').bind(token, body.item_id).run();
   else {
    const row = await db.prepare(SNAPSHOT_READ).first();
    const {snapshot} = JSON.parse(row.payload);
    if (snapshot.fixtureOnly !== false || !(Date.parse(snapshot.generatedAt) <= now && now - Date.parse(snapshot.generatedAt) < 259200000) ||
     !snapshot.shelves.some(shelf => shelf.items.some(item => item.id === body.item_id && item.status === 'AVAILABLE' &&
      item.priceVnd === body.saved_price_vnd && Date.parse(item.expiresAt) > now))) return json({error: 'ITEM_UNAVAILABLE'}, 409);
    const result = await db.prepare(`INSERT OR IGNORE INTO saved_push_items SELECT ?,?,? WHERE EXISTS
     (SELECT 1 FROM saved_push_channels WHERE token=?)`).bind(token, body.item_id, body.saved_price_vnd, token).run();
    if (!result.meta?.changes) return json({error: 'CHANNEL_OR_CAPACITY_UNAVAILABLE'}, 409);
   }
  }
  return json({status: 'OK'});
 } catch { return json(silent()); }
}

export async function runSavedPriceAlerts(env, {now = Date.now(), send = sendWebPush} = {}) {
 if (!pushConfigured(env) || !env?.JAYT_DATA_DB) return silent();
 try {
  const db = env.JAYT_DATA_DB;
  await tables(db);
  const row = await db.prepare(SNAPSHOT_READ).first();
  if (!row) return silent();
  const bundle = JSON.parse(row.payload), candidates = savedPriceCandidates(bundle, {now}), day = alertDay(now);
  // Keep yesterday's quota through retries, prune older rows to bound storage.
  await db.prepare('DELETE FROM saved_push_outbox WHERE day < ?').bind(alertDay(now - 86400000)).run();
  let queued = 0, sent = 0;
  for (const candidate of candidates) {
   const plan = savedAlertInsert(candidate, day);
   queued += (await db.prepare(plan.sql).bind(...plan.params).run()).meta?.changes ?? 0;
  }
  const pending = await db.prepare(`SELECT o.*,c.subscription FROM saved_push_outbox o
   JOIN saved_push_channels c USING(token) JOIN saved_push_items i USING(token,item_id)
   WHERE o.status='pending' ORDER BY o.day,o.token,o.item_id LIMIT 100`).all();
  for (const record of pending.results ?? []) {
   const current = candidates.find(candidate => candidate.item_id === record.item_id);
   if (!current || record.day !== day || !(Date.parse(record.expires_at) > now)) {
    await db.prepare("UPDATE saved_push_outbox SET status='expired' WHERE token=? AND item_id=? AND day=? AND status='pending'")
     .bind(record.token, record.item_id, record.day).run(); continue;
   }
   // Claim before network; an uncertain delivery is never retried the same day.
   const claim = await db.prepare("UPDATE saved_push_outbox SET status='sending' WHERE token=? AND item_id=? AND day=? AND status='pending'")
    .bind(record.token, record.item_id, record.day).run();
   if (!claim.meta?.changes) continue;
   let result;
   try {result = await send(JSON.parse(record.subscription), current.payload, env, {now});} catch {result = {status: 'SILENT'};}
   if (result.status === 'SENT') sent++;
   await db.prepare('UPDATE saved_push_outbox SET status=? WHERE token=? AND item_id=? AND day=?')
    .bind(result.status === 'SENT' ? 'sent' : 'failed', record.token, record.item_id, record.day).run();
   if (result.gone) await db.batch([db.prepare('DELETE FROM saved_push_items WHERE token=?').bind(record.token),
    db.prepare('DELETE FROM saved_push_channels WHERE token=?').bind(record.token)]);
  }
  return {status: queued || sent ? 'OK' : 'SILENT', queued, sent};
 } catch { return silent(); }
}
