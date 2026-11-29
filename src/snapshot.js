import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {currentSnapshot, validateSnapshot, snapshotGoPath, snapshotRegistry} from '../lib/site-snapshot.mjs';
import {goAffiliateLink} from '../lib/affiliate-routes.mjs';
import {hydrateResolverLinks} from '../lib/payload-compact.mjs';
import {cabinetResponse} from '../lib/live-cabinet.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {resolverCouponAction} from '../lib/link-resolver.mjs';
import {queueTraffic} from './traffic.js';
import {recordCommunity} from './community.js';

function queueCommunity(request, env, ctx, event) {
 const task = recordCommunity(request, env, event).catch(() => console.warn('COMMUNITY_WRITE_UNAVAILABLE'));
 if (ctx?.waitUntil) { ctx.waitUntil(task); return; }
 return task;
}

const json = (value, status = 200) => new Response(JSON.stringify(value), {status,
 headers: {'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff'}});

export async function snapshotFetch(request, {now = Date.now(), data, routes, resolver, db, resolverEnabled = true, env, ctx} = {}) {
 const pathname = new URL(request.url).pathname;
 const cabinet = ['/tu', '/tu/og', '/tu/og.svg'].includes(pathname);
 if (!cabinet && pathname !== '/studio-api/snapshot' && !pathname.startsWith('/go/snapshot-')) return null;
 if (request.method !== 'GET') return json({error: 'METHOD_NOT_ALLOWED'}, 405);
 if (!data) {
  try {
   const row = await db.prepare(SNAPSHOT_READ).first();
   ({snapshot: data, routes, resolver} = JSON.parse(row.payload));
  } catch { return json({error: 'SNAPSHOT_UNAVAILABLE'}, 503); }
 }
 if (!data || !Array.isArray(routes)) return json({error: 'SNAPSHOT_HELD'}, 503);
 const url = new URL(request.url);
 if (routes.some(link => !link || typeof link !== 'object')) return json({error: 'SNAPSHOT_HELD'}, 503);
 routes = snapshotRegistry(routes);
 // Resolver coupons have their own verified registry; they need not be on a shelf.
 if (url.pathname.startsWith('/go/snapshot-') && data.fixtureOnly !== true && resolver?.fixtureOnly !== true) {
  const links = snapshotRegistry(hydrateResolverLinks(resolver?.links ?? [], routes));
  const coupon = (resolver?.coupons ?? []).find(row => resolverCouponAction(row, {links, now}) === url.pathname);
  if (coupon) {
   const link = links.find(row => row.goPath === url.pathname);
   if (env) await queueCommunity(request, env, ctx, {couponId: coupon.platform + ':' + coupon.id, type: 'go', now});
   if (env) await queueTraffic(request, env, ctx, {kind: 'click', platform: link.platform, id: coupon.id, now});
   return new Response(null, {status: 302, headers: {Location: (goAffiliateLink(link, links, {now}) ?? link).aff_link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}});
  }
  if (links.some(link => link.goPath === url.pathname) && !routes.some(link => link.goPath === url.pathname))
   return json({error: 'EXPIRED_OR_UNVERIFIED'}, 410);
 }
 const entry = routes.find(link => link.goPath === url.pathname);
 if (!cabinet && url.pathname !== '/studio-api/snapshot' && !entry) return null;
 if (request.method !== 'GET') return json({error: 'METHOD_NOT_ALLOWED'}, 405);
 let current;
 try {
  data = {...data, shelves: data.shelves.map(shelf => ({...shelf, items: shelf.items.map(item => ({...item,
   goPath: snapshotGoPath(item.goPath), source: {...item.source, goPath: snapshotGoPath(item.source.goPath)}}))}))};
  let savedItemIds = [];
  // Saved IDs belong to this request only; never store them in the public feed.
  try {
   const raw = request.headers.get('X-Jayt-Saved-Ids');
   const saved = raw && raw.length <= 12000 ? JSON.parse(decodeURIComponent(raw)) : [];
   if (Array.isArray(saved)) savedItemIds = saved.filter(id => typeof id === 'string' && id.length <= 200).slice(0, 100);
  } catch {}
  current = currentSnapshot(data, {now, links: routes, savedItemIds});
  if (validateSnapshot(current, schema, {now, links: routes}).status !== 'PASS') return json({error: 'SNAPSHOT_HELD'}, 503);
 }
 catch { return json({error: 'SNAPSHOT_HELD'}, 503); }
 if (cabinet) return cabinetResponse(request, {snapshot: data, current, now});
 if (!entry) return json({...current, resolverEnabled});
 const active = current.shelves.some(shelf => shelf.items.some(item => item.goPath === entry.goPath)) ||
  Object.values(current.assistantCombos?.budgets ?? {}).some(cell => cell.answer &&
   [cell.answer.product.goPath, cell.answer.coupon.goPath].includes(entry.goPath)) ||
  (current.assistantCombos?.tonight ?? []).some(combo => combo.goPath === entry.goPath);
 const chosen = active ? goAffiliateLink(entry, routes, {now}) : null;
 if (!chosen) return json({error: 'EXPIRED_OR_UNVERIFIED'}, 410);
 const item = current.shelves.flatMap(shelf => shelf.items).find(item => item.goPath === entry.goPath);
 const id = item?.id.startsWith(item.platform + ':') ? item.id.slice(item.platform.length + 1) : item?.id ?? entry.goPath;
 if (env) await queueTraffic(request, env, ctx, {kind: 'click', platform: entry.platform, id, now});
 const couponItem = current.shelves.filter(shelf => shelf.id.startsWith('vouchers-')).flatMap(shelf => shelf.items)
  .filter(item => item.goPath === entry.goPath && item.code);
 if (env && couponItem.length === 1) await queueCommunity(request, env, ctx, {couponId: couponItem[0].id, type: 'go', now});
 return new Response(null, {status: 302, headers: {Location: chosen.aff_link, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'}});
}
