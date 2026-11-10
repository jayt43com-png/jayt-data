import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {platformKey} from './fair-ranking.mjs';
import {sourceTime} from './data-window.mjs';
import {projectDanangVenues} from './danang-venues.mjs';
import {listPriceEvidence, observedPrice} from './list-price-evidence.mjs';
import {decide} from './decide.mjs';
import {renderCopy} from './copy-bank.mjs';
import {copyGate} from './copy-gate.mjs';

const HOUR = 3600000, TTL = 48 * HOUR;
export const PICK_PLATFORMS = Object.freeze(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']);
// 06:00 Vietnam. Deployment/scheduling is deliberately left to the operator.
export const DAILY_PICKS_SCHEDULE = Object.freeze({cron: '0 23 * * *', timezone: 'Asia/Ho_Chi_Minh'});
const labels = {shopee: 'Shopee', tiktokshop: 'TikTok Shop', lazada: 'Lazada', tiki: 'Tiki', cellphones: 'CellphoneS'};
export const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
export const vietnamDay = now => new Date(now + 7 * HOUR).toISOString().slice(0, 10);
const positive = value => Number.isSafeInteger(value) && value > 0;
export const dailyOfferList = value => Array.isArray(value) ? value : Array.isArray(value?.items) ? value.items : [];
const iso = value => new Date(value).toISOString();
export function plainText(value, max = 160) {
 if (typeof value !== 'string' || /https?:|www\.|[<>]/iu.test(value)) return '';
 return Array.from(value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('');
}
function https(value) {
 try { const u = new URL(value); return u.protocol === 'https:' && !u.username && !u.password && !u.port ? u : null; } catch { return null; }
}
const fresh = (value, now, ttl = TTL) => sourceTime(value) <= now && now - sourceTime(value) < ttl;

// A captured redirect receipt is mandatory. This module never follows URLs or
// upgrades structural affiliate checks into a claim of live verification.
function redirectChecked(row, now) {
 const proof = row.redirectEvidence, final = https(proof?.final_url), source = https(row.product_url || row.source_url);
 const channel = permissions.channels[row.affiliateEvidence?.provider === 'LAZAFFILIATE' ? 'lazaffiliate' : row.platform];
 const tracking = proof?.tracking;
 return Boolean(channel && final && source && final.pathname !== '/' && final.pathname === source.pathname &&
  [channel.domain, 'www.' + channel.domain].includes(final.hostname) &&
  [...source.searchParams].every(([key, value]) => final.searchParams.getAll(key).includes(value)) &&
  proof.affiliate_url === row.aff_link && fresh(proof.observed_at, now) &&
  (channel.memberId ? proof.member_id === channel.memberId : proof.publisher_id === permissions.publisherId) &&
  typeof tracking?.parameter === 'string' && typeof tracking.value === 'string' && tracking.value.length > 0 &&
  final.searchParams.getAll(tracking.parameter).includes(tracking.value));
}

export function eligibleDailyOffers(snapshot = {}, {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw Error('DAILY_INPUT_INVALID');
 const rejected = [], deals = [], coupons = [], seen = new Set();
 const couponRows = [...dailyOfferList(snapshot.coupons), ...dailyOfferList(snapshot.liveCoupons), ...dailyOfferList(snapshot.shopeeShopCoupons)];
 const batches = [
  ['deal', [...dailyOfferList(snapshot.deals), ...dailyOfferList(snapshot.liveDeals), ...dailyOfferList(snapshot.catalog?.items)]],
  ['coupon', couponRows]
 ];
 const basket = snapshot.couponBasketVnd ?? 100000;
 if (!positive(basket)) throw Error('COUPON_BASKET_INVALID');
 for (const [kind, rows] of batches) for (const [index, input] of rows.entries()) {
  const reject = reason => rejected.push({kind, row: index + 1, reason});
  if (!input || typeof input !== 'object') { reject('INVALID_ROW'); continue; }
  const platform = platformKey(input), observed = input.observed_at ?? input.observedAt;
  const sourceUpdated = input.source_updated_at ?? input.sourceUpdatedAt;
  const title = plainText(input.title ?? input.name, 80), id = plainText(String(input.id ?? ''), 100);
  if (!PICK_PLATFORMS.includes(platform) || !id || !title) { reject('IDENTITY_REQUIRED'); continue; }
  if (/thực phẩm chức năng|tpcn|crypto|cá cược|cho vay|vay tiền/iu.test(title + ' ' + (input.category ?? ''))) { reject('EXCLUDED_CATEGORY'); continue; }
  if (!fresh(observed, now) || sourceUpdated != null && (!fresh(sourceUpdated, now) || sourceTime(sourceUpdated) > sourceTime(observed))) { reject('STALE_OR_FUTURE'); continue; }
  if (input.historical || input.commerceObservation?.referenceOnly || input.active === false ||
      input.status && !['AVAILABLE', 'PUBLISHED', 'READY_OFFLINE'].includes(input.status)) { reject('UPSTREAM_UNAVAILABLE'); continue; }
  const starts = [input.starts_at, input.startsAt, input.not_before, input.conservative_time_window?.not_before]
   .filter(value => value != null).map(sourceTime);
  if (starts.length && !(Math.max(...starts) <= now)) { reject('NOT_STARTED'); continue; }
  const expiries = [input.expires_at, input.expiresAt, input.end_at, input.end_time, input.provider_end_time]
   .filter(value => value != null).map(sourceTime);
  const ends = [...expiries, ...[input.stop_display_at, input.conservative_time_window?.stop_display_at]
   .filter(value => value != null).map(sourceTime)];
  if (ends.some(end => !(end > now))) { reject('EXPIRED_OR_INVALID_WINDOW'); continue; }
  const row = {...input, id, platform, observed_at: observed,
   aff_link: input.aff_link ?? input.affiliate_url ?? input.affiliateUrl,
   product_url: input.product_url ?? input.source_url ?? input.sourceUrl};
  const gate = guardRecord(row, {now});
  if (gate.status !== 'AVAILABLE') { reject(gate.reasons.join(',')); continue; }
  if (!redirectChecked(row, now)) { reject('REDIRECT_RECEIPT_REQUIRED'); continue; }
  const knownEnd = input.expiry_known === false || input.expiryKnown === false || !expiries.length ? null : Math.min(...expiries);
  const validUntil = Math.min(sourceTime(observed) + TTL, sourceUpdated == null ? Infinity : sourceTime(sourceUpdated) + TTL,
   sourceTime(row.redirectEvidence.observed_at) + TTL, ...ends);
  const base = {id, kind, platform, title, sourceLabel: labels[platform], observedAt: iso(sourceTime(observed)),
   expiresAt: knownEnd == null ? null : iso(knownEnd), validUntil: iso(validUntil),
   href: row.aff_link, sourceUrl: row.aff_link, provenanceUrl: row.product_url,
   fixtureOnly: snapshot.fixtureOnly === true || input.fixtureOnly === true || input.fixture_only === true};
  let item;
  if (kind === 'deal') {
   const price = observedPrice(row);
   if (!positive(price) || input.stock === 0 || input.has_inventory === false) { reject('PRICE_OR_STOCK_INVALID'); continue; }
   const pricingOptions = {now, priceObservations: snapshot.priceObservations || [], coupons: couponRows,
    minObservations: snapshot.minObservations, saleCalendar: snapshot.saleCalendar};
   const evidence = listPriceEvidence(row, pricingOptions), listing = evidence.strikePrice;
   const saving = listing ? listing - price : 0;
   item = {...base, priceVnd: price, savingVnd: saving || null, strikePrice: listing,
    evidence_label: input.evidence_label, price_min_30d: input.price_min_30d,
    listPriceEvidence: {...evidence, sourceUrl: evidence.sourceUrl ? row.aff_link : null}, decision: decide(row, pricingOptions),
    reason: saving ? `Bớt ${money(saving)} so với giá niêm yết nguồn.` : `Giá ${money(price)}, dễ cân tiền trước khi mua.`,
    score: saving ? saving / listing : 0};
  } else {
   const code = typeof input.code === 'string' ? input.code.trim() : '';
   const terms = plainText(input.terms ?? input.description, Infinity);
   const minimum = input.minimum_spend ?? input.minSpendVnd ?? input.minimumSpendVnd ?? input.customer_minimum_spend;
   const amount = input.discount_value ?? input.discountValueVnd;
   const percent = input.discount_percentage ?? input.discountPercent;
   const cap = input.max_value ?? input.maxDiscountVnd ?? (typeof percent === 'number' && percent > 0 ? input.discountValueVnd : undefined);
   if (!/^[A-Za-z0-9_-]{2,100}$/.test(code) || !terms || terms.length > 1200 || !Number.isSafeInteger(minimum) || minimum < 0 || minimum > basket ||
       cap != null && !positive(cap)) { reject('COUPON_CONDITIONS_REQUIRED'); continue; }
   const percentage = percent != null && percent !== 0;
   if (percentage && (typeof percent !== 'number' || !Number.isFinite(percent) || percent <= 0 || percent > 100) ||
       !percentage && (!positive(amount) || cap != null && amount > cap) || input.kind === 'FREESHIP') { reject('COUPON_BENEFIT_INVALID'); continue; }
   const saving = percentage ? Math.min(Math.floor(basket * percent / 100), cap ?? Infinity) : amount;
   if (!positive(saving) || saving > basket) { reject('COUPON_BENEFIT_INVALID'); continue; }
   item = {...base, code, terms, minimumSpendVnd: minimum, basketVnd: basket, savingVnd: saving,
    scope: input.shop_id || input.shopId || input.scope === 'shop' ? 'shop' : 'source_terms',
    reason: `Giỏ ${money(basket)}: bớt ${money(saving)}${input.shop_id || input.shopId || input.scope === 'shop' ? ' tại shop này' : ''}.`, score: saving};
  }
  const key = JSON.stringify([kind, platform, kind === 'coupon' ? item.code : input.canonical_group_key ?? id]);
  if (seen.has(key)) continue;
  seen.add(key); (kind === 'deal' ? deals : coupons).push(item);
 }
 return {deals, coupons, rejected, basketVnd: basket};
}

function enrich(item, snapshot, now, index) {
 const units = dailyOfferList(snapshot.savingsUnits).filter(unit => unit.approved === true && plainText(unit.label, 40) && plainText(unit.source_label, 80) &&
  positive(unit.priceVnd) && https(unit.source_url) && fresh(unit.observed_at, now, 7 * 24 * HOUR) &&
  sourceTime(unit.expires_at) > now && item.savingVnd >= unit.priceVnd && item.savingVnd < 6 * unit.priceVnd);
 const unit = units[index % (units.length || 1)];
 const tip = dailyOfferList(snapshot.tips).find(tip => tip.approved === true && tip.offer_id === item.id && plainText(tip.text, 140) &&
  fresh(tip.observed_at, now) && sourceTime(tip.expires_at) > now && https(tip.source_url)?.href === https(item.provenanceUrl)?.href &&
  (tip.platform === item.platform));
 const {score, fixtureOnly, provenanceUrl, ...view} = item;
 return {...view, savingEquivalent: unit ? `Để dành khoảng ${Math.floor(item.savingVnd / unit.priceVnd)} ${plainText(unit.label, 40)}.` : null,
  savingEquivalentEvidence: unit ? {sourceLabel: plainText(unit.source_label, 80), observedAt: unit.observed_at} : null,
  tip: tip ? plainText(tip.text, 140) : null,
  validUntil: iso(Math.min(sourceTime(item.validUntil), unit ? sourceTime(unit.expires_at) : Infinity,
   unit ? sourceTime(unit.observed_at) + 7 * 24 * HOUR : Infinity, tip ? sourceTime(tip.expires_at) : Infinity,
   tip ? sourceTime(tip.observed_at) + TTL : Infinity))};
}

// Three commerce slots cannot show five platforms at once. Rotate the first
// platform daily, prefer a different platform per slot, then rank benefit within
// that platform. Missing sources redistribute slots; no invented quotas/offers.
export function buildDailyPicks(snapshot = {}, {now = Date.now()} = {}) {
 const eligible = eligibleDailyOffers(snapshot, {now}), day = vietnamDay(now);
 // The hero and daily message use the same evidence fields, never the listing
 // discount as a substitute for a verified saving against the observed low.
 eligible.deals = eligible.deals.flatMap(item => {
  const label = plainText(item.evidence_label), minimum = item.price_min_30d;
  const saving = minimum - item.priceVnd;
  const numbers = label.match(/\p{N}[\p{N}.,]*/gu) ?? [];
  if (!label || label !== item.evidence_label || !copyGate(label) || !positive(minimum) || !positive(saving) ||
      !item.expiresAt || !(sourceTime(item.expiresAt) > now) ||
      numbers.some(value => ![minimum, item.priceVnd, saving].includes(Number(value.replaceAll('.', ''))))) return [];
  const reason = renderCopy('swipe:source', 0, {label: `${label} · bớt ${money(saving)} so với ${money(minimum)}`});
  if (!copyGate(reason)) return [];
  return [{...item, savingVnd: saving, reason, score: saving}];
 });
 const offset = Math.floor(Date.parse(day + 'T00:00:00Z') / (24 * HOUR)) % PICK_PLATFORMS.length;
 const order = [...PICK_PLATFORMS.slice(offset), ...PICK_PLATFORMS.slice(0, offset)], used = new Set();
 const take = (rows, count) => {
  const remaining = [...rows].sort((a, b) => b.score - a.score || (b.savingVnd ?? 0) - (a.savingVnd ?? 0) || a.id.localeCompare(b.id));
  const result = [];
  while (remaining.length && result.length < count) {
   const available = order.filter(platform => remaining.some(row => row.platform === platform));
   const platform = available.find(platform => !used.has(platform)) ?? available[0];
   const i = remaining.findIndex(row => row.platform === platform), item = remaining.splice(i, 1)[0];
   used.add(platform); result.push(item);
  }
  return result;
 };
 const bestSaving = eligible.deals.reduce((best, item) => Math.max(best, item.savingVnd), 0);
 const deal = take(eligible.deals.filter(item => item.savingVnd === bestSaving), 1)[0] ?? null, coupons = take(eligible.coupons, 2);
 const venues = projectDanangVenues(snapshot.venues ?? {venues: []}, {now});
 const venueOptions = venues.venues.filter(venue => plainText(venue.name, 80) && venue.hours?.isOpen && venue.dishes.some(dish => dish.price_per_person))
  .flatMap(venue => venue.dishes.filter(dish => plainText(dish.name, 80) && dish.price_per_person).map(dish => ({venue, dish})))
  .sort((a, b) => a.dish.price_per_person.max - b.dish.price_per_person.max || a.venue.id.localeCompare(b.venue.id));
 const local = venueOptions[0];
 const danang = local ? {id: local.venue.id, title: plainText(local.venue.name, 80), dish: plainText(local.dish.name, 80),
  reason: `${money(local.dish.price_per_person.min)}–${money(local.dish.price_per_person.max)}/người, đang mở cửa.`,
  sourceLabel: 'Menu và giờ công khai của quán', observedAt: local.dish.price_per_person.observed_at,
  validUntil: iso(Math.min(sourceTime(local.dish.price_per_person.expires_at), sourceTime(local.venue.hours.expires_at), sourceTime(local.venue.hours.closesAt)))} : null;
 const chosen = [deal, ...coupons].filter(Boolean);
 const fixtureOnly = snapshot.fixtureOnly === true || chosen.some(item => item.fixtureOnly) || venues.fixtureOnly;
 const page = {schema: 'jayt-daily-picks-v1', day, generatedAt: iso(now),
  validUntil: iso(Math.min(Date.parse(day + 'T00:00:00+07:00') + 24 * HOUR,
   ...chosen.map(item => sourceTime(item.validUntil)), danang ? sourceTime(danang.validUntil) : Infinity)),
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'READY_OFFLINE',
  deal: deal ? enrich(deal, snapshot, now, offset) : null,
  coupons: coupons.map((item, i) => enrich(item, snapshot, now, offset + i + 1)), danang};
 // Enrichment has its own evidence cutoff, independent of the offer's clock.
 page.validUntil = iso(Math.min(sourceTime(page.validUntil), ...[page.deal, ...page.coupons].filter(Boolean).map(item => sourceTime(item.validUntil))));
 return {page, markdown: renderDailyMarkdown(page), diagnostics: {rejected: eligible.rejected,
  platforms: Object.fromEntries(PICK_PLATFORMS.map(platform => [platform, chosen.filter(item => item.platform === platform).length])),
  missing: {deal: !deal, coupons: 2 - coupons.length, danang: !danang}}};
}

const md = value => String(value).replace(/[\\`*_{}\[\]()<>#+.!|~-]/g, '\\$&');
export function renderDailyMarkdown(page) {
 const lines = [`Đáng tiền sáng nay · ${page.day}`, 'JayT · Mỗi ngày chọn đáng tiền.'];
 for (const item of [page.deal, ...page.coupons].filter(Boolean)) {
  const label = md(item.kind === 'coupon' ? item.code : item.title);
  lines.push(`- [${label}](${item.href.replace(/[\\()]/g, char => '%' + char.charCodeAt(0).toString(16))}) · ${md(item.reason)}`);
  if (item.kind === 'coupon') lines.push(`  Xem điều kiện: ${md(item.terms)}`);
  if (item.savingEquivalent) lines.push('  ' + md(item.savingEquivalent),
   `  Nguồn quy đổi: ${md(item.savingEquivalentEvidence.sourceLabel)} · kiểm ${item.savingEquivalentEvidence.observedAt}`);
  if (item.tip) lines.push('  ' + md(item.tip));
  lines.push(`  Nguồn: ${item.sourceLabel} · kiểm ${item.observedAt}`);
 }
 if (page.danang) lines.push(`- ${md(page.danang.title)} · ${md(page.danang.dish)} · ${md(page.danang.reason)}`,
  `  Nguồn: ${page.danang.sourceLabel} · kiểm ${page.danang.observedAt}`);
 return lines.join('\n') + '\n';
}
