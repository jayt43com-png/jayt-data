import {resolveProduct} from '../lib/link-resolver.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {queueTraffic} from './traffic.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {
 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});
export const RESOLVER_READ = 'SELECT payload FROM resolver_links WHERE id = ? AND expires_at > ? LIMIT 1';
const RESOLVER_WRITE = 'INSERT INTO resolver_links (id, expires_at, payload) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at, payload = excluded.payload WHERE excluded.expires_at >= resolver_links.expires_at';

export async function resolverFetch(request, env = {}, {now = Date.now(), fetchImpl = fetch, fixtureOnly = false, linkCache = globalThis.caches?.default, ctx} = {}) {
 const url = new URL(request.url), go = /^\/go\/resolve-([a-f0-9]{40})$/.exec(url.pathname);
 if (url.pathname !== '/studio-api/resolve' && !url.pathname.startsWith('/go/resolve-')) return null;
 if (String(env.STUDIO_RESOLVER_ENABLED ?? 'true') === 'false') return json({error: 'RESOLVER_DISABLED'}, 503);
 if (url.pathname.startsWith('/go/resolve-') && !go) return json({error: 'LINK_NOT_FOUND'}, 404);
 if (!(go ? ['GET', 'HEAD'] : ['GET', 'POST']).includes(request.method)) return json({error: 'METHOD_NOT_ALLOWED'}, 405);
 if (!env.JAYT_DATA_DB) return json({error: 'SNAPSHOT_UNAVAILABLE'}, 503);
 const controller = new AbortController();
 let timer;
 const timeout = new Promise(resolve => { timer = setTimeout(() => {
  controller.abort(); resolve(json({error: 'RESOLVE_TIMEOUT', message: 'Thử lại link sau ít phút'}, 504));
 }, 1400); });
 const work = async () => {
  const db = env.JAYT_DATA_DB;
  if (go) {
   const cached = await linkCache?.match(new URL('/_resolver/' + go[1], url.origin).href);
   const stored = cached ? await cached.json() : null;
   const binding = stored && sourceTime(stored.expiresAt) > now ? stored : null;
   // A shared binding survives edge eviction and requests from another region.
   const row = binding ? null : await db.prepare(RESOLVER_READ).bind(go[1], new Date(now).toISOString()).first();
   if (!binding && !row) return json({error: 'LINK_EXPIRED'}, 410);
   const entry = binding?.entry ?? JSON.parse(row.payload);
   if (!entertainmentAction(entry.destination_url, {links: [entry], now, fixtureOnly}).href) return json({error: 'LINK_UNVERIFIED'}, 410);
   if (request.method === 'GET') await queueTraffic(request, env, ctx, {kind: 'click', platform: entry.platform, id: go[1], now});
   return new Response(null, {status: 302, headers: {Location: entry.aff_link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}});
  }
  let value = url.searchParams.get('url');
  if (request.method === 'POST') {
   if (!/application\/json/i.test(request.headers.get('content-type') ?? '')) return json({error: 'JSON_REQUIRED'}, 415);
   // Bound streamed input, including requests without Content-Length.
   const reader = request.body?.getReader(); let body = '', size = 0;
   try {
    while (reader) {
     const part = await reader.read(); if (part.done) break;
     size += part.value.byteLength;
     if (size > 4096) return json({error: 'LINK_TOO_LONG'}, 413);
     body += new TextDecoder().decode(part.value);
    }
   } finally { await reader?.cancel(); }
   try { value = JSON.parse(body).url; } catch { return json({error: 'INVALID_JSON'}, 400); }
  }
  if (typeof value !== 'string' || value.length > 2048) return json({error: 'INVALID_URL'}, 400);
  if (!linkCache) return json({error: 'RESOLVER_CACHE_UNAVAILABLE'}, 503);
  const row = await db.prepare(SNAPSHOT_READ).first();
  const published = JSON.parse(row?.payload ?? 'null');
  if (!published?.resolver || !published.snapshot || !fixtureOnly && published.snapshot.fixtureOnly ||
   !(sourceTime(published.snapshot.generatedAt) <= now && now - sourceTime(published.snapshot.generatedAt) < 72 * 3600000))
   return json({error: 'SNAPSHOT_UNAVAILABLE'}, 503);
  const result = await resolveProduct(value.trim(), {bundle: published.resolver, fetchImpl, now, fixtureOnly, signal: controller.signal});
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(result.product.url + '\n' + result.entry.aff_link));
  const id = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('').slice(0, 40);
  const goPath = '/go/resolve-' + id, entry = {...result.entry, goPath};
  const expiresAt = new Date(Math.min(now + 3600000, sourceTime(entry.redirect_report.checked_at) + 7 * 86400000)).toISOString();
  if (controller.signal.aborted) return json({error: 'RESOLVE_TIMEOUT'}, 504);
  // Persist before returning the action; edge cache is only an acceleration.
  const saved = await db.prepare(RESOLVER_WRITE).bind(id, expiresAt, JSON.stringify(entry)).run();
  if (saved?.success === false) return json({error: 'LINK_STORE_UNAVAILABLE'}, 503);
  if (controller.signal.aborted) return json({error: 'RESOLVE_TIMEOUT'}, 504);
  await linkCache.put(new URL('/_resolver/' + id, url.origin).href, new Response(JSON.stringify({entry, expiresAt}),
   {headers: {'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=' + Math.max(1, Math.floor((sourceTime(expiresAt) - now) / 1000))}}));
  return json({schema: 'jayt-link-result-v1', status: result.status, platform: result.product.platform, itemId: result.product.itemId, shopId: result.product.shopId,
   goPath, source: {goPath, checkedAt: entry.redirect_report.checked_at}, expiresAt,
   primaryCoupon: result.primaryCoupon, backupCoupons: result.backupCoupons, couponStatus: result.couponStatus, message: result.message});
 };
 try {
  return await Promise.race([work(), timeout]);
 } catch (error) {
  const code = /^[A-Z][A-Z_0-9]{2,65}$/.test(error?.message ?? '') ? error.message : 'RESOLVE_FAILED';
  return json({error: code, message: 'Kiểm tra link hoặc thử lại sau'}, code === 'INVALID_URL' || code === 'UNSAFE_URL' ? 400 : 422);
 } finally { clearTimeout(timer); controller.abort(); }
}
