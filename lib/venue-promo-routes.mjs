import { createHash } from 'node:crypto';

/**
 * Official first-party F&B chain hosts allowed for direct non-affiliate /go venue-promo routes.
 * Kept strictly separate from SNAPSHOT_DEST_HOSTS so general affiliate allowlists are never widened.
 */
export const VENUE_PROMO_CLAIM_HOSTS = new Set([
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

export const VENUE_DIRECT_CLAIM_HOSTS = VENUE_PROMO_CLAIM_HOSTS;

const GO_PATH_RE = /^\/go\/[A-Za-z0-9_-]+$/;
const SNAPSHOT_GO_RE = /^\/go\/snapshot-([0-9a-f]{24})$/;
const SNAPSHOT_GO_GLOBAL_RE = /\/go\/snapshot-[0-9a-f]{24}/g;

/** Default OFF: direct non-affiliate venue /go routes are only emitted when JAYT_VENUE_DIRECT_ROUTES === '1'. */
export function isVenueDirectRoutesEnabled(env = typeof process !== 'undefined' ? process.env : undefined) {
 return Boolean(env && env.JAYT_VENUE_DIRECT_ROUTES === '1');
}

/** Strict HTTPS validation for official venue-promo claim_url on an explicit host allowlist. */
export function isValidVenueClaimUrl(raw, allowedHosts = VENUE_PROMO_CLAIM_HOSTS) {
 if (typeof raw !== 'string' || !raw.startsWith('https://') || raw.length > 4096 || /[\x00-\x1f\x7f\s]/.test(raw)) {
  return false;
 }
 let url;
 try {
  url = new URL(raw);
 } catch {
  return false;
 }
 if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
 const authority = raw.slice(8).split(/[/?#]/, 1)[0];
 if (!authority || /[:@\\]/.test(authority)) return false;
 return allowedHosts instanceof Set && allowedHosts.has(url.hostname);
}

/** Build a verified direct non-affiliate route entry for an official chain claim_url. */
export function makeDirectVenueRoute(claimUrl, platform = 'venue-promo', allowedHosts = VENUE_PROMO_CLAIM_HOSTS) {
 if (!isValidVenueClaimUrl(claimUrl, allowedHosts)) return null;
 const hash = createHash('sha256').update('venue-direct:' + claimUrl).digest('hex').slice(0, 24);
 return {
  goPath: `/go/snapshot-${hash}`,
  aff_link: null,
  destination_url: claimUrl,
  direct: true,
  route_kind: 'venue_official_direct',
  platform: typeof platform === 'string' && platform.trim() ? platform.trim() : 'venue-promo',
  status: 'verified',
  fixtureOnly: false
 };
}

/** Validate a direct official venue-promo route entry. */
export function isValidDirectVenueRouteEntry(route, allowedHosts = VENUE_PROMO_CLAIM_HOSTS) {
 if (!route || typeof route !== 'object') return false;
 if (typeof route.goPath !== 'string' || !SNAPSHOT_GO_RE.test(route.goPath)) return false;
 if (route.status !== 'verified' || route.fixtureOnly !== false) return false;
 if (route.direct !== true || route.route_kind !== 'venue_official_direct' || route.aff_link !== null) return false;
 return isValidVenueClaimUrl(route.destination_url, allowedHosts);
}

/** Convert a route entry into the slim shape expected in bundle.routes. */
export function toSlimVenueRoute(route) {
 if (!route || typeof route !== 'object' || typeof route.goPath !== 'string') return null;
 const slim = {
  goPath: route.goPath,
  status: route.status,
  fixtureOnly: route.fixtureOnly,
  aff_link: route.aff_link,
  destination_url: route.destination_url,
  platform: route.platform
 };
 if (route.direct === true && route.route_kind === 'venue_official_direct') {
  slim.direct = true;
  slim.route_kind = route.route_kind;
 }
 return slim;
}

function findRouteInMap(routeMap, goPath) {
 if (!(routeMap instanceof Map) || typeof goPath !== 'string') return null;
 const m = SNAPSHOT_GO_RE.exec(goPath);
 if (m) {
  const byHash = routeMap.get(m[1]);
  if (byHash && byHash.goPath === goPath) return byHash;
 }
 const byPath = routeMap.get(goPath);
 if (byPath && byPath.goPath === goPath) return byPath;
 for (const r of routeMap.values()) {
  if (r && r.goPath === goPath) return r;
 }
 return null;
}

/** Register a direct official venue-promo route into routeMap keyed by 24-hex snapshot hash. */
export function registerDirectVenueRoute(routeMap, claimUrl, platform = 'venue-promo', allowedHosts = VENUE_PROMO_CLAIM_HOSTS) {
 const route = makeDirectVenueRoute(claimUrl, platform, allowedHosts);
 if (!route) return null;
 const hash = route.goPath.slice('/go/snapshot-'.length);
 if (routeMap instanceof Map) {
  const existing = findRouteInMap(routeMap, route.goPath);
  if (existing) return existing;
  routeMap.set(hash, route);
 }
 return route;
}

function firstValidGoPath(...candidates) {
 for (const c of candidates) {
  if (typeof c === 'string' && GO_PATH_RE.test(c)) return c;
 }
 return null;
}

function recordGoPath(referencedGoPaths, goPath) {
 if (!goPath || !SNAPSHOT_GO_RE.test(goPath)) return;
 if (referencedGoPaths instanceof Set) {
  referencedGoPaths.add(goPath);
 } else if (Array.isArray(referencedGoPaths) && !referencedGoPaths.includes(goPath)) {
  referencedGoPaths.push(goPath);
 }
}

function clearGoPath(promo) {
 if (promo && typeof promo === 'object') {
  delete promo.goPath;
  delete promo.go_path;
 }
}

/** Collect all /go/snapshot-<24hex> paths referenced by venuePromos and snapshot.danangContextDeals.venuePromos. */
export function collectVenueSnapshotGoPaths(venuePromos, snapshot) {
 const raw = JSON.stringify([
  Array.isArray(venuePromos) ? venuePromos : null,
  Array.isArray(snapshot?.danangContextDeals?.venuePromos) ? snapshot.danangContextDeals.venuePromos : null
 ]);
 return new Set((raw && raw.match(SNAPSHOT_GO_GLOBAL_RE)) || []);
}

/**
 * Attach /go JayT goPath to active venuePromos in strict priority order:
 * 1. Approved AccessTrade deeplink / already-registered approved /go/ route (Step A)
 * 2. Official chain claim_url via direct /go/snapshot-<hash> route (Step B, only when allowDirect === true)
 * 3. Drop (in_store_only or unknown/invalid host gets no goPath)
 */
export function attachVenuePromoGoPaths(venuePromos, options = {}) {
 const opts = options && typeof options === 'object' ? options : {};
 const routeMap = opts.routeMap instanceof Map ? opts.routeMap : new Map();
 const allowedHosts = opts.allowedHosts instanceof Set ? opts.allowedHosts : VENUE_PROMO_CLAIM_HOSTS;
 const registerAffRoute = typeof opts.registerAffRoute === 'function' ? opts.registerAffRoute : null;
 const referencedGoPaths = opts.referencedGoPaths ?? null;
 const knownGoPaths = opts.knownGoPaths instanceof Set ? opts.knownGoPaths : null;
 const allowDirect = opts.allowDirect === true;

 const vpById = new Map();
 if (opts.vpDoc && Array.isArray(opts.vpDoc.items)) {
  for (const it of opts.vpDoc.items) {
   if (it && typeof it === 'object' && it.id != null) {
    vpById.set(String(it.id), it);
   }
  }
 }

 const lists = [];
 if (Array.isArray(venuePromos)) lists.push(venuePromos);
 const snapList = opts.snapshot?.danangContextDeals?.venuePromos;
 if (Array.isArray(snapList) && snapList !== venuePromos) lists.push(snapList);

 const seen = new Set();
 const addedRoutes = [];
 const stats = {
  total: 0,
  attachedAt: 0,
  attachedDirect: 0,
  skippedInStore: 0,
  skippedInvalid: 0,
  routeMap,
  addedRoutes
 };

 for (const list of lists) {
  for (const promo of list) {
   if (!promo || typeof promo !== 'object' || seen.has(promo)) continue;
   seen.add(promo);
   stats.total += 1;

   const src = promo.id != null ? vpById.get(String(promo.id)) ?? null : null;
   const rawMode = promo.claim_mode ?? promo.claimMode ?? src?.claim_mode ?? src?.claimMode ?? '';
   const claimMode = String(rawMode || '').trim().toLowerCase();

   if (claimMode === 'in_store_only') {
    clearGoPath(promo);
    stats.skippedInStore += 1;
    continue;
   }

   const platform = promo.chain_id ?? promo.chain_name ?? promo.merchant ?? src?.chain_id ?? 'venue-promo';

   // Priority 1a (Step A): Keep already-attached approved /go/ route if known/registered (never leak direct route when flag is off).
   const existingGo = firstValidGoPath(promo.goPath, promo.go_path, src?.goPath, src?.go_path);
   if (existingGo) {
    const isSnap = SNAPSHOT_GO_RE.test(existingGo);
    const inMap = isSnap ? findRouteInMap(routeMap, existingGo) : null;
    if (!(inMap && inMap.direct === true && !allowDirect)) {
     const isKnown = !isSnap || !knownGoPaths || knownGoPaths.has(existingGo) || Boolean(inMap);
     if (isKnown) {
      promo.goPath = existingGo;
      promo.go_path = existingGo;
      recordGoPath(referencedGoPaths, existingGo);
      if (inMap) addedRoutes.push(inMap);
      stats.attachedAt += 1;
      continue;
     }
    }
   }

   // Priority 1b (Step A): Register existing approved AccessTrade deeplink (never fabricate affiliate links).
   const affLink = promo.aff_link ?? promo.affiliate_url ?? promo.affiliateUrl
    ?? src?.aff_link ?? src?.affiliate_url ?? src?.affiliateUrl ?? null;
   if (typeof affLink === 'string' && affLink && registerAffRoute) {
    let dest = promo.destination_url ?? promo.claim_url ?? promo.source_url ?? promo.sourceUrl
     ?? src?.destination_url ?? src?.claim_url ?? src?.source_url ?? src?.sourceUrl ?? null;
    if (!dest) {
     try { dest = new URL(affLink).searchParams.get('url'); } catch { dest = null; }
    }
    const affRes = dest ? registerAffRoute(affLink, dest, platform) : null;
    const affGo = typeof affRes === 'string'
     ? (GO_PATH_RE.test(affRes) ? affRes : null)
     : (affRes && typeof affRes.goPath === 'string' && GO_PATH_RE.test(affRes.goPath) ? affRes.goPath : null);
    if (affGo) {
     const affRouteObj = typeof affRes === 'object' && affRes ? affRes : findRouteInMap(routeMap, affGo);
     promo.goPath = affGo;
     promo.go_path = affGo;
     recordGoPath(referencedGoPaths, affGo);
     if (affRouteObj) addedRoutes.push(affRouteObj);
     stats.attachedAt += 1;
     continue;
    }
   }

   // Priority 2 (Step B): Register direct /go/ route to official chain claim_url only when explicitly enabled.
   const claimUrl = promo.claim_url ?? promo.claimUrl ?? src?.claim_url ?? src?.claimUrl ?? null;
   if (allowDirect && (!claimMode || claimMode === 'source_url') && isValidVenueClaimUrl(claimUrl, allowedHosts)) {
    const directRoute = registerDirectVenueRoute(routeMap, claimUrl, platform, allowedHosts);
    if (directRoute && GO_PATH_RE.test(directRoute.goPath)) {
     promo.goPath = directRoute.goPath;
     promo.go_path = directRoute.goPath;
     recordGoPath(referencedGoPaths, directRoute.goPath);
     addedRoutes.push(directRoute);
     stats.attachedDirect += 1;
     continue;
    }
   }

   // Priority 3: Drop items without approved AT deeplink or allowlisted official claim_url.
   clearGoPath(promo);
   stats.skippedInvalid += 1;
  }
 }

 return stats;
}

/**
 * Push slim entries for newly registered venue routes into slimRoutes (deduplicated by goPath)
 * and add all venue /go/snapshot-<hash> paths to referencedGoPaths so bundle.routes includes them.
 */
export function syncVenueRoutesToSlim(options = {}) {
 const opts = options && typeof options === 'object' ? options : {};
 const slimRoutes = Array.isArray(opts.slimRoutes) ? opts.slimRoutes : [];
 const routeMap = opts.routeMap instanceof Map ? opts.routeMap : null;
 const referencedGoPaths = opts.referencedGoPaths ?? null;
 const addedRoutes = Array.isArray(opts.addedRoutes) ? opts.addedRoutes : [];

 const have = new Set(slimRoutes.map(r => r?.goPath).filter(Boolean));
 const pushed = [];

 const pushIfMissing = (route) => {
  const slim = toSlimVenueRoute(route);
  if (!slim || !SNAPSHOT_GO_RE.test(slim.goPath)) return;
  recordGoPath(referencedGoPaths, slim.goPath);
  if (have.has(slim.goPath)) return;
  slimRoutes.push(slim);
  have.add(slim.goPath);
  pushed.push(slim);
 };

 for (const route of addedRoutes) {
  pushIfMissing(route);
 }

 const venueGoRefs = collectVenueSnapshotGoPaths(opts.venuePromos, opts.snapshot);
 for (const goPath of venueGoRefs) {
  recordGoPath(referencedGoPaths, goPath);
  if (!have.has(goPath) && routeMap) {
   const found = findRouteInMap(routeMap, goPath);
   if (found) pushIfMissing(found);
  }
 }

 return { pushed, venueGoRefs };
}

/** Re-run BUNDLE_GO_ROUTE_MISSING gate for all venue /go/snapshot-<hash> paths. */
export function assertVenueRoutesInSlim(options = {}) {
 const opts = options && typeof options === 'object' ? options : {};
 const slimRoutes = Array.isArray(opts.slimRoutes) ? opts.slimRoutes : [];
 const referencedGoPaths = opts.referencedGoPaths ?? null;
 const venueGoRefs = collectVenueSnapshotGoPaths(opts.venuePromos, opts.snapshot);
 if (!venueGoRefs.size) return { checked: 0, missing: [] };
 for (const p of venueGoRefs) recordGoPath(referencedGoPaths, p);
 const have = new Set(slimRoutes.map(r => r?.goPath).filter(Boolean));
 const missing = [...venueGoRefs].filter(p => !have.has(p));
 if (missing.length) {
  throw new Error(`BUNDLE_GO_ROUTE_MISSING ${missing.length}: ${missing.slice(0, 5).join(', ')}`);
 }
 return { checked: venueGoRefs.size, missing: [] };
}
