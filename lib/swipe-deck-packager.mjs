import {sourceTime} from './data-window.mjs';
import {platformKey} from './fair-ranking.mjs';
import {canonicalIdentity} from './canonical-matcher.mjs';
import {PLATFORMS} from './coupon-basket-optimizer.mjs';
import {matchCoupons} from './coupon-matcher.mjs';
import {copyGate, honestyGate, copyDeadline} from './copy-gate.mjs';
import {renderCopy} from './copy-bank.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {evaluateHours, validateHours} from './editorial-ledger-hours.mjs';
import {safeImage, safeGo} from './site-snapshot.mjs';

const PRODUCT_SHELVES = ['deals', 'books', 'quick-picks'];
const LOCAL_SHELVES = ['danang-places', 'danang-coffee'];
const BUDGETS = [100000, 300000, 500000];
const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const closePrice = (a, b) => Math.max(a, b) <= Math.min(a, b) * 1.25;
const nearest = card => (a, b) => Math.abs(a.priceVnd - card.priceVnd) - Math.abs(b.priceVnd - card.priceVnd) || a.id.localeCompare(b.id);
const swapTarget = card => card.kind === 'venue' ? card.venueId : card.platform;
const group = value => typeof value === 'string' && value.trim().length <= 80 && copyGate(value)
 ? value.normalize('NFC').trim().toLowerCase() : null;
const voucherItem = (snapshot, coupon) => snapshot.shelves.find(s => s.id === 'vouchers-' + platformKey(coupon))?.items
 .find(item => item.id === platformKey(coupon) + ':' + coupon.id && item.code === coupon.code && item.status === 'AVAILABLE');

// Persist only proven grouping and an item-specific coupon match, never private URLs.
export function prepareSwipeItems(snapshot, {sources = new Map(), coupons = [], now = Date.now()} = {}) {
 for (const shelf of snapshot.shelves.filter(s => PRODUCT_SHELVES.includes(s.id))) for (const item of shelf.items) {
  delete item.swipeGroup; delete item.bestCouponInline;
  const raw = sources.get(item.id);
  const category = group(raw?.category);
  // Category and price alone do not prove an equivalent need. Accept only a
  // source-provided subtype, or the existing literal product/variant identity.
  const subtype = group(raw?.subType ?? raw?.sub_type);
  const identity = raw && canonicalIdentity(raw).key;
  if (category && subtype && subtype !== category) item.swipeGroup = 'subtype:' + JSON.stringify([category, subtype]);
  else if (category && identity && copyGate(identity)) item.swipeGroup = 'identity:' + identity;
  if (!raw || item.status !== 'AVAILABLE' || !Number.isSafeInteger(item.priceVnd)) continue;
  const matches = matchCoupons({...raw, priceKind: raw.priceKind, observedPrice: item.priceVnd}, coupons, {now}).applicable;
  const match = matches.find(({coupon, discount_vnd}) => discount_vnd < item.priceVnd &&
   voucherItem(snapshot, coupon) && copyGate(coupon.code) && copyGate(coupon.terms ?? coupon.description));
  if (!match) continue;
  const voucher = voucherItem(snapshot, match.coupon);
  item.bestCouponInline = {couponId: voucher.id, code: voucher.code, discountVnd: match.discount_vnd,
   remainingVnd: item.priceVnd - match.discount_vnd, terms: voucher.terms, source: {...voucher.source},
   expiresAt: new Date(Math.min(sourceTime(voucher.expiresAt), sourceTime(match.coupon.stop_display_at))).toISOString()};
 }
}

function inlineCoupon(item, snapshot, {now, links}) {
 const coupon = item.bestCouponInline;
 if (!coupon) return null;
 const voucher = snapshot.shelves.find(s => s.id === 'vouchers-' + platformKey(item))?.items.find(row => row.id === coupon.couponId);
 const entry = links.find(link => link.goPath === coupon.source?.goPath);
 return voucher?.status === 'AVAILABLE' && voucher.code === coupon.code && voucher.terms === coupon.terms &&
  copyGate(coupon.code) && copyGate(coupon.terms) && entry &&
  entertainmentAction(entry.destination_url, {links, now, fixtureOnly: snapshot.fixtureOnly}).href === coupon.source.goPath &&
  JSON.stringify(voucher.source) === JSON.stringify(coupon.source) && coupon.source.goPath &&
  sourceTime(coupon.expiresAt) > now && sourceTime(coupon.expiresAt) <= sourceTime(voucher.expiresAt) &&
  Number.isSafeInteger(coupon.discountVnd) && coupon.discountVnd > 0 && coupon.discountVnd < item.priceVnd &&
  coupon.remainingVnd === item.priceVnd - coupon.discountVnd ? coupon : null;
}

export function refreshSwipeCoupons(snapshot, options) {
 for (const shelf of snapshot.shelves) for (const item of shelf.items)
  if (item.bestCouponInline && !inlineCoupon(item, snapshot, options)) delete item.bestCouponInline;
}

function summary(item, shelfId, snapshot, options) {
 const values = [{title: item.title}, {price: money(item.priceVnd)}, {label: item.source.label.replace(/^www\./, '')}];
 return ['title', LOCAL_SHELVES.includes(shelfId) ? 'venuePrice' : 'price', 'source'].map((kind, i) => {
  const template = 'swipe:' + kind;
  const entry = {id: 'swipe:' + item.id + ':' + kind, template, variant: 0, values: values[i],
   text: renderCopy(template, 0, values[i]), sources: [{shelfId, itemId: item.id,
    label: item.source.label, checkedAt: item.source.checkedAt, goPath: item.source.goPath}],
   checkedAt: item.source.checkedAt,
   expiresAt: new Date(Math.min(sourceTime(item.expiresAt), copyDeadline(template, sourceTime(snapshot.generatedAt)))).toISOString()};
  return entry.text?.length <= 120 && honestyGate(entry, {snapshot, ...options}) ? entry : null;
 });
}

// Every swap is preloaded. A missing platform/source reduces coverage, never truth.
export function packageSwipeDecks(snapshot, {links = [], now = Date.now()} = {}) {
 const seen = new Set(), eligible = [];
 for (const shelf of snapshot.shelves) {
  const local = LOCAL_SHELVES.includes(shelf.id);
  if (!local && !PRODUCT_SHELVES.includes(shelf.id)) continue;
  for (const item of shelf.items) {
   if (seen.has(item.id) || item.status !== 'AVAILABLE' || !safeImage(item.image) || !safeGo(item.goPath) ||
    item.source.goPath !== item.goPath || !Number.isSafeInteger(item.priceVnd) || item.priceVnd <= 0 ||
    !(sourceTime(item.source.checkedAt) <= now && sourceTime(item.expiresAt) > now)) continue;
   const entry = links.find(link => link.goPath === item.goPath);
   if (!entry || entertainmentAction(entry.destination_url, {links, now, fixtureOnly: snapshot.fixtureOnly}).href !== item.goPath) continue;
   const platform = platformKey(item);
   const groupKey = local ? shelf.id : item.swipeGroup;
   if (!groupKey || !local && (!PLATFORMS.includes(platform) || !/^(subtype|identity):/.test(groupKey))) continue;
   if (local && (!item.openingHours || !validateHours(item.openingHours.schedule) ||
    !(sourceTime(item.openingHours.checkedAt) <= now && sourceTime(item.openingHours.expiresAt) > now))) continue;
   const hours = local ? evaluateHours(item.openingHours.schedule, now) : null;
   if (local && !hours?.openNow) continue;
   const threeSecondSummary = summary(item, shelf.id, snapshot, {links, now});
   if (threeSecondSummary.some(entry => !entry)) continue;
   seen.add(item.id);
   eligible.push({id: item.id, shelfId: shelf.id, title: item.title, platform, groupKey, kind: local ? 'venue' : 'product',
    ...(local ? {venueId: item.venueId ?? item.id} : {}),
    priceVnd: item.priceVnd, image: item.image, source: {...item.source},
    // A preloaded card must stop when its copy or open-hours evidence stops.
    expiresAt: new Date(Math.min(sourceTime(item.expiresAt), ...threeSecondSummary.map(entry => sourceTime(entry.expiresAt)),
     ...(local ? [sourceTime(item.openingHours.expiresAt), hours.closeAt ? sourceTime(hours.closeAt) : Infinity] : []))).toISOString(),
    goPath: item.goPath,
    threeSecondSummary, bestCouponInline: inlineCoupon(item, snapshot, {now, links}), swapCandidateIds: []});
  }
 }
 for (const card of eligible) {
  const candidates = eligible.filter(other => other.id !== card.id && other.groupKey === card.groupKey &&
   other.kind === card.kind && swapTarget(other) !== swapTarget(card) && closePrice(card.priceVnd, other.priceVnd)).sort(nearest(card));
  // Prefer different marketplaces/venues before filling a spare slot from the same one.
  const diverse = candidates.filter((other, i) => candidates.findIndex(row => swapTarget(row) === swapTarget(other)) === i);
  card.swapCandidateIds = [...diverse, ...candidates.filter(other => !diverse.includes(other))].slice(0, 2).map(item => item.id);
 }
 const cards = eligible.filter(card => card.swapCandidateIds.length);
 const shift = Math.floor(sourceTime(snapshot.generatedAt) / 7200000);
 const rotate = list => list.length ? [...list.slice(shift % list.length), ...list.slice(0, shift % list.length)] : [];
 const queues = PLATFORMS.map(platform => rotate(cards.filter(card => card.kind === 'product' && card.platform === platform)));
 const local = rotate(cards.filter(card => card.kind === 'venue'))
  .filter((card, i, all) => all.findIndex(other => other.venueId === card.venueId) === i).slice(0, 2);
 const dailyQuickSwipe = [];
 for (let round = 0; round < 2; round++) {
  for (const queue of queues) if (queue[round]) dailyQuickSwipe.push(queue[round]);
  if (local[round]) dailyQuickSwipe.push(local[round]);
 }
 // Redistribute a missing feed's slots to other proven products, keeping two local slots.
 for (const card of rotate(cards.filter(card => card.kind === 'product'))) {
  if (dailyQuickSwipe.filter(row => row.kind === 'product').length >= 10) break;
  if (!dailyQuickSwipe.some(row => row.id === card.id)) dailyQuickSwipe.push(card);
 }
 const headToHeadPairs = [], paired = new Set();
 for (const card of cards.filter(card => card.kind === 'product')) for (const budgetVnd of BUDGETS) {
  if (card.priceVnd > budgetVnd) continue;
  const key = card.groupKey + ':' + budgetVnd;
  if (paired.has(key)) continue;
  const offers = [card];
  // Budget comparisons use the full accepted pool, not just the two swipe slots.
  for (const other of cards.filter(other => other.kind === 'product' && other.groupKey === card.groupKey && other.priceVnd <= budgetVnd).sort(nearest(card))) {
   if (offers.some(row => row.platform === other.platform) || !offers.every(row => closePrice(row.priceVnd, other.priceVnd))) continue;
   offers.push(other);
   if (offers.length === 3) break;
  }
  if (offers.length < 2) continue;
  paired.add(key);
  headToHeadPairs.push({id: key, groupKey: card.groupKey, budgetVnd, itemIds: offers.map(row => row.id)});
 }
 const missingReasons = PLATFORMS.filter((_, i) => !queues[i].length).map(platform => 'MISSING_PLATFORM:' + platform);
 if (local.length < 2) missingReasons.push('OPEN_VENUES_BELOW_2');
 if (dailyQuickSwipe.length < 10) missingReasons.push('CARDS_BELOW_10');
 const selected = new Set(dailyQuickSwipe.map(card => card.id));
 // Keep the transitive swap pool: every identifier resolves without another fetch.
 const needed = new Set([...selected, ...headToHeadPairs.flatMap(pair => pair.itemIds)]);
 for (const id of needed) for (const swap of cards.find(card => card.id === id)?.swapCandidateIds ?? []) needed.add(swap);
 return {dailyQuickSwipe, swapCandidates: cards.filter(card => needed.has(card.id) && !selected.has(card.id)), headToHeadPairs,
  coverage: {status: missingReasons.length ? dailyQuickSwipe.length ? 'PARTIAL' : 'EMPTY' : 'READY', missingReasons}};
}

export function swipeDeckErrors(snapshot, options) {
 return JSON.stringify(snapshot.swipeDecks) === JSON.stringify(packageSwipeDecks(snapshot, options)) ? [] : ['SWIPE_DECK_OR_HONESTY_INVALID'];
}
