import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {snapshotRegistry, currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {createDeeplinkFactory} from '../lib/deeplink-factory.mjs';
import {expandLink, productIdentity, registeredProduct, resolveCoupons, verifyIssuedAffiliate as verifyAffiliate} from '../lib/link-resolver.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {queueTraffic} from './traffic.js';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';

const json = (value, status = 200) => new Response(JSON.stringify(value), {status,
 headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
const unavailable = (error, status = 422) => json({status: 'HELD', error, primaryCoupon: null, backupCoupons: [], message: 'Xem mã theo sàn'}, status);
export const RESOLVER_READ = 'SELECT payload, expires_at FROM resolver_links WHERE id = ? LIMIT 1';
export const RESOLVER_WRITE = 'INSERT INTO resolver_links (id, expires_at, payload) VALUES (?, ?, ?)';

export async function resolverFetch(request, env = {}, {now = Date.now(), bundle, fetchImpl = globalThis.fetch, fixtureOnly = false, ctx} = {}) {
 const url = new URL(request.url), go = /^\/go\/resolver-([a-f0-9-]{36})$/.exec(url.pathname);
 if (!go && !['/studio-api/resolve', '/studio-api/resolve-link'].includes(url.pathname)) return null;
 if (env.STUDIO_RESOLVER_ENABLED === 'false') return unavailable('RESOLVER_DISABLED', 503);
 if (go) {
  if (request.method !== 'GET') return unavailable('METHOD_NOT_ALLOWED', 405);
  try {
   const row = await env.JAYT_DATA_DB.prepare(RESOLVER_READ).bind(go[1]).first();
   if (!row || !((/^\d+$/.test(String(row.expires_at)) ? Number(row.expires_at) : Date.parse(row.expires_at)) > now)) return unavailable('LINK_EXPIRED', 410);
   const entry = JSON.parse(row.payload);
   if (entry.goPath !== url.pathname || !entertainmentAction(entry.destination_url, {links: [entry], now, fixtureOnly}).href) return unavailable('LINK_EXPIRED', 410);
   await queueTraffic(request, env, ctx, {kind: 'click', platform: entry.platform, id: go[1], now});
   return new Response(null, {status: 302, headers: {Location: entry.aff_link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}});
  } catch { return unavailable('LINK_UNAVAILABLE', 503); }
 }
 if (!['GET', 'POST'].includes(request.method)) return unavailable('METHOD_NOT_ALLOWED', 405);
 // Total request budget includes storage, expansion and affiliate verification. A slow dependency cannot hang the API.
 const controller = new AbortController();
 let timer;
 const work = async () => {
  try {
   let value = url.searchParams.get('url');
   if (request.method === 'POST') {
    if (Number(request.headers.get('content-length')) > 8192) return unavailable('INVALID_LINK', 413);
    const reader = request.body?.getReader();
    let size = 0, chunks = [];
    if (!reader) return unavailable('INVALID_LINK');
    for (;;) {
     const part = await reader.read();
     if (part.done) break;
     size += part.value.length;
     if (size > 8192) { await reader.cancel(); return unavailable('INVALID_LINK', 413); }
     chunks.push(part.value);
    }
    const bytes = new Uint8Array(size); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    value = JSON.parse(new TextDecoder().decode(bytes)).url;
   }
   // Validate before any storage or network work.
   const targetPromise = expandLink(value, {fetchImpl, signal: controller.signal});
   const load = Promise.resolve().then(async () => bundle ?? JSON.parse((await env.JAYT_DATA_DB.prepare(SNAPSHOT_READ).first()).payload));
   const [target, stored] = await Promise.all([targetPromise, load]);
   if (controller.signal.aborted) return unavailable('RESOLVER_TIMEOUT', 504);
   if (stored.snapshot.fixtureOnly && !fixtureOnly) return unavailable('SNAPSHOT_HELD', 503);
   const resolver = stored.resolver ?? {};
   const links = snapshotRegistry([...new Map([...(stored.routes ?? []), ...(resolver.links ?? [])].map(link => [link.goPath, link])).values()]);
   const snapshot = fixtureOnly && stored.snapshot.fixtureOnly ? stored.snapshot : currentSnapshot(stored.snapshot, {now, links});
   if (validateSnapshot(snapshot, schema, {now, links, allowFixtures: fixtureOnly}).status !== 'PASS') return unavailable('SNAPSHOT_HELD', 503);
   const product = (resolver.products ?? resolver.catalog ?? []).find(row => {
    try { return productIdentity(row.product_url).url === target.url && row.platform === target.platform &&
     (fixtureOnly || row.fixtureOnly !== true && row.publication !== 'HELD_FIXTURE') &&
     Number.isSafeInteger(row.price_vnd) && row.price_vnd > 0 &&
     snapshot.shelves.some(shelf => !shelf.id.startsWith('vouchers-') && shelf.items.some(item =>
      item.id === target.platform + ':' + row.id && item.status === 'AVAILABLE' && item.priceVnd === row.price_vnd &&
      links.some(link => link.goPath === item.goPath && link.destination_url === target.url))) &&
     Date.parse(row.observed_at) <= now && now - Date.parse(row.observed_at) < 72 * 3600000; } catch { return false; }
   });
   const coupons = resolveCoupons(target, {snapshot, links, coupons: resolver.coupons, product, now, fixtureOnly});
   // Only reuse snapshot routes that its handler can still serve.
   const activePaths = new Set(snapshot.shelves.flatMap(shelf => shelf.items.map(item => item.goPath)));
   for (const cell of Object.values(snapshot.assistantCombos?.budgets ?? {})) if (cell.answer)
    for (const row of [cell.answer.product, cell.answer.coupon]) activePaths.add(row.goPath);
   for (const combo of snapshot.assistantCombos?.tonight ?? []) activePaths.add(combo.goPath);
   const existing = registeredProduct(target, snapshotRegistry(stored.routes ?? []).filter(link => activePaths.has(link.goPath)), {now, fixtureOnly});
   let goPath = existing?.goPath;
   if (!goPath) {
    const registered = registeredProduct(target, links, {now, fixtureOnly});
    let entry;
    if (registered) entry = {...registered};
    else {
     const factory = createDeeplinkFactory({templates: resolver.templates, issuedLinks: resolver.issuedLinks, fixtureOnly,
      intervalMs: 0, maxRetries: 0});
     const witness = (resolver.issuedLinks ?? []).find(row => {
      try { return row.verified === true && typeof row.source === 'string' && row.source.trim() &&
       (fixtureOnly || row.fixtureOnly !== true) && productIdentity(row.url).url === target.url &&
       guardRecord({platform: target.platform, product_url: target.url, aff_link: row.aff_link,
        affiliateEvidence: row.affiliateEvidence}, {now}).status === 'AVAILABLE'; } catch { return false; }
     });
     const issued = witness ? {status: 'READY', aff_link: witness.aff_link, affiliateEvidence: witness.affiliateEvidence} :
      await factory.create(target.url, target.platform);
     if (issued.status !== 'READY') {
      // A verified coupon route remains useful without authority for this exact product.
      // Name its destination explicitly rather than claiming a product deep link.
      if (['MISSING_LINK_TEMPLATE', 'CAMPAIGN_NOT_APPROVED'].includes(issued.reason) && coupons.primaryCoupon)
       return json({status: 'COUPONS_ONLY', couponStatus: coupons.backupCoupons.length ? 'READY' : 'PRIMARY_ONLY',
        platform: target.platform, itemId: target.itemId, shopId: target.shopId, priceVnd: null,
        purchaseTarget: 'PLATFORM_OFFERS', goPath: coupons.primaryCoupon.goPath, ...coupons, message: 'Xem ưu đãi cùng sàn'});
      return json({status: 'HELD', error: issued.reason, ...target, url: undefined,
       goPath: null, ...coupons, message: 'Xem mã theo sàn'}, 422);
     }
     const report = await verifyAffiliate(target, issued.aff_link, {fetchImpl, signal: controller.signal, now, fixtureOnly, affiliateEvidence: issued.affiliateEvidence});
     entry = {platform: target.platform, destination_url: target.url, aff_link: issued.aff_link, affiliateEvidence: issued.affiliateEvidence,
      status: 'verified', fixtureOnly, redirect_report: report};
    }
    if (controller.signal.aborted) return unavailable('RESOLVER_TIMEOUT', 504);
    const id = crypto.randomUUID(); goPath = '/go/resolver-' + id;
    entry.goPath = goPath;
    if (!entertainmentAction(target.url, {links: [entry], now, fixtureOnly}).href) return unavailable('AFFILIATE_NOT_VERIFIED');
    const saved = await env.JAYT_DATA_DB.prepare(RESOLVER_WRITE).bind(id, new Date(now + 3600000).toISOString(), JSON.stringify(entry)).run();
    if (saved?.success === false) return unavailable('LINK_STORE_UNAVAILABLE', 503);
    if (controller.signal.aborted) return unavailable('RESOLVER_TIMEOUT', 504);
   }
   return json({status: coupons.primaryCoupon && coupons.backupCoupons.length ? 'READY' : 'PURCHASE_ONLY',
    couponStatus: coupons.primaryCoupon ? coupons.backupCoupons.length ? 'READY' : 'PRIMARY_ONLY' : 'SOURCE_REFRESH_REQUIRED', platform: target.platform, itemId: target.itemId, shopId: target.shopId,
    goPath, purchaseTarget: 'PRODUCT', priceVnd: product?.price_vnd ?? null, ...coupons, message: 'Mua tại sàn · Xem điều kiện mã'});
  } catch (error) {
   const code = /^[A-Z_]{3,60}$/.test(error?.message ?? '') ? error.message : 'RESOLVER_UNAVAILABLE';
   return unavailable(code, controller.signal.aborted ? 504 : 422);
  }
 };
 try {
  return await Promise.race([work(), new Promise(resolve => { timer = setTimeout(() => {
   controller.abort(); resolve(unavailable('RESOLVER_TIMEOUT', 504));
  }, 1300); })]);
 } finally { clearTimeout(timer); }
}
