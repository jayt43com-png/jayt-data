import {productIdentity} from '../lib/link-resolver.mjs';
import {unknownQueueRow} from '../lib/unknown-link-ingest.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {decideBudget, readRowsToday} from './d1-budget-guard.mjs';

// This collector writes price observations only, never catalog/snapshot records.
// Missing feeds keep their queue entry; neither a price nor a unit is inferred.
export async function runUnknownPriceQueue({query, env = process.env, fetchImpl = globalThis.fetch,
 now = Date.now(), historyDir, rowsToday, observe} = {}) {
 if (!query) return {status: 'HELD', reason: 'D1_CONFIG_REQUIRED', observed: 0};
 rowsToday ??= await readRowsToday({fetchImpl, token: env.CLOUDFLARE_API_TOKEN, accountId: env.CLOUDFLARE_ACCOUNT_ID, now: new Date(now)});
 const guard = decideBudget({enabled: env.JAYT_CLOUD_FEED_ENABLED, rowsToday, estimate: 20000, hourUtc: new Date(now).getUTCHours()});
 if (!guard.run_live) return {status: 'HELD', reason: guard.reason, observed: 0};
 const day = new Date(now).toISOString().slice(0, 10), midnight = Date.parse(day);
 // Shared gac-d1 allowance: monotonically retain reservations within the day.
 await query(`INSERT INTO unknown_link_budget(day, rows_read, reserved_rows, expires_at) VALUES(?, ?, 0, ?)
 ON CONFLICT(day) DO UPDATE SET rows_read = max(rows_read, excluded.rows_read), expires_at = excluded.expires_at`, [day, rowsToday, now + 3600000]);
 const reservation = await query(`UPDATE unknown_link_budget SET reserved_rows = reserved_rows + 20000
 WHERE day = ? AND rows_read + reserved_rows + 20000 <= 3000000 RETURNING day`, [day]);
 if (!reservation.results?.length) return {status: 'HELD', reason: 'DAILY_BUDGET', observed: 0};
 const selected = await query('SELECT * FROM unknown_link_queue WHERE last_checked_at < ? ORDER BY last_checked_at, last_queued_at LIMIT 500', [midnight]);
 const records = [], started = Date.now();
 let scanned = 0;
 for (const row of selected.results ?? []) {
  if (Date.now() - started >= 60000) break;
  scanned++;
  try {
   const clean = unknownQueueRow({url: row.product_url}, now);
   let captured;
   if (observe) captured = await observe(clean);
   else if (env.ACCESSTRADE_API_TOKEN && row.platform !== 'lazada') {
    const endpoint = new URL('https://api.accesstrade.vn/v1/datafeeds');
    endpoint.searchParams.set('url', clean.product_url); endpoint.searchParams.set('limit', '50');
    const response = await fetchImpl(endpoint.href, {redirect: 'error', headers: {Authorization: 'token ' + env.ACCESSTRADE_API_TOKEN}, signal: AbortSignal.timeout(2500)});
    if (response.ok) {
     const data = await response.json();
     const found = (Array.isArray(data.data) ? data.data : []).find(candidate => {
      try { const id = productIdentity(candidate.url); return id.platform === row.platform && id.itemId === row.item_id && id.shopId === row.shop_id; } catch { return false; }
     });
     if (found) captured = {price_vnd: Number(found.price), observed_at: new Date(now).toISOString(),
      source_url: clean.product_url, source_kind: 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED'};
    }
   }
   if (captured && Number.isSafeInteger(captured.price_vnd) && captured.price_vnd > 0 && captured.price_vnd <= 30000000 &&
    typeof captured.source_kind === 'string' && captured.source_kind.trim() &&
    Date.parse(captured.observed_at) <= now && now - Date.parse(captured.observed_at) < 86400000) {
    const id = productIdentity(captured.source_url);
    if (id.platform === row.platform && id.itemId === row.item_id && id.shopId === row.shop_id)
     records.push({...captured, id: row.platform + ':' + row.item_id, platform: row.platform, source_url: clean.product_url});
   }
  } catch { /* One failed SKU cannot starve the rest of the queue. */ }
  await query('UPDATE unknown_link_queue SET last_checked_at = ? WHERE platform = ? AND item_id = ?', [now, row.platform, row.item_id]);
 }
 const observed = await appendFeedPriceHistory(records, {directory: historyDir, now});
 await query('DELETE FROM unknown_link_rate WHERE expires_at <= ?', [now]);
 return {status: 'READY', scanned, observed};
}
