import {marketplaceURL, productIdentity} from './link-resolver.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

const identityParams = new Set(['product_id', 'shop_id', 'sku_id', 'spid', 'seller_id']);
// Keep only structural product parameters: unknown query keys can carry PII too.
export function cleanUnknownURL(value) {
 const {url, platform} = marketplaceURL(value);
 for (const key of [...url.searchParams.keys()]) if (!identityParams.has(key)) url.searchParams.delete(key);
 for (const [key, val] of url.searchParams) if (!/^\d+$/.test(val) || url.searchParams.getAll(key).length !== 1) throw Error('INVALID_LINK');
 url.searchParams.sort();
 return {url, platform};
}

export async function expandUnknownLink(value, {fetchImpl = globalThis.fetch, signal, timeoutMs = 2500} = {}) {
 let {url, platform} = cleanUnknownURL(value);
 const timeout = AbortSignal.timeout(Math.min(2500, timeoutMs));
 const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
 let timer;
 const work = async () => {
  const seen = new Set();
  for (let hop = 0; hop <= 3; hop++) {
   combined.throwIfAborted();
   if (seen.has(url.href)) throw Error('REDIRECT_LOOP');
   seen.add(url.href);
   // Full product links need no page request; only short links are expanded.
   try { return productIdentity(url.href); } catch (error) { if (error.message !== 'PRODUCT_LINK_REQUIRED') throw error; }
   if (hop === 3) throw Error('REDIRECT_LIMIT');
   const response = await fetchImpl(url.href, {redirect: 'manual', credentials: 'omit', signal: combined});
   await response.body?.cancel();
   if (![301, 302, 303, 307, 308].includes(response.status)) throw Error('PRODUCT_LINK_REQUIRED');
   const location = response.headers.get('location');
   if (!location) throw Error('REDIRECT_LOCATION_REQUIRED');
   const next = cleanUnknownURL(new URL(location, url).href);
   if (next.platform !== platform) throw Error('REDIRECT_PLATFORM_MISMATCH');
   url = next.url;
  }
 };
 try {
  return await Promise.race([work(), new Promise((_, reject) => {
   timer = setTimeout(() => reject(Error('RESOLVER_TIMEOUT')), Math.min(2500, timeoutMs));
  })]);
 } finally { clearTimeout(timer); }
}

// Construct a product-only URL, never persist pasted paths or arbitrary query data.
export function unknownQueueRow(target, now) {
 const id = productIdentity(cleanUnknownURL(target.url).url.href);
 let url;
 if (id.platform === 'shopee') url = `https://shopee.vn/product/${id.shopId}/${id.itemId}`;
 if (id.platform === 'tiktokshop') url = `https://www.tiktok.com/view/product/${id.itemId}` + (id.shopId ? `?shop_id=${id.shopId}` : '');
 if (id.platform === 'lazada') url = `https://www.lazada.vn/products/pdp-i${id.itemId}.html`;
 if (id.platform === 'tiki') url = `https://tiki.vn/product-p${id.itemId}.html`;
 if (id.platform === 'cellphones') url = `https://cellphones.com.vn/${id.itemId}.html`;
 return {platform: id.platform, item_id: id.itemId, shop_id: id.shopId, product_url: url,
  status: 'QUEUED_FOR_PRICE_TRACKING', source: 'USER_PRODUCT_LINK', observed_at: new Date(now).toISOString(), last_queued_at: now};
}

export const BUDGET_RESERVE = `UPDATE unknown_link_budget SET reserved_rows = reserved_rows + 256
 WHERE day = ? AND expires_at > ? AND rows_read + reserved_rows + 256 <= 3000000 RETURNING day`;
export const RATE_CLAIM = `INSERT INTO unknown_link_rate(ip_key, instants, expires_at) VALUES(?, json_array(?), ?)
 ON CONFLICT(ip_key) DO UPDATE SET instants = json_insert(
 (SELECT json_group_array(value) FROM json_each(unknown_link_rate.instants) WHERE value > ?), '$[#]', ?), expires_at = excluded.expires_at
 WHERE (SELECT count(*) FROM json_each(unknown_link_rate.instants) WHERE value > ?) < 10
 AND (SELECT count(*) FROM json_each(unknown_link_rate.instants) WHERE value > ?) < 60 RETURNING ip_key`;
export async function claimUnknownRequest(request, env, now) {
 const db = env.JAYT_DATA_DB, day = new Date(now).toISOString().slice(0, 10);
 const salt = env.UNKNOWN_LINK_IP_SALT ?? env.ACCESSTRADE_API_TOKEN;
 if (!salt || !request.headers.get('cf-connecting-ip')) throw Error('RATE_LIMIT_UNAVAILABLE');
 const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(salt), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign']);
 const digest = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(request.headers.get('cf-connecting-ip')));
 const ipKey = [...new Uint8Array(digest)].map(v => v.toString(16).padStart(2, '0')).join('');
 const budget = await db.prepare(BUDGET_RESERVE).bind(day, now).first();
 if (!budget) throw Error('D1_BUDGET_HELD');
 const admitted = await db.prepare(RATE_CLAIM).bind(ipKey, now, now + 3600000, now - 3600000, now, now - 60000, now - 3600000).first();
 if (!admitted) throw Error('RATE_LIMITED');
}

export const QUEUE_INSERT = `INSERT INTO unknown_link_queue
 (platform, item_id, shop_id, product_url, status, source, observed_at, last_queued_at)
 SELECT ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS(SELECT 1 FROM unknown_link_budget WHERE day = ? AND expires_at > ?
 AND rows_read + reserved_rows <= 3000000) AND
 (EXISTS(SELECT 1 FROM unknown_link_queue WHERE platform = ? AND item_id = ?) OR
 COALESCE((SELECT catalog_growth_daily FROM unknown_link_metrics WHERE day = ?), 0) < 500)
 ON CONFLICT(platform, item_id) DO UPDATE SET last_queued_at = excluded.last_queued_at
 WHERE unknown_link_queue.last_queued_at <= excluded.last_queued_at - 86400000 RETURNING item_id`;
export async function enqueueUnknownLinks(db, targets, now) {
 const rows = [...new Map(targets.map(t => { const r = unknownQueueRow(t, now); return [r.platform + ':' + r.item_id, r]; })).values()];
 let accepted = 0;
 for (let offset = 0; offset < rows.length; offset += 50) {
  const statements = rows.slice(offset, offset + 50).map(row => db.prepare(QUEUE_INSERT).bind(...Object.values(row),
   row.observed_at.slice(0, 10), now, row.platform, row.item_id, row.observed_at.slice(0, 10)));
  const results = await db.batch(statements);
  if (results.some(result => result.success === false)) throw Error('QUEUE_STORE_UNAVAILABLE');
  accepted += results.reduce((sum, result) => sum + (result.results?.length ?? 0), 0);
 }
 return accepted;
}

export async function recordUnknownMetrics(db, {unknown, voucherHit, now}) {
 await db.prepare(`INSERT INTO unknown_link_metrics(day, total_links, unknown_links, voucher_hits) VALUES(?, 1, ?, ?)
 ON CONFLICT(day) DO UPDATE SET total_links = total_links + 1, unknown_links = unknown_links + excluded.unknown_links,
 voucher_hits = voucher_hits + excluded.voucher_hits`).bind(new Date(now).toISOString().slice(0, 10), Number(unknown), Number(unknown && voucherHit)).run();
}

// Provider URL lookup only narrows already verified coupons; provider suggestions
// cannot bypass the existing publication, terms, expiry and affiliate gates.
export async function suggestedCouponIds(target, {env, fetchImpl, signal} = {}) {
 if (!env.ACCESSTRADE_API_TOKEN) return null;
 let timer;
 try {
  const url = new URL('https://api.accesstrade.vn/v1/offers_informations/coupon');
  url.searchParams.set('url', cleanUnknownURL(target.url).url.href);
  url.searchParams.set('is_next_day_coupon', 'false');
  const response = await Promise.race([
   fetchImpl(url.href, {headers: {Authorization: 'token ' + env.ACCESSTRADE_API_TOKEN}, redirect: 'error', signal}),
   new Promise(resolve => { timer = setTimeout(() => resolve(null), 250); })
  ]);
  if (!response) return null;
  if (!response.ok) return null;
  const data = await response.json();
  const rows = Array.isArray(data.data) ? data.data : data.data?.data;
  return Array.isArray(rows) ? rows.map(row => String(row.id)) : null;
 } catch { return null; } finally { clearTimeout(timer); }
}

export async function issueUnknownDeeplink(target, {env, fetchImpl, signal} = {}) {
 if (env.ENVIRONMENT !== 'preview' || !env.ACCESSTRADE_API_TOKEN && !env.UNKNOWN_LINK_ISSUER?.fetch) return {status: 'HELD', reason: 'PREVIEW_ISSUER_REQUIRED'};
 const campaign = permissions.channels[target.platform];
 if (!campaign?.campaignId || campaign.campaign !== 'APPROVED') return {status: 'HELD', reason: 'NO_CAMPAIGN'};
 const clean = cleanUnknownURL(target.url).url.href;
 const response = env.UNKNOWN_LINK_ISSUER?.fetch ? await env.UNKNOWN_LINK_ISSUER.fetch(new Request('https://unknown-link-issuer/create', {
  method: 'POST', signal, headers: {'Content-Type': 'application/json'}, body: JSON.stringify({url: clean,
   platform: target.platform, campaign_id: campaign.campaignId, publisher_id: permissions.publisherId})})) :
  await fetchImpl('https://api.accesstrade.vn/v1/product_link/create', {method: 'POST', redirect: 'error', signal,
   headers: {'Content-Type': 'application/json', Authorization: 'token ' + env.ACCESSTRADE_API_TOKEN},
   body: JSON.stringify({campaign_id: campaign.campaignId, urls: [clean]})});
 if (!response.ok) return {status: 'HELD', reason: 'ISSUER_UNAVAILABLE'};
 const payload = await response.json();
 const issued = payload.aff_link ? payload : (Array.isArray(payload.data) ? payload.data : payload.data?.product_links ?? []).find(row => row.url === clean);
 if (!issued?.aff_link) return {status: 'HELD', reason: 'ISSUER_RESPONSE_INVALID'};
 return {status: 'READY', aff_link: issued.aff_link, affiliateEvidence: issued.affiliateEvidence};
}
