import {resolveProductIdentity} from './product-identity.mjs';
import {canonicalGroupKey} from './canonical-matcher.mjs';
import {prepareOffer, platformKey} from './fair-ranking.mjs';
import {observedPrice, priceObservationsFor} from './list-price-evidence.mjs';
import {sourceTime} from './data-window.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {renderCopy} from './copy-bank.mjs';
import {copyGate, honestyGate, copyDeadline} from './copy-gate.mjs';
import {priceHistorySummary} from './price-history-summary.mjs';
import {catalogSubType} from './catalog-hygiene-and-diversity.mjs';
import {observationMatchesRow} from './observation-sources.mjs';
import {pdpExtras, couponsForStack, groupOf} from './pdp-extras.mjs';
import {similarItems} from './similar-items.mjs';

const DAY = 86400000;
const platforms = new Set(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']);
const idFor = row => platformKey(row) + ':' + row.id;
const days = points => new Set(points.map(point => Math.floor((sourceTime(point.observed_at) + 7 * 3600000) / DAY))).size;
const fresh = (row, now) => sourceTime(row.observed_at) <= now && now - sourceTime(row.observed_at) <= 3 * DAY &&
 sourceTime(row.expiresAt) > now;

// Project the existing observation contract; never interpolate, round or merge
// another listing/platform/source into a product's historical series.
function observationsFor(row, priceObservations, now) {
 const url = row.product_url ?? row.source_url ?? row.priceSource?.source_url;
 return priceObservationsFor(row, {priceObservations, now}).filter(point =>
  point.platform === platformKey(row) && observationMatchesRow(point, row, url) && sourceTime(point.observed_at) >= now - 30 * DAY);
}

function seriesFor(row, priceObservations, now) {
 const points = observationsFor(row, priceObservations, now).slice(-30);
 if (points.length < 7 || days(points) < 2) return undefined;
 return points.map(point => ({price_vnd: point.price_vnd, observed_at: point.observed_at,
  source: point.source_kind, goPath: row.goPath}));
}

// V2-275's reviewed price sentence and honesty gate bind every numeral to the
// exact visible item. The UI supplies the "JayT nghĩ" label.
function noteFor(item, shelfId, snapshot, links, now) {
 const values = {price: new Intl.NumberFormat('vi-VN').format(item.priceVnd) + 'đ'};
 const entry = {id: 'pdp:' + item.id, template: 'swipe:price', variant: 0, values,
  text: renderCopy('swipe:price', 0, values), sources: [{shelfId, itemId: item.id, ...item.source}],
  checkedAt: item.source.checkedAt,
  expiresAt: new Date(Math.min(sourceTime(item.expiresAt), copyDeadline('swipe:price', sourceTime(snapshot.generatedAt)))).toISOString()};
 return honestyGate(entry, {snapshot, links, now}) ? entry : null;
}

export function buildProductDetails(snapshot, {records = [], priceObservations = [], links = [], coupons = [], now = Date.now()} = {}) {
 const stackCoupons = couponsForStack(coupons);
 const actions = new Map();
 const offers = records.flatMap(row => {
  const prepared = prepareOffer(row, {now});
  if (!prepared.record || !platforms.has(prepared.record.platform) || !observedPrice(prepared.record)) return [];
  const item = prepared.record, url = item.product_url ?? item.source_url;
  if (!actions.has(url)) actions.set(url, entertainmentAction(url, {links, now, fixtureOnly: snapshot.fixtureOnly}).href);
  const goPath = actions.get(url);
  const link = links.find(link => link.goPath === goPath);
  if (!goPath || link?.aff_link !== item.aff_link) return [];
  // 21/11: feed rows carry no category; it comes from the title (never invented: no recognisable type, no detail).
  const category = typeof item.category === 'string' ? item.category : catalogSubType(item);
  if (typeof category !== 'string' || !copyGate(category)) return [];
  // fresh() checks the inclusive observation age separately from source expiry.
  const until = item.expires_at || item.expiresAt || item.conservative_time_window?.stop_display_at ?
   sourceTime(item.expires_at ?? item.expiresAt ?? item.conservative_time_window?.stop_display_at) :
   sourceTime(item.observed_at) + 3 * DAY;
  if (!Number.isFinite(until)) return [];
  const expiresAt = new Date(until).toISOString();
  const offer = {...item, category, goPath, expiresAt};
  return fresh(offer, now) ? [offer] : [];
 });
 const keys = new Map(), groups = resolveProductIdentity(offers).groups;
 const groupKeys = groups.map(group => group.items.map(canonicalGroupKey).sort()[0]);
 for (const [index, group] of groups.entries()) {
  const key = groupKeys.indexOf(groupKeys[index]) === groupKeys.lastIndexOf(groupKeys[index]) ? groupKeys[index] :
   JSON.stringify(['identity-group', groupKeys[index], group.items.map(idFor).sort()]);
  for (const row of group.items) keys.set(row, key);
 }
 const sorted = [...offers].sort((a, b) => observedPrice(a) - observedPrice(b) || sourceTime(b.observed_at) - sourceTime(a.observed_at) || idFor(a).localeCompare(idFor(b)));
 const view = row => ({itemId: idFor(row), platform: row.platform, canonical_group_key: keys.get(row),
  category: row.category, price_vnd: observedPrice(row), source: new URL(row.product_url).hostname,
  observed_at: row.observed_at, expiresAt: row.expiresAt, goPath: row.goPath});
 // 21/11: a detail's "similar" may only point at items shown on a shelf (cross-platform prices of the same product stay open); any other listing would pull its /go route and redirect evidence into the payload.
 const shown = new Set(snapshot.shelves.filter(shelf => ['deals', 'books', 'quick-picks'].includes(shelf.id)).flatMap(shelf => shelf.items.map(item => item.id)));
 // V2-10707: the pool of "other products at a similar price" is the displayed items themselves, joined with their prepared listing for category and group.
 const offerById = new Map(offers.map(row => [idFor(row), row]));
 const pool = [];
 for (const shelf of snapshot.shelves.filter(shelf => ['deals', 'books', 'quick-picks'].includes(shelf.id))) for (const entry of shelf.items) {
  const raw = offerById.get(entry.id);
  if (raw && entry.status === 'AVAILABLE' && entry.priceVnd && entry.source?.checkedAt && !pool.some(row => row.id === entry.id))
   pool.push({id: entry.id, platform: raw.platform, category: raw.category, canonical_group_id: groupOf(raw).canonical_group_id, priceVnd: entry.priceVnd,
    price_after_coupon: entry.price_after_coupon, observed_at: entry.source.checkedAt, evidence_tier: entry.evidence_tier, goPath: entry.goPath});
 }
 const poolById = new Map(pool.map(row => [row.id, row]));
 const output = [], seen = new Set();
 for (const shelf of snapshot.shelves.filter(shelf => ['deals', 'books', 'quick-picks'].includes(shelf.id))) for (const item of shelf.items) {
  if (seen.has(item.id) || item.status !== 'AVAILABLE' || !item.priceVnd) continue;
  const raw = offers.find(row => idFor(row) === item.id && observedPrice(row) === item.priceVnd &&
   sourceTime(row.observed_at) === sourceTime(item.source.checkedAt));
  if (!raw || typeof raw.category !== 'string' || !copyGate(raw.category)) continue;
  seen.add(item.id);
  const key = keys.get(raw), perPlatform = new Set(), similarGroups = new Set();
  const platform_prices = sorted.filter(row => keys.get(row) === key && !perPlatform.has(row.platform) && perPlatform.add(row.platform)).map(view);
  const similar = sorted.filter(row => shown.has(idFor(row)) && row.category === raw.category && keys.get(row) !== key &&
   observedPrice(row) >= item.priceVnd * .8 && observedPrice(row) <= item.priceVnd * 1.2 &&
   !similarGroups.has(keys.get(row)) && similarGroups.add(keys.get(row))).slice(0, 4).map(view);
  const price_series = seriesFor(raw, priceObservations, now), note = noteFor(item, shelf.id, snapshot, links, now);
  const price_history_summary = priceHistorySummary(observationsFor(raw, priceObservations, now), {
   current_vnd: item.priceVnd, now, allowFixtures: snapshot.fixtureOnly === true
  });
  const similarList = poolById.has(item.id) ? similarItems(poolById.get(item.id), pool, {now}) : [];
  const extras = pdpExtras({raw, item, allOffers: offers, observations: observationsFor(raw, priceObservations, now), summary: price_history_summary, coupons: stackCoupons, now});
  output.push({itemId: item.id, canonical_group_key: key, category: raw.category,
   source: item.source, observed_at: item.source.checkedAt, expiresAt: item.expiresAt,
   platform_prices, similar, ...(price_series ? {price_series} : {}),
   ...(price_history_summary ? {price_history_summary} : {}),
   ...extras.fields, ...(similarList.length ? {similar_items: similarList} : {}),
   ...(Object.keys(extras.missing).length || !similarList.length ? {pdp_missing: {...extras.missing, ...(similarList.length ? {} : {similar_items: 'KHONG_CO_MON_CUNG_TAM_TIEN'})}} : {}),
   ...(note ? {jayt_note: note.text, noteEvidence: note} : {})});
 }
 return output;
}

function validPriceHistorySummary(summary, item, now) {
 if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return false;
 const validInt = value => Number.isSafeInteger(value) && value > 0;
 if (!Number.isSafeInteger(summary.days_observed) || summary.days_observed < 7 ||
  !validInt(summary.low_vnd) || !validInt(summary.high_vnd) || !validInt(summary.current_vnd) ||
  summary.low_vnd > summary.high_vnd || summary.current_vnd !== item?.priceVnd) return false;
 const first = sourceTime(summary.first_seen), lowAt = sourceTime(summary.low_seen_at);
 if (!(first >= now - 30 * DAY && first <= now) || !(lowAt >= first && lowAt <= now)) return false;
 const span = BigInt(summary.high_vnd - summary.low_vnd);
 const expectedPos = summary.current_vnd <= summary.low_vnd ? 'thap_nhat'
  : 10n * BigInt(summary.current_vnd - summary.low_vnd) <= span ? 'gan_thap'
  : 10n * BigInt(summary.high_vnd - summary.current_vnd) <= span ? 'cao' : 'giua';
 if (summary.position !== expectedPos) return false;
 if (expectedPos === 'thap_nhat') {
  return summary.text_code === 'low_in_days' && Boolean(summary.text_vars) &&
   typeof summary.text_vars === 'object' && !Array.isArray(summary.text_vars) &&
   Object.keys(summary.text_vars).length === 1 && summary.text_vars.days_observed === summary.days_observed;
 }
 return summary.text_code === null && summary.text_vars === null;
}

export function productDetailErrors(snapshot, {links = [], now = Date.now()} = {}) {
 const errors = [], seen = new Set();
 const items = snapshot.shelves.flatMap(shelf => shelf.items);
 // Comparisons share routes across items. Reuse proof only within this gate
 // invocation; the next snapshot/read must recheck mutations and the clock.
 const actions = new Map();
 const action = row => {
  if (!actions.has(row.goPath)) actions.set(row.goPath, links.some(link => link.goPath === row.goPath &&
   entertainmentAction(link.destination_url, {links, now, fixtureOnly: snapshot.fixtureOnly}).href === row.goPath));
  return actions.get(row.goPath);
 };
 for (const detail of snapshot.productDetails ?? []) {
  const item = items.find(item => item.id === detail.itemId && item.status === 'AVAILABLE');
  if (!item || seen.has(detail.itemId) || !fresh(detail, now) || detail.source.goPath !== item.goPath ||
   detail.observed_at !== item.source.checkedAt) errors.push('PRODUCT_DETAIL_ITEM');
  seen.add(detail.itemId);
  const series = detail.price_series;
  if (series && (series.length < 7 || series.length > 30 || days(series) < 2 || series.some((point, index) =>
   !point.source?.trim() || point.goPath !== item?.goPath || !Number.isSafeInteger(point.price_vnd) || point.price_vnd <= 0 ||
   !(sourceTime(point.observed_at) >= now - 30 * DAY && sourceTime(point.observed_at) <= now) ||
   index > 0 && sourceTime(point.observed_at) <= sourceTime(series[index - 1].observed_at)))) errors.push('PRODUCT_DETAIL_SERIES');
  if (detail.price_history_summary !== undefined && !validPriceHistorySummary(detail.price_history_summary, item, now)) {
   errors.push('PRODUCT_DETAIL_HISTORY_SUMMARY');
  }
  const used = new Set(), groups = new Set();
  for (const row of detail.platform_prices) {
   if (!fresh(row, now) || !action(row) || row.canonical_group_key !== detail.canonical_group_key ||
    used.has(row.platform)) errors.push('PRODUCT_DETAIL_PLATFORM');
   used.add(row.platform);
  }
  for (const row of detail.similar) {
   if (!fresh(row, now) || !action(row) || row.category !== detail.category || row.canonical_group_key === detail.canonical_group_key ||
    groups.has(row.canonical_group_key) || !item || row.price_vnd < item.priceVnd * .8 || row.price_vnd > item.priceVnd * 1.2)
    errors.push('PRODUCT_DETAIL_SIMILAR');
   groups.add(row.canonical_group_key);
  }
  if ((detail.jayt_note !== undefined || detail.noteEvidence !== undefined) &&
   (detail.jayt_note !== detail.noteEvidence?.text || detail.noteEvidence?.sources?.[0]?.itemId !== detail.itemId ||
    !honestyGate(detail.noteEvidence, {snapshot, links, now}))) errors.push('PRODUCT_DETAIL_NOTE');
  if (detail.highlights !== undefined && (!Array.isArray(detail.highlights) || detail.highlights.length < 2 || detail.highlights.length > 4 ||
   detail.highlights.some(h => typeof h !== 'string' || !copyGate(h) || !honestyGate(h)))) errors.push('PRODUCT_DETAIL_HIGHLIGHTS');
 }
 return errors;
}

// Serving a retained snapshot must not keep expired comparisons or copy alive.
export function currentProductDetails(snapshot, options) {
 const items = snapshot.shelves.flatMap(shelf => shelf.items);
 return (snapshot.productDetails ?? []).filter(detail => items.some(item => item.id === detail.itemId && item.status === 'AVAILABLE'))
  .map(detail => {
   const current = {...detail, platform_prices: detail.platform_prices.filter(row => fresh(row, options.now)),
    similar: detail.similar.filter(row => fresh(row, options.now))};
   if (current.price_series) {
    current.price_series = current.price_series.filter(point => sourceTime(point.observed_at) >= options.now - 30 * DAY);
    if (current.price_series.length < 7 || days(current.price_series) < 2) delete current.price_series;
   }
   if (current.price_history_summary &&
    (sourceTime(current.price_history_summary.first_seen) < options.now - 30 * DAY ||
     sourceTime(current.price_history_summary.low_seen_at) > options.now)) {
    delete current.price_history_summary;
   }
   if (current.noteEvidence && !honestyGate(current.noteEvidence, {...options, snapshot})) {
    delete current.jayt_note; delete current.noteEvidence;
   }
   return current;
  }).filter(detail => !productDetailErrors({...snapshot, productDetails: [detail]}, options).length);
}
