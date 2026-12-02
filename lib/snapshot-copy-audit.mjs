import {copyGate, rewriteGate, toneGate, viGate} from './copy-gate.mjs';
import {CABINET_STATES, LEAD_BANK, SHELF_STATES, TIP_BANK, renderCopy, templateBank} from './copy-bank.mjs';
import {budgetBadge} from './budget-badge.mjs';
import {couponExpiryLabel} from './coupon-expiry-label.mjs';
import {categoryLabel} from './danang-category-label.mjs';
import {friendlySaving} from './friendly-saving.mjs';
import {eventDateLabel} from './event-date-label.mjs';
import {BASKET_EMPTY_REASON_CLEAN} from './coupon-basket-optimizer.mjs';
import {buildEntertainmentInventory} from './entertainment-inventory.mjs';

const ITEM_TEXT_KEYS = [
 'title', 'title_short', 'reason', 'terms', 'evidence_label', 'evidence_text',
 'saving_label', 'rating_line', 'price_range_label', 'decision_label',
 'free_ship_label', 'author_line', 'read_when', 'event_date_label',
 'open_label', 'closesAtLabel', 'address', 'place_type', 'expiry_label',
 'basket_hint', 'scopeLabel', 'category_label'
];
const COUPON_TEXT_KEYS = ['title', 'label', 'terms', 'reason', 'scopeLabel', 'expiry_label', 'basket_hint'];

function checkValue(state, path, value, context = {}) {
 if (typeof value !== 'string' || !value.trim()) return;
 state.checked += 1;
 if (!copyGate(value, context)) {
  state.violations.push({path, text: value, reason: 'COPY_GATE_FAILED'});
 }
}

function checkObjectFields(state, obj, path, keys, context = {}) {
 if (!obj || typeof obj !== 'object') return;
 for (const key of keys) {
  if (typeof obj[key] === 'string') checkValue(state, `${path}.${key}`, obj[key], context);
 }
}

function checkLineGroups(state, groups, basePath) {
 if (!groups || typeof groups !== 'object') return;
 for (const [groupKey, entries] of Object.entries(groups)) {
  if (!Array.isArray(entries)) continue;
  entries.forEach((entry, index) => {
   if (typeof entry === 'string') checkValue(state, `${basePath}.${groupKey}[${index}]`, entry);
   else if (typeof entry?.text === 'string') checkValue(state, `${basePath}.${groupKey}[${index}].text`, entry.text);
  });
 }
}

function sourcePriceContext(entry, snapshot) {
 const first = entry?.sources?.length === 1 ? entry.sources[0] : null;
 const item = first && snapshot?.shelves?.find(shelf => shelf.id === first.shelfId)?.items?.find(row => row.id === first.itemId);
 return {
  price_by_platform: item?.price_by_platform,
  goPaths: entry?.template === 'groupBuy2x' ? (entry.sources ?? []).map(row => row?.goPath).filter(Boolean) : []
 };
}

export function auditSnapshotCopy(snapshot) {
 if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.shelves)) {
  throw Error('COPY_AUDIT_SNAPSHOT_INVALID');
 }
 const state = {checked: 0, violations: []};

 snapshot.shelves.forEach((shelf, sIdx) => {
  const shelfPath = `shelves[${sIdx}:${shelf?.id ?? 'unknown'}]`;
  checkValue(state, `${shelfPath}.title`, shelf?.title);
  checkValue(state, `${shelfPath}.emptyReason`, shelf?.emptyReason);
  (shelf?.items ?? []).forEach((item, iIdx) => {
   const itemPath = `${shelfPath}.items[${iIdx}]`;
   const ctx = item?.price_by_platform ? {price_by_platform: item.price_by_platform} : {};
   checkObjectFields(state, item, itemPath, ITEM_TEXT_KEYS, ctx);
   checkValue(state, `${itemPath}.decision.label`, item?.decision?.label, ctx);
   checkValue(state, `${itemPath}.decision.reason`, item?.decision?.reason, ctx);
   checkValue(state, `${itemPath}.budget_badge.label`, item?.budget_badge?.label, ctx);
   checkValue(state, `${itemPath}.priceIntegrityBadge.label`, item?.priceIntegrityBadge?.label, ctx);
   checkObjectFields(state, item?.best_coupon, `${itemPath}.best_coupon`, COUPON_TEXT_KEYS, ctx);
  });
 });

 if (snapshot.bestCouponByBasket && typeof snapshot.bestCouponByBasket === 'object') {
  for (const [basket, platforms] of Object.entries(snapshot.bestCouponByBasket)) {
   if (!platforms || typeof platforms !== 'object') continue;
   for (const [platform, cell] of Object.entries(platforms)) {
    checkValue(state, `bestCouponByBasket.${basket}.${platform}.reason`, cell?.reason);
   }
  }
 }

 if (snapshot.copy && typeof snapshot.copy === 'object') {
  const copy = snapshot.copy;
  checkValue(state, 'copy.hero', copy.hero);
  for (const [key, value] of Object.entries(copy.leads ?? {})) checkValue(state, `copy.leads.${key}`, value);
  for (const [key, entry] of Object.entries(copy.states ?? {})) {
   checkValue(state, `copy.states.${key}.empty`, entry?.empty);
   checkValue(state, `copy.states.${key}.error`, entry?.error);
  }
  for (const [key, value] of Object.entries(copy.buttons ?? {})) checkValue(state, `copy.buttons.${key}`, value);
  for (const [key, card] of Object.entries(copy.cards ?? {})) {
   checkValue(state, `copy.cards.${key}.evidence`, card?.evidence);
   checkValue(state, `copy.cards.${key}.reason`, card?.reason);
  }
  (copy.tips ?? []).forEach((tip, index) => {
   const tipPath = `copy.tips[${index}]`;
   const ctx = sourcePriceContext(tip, snapshot);
   checkValue(state, `${tipPath}.text`, tip?.text, ctx);
   checkValue(state, `${tipPath}.badge`, tip?.badge, ctx);
   checkValue(state, `${tipPath}.headline`, tip?.headline, ctx);
   (tip?.steps ?? []).forEach((step, stepIndex) => checkValue(state, `${tipPath}.steps[${stepIndex}]`, step, ctx));
  });
  for (const [key, entry] of Object.entries(copy.blockLeads ?? {})) {
   checkValue(state, `copy.blockLeads.${key}.text`, entry?.text, sourcePriceContext(entry, snapshot));
  }
  checkLineGroups(state, copy.danangRhythm, 'copy.danangRhythm');
  checkLineGroups(state, copy.bookLines, 'copy.bookLines');
  checkLineGroups(state, copy.upgrade, 'copy.upgrade');
  checkLineGroups(state, copy.cardPdp, 'copy.cardPdp');
 }

 (snapshot.productDetails ?? []).forEach((detail, index) => {
  const path = `productDetails[${index}]`;
  const ctx = detail?.price_by_platform ? {price_by_platform: detail.price_by_platform} : {};
  checkObjectFields(state, detail, path, ['title', 'reason', 'evidence_label', 'saving_label'], ctx);
  checkValue(state, `${path}.decision.label`, detail?.decision?.label, ctx);
  checkValue(state, `${path}.decision.reason`, detail?.decision?.reason, ctx);
  checkObjectFields(state, detail?.best_coupon, `${path}.best_coupon`, COUPON_TEXT_KEYS, ctx);
  for (const listKey of ['highlights', 'pros', 'cons']) {
   (detail?.[listKey] ?? []).forEach((line, lIdx) => checkValue(state, `${path}.${listKey}[${lIdx}]`, line, ctx));
  }
 });

 (snapshot.books ?? []).forEach((book, index) => {
  checkObjectFields(state, book, `books[${index}]`, ['title', 'author_line', 'read_when', 'reason']);
 });
 (snapshot.themeCombos ?? []).forEach((combo, index) => {
  checkObjectFields(state, combo, `themeCombos[${index}]`, ['title', 'subtitle', 'reason']);
 });
 (snapshot.danangMenu ?? []).forEach((row, index) => {
  checkObjectFields(state, row, `danangMenu[${index}]`, ['name', 'title', 'category_label', 'address', 'reason']);
 });
 (snapshot.danangLandmarks ?? []).forEach((row, index) => {
  checkObjectFields(state, row, `danangLandmarks[${index}]`, ['name', 'title', 'caption']);
 });
 (snapshot.listingOffers ?? []).forEach((row, index) => {
  checkObjectFields(state, row, `listingOffers[${index}]`, ['title', 'title_short', 'reason', 'label', 'saving_label']);
 });
 (snapshot.walletPromos ?? []).forEach((row, index) => {
  checkObjectFields(state, row, `walletPromos[${index}]`, ['title', 'subtitle', 'terms', 'label', 'reason']);
 });
 if (snapshot.swipeDecks && typeof snapshot.swipeDecks === 'object') {
  for (const [deckKey, deck] of Object.entries(snapshot.swipeDecks)) {
   checkValue(state, `swipeDecks.${deckKey}.title`, deck?.title);
   const cards = Array.isArray(deck) ? deck : Array.isArray(deck?.cards) ? deck.cards : [];
   cards.forEach((card, cIdx) => {
    checkValue(state, `swipeDecks.${deckKey}[${cIdx}].title`, card?.title);
    for (const [field, entry] of Object.entries(card?.copy ?? {})) {
     checkValue(state, `swipeDecks.${deckKey}[${cIdx}].copy.${field}`, entry?.text);
    }
   });
  }
 }
 checkValue(state, 'cinemaBlock.title', snapshot.cinemaBlock?.title);

 const status = state.checked > 0 && state.violations.length === 0 ? 'PASS' : 'FAIL';
 return {
  status,
  checked: state.checked,
  violation_count: state.violations.length,
  violations: state.violations,
  ...(state.checked === 0 ? {reason: 'ZERO_STRINGS_CHECKED'} : {})
 };
}

const BANK_SAMPLE_VALUES = Object.freeze({
 block: 'Deal đáng tiền',
 event: '11.11',
 basket: '300.000đ',
 platform: 'Shopee',
 code: 'SAVE20',
 saving: '20.000đ',
 remaining: '280.000đ',
 title: 'Bình giữ nhiệt',
 payment: 'VNPAY',
 percent: '15',
 price: '199.000đ',
 cap: '30.000đ',
 minimum: '150.000đ',
 extra: '50.000đ',
 total: '280.000đ',
 scope: 'Áp toàn sàn.',
 first: '140.000đ',
 second: '140.000đ',
 productUrl: 'https://jayt43.com/go/snapshot-p1',
 couponUrl: 'https://jayt43.com/go/snapshot-c1',
 label: 'shopee.vn',
 original: '250.000đ',
 prices: '199.000đ - 219.000đ',
 pct: '15'
});

export function auditCopyBank() {
 const templateKeys = [
  ...Object.keys(LEAD_BANK).map(key => `lead:${key}`),
  ...Object.keys(TIP_BANK),
  'basketFiller', 'groupBuy2x',
  'hero:morning', 'hero:neutral',
  'swipe:title', 'swipe:price', 'swipe:venuePrice', 'swipe:source',
  'evidence:original', 'evidence:min30', 'evidence:cross_platform', 'evidence:drop_week', 'evidence:declared'
 ];
 const violations = [];
 let checked = 0;

 for (const key of templateKeys) {
  const list = templateBank(key) ?? [];
  list.forEach((pattern, variant) => {
   checked += 1;
   const slots = [...pattern.matchAll(/\{(\w+)\}/g)].map(match => match[1]);
   const values = Object.fromEntries(slots.map(slot => [slot, BANK_SAMPLE_VALUES[slot]]));
   const rendered = renderCopy(key, variant, values);
   const goPaths = key === 'groupBuy2x' ? ['/go/snapshot-p1', '/go/snapshot-c1'] : [];
   const context = {goPaths};
   const entry = {template: key, variant, values, text: rendered, sources: goPaths.map(goPath => ({goPath}))};
   const ok = typeof rendered === 'string' && copyGate(rendered, context) && toneGate(rendered, context) &&
    (key === 'swipe:title' || viGate(rendered)) && rewriteGate(entry, {shelves: []});
   if (!ok) {
    violations.push({path: `copy-bank:${key}[${variant}]`, text: rendered ?? pattern, reason: 'TEMPLATE_GATE_FAILED'});
   }
  });
 }

 for (const [name, bank] of [['CABINET_STATES', CABINET_STATES], ['SHELF_STATES', SHELF_STATES]]) {
  for (const [key, text] of Object.entries(bank)) {
   checked += 1;
   if (!copyGate(text) || !toneGate(text) || !viGate(text)) {
    violations.push({path: `copy-bank:${name}.${key}`, text, reason: 'STATE_COPY_GATE_FAILED'});
   }
  }
 }

 return {
  status: checked > 0 && violations.length === 0 ? 'PASS' : 'FAIL',
  checked,
  violation_count: violations.length,
  violations
 };
}

export function auditLabelGenerators({now = Date.parse('2026-11-15T03:00:00Z')} = {}) {
 const state = {checked: 0, violations: []};
 const isoNow = new Date(now).toISOString();
 const today = isoNow.slice(0, 10);
 const tomorrow = new Date(now + 86400000).toISOString().slice(0, 10);
 const plus3d = new Date(now + 3 * 86400000).toISOString().slice(0, 10);

 for (const amount of [30000, 50000, 80000, 100000, 250000, 500000, 800000, 1000000]) {
  checkValue(state, `budgetBadge(${amount})`, budgetBadge(amount)?.label);
 }
 checkValue(state, 'couponExpiryLabel(today)', couponExpiryLabel(today, isoNow)?.label);
 checkValue(state, 'couponExpiryLabel(soon)', couponExpiryLabel(plus3d, isoNow)?.label);
 for (const cuisine of ['vietnamese', 'seafood', 'noodle', 'pho', 'bun', 'mi_quang', 'other']) {
  checkValue(state, `categoryLabel(food,${cuisine})`, categoryLabel('food', {cuisine}));
 }
 for (const cat of ['cafe', 'cinema', 'bookstore', 'other']) {
  checkValue(state, `categoryLabel(${cat})`, categoryLabel(cat));
 }
 checkValue(state, 'friendlySaving', friendlySaving({priceVnd: 120000, listPriceVnd: 180000})?.label);
 checkValue(state, 'eventDateLabel', eventDateLabel(today, tomorrow, new Date(now))?.label);
 checkValue(state, 'BASKET_EMPTY_REASON_CLEAN', BASKET_EMPTY_REASON_CLEAN);
 const entertainment = buildEntertainmentInventory({}, {now, fixtureOnly: true});
 checkValue(state, 'entertainment.cinemaBlock.title', entertainment?.cinemaBlock?.title);

 return {
  status: state.checked > 0 && state.violations.length === 0 ? 'PASS' : 'FAIL',
  checked: state.checked,
  violation_count: state.violations.length,
  violations: state.violations
 };
}

export function auditAllCopy(snapshot, options = {}) {
 const snap = auditSnapshotCopy(snapshot);
 const bank = auditCopyBank();
 const labels = auditLabelGenerators(options);
 const checked = snap.checked + bank.checked + labels.checked;
 const violation_count = snap.violation_count + bank.violation_count + labels.violation_count;
 const status = snap.status === 'PASS' && bank.status === 'PASS' && labels.status === 'PASS' && checked > 0 ? 'PASS' : 'FAIL';
 return {status, checked, violation_count, snapshot: snap, copyBank: bank, labelGenerators: labels};
}
