/**
 * Compact and hydrate studio snapshot bundles as an exact inverse pair with
 * the studio Worker's hydrateStudioBundle, without losing customer-visible
 * items, coupons, best_coupon savings, similar cards, or price chart geometry.
 */

const TIME_KEYS = ['date', 'day', 'd', 't', 'ts', 'at', 'x', 'checked_at', 'timestamp'];
const PRICE_KEYS = ['priceVnd', 'price_vnd', 'price', 'v', 'value', 'y', 'p'];
const SAVING_KEYS = new Set(['save_vnd', 'discount_vnd']);
const SIMILAR_CARD_OMIT_KEYS = new Set([
 'similar',
 'price_series',
 'sparkline',
 'coupons_applicable',
 'highlights',
 'coupon_savings'
]);

function isPlainObject(v) {
 return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function deepEqualValue(a, b) {
 if (a === b) return true;
 if (typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b)) {
  return true;
 }
 if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
 if (Array.isArray(a) || Array.isArray(b)) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
   if (!deepEqualValue(a[i], b[i])) return false;
  }
  return true;
 }
 const aKeys = Object.keys(a);
 const bKeys = Object.keys(b);
 if (aKeys.length !== bKeys.length) return false;
 for (const k of aKeys) {
  if (!(k in b) || !deepEqualValue(a[k], b[k])) return false;
 }
 return true;
}

/**
 * Default-OFF flag parser for export-studio-bundle.mjs:
 * only enables compaction when flags are explicitly set to '1'.
 */
export function resolveCompactFlags(env = process.env) {
 const compactRefs = env?.BUNDLE_COMPACT_REFS === '1';
 const compactSeries = env?.BUNDLE_COMPACT_SERIES === '1';
 return {
  compactCoupons: compactRefs,
  compactSimilar: compactRefs,
  compactSeries
 };
}

export function getCouponId(c) {
 if (typeof c === 'string') return c.trim() || null;
 if (!isPlainObject(c)) return null;
 if (typeof c.voucher_id === 'string' && c.voucher_id.trim()) return c.voucher_id.trim();
 if (c.voucher_id != null && String(c.voucher_id).trim()) return String(c.voucher_id).trim();
 if (typeof c.id === 'string' && c.id.trim()) return c.id.trim();
 if (c.id != null && String(c.id).trim()) return String(c.id).trim();
 if (typeof c.couponId === 'string' && c.couponId.trim()) return c.couponId.trim();
 if (typeof c.code === 'string' && c.code.trim()) {
  const plat = typeof c.platform === 'string' ? c.platform.trim().toLowerCase() : '';
  return plat ? `${plat}:${c.code.trim()}` : c.code.trim();
 }
 return null;
}

function stripVoucherShelfMeta(v) {
 const copy = {};
 for (const [k, val] of Object.entries(v)) {
  if (k === 'applies_to' || k === 'applies_count') continue;
  copy[k] = val;
 }
 return copy;
}

function collectVoucherCandidatesFromUnknown(node, outMap, seen) {
 if (!node || typeof node !== 'object') return;
 if (seen.has(node)) return;
 seen.add(node);
 if (Array.isArray(node)) {
  for (const el of node) collectVoucherCandidatesFromUnknown(el, outMap, seen);
  return;
 }
 const hasVoucherShape =
  typeof node.code === 'string' ||
  typeof node.voucher_id === 'string' ||
  typeof node.goPath === 'string';
 if (hasVoucherShape) {
  const cid = getCouponId(node);
  if (cid && !outMap.has(cid)) outMap.set(cid, stripVoucherShelfMeta(node));
 }
 for (const val of Object.values(node)) {
  if (val && typeof val === 'object') collectVoucherCandidatesFromUnknown(val, outMap, seen);
 }
}

function buildBaseVoucherIndex(bundle) {
 const map = new Map();
 const seen = new WeakSet();
 const addVoucher = (v) => {
  if (!isPlainObject(v)) return;
  const cid = getCouponId(v);
  if (cid && !map.has(cid)) map.set(cid, stripVoucherShelfMeta(v));
 };

 for (const c of Array.isArray(bundle?.liveCouponsMulti) ? bundle.liveCouponsMulti : []) {
  addVoucher(c);
 }
 for (const c of Array.isArray(bundle?.snapshot?.liveCouponsMulti) ? bundle.snapshot.liveCouponsMulti : []) {
  addVoucher(c);
 }
 for (const sh of Array.isArray(bundle?.snapshot?.shelves) ? bundle.snapshot.shelves : []) {
  if (!sh || typeof sh.id !== 'string' || !sh.id.startsWith('vouchers-')) continue;
  for (const v of Array.isArray(sh.items) ? sh.items : []) {
   addVoucher(v);
  }
 }
 if (bundle?.snapshot?.voucherHub) {
  collectVoucherCandidatesFromUnknown(bundle.snapshot.voucherHub, map, seen);
 }
 return map;
}

function iterateCouponTargets(bundle) {
 const targets = [];
 for (const sh of Array.isArray(bundle?.snapshot?.shelves) ? bundle.snapshot.shelves : []) {
  if (!sh || (typeof sh.id === 'string' && sh.id.startsWith('vouchers-'))) continue;
  for (const it of Array.isArray(sh.items) ? sh.items : []) {
   if (isPlainObject(it)) targets.push(it);
  }
 }
 for (const det of Array.isArray(bundle?.snapshot?.productDetails) ? bundle.snapshot.productDetails : []) {
  if (isPlainObject(det)) targets.push(det);
 }
 for (const offer of Array.isArray(bundle?.snapshot?.listingOffers) ? bundle.snapshot.listingOffers : []) {
  if (isPlainObject(offer)) targets.push(offer);
 }
 for (const row of Array.isArray(bundle?.liveDealsMulti) ? bundle.liveDealsMulti : []) {
  if (isPlainObject(row)) targets.push(row);
 }
 return targets;
}

function buildItemIndex(snapshot) {
 const byId = new Map();
 for (const sh of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
  if (!sh || (typeof sh.id === 'string' && sh.id.startsWith('vouchers-'))) continue;
  for (const it of Array.isArray(sh.items) ? sh.items : []) {
   if (isPlainObject(it) && it.id != null && !byId.has(String(it.id))) {
    byId.set(String(it.id), it);
   }
  }
 }
 for (const det of Array.isArray(snapshot?.productDetails) ? snapshot.productDetails : []) {
  if (isPlainObject(det) && det.itemId != null && !byId.has(String(det.itemId))) {
   byId.set(String(det.itemId), det);
  }
 }
 return byId;
}

function toSimilarSummary(sourceItem) {
 const out = {};
 for (const [k, v] of Object.entries(sourceItem)) {
  if (SIMILAR_CARD_OMIT_KEYS.has(k)) continue;
  out[k] = v;
 }
 if (out.id == null && sourceItem.itemId != null) out.id = sourceItem.itemId;
 return out;
}

function isSimilarCompatibleWithSummary(entry, summary) {
 for (const [k, v] of Object.entries(entry)) {
  if (!(k in summary) || !deepEqualValue(summary[k], v)) return false;
 }
 return true;
}

function pickCommonKey(arr, candidates, predicate) {
 for (const key of candidates) {
  if (arr.every(pt => key in pt && predicate(pt[key]))) return key;
 }
 return null;
}

/**
 * Remove interior points of consecutive equal-price plateaus when points carry explicit
 * timestamps/dates (preserving first & last point of each plateau so line geometry is unchanged).
 * Plain number arrays are only rounded (never dropped) to avoid distorting the horizontal time axis.
 */
export function compactPriceSeries(series) {
 if (!Array.isArray(series) || series.length === 0) return series;

 if (series.every(p => typeof p === 'number' && Number.isFinite(p))) {
  return series.map(p => Math.round(p));
 }

 if (series.every(p => Array.isArray(p) && p.length >= 2 && typeof p[1] === 'number' && Number.isFinite(p[1]))) {
  const rounded = series.map(p => [p[0], Math.round(p[1]), ...p.slice(2)]);
  if (rounded.length <= 2) return rounded;
  return rounded.filter((pt, i, arr) =>
   i === 0 || i === arr.length - 1 || pt[1] !== arr[i - 1][1] || pt[1] !== arr[i + 1][1]
  );
 }

 if (series.every(p => isPlainObject(p))) {
  const priceKey = pickCommonKey(series, PRICE_KEYS, v => typeof v === 'number' && Number.isFinite(v));
  const timeKey = pickCommonKey(series, TIME_KEYS, v => v !== null && v !== undefined && v !== '');
  if (!priceKey) return series;
  const rounded = series.map(pt => ({...pt, [priceKey]: Math.round(pt[priceKey])}));
  if (!timeKey || rounded.length <= 2) return rounded;
  return rounded.filter((pt, i, arr) =>
   i === 0 ||
   i === arr.length - 1 ||
   pt[priceKey] !== arr[i - 1][priceKey] ||
   pt[priceKey] !== arr[i + 1][priceKey]
  );
 }

 return series;
}

function impliedBestSaving(item) {
 if (Number.isSafeInteger(item?.priceVnd) && Number.isSafeInteger(item?.price_after_coupon)) {
  const diff = item.priceVnd - item.price_after_coupon;
  if (diff > 0) return diff;
 }
 return null;
}

function nonSavingKeys(obj) {
 return Object.keys(obj).filter(k => !SAVING_KEYS.has(k));
}

function sameNonSavingShape(tpl, couponObj) {
 const tplKeys = nonSavingKeys(tpl);
 const objKeys = nonSavingKeys(couponObj);
 if (tplKeys.length !== objKeys.length) return false;
 for (const k of tplKeys) {
  if (!(k in couponObj) || !deepEqualValue(tpl[k], couponObj[k])) return false;
 }
 return true;
}

function baseHasOnlyKeysPresentIn(base, couponObj) {
 for (const k of Object.keys(base)) {
  if (SAVING_KEYS.has(k)) continue;
  if (!(k in couponObj)) return false;
 }
 return true;
}

function resolveCouponTemplate(cid, couponObj, baseIndex, catalog, committedTemplates) {
 if (committedTemplates.has(cid)) {
  const committed = committedTemplates.get(cid);
  if (sameNonSavingShape(committed, couponObj)) {
   return {key: cid, template: committed};
  }
 } else {
  const base = baseIndex.get(cid) || null;
  if (!base || baseHasOnlyKeysPresentIn(base, couponObj)) {
   const delta = {};
   for (const [k, v] of Object.entries(couponObj)) {
    if (base && k in base && deepEqualValue(base[k], v)) continue;
    delta[k] = v;
   }
   if (Object.keys(delta).length > 0) {
    catalog[cid] = delta;
   }
   const tpl = base ? {...base, ...delta} : {...delta};
   committedTemplates.set(cid, tpl);
   return {key: cid, template: tpl};
  }
 }

 for (let n = 1; ; n++) {
  const variantKey = `${cid}#${n}`;
  if (committedTemplates.has(variantKey)) {
   const committed = committedTemplates.get(variantKey);
   if (sameNonSavingShape(committed, couponObj)) {
    return {key: variantKey, template: committed};
   }
   continue;
  }
  if (baseIndex.has(variantKey)) continue;
  const tpl = {...couponObj};
  catalog[variantKey] = {...couponObj};
  committedTemplates.set(variantKey, tpl);
  return {key: variantKey, template: tpl};
 }
}

function simulateHydrateCoupon(templateObj, ov, item, isBest) {
 const out = {...templateObj};
 if (typeof ov === 'number' && Number.isFinite(ov)) {
  out.save_vnd = ov;
  out.discount_vnd = ov;
 } else if (isPlainObject(ov)) {
  if (ov.s !== null && ov.s !== undefined) out.save_vnd = ov.s;
  else delete out.save_vnd;
  if (ov.d !== null && ov.d !== undefined) out.discount_vnd = ov.d;
  else delete out.discount_vnd;
 } else if (isBest) {
  const implied = impliedBestSaving(item);
  if (implied != null) {
   if ('save_vnd' in out) out.save_vnd = implied;
   if ('discount_vnd' in out) out.discount_vnd = implied;
  }
 }
 return out;
}

function computeSavingOverride(couponObj, templateObj, item, isBest) {
 if (deepEqualValue(simulateHydrateCoupon(templateObj, undefined, item, isBest), couponObj)) {
  return {ok: true, ov: undefined};
 }

 if (
  'save_vnd' in couponObj &&
  'discount_vnd' in couponObj &&
  typeof couponObj.save_vnd === 'number' &&
  Number.isFinite(couponObj.save_vnd) &&
  couponObj.save_vnd === couponObj.discount_vnd
 ) {
  const numOv = couponObj.save_vnd;
  if (deepEqualValue(simulateHydrateCoupon(templateObj, numOv, item, isBest), couponObj)) {
   return {ok: true, ov: numOv};
  }
 }

 const objOv = {
  s: couponObj.save_vnd ?? null,
  d: couponObj.discount_vnd ?? null
 };
 if (deepEqualValue(simulateHydrateCoupon(templateObj, objOv, item, isBest), couponObj)) {
  return {ok: true, ov: objOv};
 }

 return {ok: false, ov: undefined};
}

function compactItemCoupons(item, baseIndex, catalog, committedTemplates) {
 const savings = isPlainObject(item.coupon_savings) ? {...item.coupon_savings} : {};
 const usedWithoutOv = new Set();
 let bestId = typeof item.best_coupon === 'string'
  ? (item.best_coupon.trim() || null)
  : getCouponId(item.best_coupon);

 if (isPlainObject(item.best_coupon)) {
  const cid = getCouponId(item.best_coupon);
  if (cid) {
   const {key, template} = resolveCouponTemplate(cid, item.best_coupon, baseIndex, catalog, committedTemplates);
   if (key in savings) {
    if (deepEqualValue(simulateHydrateCoupon(template, savings[key], item, true), item.best_coupon)) {
     bestId = key;
     item.best_coupon = key;
    }
   } else {
    const res = computeSavingOverride(item.best_coupon, template, item, true);
    if (res.ok) {
     bestId = key;
     if (res.ov !== undefined) savings[key] = res.ov;
     else usedWithoutOv.add(key);
     item.best_coupon = key;
    }
   }
  }
 }

 if (Array.isArray(item.coupons_applicable)) {
  item.coupons_applicable = item.coupons_applicable.map(entry => {
   if (typeof entry === 'string') return entry;
   if (!isPlainObject(entry)) return entry;
   const cid = getCouponId(entry);
   if (!cid) return entry;
   const {key, template} = resolveCouponTemplate(cid, entry, baseIndex, catalog, committedTemplates);
   const isBest = bestId !== null && key === bestId;
   if (key in savings) {
    return deepEqualValue(simulateHydrateCoupon(template, savings[key], item, isBest), entry) ? key : entry;
   }
   if (usedWithoutOv.has(key)) {
    return deepEqualValue(simulateHydrateCoupon(template, undefined, item, isBest), entry) ? key : entry;
   }
   const res = computeSavingOverride(entry, template, item, isBest);
   if (!res.ok) return entry;
   if (res.ov !== undefined) savings[key] = res.ov;
   else usedWithoutOv.add(key);
   return key;
  });
 }

 if (Object.keys(savings).length > 0) {
  item.coupon_savings = savings;
 } else {
  delete item.coupon_savings;
 }
}

/**
 * Compact a studio bundle in safe order:
 * (a) coupons_applicable / best_coupon -> string IDs + deduplicated snapshot.couponCatalog delta
 * (b) productDetails[].similar -> string IDs (only when resolvable and compatible with shelf/PDP item)
 * (c) sparkline / price_series -> deduplicate interior consecutive duplicate points (timestamped only)
 * Returns the original bundle reference untouched when all options are false.
 */
export function compactStudioBundle(bundle, opts = {}) {
 if (!isPlainObject(bundle)) return bundle;
 const {
  compactCoupons = true,
  compactSimilar = true,
  compactSeries = true
 } = opts;

 if (!compactCoupons && !compactSimilar && !compactSeries) {
  return bundle;
 }

 const out = structuredClone(bundle);
 const snapshot = out.snapshot;
 if (!isPlainObject(snapshot)) return out;

 const origItemById = compactSimilar && Array.isArray(snapshot.productDetails)
  ? buildItemIndex(bundle.snapshot)
  : null;

 if (compactCoupons) {
  const baseIndex = buildBaseVoucherIndex(out);
  const catalog = isPlainObject(snapshot.couponCatalog) ? {...snapshot.couponCatalog} : {};
  const committedTemplates = new Map();
  for (const [k, delta] of Object.entries(catalog)) {
   if (!isPlainObject(delta)) continue;
   const base = baseIndex.get(k);
   committedTemplates.set(k, base ? {...base, ...delta} : {...delta});
  }
  for (const target of iterateCouponTargets(out)) {
   compactItemCoupons(target, baseIndex, catalog, committedTemplates);
  }
  if (Object.keys(catalog).length > 0) {
   snapshot.couponCatalog = catalog;
  } else {
   delete snapshot.couponCatalog;
  }
 }

 if (compactSimilar && origItemById && Array.isArray(snapshot.productDetails)) {
  for (const det of snapshot.productDetails) {
   if (!isPlainObject(det) || !Array.isArray(det.similar)) continue;
   det.similar = det.similar.map(entry => {
    if (typeof entry === 'string') return entry;
    if (!isPlainObject(entry)) return entry;
    const sid = entry.id != null ? String(entry.id) : (entry.itemId != null ? String(entry.itemId) : null);
    if (!sid || !origItemById.has(sid)) return entry;
    const summary = toSimilarSummary(origItemById.get(sid));
    return isSimilarCompatibleWithSummary(entry, summary) ? sid : entry;
   });
  }
 }

 if (compactSeries) {
  for (const target of iterateCouponTargets(out)) {
   if (Array.isArray(target.sparkline)) target.sparkline = compactPriceSeries(target.sparkline);
   if (Array.isArray(target.price_series)) target.price_series = compactPriceSeries(target.price_series);
  }
 }

 return out;
}

/**
 * Inverse of compactStudioBundle matching studio Worker's hydrateStudioBundle:
 * uncompacted bundles return the original reference untouched; compacted bundles
 * restore full best_coupon, coupons_applicable, and similar objects and strip
 * couponCatalog / coupon_savings.
 */
export function hydrateStudioBundle(value) {
 if (!isPlainObject(value) || !isPlainObject(value.snapshot)) return value;

 const snapshot = value.snapshot;
 const shelves = Array.isArray(snapshot.shelves) ? snapshot.shelves : null;
 const productDetails = Array.isArray(snapshot.productDetails) ? snapshot.productDetails : null;
 const listingOffers = Array.isArray(snapshot.listingOffers) ? snapshot.listingOffers : null;
 const liveDealsMulti = Array.isArray(value.liveDealsMulti) ? value.liveDealsMulti : null;

 const targetNeedsHydration = (it) => {
  if (!isPlainObject(it)) return false;
  if (typeof it.best_coupon === 'string') return true;
  if ('coupon_savings' in it) return true;
  if (Array.isArray(it.coupons_applicable)) {
   for (let i = 0; i < it.coupons_applicable.length; i++) {
    if (typeof it.coupons_applicable[i] === 'string') return true;
   }
  }
  return false;
 };

 let needsHydrate = isPlainObject(snapshot.couponCatalog);
 if (!needsHydrate && shelves) {
  outerShelves: for (let i = 0; i < shelves.length; i++) {
   const sh = shelves[i];
   if (!sh || (typeof sh.id === 'string' && sh.id.startsWith('vouchers-')) || !Array.isArray(sh.items)) continue;
   for (let j = 0; j < sh.items.length; j++) {
    if (targetNeedsHydration(sh.items[j])) {
     needsHydrate = true;
     break outerShelves;
    }
   }
  }
 }
 if (!needsHydrate && productDetails) {
  for (let i = 0; i < productDetails.length; i++) {
   const det = productDetails[i];
   if (targetNeedsHydration(det)) {
    needsHydrate = true;
    break;
   }
   if (isPlainObject(det) && Array.isArray(det.similar) && det.similar.some(s => typeof s === 'string')) {
    needsHydrate = true;
    break;
   }
  }
 }
 if (!needsHydrate && listingOffers) {
  for (let i = 0; i < listingOffers.length; i++) {
   if (targetNeedsHydration(listingOffers[i])) {
    needsHydrate = true;
    break;
   }
  }
 }
 if (!needsHydrate && liveDealsMulti) {
  for (let i = 0; i < liveDealsMulti.length; i++) {
   if (targetNeedsHydration(liveDealsMulti[i])) {
    needsHydrate = true;
    break;
   }
  }
 }
 if (!needsHydrate) return value;

 const voucherMap = buildBaseVoucherIndex(value);
 if (isPlainObject(snapshot.couponCatalog)) {
  for (const [cid, delta] of Object.entries(snapshot.couponCatalog)) {
   if (!isPlainObject(delta)) continue;
   const base = voucherMap.get(cid);
   voucherMap.set(cid, base ? {...base, ...delta} : {...delta});
  }
 }

 const hydrateCouponRef = (ref, item, isBest) => {
  if (typeof ref !== 'string') return ref;
  const trimmed = ref.trim();
  const base = voucherMap.get(ref) || (trimmed ? voucherMap.get(trimmed) : undefined);
  if (!base) return ref;
  const savingsMap = isPlainObject(item.coupon_savings) ? item.coupon_savings : null;
  const ov = savingsMap
   ? (ref in savingsMap ? savingsMap[ref] : (trimmed ? savingsMap[trimmed] : undefined))
   : undefined;
  return simulateHydrateCoupon(base, ov, item, isBest);
 };

 const hydrateTargetCoupons = (target) => {
  if (!targetNeedsHydration(target)) return target;
  const next = {...target};
  const bestId = typeof target.best_coupon === 'string'
   ? (target.best_coupon.trim() || null)
   : getCouponId(target.best_coupon);
  if (typeof target.best_coupon === 'string') {
   next.best_coupon = hydrateCouponRef(target.best_coupon, target, true);
  }
  if (Array.isArray(target.coupons_applicable)) {
   next.coupons_applicable = target.coupons_applicable.map(entry =>
    typeof entry === 'string'
     ? hydrateCouponRef(entry, target, bestId !== null && entry.trim() === bestId)
     : entry
   );
  }
  if ('coupon_savings' in next) delete next.coupon_savings;
  return next;
 };

 const nextShelves = shelves
  ? shelves.map(sh => {
     if (!sh || (typeof sh.id === 'string' && sh.id.startsWith('vouchers-')) || !Array.isArray(sh.items)) return sh;
     let changed = false;
     const nextItems = sh.items.map(it => {
      const h = hydrateTargetCoupons(it);
      if (h !== it) changed = true;
      return h;
     });
     return changed ? {...sh, items: nextItems} : sh;
    })
  : shelves;

 const nextListingOffers = listingOffers
  ? listingOffers.map(offer => hydrateTargetCoupons(offer))
  : listingOffers;

 const nextLiveDealsMulti = liveDealsMulti
  ? liveDealsMulti.map(row => hydrateTargetCoupons(row))
  : liveDealsMulti;

 let nextProductDetails = productDetails
  ? productDetails.map(det => hydrateTargetCoupons(det))
  : productDetails;

 const hasStringSimilar = Boolean(
  nextProductDetails &&
  nextProductDetails.some(det => isPlainObject(det) && Array.isArray(det.similar) && det.similar.some(s => typeof s === 'string'))
 );

 if (hasStringSimilar) {
  const itemById = buildItemIndex({
   shelves: nextShelves,
   productDetails: nextProductDetails
  });
  nextProductDetails = nextProductDetails.map(det => {
   if (!isPlainObject(det) || !Array.isArray(det.similar)) return det;
   if (!det.similar.some(s => typeof s === 'string')) return det;
   const nextSimilar = det.similar.map(entry => {
    if (typeof entry !== 'string') return entry;
    const found = itemById.get(entry);
    return found ? toSimilarSummary(found) : entry;
   });
   return {...det, similar: nextSimilar};
  });
 }

 const nextSnapshot = {...snapshot};
 if ('couponCatalog' in nextSnapshot) delete nextSnapshot.couponCatalog;
 if (nextShelves !== shelves) nextSnapshot.shelves = nextShelves;
 if (nextProductDetails !== productDetails) nextSnapshot.productDetails = nextProductDetails;
 if (nextListingOffers !== listingOffers) nextSnapshot.listingOffers = nextListingOffers;

 const out = {...value, snapshot: nextSnapshot};
 if (nextLiveDealsMulti !== liveDealsMulti) out.liveDealsMulti = nextLiveDealsMulti;
 return out;
}
