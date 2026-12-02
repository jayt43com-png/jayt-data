import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {templateBank, renderCopy, COPY_BANK_STATS} from '../lib/copy-bank.mjs';
import {copyGate, lengthGate, viGate, toneGate, honestyGate, validateCopy, copyDeadline, rewriteGate, rewriteGroups, checkedLabel, newestCheck, currentHero} from '../lib/copy-gate.mjs';
import {sourceTime} from '../lib/data-window.mjs';
import {platformKey} from '../lib/fair-ranking.mjs';
import {selectorInput} from './deal-selector.mjs';
import {listPriceEvidence, observedPrice} from '../lib/list-price-evidence.mjs';
import {bestCouponForBasket} from '../lib/coupon-benefits.mjs';
import {calculateFinalPrice} from '../lib/final-price.mjs';
import {validateSaleHonesty} from '../lib/sale-calendar.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {snapshotRegistry} from '../lib/site-snapshot.mjs';
import tipBankV2 from '../data/copy/tip-bank-v2.json' with {type: 'json'};
import leadBankV2 from '../data/copy/lead-bank-v2.json' with {type: 'json'};
import danangRhythm from '../data/copy/danang-rhythm.json' with {type: 'json'};
import bookLines from '../data/copy/book-lines.json' with {type: 'json'};
import upgradeBank from '../data/copy/upgrade-bank-v3.json' with {type: 'json'};
import cardPdpBank from '../data/copy/card-pdp-bank-v3.json' with {type: 'json'};
import {validDanangContext} from '../lib/danang-context-trigger.mjs';
import {metricId, rankCopyVariants, readCopyMetrics} from './copy-metrics.mjs';

const HOUR = 3600000, DAY = 24 * HOUR;
const day = now => new Date(now + 7 * HOUR).toISOString().slice(0, 10);
const money = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const labels = {shopee: 'Shopee', tiktokshop: 'TikTok Shop', lazada: 'Lazada', tiki: 'Tiki', cellphones: 'CellphoneS'};
const rows = value => Array.isArray(value) ? value : value?.records ?? [];
const integer = value => Number.isSafeInteger(value) && value >= 0;
const ref = (shelfId, item) => ({shelfId, itemId: item.id, ...item.source});
const sameDay = (value, now) => Number.isFinite(sourceTime(value)) && sourceTime(value) <= now && day(sourceTime(value)) === day(now);

// V2 banks live here until the separately authored banks arrive. Every tone
// deliberately shares these reviewed sentences; no invented factual fallback.
export const CARD_BANK = Object.freeze({price: '{platform} đang treo: {price}.', source: 'Nguồn: {label}.'});
export const STATE_BANK = Object.freeze({empty: '{block} hôm nay chưa đủ món đáng chọn.', exit: ' Xem {next} ({count} món).', error: 'JayT không tải được {block}. Thử lại.'});
export const BUTTON_BANK = Object.freeze({open: 'Mở sàn', save: 'Lưu món', copy: 'Chép mã', retry: 'Thử lại', conditions: 'Xem điều kiện'});
export const LEAD_BANK_V2 = Object.freeze({hero: 'Mỗi ngày chọn đáng tiền.', lead: 'Chọn {block}.'});
const fill = (pattern, values) => pattern.replace(/\{(\w+)\}/g, (_, key) => values[key]);
const words = value => value.trim().split(/\s+/u).length;

// V2-354: static, field-slotted sentences for the client (hour of day, book.tags). They carry no venue, price or
// time of their own: the client fills the declared fields from real snapshot data and skips a line when one is missing.
export function sentenceBank(groups, declared, limit = 14) {
 const out = {};
 for (const [key, entries] of Object.entries(groups ?? {})) {
  const kept = (Array.isArray(entries) ? entries : []).filter(entry => typeof entry?.text === 'string' && copyGate(entry.text) && viGate(entry.text) &&
   words(entry.text) <= limit && Array.isArray(entry.fields) && entry.fields.every(field => declared.includes(field)) &&
   [...entry.text.matchAll(/\{(\w+)\}/g)].every(match => entry.fields.includes(match[1])))
   .map(entry => ({id: entry.id, text: entry.text, fields: [...entry.fields]}));
  if (kept.length) out[key] = kept;
 }
 return out;
}export function copyGateV2(value, limit = 22) {
 return toneGate(value) && words(value) <= limit;
}

// V3 banks (upgrade-bank-v3, card-pdp-bank-v3): flatten every group to {id, text, fields, requires}. A line survives only when
// it passes the copy gate, stays inside its group's word limit and only uses declared fields. `requires` travels with the line so the
// client emits it only when the real field exists; nothing here fills a value.
export function lineBank(bank) {
 const out = {}, declared = bank.fields ?? [];
 const keep = (key, entries, limit) => {
  const lines = entries.filter(entry => typeof entry?.id === 'string' && typeof entry.text === 'string' && copyGate(entry.text) &&
   (!/\p{L}/u.test(entry.text.replace(/\{\w+\}/g, '')) || viGate(entry.text)) && words(entry.text.replace(/\{\w+\}/g, 'x')) <= limit &&
   Array.isArray(entry.fields) && entry.fields.every(field => declared.includes(field)) &&
   [...entry.text.matchAll(/\{(\w+)\}/g)].every(match => entry.fields.includes(match[1])) &&
   Array.isArray(entry.requires) && entry.requires.length)
   .map(entry => ({id: entry.id, text: entry.text, fields: [...entry.fields], requires: [...entry.requires]}));
  if (lines.length) out[key] = lines;
 };
 const walk = (node, path, limit) => {
  if (!node || typeof node !== 'object') return;
  const own = Number.isInteger(node.limitWords) ? node.limitWords : limit;
  if (Array.isArray(node.lines)) keep(path, node.lines, own);
  for (const key of ['single', 'multi', 'withOther', 'withDeals']) if (Array.isArray(node[key])) keep(path + '.' + key, node[key], own);
  if (Array.isArray(node.slots)) keep(path, node.slots.map(slot => ({id: 'chip-' + slot.slot, text: slot.text, fields: [],
   requires: ['hour>=' + slot.from, 'hour<' + slot.to]})), own);
  if (Array.isArray(node.comboThemes)) keep(path + '.comboThemes', node.comboThemes.map(row => ({id: 'combo-' + row.theme, text: row.title,
   fields: row.fields, requires: row.requires})), 6);
  if (node.saveAll?.text) keep(path + '.saveAll', [{id: 'combo-save-all', text: node.saveAll.text, fields: [], requires: ['3 items shown']}], node.saveAll.limitWords ?? 3);
  for (const [key, child] of Object.entries(node)) if (!['lines', 'single', 'multi', 'withOther', 'withDeals', 'slots', 'comboThemes', 'saveAll'].includes(key) &&
   child && typeof child === 'object' && !Array.isArray(child)) walk(child, path + '.' + key, own);
 };
 for (const [name, group] of Object.entries(bank.groups ?? {})) walk(group, name, 22);
 return out;
}const publicCopyGate = (value, kind) => copyGateV2(value, 650) && lengthGate(value, kind) && viGate(value);
function deriveCardCopy(item, {now}) {
 const checked = sourceTime(item.source?.checkedAt), end = sourceTime(item.expiresAt);
 const label = typeof item.source?.label === 'string' ? item.source.label.replace(/^www\./iu, '') : null;
 if (!(checked <= now && now - checked < 72 * HOUR && end > now) || !copyGateV2(label)) return null;
 const values = {platform: labels[item.platform] ?? item.platform, price: money(item.priceVnd), label};
 const evidence = item.priceVnd > 0 && Number.isSafeInteger(item.priceVnd)
  ? fill(CARD_BANK.price, values) : fill(CARD_BANK.source, values);
 if (!publicCopyGate(evidence, 'card.evidence')) return null;
 // Selection reasons are retained only when they pass the same wording gate.
 const reason = publicCopyGate(item.reason, 'tip') ? item.reason : evidence;
 return {evidence, reason};
}
export function coverageGate(copy, snapshot) {
 const errors = [];
 for (const shelf of snapshot.shelves) {
  if (!publicCopyGate(copy?.leads?.[shelf.id], 'lead')) errors.push('lead:' + shelf.id);
  const state = copy?.states?.[shelf.id];
  if (!publicCopyGate(state?.empty, 'state') || !publicCopyGate(state?.error, 'state')) errors.push('state:' + shelf.id);
  for (const item of shelf.items) {
   const card = Object.hasOwn(copy?.cards ?? {}, item.id) ? copy.cards[item.id] : null;
   if (!publicCopyGate(card?.evidence, 'card.evidence') || !publicCopyGate(card?.reason, 'tip')) errors.push('card:' + item.id);
  }
 }
 if (!publicCopyGate(copy?.hero, 'hero.line')) errors.push('hero');
 if (Object.keys(BUTTON_BANK).some(key => !publicCopyGate(copy?.buttons?.[key], 'button'))) errors.push('buttons');
 if (['neutral', 'warm', 'concise'].some(tone => JSON.stringify(copy?.tones?.[tone]) !== JSON.stringify({common: true}))) errors.push('tones');
 return {status: errors.length ? 'FAIL' : 'PASS', errors, shelves: snapshot.shelves.length,
  cards: snapshot.shelves.reduce((sum, shelf) => sum + shelf.items.length, 0)};
}
function shelfLead(shelf, fields, now, tone) {
 // Count only distinct, available items with a saving backed by their capture.
 const savings = new Map();
 for (const item of shelf.items) {
  if (item.status !== 'AVAILABLE' || !/^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(item.source?.goPath)) continue;
  const field = fields?.items?.find(row => row.shelfId === shelf.id && row.itemId === item.id &&
   integer(row.saving) && row.saving > 0 && row.sources?.some(source => source.shelfId === shelf.id &&
    source.itemId === item.id && source.label === item.source.label && source.checkedAt === item.source.checkedAt &&
    source.goPath === item.source.goPath));
  if (field) savings.set(item.id, field.saving);
 }
 const values = {block: shelf.title, ...(savings.size ? {count: savings.size,
  top_saving: money(Math.max(...savings.values()))} : {})};
 const situation = situations(now)[0];
 for (const entry of leadBankV2.entries) {
  if (entry.tone !== tone || entry.situation !== situation || typeof entry.text !== 'string' || !Array.isArray(entry.fields)) continue;
  const required = [...entry.fields, ...Array.from(entry.text.matchAll(/\{(\w+)\}/g), match => match[1])];
  if (!required.every(key => Object.hasOwn(values, key) && values[key] !== undefined && values[key] !== null && values[key] !== '')) continue;
  const text = fill(entry.text, values);
  if (publicCopyGate(text, 'lead')) return text;
 }
 return fill(LEAD_BANK_V2.lead, values);
}
function homepageCopy(snapshot, now, tone) {
 const cards = Object.create(null), leads = {}, states = {};
 // This runs before tips, leads, product details and swipe decks are selected.
 // Shelf order selects the first evidenced occurrence of an ID. Another shelf
 // can reuse that ID only with the same evidence, never with a conflicting price.
 const rejected = new Set();
 for (const shelf of snapshot.shelves) for (const item of shelf.items) {
  const card = deriveCardCopy(item, {now});
  if (!card) rejected.add(item.id);
  else if (!Object.hasOwn(cards, item.id)) cards[item.id] = card;
 }
 for (const id of Object.keys(cards)) rejected.delete(id);
 for (const shelf of snapshot.shelves) {
  shelf.items = shelf.items.filter(item => {
   const card = deriveCardCopy(item, {now});
   return card && card.evidence === cards[item.id]?.evidence;
  });
  shelf.items.forEach((item, index) => { item.rank = index + 1; });
  shelf.status = shelf.items.length ? 'READY' : 'EMPTY';
 }
 for (const [index, shelf] of snapshot.shelves.entries()) {
  const next = Array.from({length: snapshot.shelves.length - 1}, (_, offset) =>
   snapshot.shelves[(index + offset + 1) % snapshot.shelves.length]).find(row => row.items.length);
  leads[shelf.id] = shelfLead(shelf, snapshot.copyFields, now, tone);
  states[shelf.id] = {empty: fill(STATE_BANK.empty, {block: shelf.title}) +
   (next ? fill(STATE_BANK.exit, {next: next.title, count: next.items.length}) : ''),
   error: fill(STATE_BANK.error, {block: shelf.title})};
  if (!shelf.items.length) shelf.emptyReason ??= states[shelf.id].empty;
 }
 if (snapshot.under50k) snapshot.under50k = snapshot.under50k.filter(id => !rejected.has(id));
 const shared = {hero: currentHero(snapshot, {now}), leads, cards: {...cards}, states, buttons: {...BUTTON_BANK}};
 // common:true resolves every sentence from copy itself, avoiding three copies
 // of a large card bank in the atomic D1 publication payload.
 const result = {...shared, tones: Object.fromEntries(['neutral', 'warm', 'concise'].map(tone => [tone, {common: true}]))};
 const gate = coverageGate(result, snapshot);
 if (gate.status !== 'PASS') throw Error('COPY_COVERAGE_FAILED:' + gate.errors.join(','));
 return result;
}
// Numeric copy inputs only. Never infer source expiry from display expiry,
// shipping savings from item savings, or product identity from a similar title.
export function deriveFields(snapshot, {sources = new Map(), catalog = {}} = {}) {
 const now = sourceTime(snapshot.generatedAt), shelves = snapshot.shelves ?? [];
 const valid = item => item.status === 'AVAILABLE' && typeof item.source?.label === 'string' && item.source.label.trim() &&
  /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(item.source.goPath) &&
  sourceTime(item.source.checkedAt) <= now && now - sourceTime(item.source.checkedAt) <= 3 * DAY &&
  sourceTime(item.expiresAt) > now;
 const available = shelves.map(shelf => [...new Map((shelf.items ?? []).filter(valid).map(item => [item.id, item])).values()]);
 const items = [], alternatives = [];
 for (const [index, shelf] of shelves.entries()) {
  for (let offset = 1; offset < shelves.length; offset++) {
   const next = (index + offset) % shelves.length;
   if (!available[next].length) continue;
   alternatives.push({shelfId: shelf.id, nearest_alternative: {shelfId: shelves[next].id,
    count: available[next].length, sources: available[next].map(item => ref(shelves[next].id, item))}});
   break;
  }
  for (const item of available[index]) {
   const fields = {shelfId: shelf.id, itemId: item.id, sources: [ref(shelf.id, item)]};
   const raw = sources.get(shelf.id + ':' + item.id) ?? item;
   const captured = sourceTime(raw.observed_at ?? raw.observedAt ?? raw.source?.checkedAt);
   // A matching capture cannot revive raw evidence whose real expiry has passed.
   // Missing real expiry still permits non-countdown fields backed by the capture.
   if (captured !== sourceTime(item.source.checkedAt) ||
    raw.expires_at != null && !(sourceTime(raw.expires_at) > now)) { items.push(fields); continue; }
   const price = observedPrice(raw), matchesPrice = price === item.priceVnd && price > 0;
   const listing = matchesPrice ? listPriceEvidence(raw, {...catalog, now}).strikePrice : null;
   if (listing) fields.saving = listing - price;
   // A basket total must be explicit; unknown conditions never mean zero.
   const minimum = Object.hasOwn(raw, 'min_spend') ? raw.min_spend : raw.classification?.minimum_spend;
   if (integer(minimum) && integer(raw.basket_total)) fields.gap = Math.max(0, minimum - raw.basket_total);
   if (matchesPrice && Number.isFinite(raw.quantity) && raw.quantity > 0 && typeof raw.unit === 'string' && raw.unit.trim()) {
    const unitPrice = price / raw.quantity;
    if (Number.isFinite(unitPrice) && unitPrice > 0) fields.unit_price = unitPrice;
   }
   const expiry = sourceTime(raw.expires_at);
   if (expiry > now) fields.minutes_left = Math.floor((expiry - now) / 60000);
   const detail = snapshot.productDetails?.find(row => row.itemId === item.id);
   const comparisons = detail?.platform_prices?.filter(row => typeof detail.canonical_group_key === 'string' &&
    detail.canonical_group_key.trim() && Object.hasOwn(labels, item.platform) && Object.hasOwn(labels, row.platform) && row.platform !== item.platform &&
    row.canonical_group_key === detail.canonical_group_key && integer(row.price_vnd) && row.price_vnd > 0 &&
    typeof row.source === 'string' && row.source.trim() && sourceTime(row.observed_at) <= now && now - sourceTime(row.observed_at) <= 3 * DAY &&
    sourceTime(row.expiresAt) > now && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(row.goPath)) ?? [];
   if (matchesPrice && comparisons.length) {
    const other = comparisons.reduce((best, row) => row.price_vnd < best.price_vnd ? row : best);
    fields.diff = other.price_vnd - price;
    fields.sources.push({shelfId: shelf.id, itemId: other.itemId, label: other.source, checkedAt: other.observed_at, goPath: other.goPath});
   }
   items.push(fields);
  }
 }
 return {items, shelves: alternatives};
}
// Retain the earlier numeric API for callers outside the snapshot builder.
export {deriveFields as deriveSnapshotFields};

export function situations(now) {
 const local = new Date(now + 7 * HOUR), hour = local.getUTCHours();
 return [hour < 5 || hour >= 22 ? 'lateNight' : hour < 11 ? 'morning' : hour < 14 ? 'noon' : hour < 18 ? 'afternoon' : 'evening',
  [0, 6].includes(local.getUTCDay()) ? 'weekend' : 'weekday'];
}
export function copyVariant(now, key, count = 5) {
 const offset = [...key].reduce((sum, char) => sum + char.codePointAt(0), 0);
 return (Math.floor((now + 7 * HOUR) / DAY) + offset) % count;
}

// The caller supplies only coupon rows matched to today's public snapshot.
// Deduplicate by identity, never by code: two shops may share the same code.
export function deriveUsableFields(usable, platform) {
 const unique = new Map();
 for (const row of usable) {
  const coupon = row.coupon, c = coupon?.classification;
  if (!coupon?.id || platformKey(coupon) !== platform || coupon.validation !== 'PUBLISHED') continue;
  const maximum = c?.kind === 'AMOUNT' ? c.discount_value : c?.kind === 'PERCENT' &&
   integer(c.discount_percentage) && c.discount_percentage > 0 && c.discount_percentage <= 100 ? c.max_value : null;
  if (!integer(maximum) || maximum <= 0) continue;
  const previous = unique.get(coupon.id);
  // Conflicting captures cannot make a stronger claim; keep the smaller saving.
  if (!previous || maximum < previous.maximum) unique.set(coupon.id, {...row, maximum});
 }
 const selected = [...unique.values()];
 return {values: {platform: labels[platform], n: selected.length,
  ...(selected.length ? {max: Math.max(...selected.map(row => row.maximum))} : {})}, selected};
}

function triggered(rule, values) {
 return rule.fields.every(field => values[field] !== undefined && values[field] !== null && values[field] !== '') &&
  Object.entries(rule.trigger).every(([field, condition]) =>
   Number.isFinite(values[field]) && Number.isFinite(condition.gt) && values[field] > condition.gt);
}

// Source URLs stay in the private input/registry. Public copy references only
// captured /go paths, and cannot promote a structurally wrapped link to verified.
export function generateCopy(input, {snapshot, coupons = rows(input.feeds?.coupons), now = Date.now(), tone = input.tone ?? 'first'} = {}) {
 if (!snapshot || !Number.isFinite(now)) throw Error('COPY_INPUT_INVALID');
 const measured = input.copyMetricsEnabled === true || process.env.COPY_METRICS_ENABLED === '1';
 const metrics = measured ? input.copyMetrics ?? readCopyMetrics(undefined, now) : [];
 // Retained snapshot input pins the exact measurement used by source reconciliation.
 if (measured) { input.copyMetricsEnabled = true; input.copyMetrics = metrics; }
 const result = {tips: [], blockLeads: {}, generatedAt: snapshot.generatedAt, ...homepageCopy(snapshot, now, tone)};
 // V2-343: the check time label exists only while the newest check is at most 3 hours older than the snapshot.
 const checkedText = checkedLabel(snapshot.generatedAt, newestCheck(snapshot));
 if (checkedText) result.meta = {checked_label: checkedText};
 const links = snapshotRegistry(input.links ?? []), contexts = situations(now);
 const all = snapshot.shelves.flatMap(shelf => shelf.items.map(item => ({shelfId: shelf.id, item})));
 const today = all.filter(({item}) => item.status === 'AVAILABLE' && sameDay(item.source.checkedAt, now));
 const emit = (id, template, values, sources, expiresAt = Infinity) => {
  const bank = templateBank(template), choice = input.copyVariants?.[id];
  const daily = copyVariant(now, id, bank.length);
  const variants = Array.from({length: bank.length}, (_, i) => (daily + i) % bank.length);
  const ids = variants.map(variant => metricId(id, template, variant));
  // Lead IDs are a public contract; their legacy counters cannot identify variants.
  const instrumented = measured && !id.startsWith('lead:') && ids.every(value => value.length <= 250);
  const ranked = instrumented ? rankCopyVariants(ids, metrics) : ids;
  const variant = Number.isInteger(choice) && choice >= 0 && choice < bank.length ? choice : variants[ids.indexOf(ranked[0])];
  const entry = {id: instrumented ? metricId(id, template, variant) : id, template, variant, values, text: renderCopy(template, variant, values), sources,
   checkedAt: new Date(Math.min(...sources.map(source => sourceTime(source.checkedAt)))).toISOString(),
   expiresAt: new Date(Math.min(copyDeadline(template, now), expiresAt)).toISOString()};
  const rewritten = {...entry, text: input.copyRewrites?.[id]};
  if (!instrumented && honestyGate(rewritten, {snapshot, links, now})) return rewritten;
  return honestyGate(entry, {snapshot, links, now}) ? entry : null;
 };
 const addTip = (...args) => { const tip = emit(...args); if (tip) result.tips.push(tip); };
 // Universal baskets deliberately exclude product/shop/category/payment/new-user
 // restrictions. V2-255 supplies exact item/payment combinations below instead.
 const usable = coupons.flatMap(coupon => {
  const match = today.find(({shelfId, item}) => shelfId === 'vouchers-' + platformKey(coupon) &&
   item.id === platformKey(coupon) + ':' + coupon.id && item.code === coupon.code &&
   sourceTime(item.source.checkedAt) === sourceTime(coupon.observed_at));
  const c = coupon.classification;
  if (!match || !c || !copyGate(coupon.code) || !integer(c.minimum_spend) || c.new_customer_only !== false ||
      c.all_categories !== true || coupon.scope !== 'toan_san' || coupon.item_id != null || coupon.product_url || coupon.payment_method ||
      !(sourceTime(coupon.not_before ?? coupon.starts_at) <= now && sourceTime(coupon.expires_at) > now && sourceTime(coupon.stop_display_at) > now)) return [];
  return [{coupon, source: ref(match.shelfId, match.item), end: Math.min(sourceTime(match.item.expiresAt), sourceTime(coupon.stop_display_at), sourceTime(coupon.expires_at))}];
 });
 for (const platform of Object.keys(labels)) {
  const {values, selected} = deriveUsableFields(usable, platform);
  for (const [id, rule] of Object.entries(tipBankV2)) {
   if (!triggered(rule, values)) continue;
   addTip('tip-v2:' + id + ':' + platform, 'tip-v2:' + id,
    Object.fromEntries(rule.fields.map(field => [field, field === 'max' ? money(values[field]) : String(values[field])])),
    selected.map(row => row.source), Math.min(...selected.map(row => row.end)));
  }
 }
 for (const platform of Object.keys(labels)) for (const amount of [100000, 300000, 500000]) {
  const candidates = usable.filter(row => platformKey(row.coupon) === platform && ['AMOUNT', 'PERCENT'].includes(row.coupon.classification.kind) &&
   (row.coupon.classification.kind === 'AMOUNT' ? integer(row.coupon.classification.discount_value) :
    integer(row.coupon.classification.discount_percentage) && row.coupon.classification.discount_percentage <= 100 && integer(row.coupon.classification.max_value)));
  const best = bestCouponForBasket({amount, coupons: candidates.map(row => row.coupon), now}, platform);
  const selected = candidates.find(row => row.coupon === best.coupon);
  if (selected) addTip('basket:' + platform + ':' + amount, 'basket', {basket: money(amount), platform: labels[platform],
   code: best.coupon.code, saving: money(best.discount_vnd), remaining: money(amount - best.discount_vnd)}, [selected.source], selected.end);
 }
 for (const row of usable.filter(row => row.coupon.classification.kind === 'FREESHIP')) {
  const c = row.coupon.classification, cap = c.max_value ?? c.discount_value;
  if (integer(cap) && cap > 0) addTip('freeship:' + platformKey(row.coupon) + ':' + row.coupon.id, 'freeship', {
   code: row.coupon.code, platform: labels[platformKey(row.coupon)], cap: money(cap), minimum: money(c.minimum_spend)}, [row.source], row.end);
 }
 const catalog = input.catalog ? selectorInput(input.catalog) : {records: []};
 const deals = today.filter(row => row.shelfId === 'deals').flatMap(row => {
  const raw = catalog.records.find(item => row.item.id === platformKey(item) + ':' + item.id &&
   sourceTime(item.observed_at ?? item.observedAt) === sourceTime(row.item.source.checkedAt));
  if (!raw) return [];
  const listing = listPriceEvidence(raw, {...catalog, now}).strikePrice, price = observedPrice(raw);
  return listing && price ? [{...row, raw, price, listing, ratio: (listing - price) / listing}] : [];
 }).sort((a, b) => b.ratio - a.ratio || a.item.id.localeCompare(b.item.id));
 const dealTarget = Math.max(1, 3 - result.tips.length);
 const triedDeals = new Set(), usedPlatforms = new Set();
 let dealCount = 0;
 const tryDeal = (best, distinctPlatform) => {
  if (dealCount >= dealTarget || triedDeals.has(best.item.id)) return;
  const platform = best.item.platform ?? platformKey(best.raw);
  if (distinctPlatform && platform && usedPlatforms.has(platform)) return;
  triedDeals.add(best.item.id);
  const tip = emit('deal:' + best.item.id, 'deal', {title: best.item.title, percent: String(Math.floor(best.ratio * 10000) / 100), price: money(best.price)},
   [ref(best.shelfId, best.item)], sourceTime(best.item.expiresAt));
  if (!tip) return;
  result.tips.push(tip);
  if (platform) usedPlatforms.add(platform);
  dealCount++;
 };
 for (const best of deals) tryDeal(best, true);
 for (const best of deals) tryDeal(best, false);
 for (const row of today.filter(row => row.shelfId === 'deals')) {
  const raw = catalog.records.find(item => row.item.id === platformKey(item) + ':' + item.id &&
   sourceTime(item.observed_at ?? item.observedAt) === sourceTime(row.item.source.checkedAt));
  if (!raw || ![100000, 300000, 500000].includes(observedPrice(raw)) || !sameDay(raw.sourceWalletOffers?.observedAt, now)) continue;
  for (const paymentMethod of new Set((raw.sourceWalletOffers.offers ?? []).map(offer => offer.paymentMethod).filter(Boolean))) {
   const price = calculateFinalPrice(raw, {coupons, paymentMethod, now});
   const coupon = price.steps.find(step => step.kind === 'COUPON'), payment = price.steps.find(step => step.kind === 'PAYMENT');
   const matched = coupon && today.find(({shelfId, item}) => shelfId === 'vouchers-' + row.item.platform && item.code === coupon.code &&
    item.id === row.item.platform + ':' + coupon.id);
   if (!matched || !payment || !copyGate(paymentMethod) || !labels[row.item.platform] || !copyGate(row.item.title)) continue;
   addTip('stack:' + row.item.id + ':' + paymentMethod, 'stack', {title: row.item.title, platform: labels[row.item.platform],
    basket: money(price.price), code: coupon.code, payment: paymentMethod,
    saving: money(price.couponDiscount + price.paymentDiscount), remaining: money(price.finalPrice)},
    [ref(row.shelfId, row.item), ref(matched.shelfId, matched.item)],
    Math.min(sourceTime(row.item.expiresAt), sourceTime(matched.item.expiresAt), sourceTime(coupon.expiresAt), sourceTime(payment.expiresAt)));
  }
 }
 const events = [];
 if (input.saleCalendar) {
  // Expired calendars contribute nothing; malformed evidence never becomes copy.
  const active = input.saleCalendar.records?.filter(row => row.status === 'verified' && sourceTime(row.start) <= now && sourceTime(row.end) > now) ?? [];
  for (const row of active) {
   try { validateSaleHonesty({...input.saleCalendar, records: [row], studio: {events: []}}, {now}); } catch { continue; }
   if (!sameDay(row.verified_at, now) || !copyGate(row.event)) continue;
   const action = entertainmentAction(row.evidence.source_url, {links, now, fixtureOnly: snapshot.fixtureOnly});
   if (!action.href) continue;
   const source = {shelfId: 'sale-calendar', itemId: row.id, label: new URL(row.evidence.source_url).hostname,
    checkedAt: row.verified_at, goPath: action.href, event: row.event, startsAt: row.start, expiresAt: row.end};
   const context = /11[./]11/.test(row.event) ? '11.11' : /12[./]12/.test(row.event) ? '12.12' : /tết/iu.test(row.event) ? 'tet' : null;
   events.push({row, source, context});
   addTip('sale:' + row.id, 'sale', {event: row.event, platform: labels[row.platform]}, [source], sourceTime(row.end));
  }
 }
 for (const [index, shelf] of snapshot.shelves.entries()) {
  const live = snapshot.danangLiveContext;
  const relevant = validDanangContext(live, {now, allowFixtures: snapshot.fixtureOnly}) &&
   shelf.items.find(item => live.tags.includes(item.contextTag) && ['rain', 'hot', 'payday', 'friday'].includes(item.contextTag) &&
    item.status === 'AVAILABLE' && sameDay(item.source.checkedAt, now));
  const item = relevant || shelf.items.find(item => item.status === 'AVAILABLE' && sameDay(item.source.checkedAt, now));
  if (!item) continue;
  const event = events.find(event => event.context && item.platform === event.row.platform);
  const context = relevant ? item.contextTag : event?.context ?? contexts[index % contexts.length];
  const useEvent = !relevant && event;
  const entry = emit('lead:' + shelf.id, 'lead:' + context, {block: shelf.title, ...(useEvent ? {event: event.row.event} : {})},
   [ref(shelf.id, item), ...(useEvent ? [event.source] : [])], Math.min(sourceTime(item.expiresAt),
    relevant ? sourceTime(live.expiresAt) : useEvent ? sourceTime(event.row.end) : Infinity));
  if (entry) result.blockLeads[shelf.id] = entry;
 }
 result.rhythm = sentenceBank(danangRhythm.rhythms, danangRhythm.fields);
 result.bookLines = sentenceBank(bookLines.tags, bookLines.fields);
 result.upgrade = lineBank(upgradeBank);
 result.cardPdp = lineBank(cardPdpBank);
 if (!validateCopy(result, {snapshot, links, now})) throw Error('COPY_GATE_FAILED');
 return result;
}

// Transport is called only by the live feed with a key; fixtures inject a stub.
export function geminiRewrite(fetchImpl) {
 return async ({apiKey, alternatives}) => {
  const response = await fetchImpl('https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent', {
   method: 'POST', redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(10000),
   headers: {'content-type': 'application/json', 'x-goog-api-key': apiKey},
   body: JSON.stringify({contents: [{parts: [{text: 'Viết lại một câu từ danh sách JSON sau bằng các nhóm từ tương đương ' + JSON.stringify(rewriteGroups) + '. Chỉ đổi các từ này ngoài dữ kiện; giữ nguyên số, tên, mã, thời gian, điều kiện và dấu câu. Trả về một câu, không giải thích:\n' + JSON.stringify(alternatives)}]}],
    generationConfig: {temperature: 0.7, maxOutputTokens: 512}})
  });
  if (!response.ok) throw Error('COPY_REWRITE_UNAVAILABLE');
  const body = await response.json();
  return body.candidates?.[0]?.content?.parts?.map(part => part.text ?? '').join('').trim();
 };
}

// Optional Gemini adapter, supplied by the caller.
// Keep accepted rewrites in private input so the publication gate can reproduce
// them. Generation then checks both gates again with the full source snapshot.
export async function prepareCopyVariants(input, copy, {rewrite, apiKey = process.env.GEMINI_API_KEY} = {}) {
 if (input.copyMetricsEnabled === true || process.env.COPY_METRICS_ENABLED === '1') return input;
 if (!apiKey || typeof rewrite !== 'function') return input;
 const choices = {...input.copyVariants};
 const rewrites = {...input.copyRewrites};
 for (const entry of [...copy.tips, ...Object.values(copy.blockLeads)]) {
  try {
   const text = await rewrite({provider: 'gemini', apiKey, text: entry.text, values: {...entry.values},
    alternatives: templateBank(entry.template).map((_, variant) => renderCopy(entry.template, variant, entry.values))});
   const variant = templateBank(entry.template).findIndex((_, variant) => rewriteGate({...entry, variant, text}));
   if (variant >= 0) {
    choices[entry.id] = variant;
    rewrites[entry.id] = text;
   }
  } catch { /* Keep the reviewed template when the optional adapter fails. */ }
 }
 return {...input, copyVariants: choices, ...(Object.keys(rewrites).length ? {copyRewrites: rewrites} : {})};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length !== 4 || args[0] !== '--input' || args[2] !== '--output' || args[1] === args[3]) throw Error('COPY_ARGUMENT_INVALID');
  const input = JSON.parse(await readFile(args[1], 'utf8'));
  const {buildSnapshot} = await import('./build-snapshot.mjs');
  const snapshot = buildSnapshot(input);
  await writeFile(args[3], JSON.stringify(snapshot.copy, null, 1) + '\n');
  console.log('copy-gate PASS; honesty-gate PASS;', JSON.stringify(COPY_BANK_STATS));
 } catch { console.error('COPY_ENGINE_FAILED'); process.exitCode = 1; }
}
