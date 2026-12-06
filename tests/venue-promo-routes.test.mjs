import test from 'node:test';
import assert from 'node:assert/strict';
import {
 VENUE_DIRECT_CLAIM_HOSTS,
 VENUE_PROMO_CLAIM_HOSTS,
 isVenueDirectRoutesEnabled,
 isValidVenueClaimUrl,
 isValidDirectVenueRouteEntry,
 attachVenuePromoGoPaths,
 syncVenueRoutesToSlim,
 assertVenueRoutesInSlim
} from '../lib/venue-promo-routes.mjs';

// Ban sao logic Worker tu studio/_worker.js sau va (isValidSnapshotRouteEntry, buildSnapshotRoutesTableRaw, resolveSnapshotGo, nhanh 302 dong ~1353 va nhanh HTML dong ~3161)
const SNAPSHOT_GO_PATH_RE = /^\/go\/snapshot-([0-9a-f]{24})$/;
const WORKER_AFF_DEST_HOSTS = new Set(['shopee.vn', 'tiki.vn', 'pizzahut.vn', 'www.highlandscoffee.com.vn']);
const SNAPSHOT_VENUE_DIRECT_HOSTS = new Set([
 'dominos.vn',
 'www.dominos.vn',
 'gogi.com.vn',
 'www.gogi.com.vn',
 'highlandscoffee.com.vn',
 'www.highlandscoffee.com.vn',
 'katinat.vn',
 'www.katinat.vn',
 'kichi.com.vn',
 'www.kichi.com.vn',
 'lotteria.vn',
 'www.lotteria.vn',
 'pizzahut.vn',
 'www.pizzahut.vn'
]);

function isValidSnapshotAffLink(raw) {
 if (typeof raw !== 'string' || !raw.startsWith('https://go.isclix.com/deep_link/')) return false;
 try {
  const u = new URL(raw);
  return u.protocol === 'https:' && u.hostname === 'go.isclix.com' && Boolean(u.searchParams.get('url'));
 } catch {
  return false;
 }
}

function isValidSnapshotDestUrl(raw) {
 if (typeof raw !== 'string' || !raw.startsWith('https://')) return false;
 try {
  const u = new URL(raw);
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && WORKER_AFF_DEST_HOSTS.has(u.hostname);
 } catch {
  return false;
 }
}

function isValidSnapshotVenueDirectUrl(raw) {
 if (typeof raw !== 'string' || !raw.startsWith('https://') || raw.length > 4096 || /[\x00-\x1f\x7f\s]/.test(raw)) return false;
 let url;
 try {
  url = new URL(raw);
 } catch {
  return false;
 }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
 const authority = raw.slice(8).split(/[/?#]/, 1)[0];
 if (!authority || /[:@\\]/.test(authority)) return false;
 return SNAPSHOT_VENUE_DIRECT_HOSTS.has(url.hostname);
}

function isValidSnapshotRouteEntry(route, hash, compact = false) {
 if (!route || typeof route !== 'object' || Array.isArray(route) || typeof hash !== 'string' || !/^[0-9a-f]{24}$/.test(hash)) return false;
 if ((!compact || Object.hasOwn(route, 'status')) && route.status !== 'verified') return false;
 if ((!compact || Object.hasOwn(route, 'fixtureOnly')) && route.fixtureOnly !== false) return false;
 if ((!compact || Object.hasOwn(route, 'goPath')) && route.goPath !== '/go/snapshot-' + hash) return false;
 if (!Object.hasOwn(route, 'aff_link') || !Object.hasOwn(route, 'destination_url')) return false;
 if (route.direct === true && route.route_kind === 'venue_official_direct' && route.aff_link === null) {
  return isValidSnapshotVenueDirectUrl(route.destination_url);
 }
 return isValidSnapshotAffLink(route.aff_link) && isValidSnapshotDestUrl(route.destination_url) && new URL(route.aff_link).searchParams.get('url') === route.destination_url;
}

function isValidSnapshotData(snap) {
 return Boolean(snap && typeof snap === 'object' && typeof snap.generatedAt === 'string' && Number.isFinite(Date.parse(snap.generatedAt)));
}

function isValidSnapshotRoutesTable(table) {
 return Boolean(table && typeof table === 'object' && typeof table.generatedAt === 'string' && Number.isFinite(Date.parse(table.generatedAt)) && table.map && typeof table.map === 'object' && !Array.isArray(table.map));
}

function buildSnapshotRoutesTableRaw(parsed) {
 if (!isValidSnapshotData(parsed?.snapshot) || !Array.isArray(parsed?.routes)) return null;
 const generatedAt = parsed.snapshot.generatedAt;
 if (parsed.generatedAt !== undefined && parsed.generatedAt !== generatedAt) return null;
 if (parsed.resolver?.generatedAt !== undefined && parsed.resolver.generatedAt !== generatedAt) return null;
 const map = Object.create(null);
 for (const route of parsed.routes) {
  const m = typeof route?.goPath === 'string' ? SNAPSHOT_GO_PATH_RE.exec(route.goPath) : null;
  if (!m) continue;
  const hash = m[1];
  if (!isValidSnapshotRouteEntry(route, hash, false)) continue;
  if (Object.hasOwn(map, hash)) return null;
  map[hash] = route.direct === true && route.route_kind === 'venue_official_direct' && route.aff_link === null
   ? {
      aff_link: null,
      destination_url: route.destination_url,
      direct: true,
      route_kind: 'venue_official_direct',
      platform: typeof route.platform === 'string' ? route.platform : ''
     }
   : {
      aff_link: route.aff_link,
      destination_url: route.destination_url,
      platform: typeof route.platform === 'string' ? route.platform : ''
     };
 }
 return { generatedAt, map };
}

function resolveSnapshotGo(routesMap, hash) {
 if (typeof hash !== 'string' || !/^[0-9a-f]{24}$/.test(hash)) return null;
 if (!routesMap || typeof routesMap !== 'object' || Array.isArray(routesMap)) return null;
 const isWrapped = Object.hasOwn(routesMap, 'map');
 if (isWrapped && !isValidSnapshotRoutesTable(routesMap)) return null;
 const table = isWrapped ? routesMap.map : routesMap;
 if (!Object.hasOwn(table, hash)) return null;
 const entry = table[hash];
 if (!isValidSnapshotRouteEntry(entry, hash, true)) return null;
 if (entry.direct === true && entry.route_kind === 'venue_official_direct' && entry.aff_link === null) {
  return {
   aff_link: null,
   destination_url: entry.destination_url,
   direct: true,
   route_kind: 'venue_official_direct',
   platform: typeof entry.platform === 'string' ? entry.platform : ''
  };
 }
 return {
  aff_link: entry.aff_link,
  destination_url: entry.destination_url,
  platform: typeof entry.platform === 'string' ? entry.platform : ''
 };
}

// Ban sao nhanh 302 cua studio/_worker.js (dong ~1347-1360 sau va)
function handleSnapshotRedirect(resolved) {
 if (!resolved) {
  return new Response('Unknown JayT destination', { status: 404, headers: { 'Cache-Control': 'no-store' } });
 }
 let targetHref = '';
 let routeHeader = 'snapshot';
 if (typeof resolved.aff_link === 'string' && resolved.aff_link.startsWith('https://')) {
  try {
   targetHref = new URL(resolved.aff_link).href;
  } catch {
   targetHref = '';
  }
 } else if (resolved.direct === true && resolved.route_kind === 'venue_official_direct' && resolved.aff_link === null && isValidSnapshotVenueDirectUrl(resolved.destination_url)) {
  try {
   const directUrl = new URL(resolved.destination_url);
   if (directUrl.protocol === 'https:' && SNAPSHOT_VENUE_DIRECT_HOSTS.has(directUrl.hostname)) {
    targetHref = directUrl.href;
    routeHeader = 'snapshot-direct';
   }
  } catch {
   targetHref = '';
  }
 }
 if (!targetHref) {
  return new Response('Unknown JayT destination', { status: 404, headers: { 'Cache-Control': 'no-store' } });
 }
 return new Response(null, {
  status: 302,
  headers: {
   Location: targetHref,
   'Cache-Control': 'no-store',
   'X-JayT-Route': routeHeader,
   'X-Robots-Tag': 'noindex, nofollow'
  }
 });
}

// Ban sao nhanh HTML dong ~3159-3167 cua studio/_worker.js sau va
function resolveHtmlSnapshotLink(routesTable, rawGo) {
 let affHref = '';
 let cleanGo = '';
 const snapMatch = SNAPSHOT_GO_PATH_RE.exec(String(rawGo || '').trim());
 if (snapMatch) {
  const resolved = resolveSnapshotGo(routesTable, snapMatch[1]);
  if (resolved && typeof resolved.aff_link === 'string' && resolved.aff_link.startsWith('https://')) {
   affHref = resolved.aff_link;
   cleanGo = rawGo;
  } else if (resolved && resolved.direct === true && resolved.route_kind === 'venue_official_direct' && resolved.aff_link === null && isValidSnapshotVenueDirectUrl(resolved.destination_url)) {
   affHref = resolved.destination_url;
   cleanGo = rawGo;
  }
 }
 return { affHref, cleanGo };
}

test('(a) goPath venue (Buoc A affiliate + Buoc B direct khi bat co) vao bundle.routes va qua cong BUNDLE_GO_ROUTE_MISSING', () => {
 const preHash = '111111111111111111111111';
 const preRoute = {
  goPath: `/go/snapshot-${preHash}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link: 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Ftiki.vn%2Fsach-1',
  destination_url: 'https://tiki.vn/sach-1',
  platform: 'tiki'
 };
 const routeMap = new Map([[preHash, preRoute]]);
 const slimRoutes = [...routeMap.values()].map(r => ({
  goPath: r.goPath,
  status: r.status,
  fixtureOnly: r.fixtureOnly,
  aff_link: r.aff_link,
  destination_url: r.destination_url,
  platform: r.platform
 }));
 const referencedGoPaths = new Set([preRoute.goPath]);

 const atHash = '222222222222222222222222';
 const atAffLink = 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Fpizzahut.vn%2Fkhuyen-mai';
 const venuePromos = [
  {
   id: 'vp-pizzahut-at',
   chain_id: 'pizza-hut',
   promo_badge: 'Mua 1 tặng 1',
   promo_type: 'bogo',
   claim_mode: 'source_url',
   aff_link: atAffLink,
   destination_url: 'https://pizzahut.vn/khuyen-mai'
  },
  {
   id: 'vp-dominos-direct',
   chain_id: 'dominos',
   promo_badge: 'Giảm 50%',
   promo_type: 'pct',
   claim_mode: 'source_url',
   claim_url: 'https://dominos.vn/khuyen-mai/thu-3'
  },
  {
   id: 'vp-katinat-direct',
   chain_id: 'katinat',
   promo_badge: 'Giảm 20K',
   promo_type: 'vnd',
   claim_mode: 'source_url',
   claim_url: 'https://katinat.vn/uu-dai/thang-12'
  }
 ];
 const snapshot = { generatedAt: '2026-12-06T12:00:00.000Z', danangContextDeals: { venuePromos } };

 const knownGoPaths = new Set(slimRoutes.map(r => r.goPath));
 const stats = attachVenuePromoGoPaths(venuePromos, {
  snapshot,
  routeMap,
  knownGoPaths,
  referencedGoPaths,
  allowedHosts: VENUE_DIRECT_CLAIM_HOSTS,
  allowDirect: isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: '1' }),
  registerAffRoute: (aff, dest, platform) => {
   const r = {
    goPath: `/go/snapshot-${atHash}`,
    status: 'verified',
    fixtureOnly: false,
    aff_link: aff,
    destination_url: dest,
    platform
   };
   routeMap.set(atHash, r);
   return r;
  }
 });

 syncVenueRoutesToSlim({
  routeMap,
  slimRoutes,
  referencedGoPaths,
  addedRoutes: stats.addedRoutes,
  venuePromos,
  snapshot
 });

 const gate = assertVenueRoutesInSlim({ slimRoutes, referencedGoPaths, venuePromos, snapshot });
 assert.equal(gate.checked, 3);

 const bundle = {
  generatedAt: snapshot.generatedAt,
  snapshot,
  routes: slimRoutes.filter(r => referencedGoPaths.has(r.goPath))
 };

 assert.equal(bundle.routes.length, 4);
 for (const p of venuePromos) {
  assert.match(p.goPath, SNAPSHOT_GO_PATH_RE);
  assert.ok(bundle.routes.some(r => r.goPath === p.goPath), `thieu ${p.goPath} trong bundle.routes`);
 }

 const table = buildSnapshotRoutesTableRaw(bundle);
 assert.ok(table);
 assert.equal(Object.keys(table.map).length, 4);

 // Kiem resolveSnapshotGo + nhanh 302 + nhanh HTML cho tung route
 const atResolved = resolveSnapshotGo(table, atHash);
 assert.ok(atResolved);
 assert.equal(atResolved.aff_link, atAffLink);
 assert.equal(atResolved.direct, undefined);
 assert.equal(atResolved.route_kind, undefined);

 const domHash = venuePromos[1].goPath.slice('/go/snapshot-'.length);
 const domResolved = resolveSnapshotGo(table, domHash);
 assert.ok(domResolved);
 assert.equal(domResolved.aff_link, null);
 assert.equal(domResolved.direct, true);
 assert.equal(domResolved.route_kind, 'venue_official_direct');
 assert.equal(domResolved.destination_url, 'https://dominos.vn/khuyen-mai/thu-3');

 const domRes = handleSnapshotRedirect(domResolved);
 assert.equal(domRes.status, 302);
 assert.equal(domRes.headers.get('Location'), 'https://dominos.vn/khuyen-mai/thu-3');
 assert.equal(domRes.headers.get('X-JayT-Route'), 'snapshot-direct');

 const domHtml = resolveHtmlSnapshotLink(table, venuePromos[1].goPath);
 assert.equal(domHtml.affHref, 'https://dominos.vn/khuyen-mai/thu-3');
 assert.equal(domHtml.cleanGo, venuePromos[1].goPath);

 assert.throws(
  () => assertVenueRoutesInSlim({
   slimRoutes,
   referencedGoPaths: new Set(),
   venuePromos: [{ id: 'broken', goPath: '/go/snapshot-deadbeefdeadbeefdeadbeef' }]
  }),
  /BUNDLE_GO_ROUTE_MISSING 1/
 );
});

test('(co-tat-mac-dinh) JAYT_VENUE_DIRECT_ROUTES mac dinh TAT: export khong phat route direct nao, chi bat khi === "1"', () => {
 assert.equal(isVenueDirectRoutesEnabled({}), false);
 assert.equal(isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: undefined }), false);
 assert.equal(isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: '' }), false);
 assert.equal(isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: '0' }), false);
 assert.equal(isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: 'true' }), false);
 assert.equal(isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: 'yes' }), false);
 assert.equal(isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: '1' }), true);

 const runExportWithEnv = (env) => {
  const routeMap = new Map();
  const slimRoutes = [];
  const referencedGoPaths = new Set();
  const atHash = '333333333333333333333333';
  const promos = [
   {
    id: 'vp-at',
    chain_id: 'pizza-hut',
    claim_mode: 'source_url',
    aff_link: 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Fpizzahut.vn%2Fdeal',
    destination_url: 'https://pizzahut.vn/deal'
   },
   {
    id: 'vp-direct-dominos',
    chain_id: 'dominos',
    claim_mode: 'source_url',
    claim_url: 'https://dominos.vn/km'
   },
   {
    id: 'vp-direct-highlands',
    chain_id: 'highlands',
    claim_mode: 'source_url',
    claim_url: 'https://www.highlandscoffee.com.vn/vn/khuyen-mai.html'
   }
  ];
  const opts = {
   routeMap,
   referencedGoPaths,
   registerAffRoute: (aff, dest, platform) => {
    const r = { goPath: `/go/snapshot-${atHash}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: dest, platform };
    routeMap.set(atHash, r);
    return r;
   }
  };
  if (env !== null) opts.allowDirect = isVenueDirectRoutesEnabled(env);
  const stats = attachVenuePromoGoPaths(promos, opts);
  syncVenueRoutesToSlim({ routeMap, slimRoutes, referencedGoPaths, addedRoutes: stats.addedRoutes, venuePromos: promos });
  const bundleRoutes = slimRoutes.filter(r => referencedGoPaths.has(r.goPath));
  return { stats, promos, bundleRoutes };
 };

 // Khong truyen allowDirect (mac dinh ham) cung phai TAT
 const resDefault = runExportWithEnv(null);
 assert.equal(resDefault.stats.attachedAt, 1);
 assert.equal(resDefault.stats.attachedDirect, 0);
 assert.equal(resDefault.promos[1].goPath, undefined);
 assert.equal(resDefault.promos[2].goPath, undefined);
 assert.equal(resDefault.bundleRoutes.length, 1);
 assert.equal(resDefault.bundleRoutes.filter(r => r.direct === true).length, 0);

 // Co khong dat hoac khac '1' -> 0 route direct
 for (const env of [{}, { JAYT_VENUE_DIRECT_ROUTES: '0' }, { JAYT_VENUE_DIRECT_ROUTES: 'true' }]) {
  const resOff = runExportWithEnv(env);
  assert.equal(resOff.stats.attachedDirect, 0);
  assert.equal(resOff.bundleRoutes.filter(r => r.direct === true).length, 0);
 }

 // Chi khi JAYT_VENUE_DIRECT_ROUTES === '1' moi phat route direct
 const resOn = runExportWithEnv({ JAYT_VENUE_DIRECT_ROUTES: '1' });
 assert.equal(resOn.stats.attachedAt, 1);
 assert.equal(resOn.stats.attachedDirect, 2);
 assert.equal(resOn.bundleRoutes.filter(r => r.direct === true).length, 2);
});

test('(nhanh-302-va-html) 302 direct dung destination_url, host la ra 404, aff_link null khong direct ra 404 khong nem loi', () => {
 // 1. Route truc tiep hop le -> 302 dung destination_url + X-JayT-Route: snapshot-direct
 const directOk = {
  aff_link: null,
  destination_url: 'https://www.highlandscoffee.com.vn/vn/khuyen-mai.html?ref=t12',
  direct: true,
  route_kind: 'venue_official_direct',
  platform: 'highlands'
 };
 const resDirect = handleSnapshotRedirect(directOk);
 assert.equal(resDirect.status, 302);
 assert.equal(resDirect.headers.get('Location'), 'https://www.highlandscoffee.com.vn/vn/khuyen-mai.html?ref=t12');
 assert.equal(resDirect.headers.get('X-JayT-Route'), 'snapshot-direct');
 assert.equal(resDirect.headers.get('Cache-Control'), 'no-store');
 assert.equal(resDirect.headers.get('X-Robots-Tag'), 'noindex, nofollow');

 // 2. Route affiliate cu -> 302 dung aff_link + X-JayT-Route: snapshot (y het cu)
 const affOk = {
  aff_link: 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Fshopee.vn%2Fdeal-1',
  destination_url: 'https://shopee.vn/deal-1',
  platform: 'shopee'
 };
 const resAff = handleSnapshotRedirect(affOk);
 assert.equal(resAff.status, 302);
 assert.equal(resAff.headers.get('Location'), 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Fshopee.vn%2Fdeal-1');
 assert.equal(resAff.headers.get('X-JayT-Route'), 'snapshot');

 // 3. Route direct nhung host la / http / userinfo / port -> 404 (khong nem loi)
 const badDirectUrls = [
  'https://evil.example/khuyen-mai',
  'https://bit.ly/dominos',
  'https://dominos.vn.evil.com/km',
  'http://dominos.vn/km',
  'https://user:pass@dominos.vn/km',
  'https://dominos.vn:8443/km',
  'not-a-url'
 ];
 for (const badUrl of badDirectUrls) {
  const r = handleSnapshotRedirect({ ...directOk, destination_url: badUrl });
  assert.equal(r.status, 404, `phai ra 404 cho ${badUrl}`);
  assert.equal(r.headers.get('Location'), null);
 }

 // 4. aff_link null ma KHONG direct (hoac sai route_kind) -> 404 (khong nem loi TypeError tu new URL(null))
 const nullAffCases = [
  { aff_link: null, destination_url: 'https://dominos.vn/km', platform: 'dominos' },
  { aff_link: null, destination_url: 'https://dominos.vn/km', direct: false, route_kind: 'venue_official_direct', platform: 'dominos' },
  { aff_link: null, destination_url: 'https://dominos.vn/km', direct: true, route_kind: 'other_kind', platform: 'dominos' },
  { aff_link: null, destination_url: 'https://dominos.vn/km', direct: true, platform: 'dominos' },
  { aff_link: undefined, destination_url: 'https://dominos.vn/km', platform: 'dominos' },
  null
 ];
 for (const entry of nullAffCases) {
  const r = handleSnapshotRedirect(entry);
  assert.equal(r.status, 404);
  assert.equal(r.headers.get('Location'), null);
 }

 // 5. Nhanh HTML ~3161: nhan ca affiliate lan direct hop le, bo qua host la / aff_link null khong direct
 const affHash = '777777777777777777777777';
 const dirHash = '888888888888888888888888';
 const badHash = '999999999999999999999999';
 const table = buildSnapshotRoutesTableRaw({
  generatedAt: '2026-12-06T12:00:00.000Z',
  snapshot: { generatedAt: '2026-12-06T12:00:00.000Z' },
  routes: [
   { goPath: `/go/snapshot-${affHash}`, status: 'verified', fixtureOnly: false, ...affOk },
   { goPath: `/go/snapshot-${dirHash}`, status: 'verified', fixtureOnly: false, ...directOk },
   { goPath: `/go/snapshot-${badHash}`, status: 'verified', fixtureOnly: false, aff_link: null, destination_url: 'https://evil.example/km', direct: true, route_kind: 'venue_official_direct', platform: 'evil' }
  ]
 });
 assert.deepEqual(resolveHtmlSnapshotLink(table, `/go/snapshot-${affHash}`), {
  affHref: affOk.aff_link,
  cleanGo: `/go/snapshot-${affHash}`
 });
 assert.deepEqual(resolveHtmlSnapshotLink(table, `/go/snapshot-${dirHash}`), {
  affHref: directOk.destination_url,
  cleanGo: `/go/snapshot-${dirHash}`
 });
 assert.deepEqual(resolveHtmlSnapshotLink(table, `/go/snapshot-${badHash}`), {
  affHref: '',
  cleanGo: ''
 });
});

test('(b) Worker chap nhan route truc tiep host dung, tu choi host la/http/userinfo/port va route sai khong lam hong ca bang', () => {
 const goodHash = 'aaaaaaaaaaaaaaaaaaaaaaaa';
 const goodDirect = {
  goPath: `/go/snapshot-${goodHash}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link: null,
  destination_url: 'https://www.highlandscoffee.com.vn/vn/khuyen-mai.html',
  direct: true,
  route_kind: 'venue_official_direct',
  platform: 'highlands'
 };
 assert.equal(isValidSnapshotRouteEntry(goodDirect, goodHash, false), true);
 assert.equal(isValidDirectVenueRouteEntry(goodDirect, VENUE_PROMO_CLAIM_HOSTS), true);

 for (const host of SNAPSHOT_VENUE_DIRECT_HOSTS) {
  assert.equal(isValidSnapshotVenueDirectUrl(`https://${host}/uu-dai`), true, host);
  assert.equal(isValidVenueClaimUrl(`https://${host}/uu-dai`), true, host);
 }

 const badCases = [
  { name: 'host la', url: 'https://voucher-la.example.com/km' },
  { name: 'host rut gon', url: 'https://bit.ly/dominos' },
  { name: 'subdomain gia', url: 'https://dominos.vn.evil.com/km' },
  { name: 'subdomain khong trong list', url: 'https://promo.dominos.vn/km' },
  { name: 'http thuong', url: 'http://dominos.vn/km' },
  { name: 'userinfo user@', url: 'https://user@dominos.vn/km' },
  { name: 'userinfo user:pass@', url: 'https://user:pass@dominos.vn/km' },
  { name: 'userinfo rong @', url: 'https://@dominos.vn/km' },
  { name: 'co port 8443', url: 'https://dominos.vn:8443/km' },
  { name: 'co port 443 tuong minh', url: 'https://dominos.vn:443/km' },
  { name: 'co khoang trang', url: 'https://dominos.vn/km deal' }
 ];

 for (const c of badCases) {
  const h = 'bbbbbbbbbbbbbbbbbbbbbbbb';
  const r = { ...goodDirect, goPath: `/go/snapshot-${h}`, destination_url: c.url };
  assert.equal(isValidSnapshotRouteEntry(r, h, false), false, `phai tu choi: ${c.name}`);
 }

 assert.equal(isValidSnapshotRouteEntry({ ...goodDirect, route_kind: 'other' }, goodHash, false), false);
 assert.equal(isValidSnapshotRouteEntry({ ...goodDirect, direct: false }, goodHash, false), false);
 assert.equal(isValidSnapshotRouteEntry({ ...goodDirect, aff_link: 'https://evil.example/x' }, goodHash, false), false);

 const affHash = 'cccccccccccccccccccccccc';
 const affRoute = {
  goPath: `/go/snapshot-${affHash}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link: 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Fshopee.vn%2Fdeal-1',
  destination_url: 'https://shopee.vn/deal-1',
  platform: 'shopee'
 };
 const parsed = {
  generatedAt: '2026-12-06T12:00:00.000Z',
  snapshot: { generatedAt: '2026-12-06T12:00:00.000Z' },
  routes: [
   affRoute,
   { ...goodDirect, goPath: '/go/snapshot-dddddddddddddddddddddddd', destination_url: 'https://evil.example/km' },
   { ...goodDirect, goPath: '/go/snapshot-eeeeeeeeeeeeeeeeeeeeeeee', destination_url: 'http://dominos.vn/km' },
   { ...goodDirect, goPath: '/go/snapshot-ffffffffffffffffffffffff', destination_url: 'https://u:p@dominos.vn/km' },
   goodDirect
  ]
 };

 const table = buildSnapshotRoutesTableRaw(parsed);
 assert.ok(table, 'bang route khong duoc null khi co route sai');
 assert.equal(Object.keys(table.map).length, 2);
 assert.ok(resolveSnapshotGo(table, affHash));
 assert.ok(resolveSnapshotGo(table, goodHash));
 assert.equal(resolveSnapshotGo(table, 'dddddddddddddddddddddddd'), null);
 assert.equal(resolveSnapshotGo(table, 'eeeeeeeeeeeeeeeeeeeeeeee'), null);
 assert.equal(resolveSnapshotGo(table, 'ffffffffffffffffffffffff'), null);

 const dupParsed = {
  generatedAt: '2026-12-06T12:00:00.000Z',
  snapshot: { generatedAt: '2026-12-06T12:00:00.000Z' },
  routes: [affRoute, { ...affRoute }]
 };
 assert.equal(buildSnapshotRoutesTableRaw(dupParsed), null);
});

test('(c) route affiliate cu van qua y het va tu choi sai lech nhu cu', () => {
 const h = '444444444444444444444444';
 const affRoute = {
  goPath: `/go/snapshot-${h}`,
  status: 'verified',
  fixtureOnly: false,
  aff_link: 'https://go.isclix.com/deep_link/12345?url=https%3A%2F%2Ftiki.vn%2Fsan-pham-a',
  destination_url: 'https://tiki.vn/san-pham-a',
  platform: 'tiki'
 };
 assert.equal(isValidSnapshotRouteEntry(affRoute, h, false), true);
 assert.equal(isValidSnapshotRouteEntry({ ...affRoute, destination_url: 'https://tiki.vn/khac' }, h, false), false);
 assert.equal(isValidSnapshotRouteEntry({ ...affRoute, status: 'pending' }, h, false), false);
 assert.equal(isValidSnapshotRouteEntry({ ...affRoute, fixtureOnly: true }, h, false), false);
 assert.equal(isValidSnapshotRouteEntry({ ...affRoute, aff_link: null }, h, false), false);

 const table = buildSnapshotRoutesTableRaw({
  generatedAt: '2026-12-06T12:00:00.000Z',
  snapshot: { generatedAt: '2026-12-06T12:00:00.000Z' },
  routes: [affRoute]
 });
 assert.ok(table);
 const resolved = resolveSnapshotGo(table, h);
 assert.ok(resolved);
 assert.equal(resolved.aff_link, affRoute.aff_link);
 assert.equal(resolved.direct, undefined);
 assert.equal(resolved.route_kind, undefined);
});

test('(d) in_store_only khong co goPath, khong tao route va khong vao bundle.routes; du lieu thieu khong loi', () => {
 const routeMap = new Map();
 const slimRoutes = [];
 const referencedGoPaths = new Set();
 const promos = [
  {
   id: 'vp-in-store-1',
   chain_id: 'dominos',
   claim_mode: 'in_store_only',
   claim_url: 'https://dominos.vn/tai-quan',
   goPath: '/go/snapshot-555555555555555555555555',
   go_path: '/go/snapshot-555555555555555555555555'
  },
  {
   id: 'vp-in-store-2',
   chain_id: 'lotteria',
   claim_mode: 'IN_STORE_ONLY',
   claim_url: 'https://lotteria.vn/tai-quan'
  }
 ];

 const stats = attachVenuePromoGoPaths(promos, { routeMap, referencedGoPaths, allowDirect: true });
 syncVenueRoutesToSlim({ routeMap, slimRoutes, referencedGoPaths, addedRoutes: stats.addedRoutes, venuePromos: promos });

 assert.equal(stats.skippedInStore, 2);
 assert.equal(promos[0].goPath, undefined);
 assert.equal(promos[0].go_path, undefined);
 assert.equal(promos[1].goPath, undefined);
 assert.equal(routeMap.size, 0);
 assert.equal(slimRoutes.length, 0);
 assert.equal(referencedGoPaths.size, 0);

 assert.equal(attachVenuePromoGoPaths(null).total, 0);
 assert.equal(attachVenuePromoGoPaths(undefined).total, 0);
 assert.equal(syncVenueRoutesToSlim(null).pushed.length, 0);
 assert.equal(assertVenueRoutesInSlim(null).checked, 0);
});

test('dem muc E-voucher toi da 4 the: tach co TAT (Buoc A) va co BAT (Buoc A+B)', () => {
 const makeSample = () => [
  { id: '1', chain_name: 'Pizza Hut', promo_badge: 'Mua 1 tặng 1', promo_type: 'bogo', claim_mode: 'source_url', aff_link: 'https://go.isclix.com/deep_link/999?url=https%3A%2F%2Fpizzahut.vn%2Fkm1', destination_url: 'https://pizzahut.vn/km1', expires_at: '2028-01-01T00:00:00Z' },
  { id: '2', chain_name: "Domino's", promo_badge: 'Mua 1 tặng 1', promo_type: 'bogo', claim_mode: 'source_url', claim_url: 'https://dominos.vn/km2', expires_at: '2028-01-01T00:00:00Z' },
  { id: '3', chain_name: 'GoGi', promo_badge: 'Giảm 100K', promo_type: 'vnd', claim_mode: 'source_url', claim_url: 'https://gogi.com.vn/km3', expires_at: '2028-01-01T00:00:00Z' },
  { id: '4', chain_name: 'Highlands', promo_badge: 'Giảm 20K', promo_type: 'vnd', claim_mode: 'source_url', claim_url: 'https://highlandscoffee.com.vn/km4', expires_at: '2028-01-01T00:00:00Z' },
  { id: '5', chain_name: 'Katinat', promo_badge: 'Giảm 15%', promo_type: 'pct', claim_mode: 'source_url', claim_url: 'https://katinat.vn/km5', expires_at: '2028-01-01T00:00:00Z' },
  { id: '6', chain_name: 'Tai quan', promo_badge: 'Mua 1 tặng 1', promo_type: 'bogo', claim_mode: 'in_store_only', claim_url: 'https://lotteria.vn/km6', expires_at: '2028-01-01T00:00:00Z' }
 ];

 const filterEvoucher = (promos) => {
  const vpNow = Date.parse('2026-12-06T00:00:00Z');
  const vpRank = { bogo: 0, vnd: 1, pct: 2 };
  const list = [];
  const seenGo = new Set();
  promos
   .filter(p => {
    const exp = Date.parse((p && p.expires_at) || '');
    return p && /^\/go\/[A-Za-z0-9_-]+$/.test(String(p.goPath || '')) && p.promo_badge && (!Number.isFinite(exp) || exp > vpNow);
   })
   .sort((a, b) => (a.promo_type in vpRank ? vpRank[a.promo_type] : 3) - (b.promo_type in vpRank ? vpRank[b.promo_type] : 3))
   .forEach(p => {
    if (list.length >= 4 || seenGo.has(p.goPath)) return;
    seenGo.add(p.goPath);
    list.unshift({ id: String(p.id), go: p.goPath });
   });
  return list;
 };

 const registerMockAff = (routeMap) => (aff, dest, platform) => {
  const h = '666666666666666666666666';
  const r = { goPath: `/go/snapshot-${h}`, status: 'verified', fixtureOnly: false, aff_link: aff, destination_url: dest, platform };
  routeMap.set(h, r);
  return r;
 };

 // Co TAT (mac dinh, Buoc A): 1 the Pizza Hut AT, 0 direct
 const promosA = makeSample();
 const mapA = new Map();
 attachVenuePromoGoPaths(promosA, { routeMap: mapA, allowDirect: isVenueDirectRoutesEnabled({}), registerAffRoute: registerMockAff(mapA) });
 const listA = filterEvoucher(promosA);
 assert.equal(listA.length, 1);

 // Co BAT (JAYT_VENUE_DIRECT_ROUTES=1, Buoc A + B): du 4 the (1 AT + 3 direct), khong co in_store_only
 const promosAB = makeSample();
 const mapAB = new Map();
 attachVenuePromoGoPaths(promosAB, { routeMap: mapAB, allowDirect: isVenueDirectRoutesEnabled({ JAYT_VENUE_DIRECT_ROUTES: '1' }), registerAffRoute: registerMockAff(mapAB) });
 const listAB = filterEvoucher(promosAB);
 assert.equal(listAB.length, 4);
 assert.ok(!listAB.some(x => x.id === '6'));
});
