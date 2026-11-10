import {itemPrice, matchCoupons} from './coupon-matcher.mjs';
import {prepareOffer, platformKey} from './fair-ranking.mjs';
import {sourceTime} from './data-window.mjs';
import {entertainmentAction} from './entertainment-links.mjs';
import {copyGate, honestyGate, copyDeadline} from './copy-gate.mjs';
import {renderCopy} from './copy-bank.mjs';

const cash = value => new Intl.NumberFormat('vi-VN').format(value) + 'đ';
const key = row => platformKey(row) + ':' + row.id;
const shopKey = row => /^(?!0+$)\S+$/u.test(String(row.shop_id ?? '')) ? String(row.shop_id) : null;
const quantityAllowed = (row, quantity) => [row.stock, row.max_quantity].every(value => value == null || Number.isSafeInteger(value) && value >= quantity);
// An explicit, narrow category list; titles alone never establish essential goods.
const essential = row => copyGate(row.name) && /^(nhu yếu phẩm|hàng tiêu dùng|đồ gia dụng|chăm sóc nhà cửa|vệ sinh cá nhân|groceries|household essentials)$/iu.test(row.category?.trim() ?? '');
const pricedBasket = (row, amount) => ({...row, observedPrice: amount, price_vnd: amount, priceVnd: amount, salePrice: amount});
const discount = (row, coupons, amount, options) => matchCoupons(pricedBasket(row, amount), coupons, options).applicable[0];
const goUrl = path => 'https://jayt43.com' + path;
const zaloShareUrl = (text, path) => 'https://zalo.me/share?url=' + encodeURIComponent(goUrl(path)) + '&text=' + encodeURIComponent(text);

function evidence(row, options) {
 const prepared = prepareOffer(row, options).record;
 if (!prepared || !itemPrice(prepared) || prepared.in_stock === false || !quantityAllowed(prepared, 1)) return null;
 const expiry = Math.min(sourceTime(prepared.observed_at) + 72 * 3600000,
  ...[prepared.expires_at, prepared.expiresAt, prepared.conservative_time_window?.stop_display_at].filter(Boolean).map(sourceTime));
 if (!(expiry > options.now)) return null;
 const action = entertainmentAction(prepared.product_url, {...options, fixtureOnly: prepared.fixtureOnly === true});
 const route = options.links?.find(link => link.goPath === action.href);
 if (!route || route.aff_link !== prepared.aff_link) return null;
 return {row: prepared, item: {id: key(prepared), goPath: action.href, status: 'AVAILABLE',
  source: {label: new URL(prepared.product_url).hostname, checkedAt: prepared.observed_at, goPath: action.href},
  expiresAt: new Date(expiry).toISOString()}};
}

function publishOffer(offer, rows, coupon, options, group = false) {
 const destination = coupon.product_url || coupon.source_url;
 const action = entertainmentAction(destination, {...options, fixtureOnly: rows[0].row.fixtureOnly === true});
 const route = options.links?.find(link => link.goPath === action.href);
 const affiliate = coupon.aff_link || coupon.affiliate_url || coupon.affiliateUrl;
 if (!route || route.aff_link !== (options.goRoutes?.[affiliate] || affiliate)) return null;
 const couponItem = {id: 'coupon:' + key(coupon), goPath: action.href, status: 'AVAILABLE',
  source: {label: new URL(destination).hostname, checkedAt: coupon.observed_at, goPath: action.href},
  expiresAt: new Date(Math.min(sourceTime(coupon.expires_at), sourceTime(coupon.stop_display_at),
   sourceTime(coupon.observed_at) + 72 * 3600000)).toISOString()};
 const copyEvidence = {generatedAt: new Date(options.now).toISOString(), shelves: [{id: 'basket-evidence',
  items: [...rows.map(row => row.item), couponItem]}]};
 const sources = copyEvidence.shelves[0].items.map(item => ({shelfId: 'basket-evidence', itemId: item.id, ...item.source}));
 const values = group ? {title: rows[0].row.name, total: cash(offer.netOutOfPocket), first: cash(offer.shares[0]), second: cash(offer.shares[1]), saving: cash(offer.couponDiscount)} :
  {title: offer.filler.name, extra: cash(offer.filler.price), total: cash(offer.netOutOfPocket), saving: cash(offer.savingVsBuyingOne)};
 values.scope = coupon.scope === 'shop' ? 'Chỉ áp cho shop này.' : 'Mã toàn sàn.';
 if (group) Object.assign(values, {code: coupon.code, productUrl: goUrl(rows[0].item.goPath), couponUrl: goUrl(action.href)});
 const template = group ? 'groupBuy2x' : 'basketFiller';
 const copy = {id: template + ':' + key(rows[0].row) + ':' + coupon.id, template, variant: 0, values,
  text: renderCopy(template, 0, values), sources,
  checkedAt: new Date(Math.min(...sources.map(source => sourceTime(source.checkedAt)))).toISOString(),
  expiresAt: new Date(Math.min(copyDeadline(template, options.now), ...copyEvidence.shelves[0].items.map(item => sourceTime(item.expiresAt)))).toISOString()};
 if (!honestyGate(copy, {snapshot: copyEvidence, now: options.now})) return null;
 return {...offer, coupon: {id: coupon.id, code: coupon.code, scope: coupon.scope, goPath: action.href}, copy, copyEvidence,
  expiresAt: copy.expiresAt, priceScope: 'ITEM_PRICE_EXCLUDING_SHIPPING',
  ...(group ? {zaloText: copy.text, share: {text: copy.text, goPath: rows[0].item.goPath,
   url: zaloShareUrl(copy.text, rows[0].item.goPath)}} : {})};
}

// All computations use captured unit prices and one eligible code, never cashback
// or assumed shipping. Missing redirect captures or unknown terms fail closed.
export function calculateBasketOffers(item, options = {}) {
 options = {...options, now: options.now ?? Date.now()};
 const empty = {basketFiller: null, groupBuyOffer: null}, base = evidence(item, options);
 if (!base) return empty;
 const price = itemPrice(base.row), coupons = [...(item.suggestedCoupons || []), ...(options.coupons || [])];
 const single = options.singleFinalPrice ?? price - (discount(base.row, coupons, price, options)?.discount_vnd ?? 0);
 const targets = coupons.filter(coupon => Number.isSafeInteger(coupon?.classification?.minimum_spend) && coupon.classification.minimum_spend > price);
 if (!targets.length) return empty;
 const fillers = (options.records || []).filter(row => row && key(row) !== key(item) && essential(row) &&
  platformKey(row) === platformKey(item) && shopKey(item) !== null && shopKey(row) === shopKey(item) &&
  (row.fixtureOnly === true) === (item.fixtureOnly === true)).map(row => evidence(row, options)).filter(Boolean);
 const candidates = [], groups = [];
 for (const coupon of targets) {
  if (!quantityAllowed({max_quantity: coupon.max_quantity}, 2)) continue;
  const gap = coupon.classification.minimum_spend - price;
  if (gap >= 5000 && gap <= 100000) for (const filler of fillers) {
   const amount = price + itemPrice(filler.row);
   if (!Number.isSafeInteger(amount)) continue;
   const match = discount(base.row, [coupon], amount, options);
   // Every line must satisfy category/shop/product restrictions for this code.
   if (!match || !discount(filler.row, [coupon], amount, options)) continue;
   const netOutOfPocket = amount - match.discount_vnd;
   if (netOutOfPocket <= 0 || netOutOfPocket >= single) continue;
   const offer = publishOffer({gap, subtotal: amount, couponDiscount: match.discount_vnd, netOutOfPocket,
    buyingOne: price, buyingOneAfterCoupon: single, savingVsBuyingOne: price - netOutOfPocket,
    CHEAPER_THAN_BUYING_ONE: netOutOfPocket < price,
    filler: {id: filler.row.id, name: filler.row.name, platform: platformKey(filler.row), price: itemPrice(filler.row), goPath: filler.item.goPath}},
   [base, filler], coupon, options);
   if (offer) candidates.push(offer);
  }
  const amount = price * 2;
  if (!Number.isSafeInteger(amount) || !quantityAllowed(base.row, 2)) continue;
  const match = discount(base.row, [coupon], amount, options);
  if (!match || amount - match.discount_vnd <= 0 || amount - match.discount_vnd >= single * 2) continue;
  const netOutOfPocket = amount - match.discount_vnd;
  const offer = publishOffer({kind: 'groupBuy2x', quantity: 2, product: {id: item.id, name: item.name, platform: platformKey(item), goPath: base.item.goPath},
   subtotal: amount, couponDiscount: match.discount_vnd, netOutOfPocket, buyingOne: price, buyingOneAfterCoupon: single,
   shares: [Math.floor(netOutOfPocket / 2), Math.ceil(netOutOfPocket / 2)],
   savingVsBuyingSeparately: single * 2 - netOutOfPocket}, [base], coupon, options, true);
  if (offer) groups.push(offer);
 }
 const rank = (a, b) => a.netOutOfPocket - b.netOutOfPocket || String(a.coupon.id).localeCompare(String(b.coupon.id)) || String(a.filler?.id).localeCompare(String(b.filler?.id));
 const seen = new Set(), fillerCandidates = candidates.sort(rank).filter(offer => !seen.has(offer.filler.id) && seen.add(offer.filler.id)).slice(0, 2);
 return {basketFiller: fillerCandidates.length ? {...fillerCandidates[0], fillerCandidates} : null,
  groupBuyOffer: groups.sort(rank)[0] ?? null};
}

export function currentBasketOffer(offer, {now = Date.now(), links = [], fixtureOnly = false} = {}) {
 if (!offer || ![offer.subtotal, offer.couponDiscount, offer.netOutOfPocket].every(value => Number.isSafeInteger(value) && value >= 0) ||
  offer.netOutOfPocket <= 0 || !['shop', 'toan_san'].includes(offer.coupon?.scope) ||
  offer.subtotal - offer.couponDiscount !== offer.netOutOfPocket || !(sourceTime(offer.expiresAt) > now) ||
  ![offer.buyingOne, offer.buyingOneAfterCoupon].every(value => Number.isSafeInteger(value) && value > 0) ||
  offer.buyingOneAfterCoupon > offer.buyingOne || offer.couponDiscount <= 0 ||
  !honestyGate(offer.copy, {snapshot: offer.copyEvidence, now}) ||
  offer.copy.values.total !== cash(offer.netOutOfPocket) ||
  offer.copy.values.scope !== (offer.coupon.scope === 'shop' ? 'Chỉ áp cho shop này.' : 'Mã toàn sàn.') ||
  (offer.filler ? offer.CHEAPER_THAN_BUYING_ONE !== true || !Number.isSafeInteger(offer.gap) || offer.gap < 5000 || offer.gap > 100000 ||
   !Number.isSafeInteger(offer.filler.price) || offer.filler.price <= 0 ||
   offer.subtotal !== offer.buyingOne + offer.filler.price || offer.netOutOfPocket >= offer.buyingOneAfterCoupon ||
   offer.savingVsBuyingOne !== offer.buyingOne - offer.netOutOfPocket || offer.copy.values.extra !== cash(offer.filler.price) || offer.copy.values.title !== offer.filler.name ||
   offer.copy.values.saving !== cash(offer.savingVsBuyingOne) :
   offer.quantity !== 2 || offer.subtotal !== offer.buyingOne * 2 || offer.netOutOfPocket >= offer.buyingOneAfterCoupon * 2 ||
   offer.savingVsBuyingSeparately !== offer.buyingOneAfterCoupon * 2 - offer.netOutOfPocket ||
   offer.shares?.length !== 2 || offer.shares[0] !== Math.floor(offer.netOutOfPocket / 2) || offer.shares[1] !== Math.ceil(offer.netOutOfPocket / 2) ||
   offer.shares[0] + offer.shares[1] !== offer.netOutOfPocket || offer.copy.values.first !== cash(offer.shares[0]) ||
   offer.copy.values.second !== cash(offer.shares[1]) || offer.copy.values.saving !== cash(offer.couponDiscount) ||
   offer.zaloText !== offer.copy.text || offer.copy.values.title !== offer.product?.name || offer.share?.text !== offer.copy.text || offer.share?.goPath !== offer.product?.goPath ||
   offer.copy.values.code !== offer.coupon.code || offer.copy.values.productUrl !== goUrl(offer.product?.goPath) ||
   offer.copy.values.couponUrl !== goUrl(offer.coupon.goPath) || offer.share?.url !== zaloShareUrl(offer.zaloText, offer.product?.goPath)) ||
  [offer.coupon?.goPath, offer.filler?.goPath ?? offer.product?.goPath].some(path => !offer.copy.sources.some(source => source.goPath === path)) ||
  offer.copy.sources.some(source => {
   const route = links.find(link => link.goPath === source.goPath);
   return !route || entertainmentAction(route.destination_url, {links, now, fixtureOnly}).href !== source.goPath;
  })) return null;
 if (offer.fillerCandidates && (offer.fillerCandidates.length > 2 ||
  new Set(offer.fillerCandidates.map(candidate => candidate.filler?.id)).size !== offer.fillerCandidates.length)) return null;
 return {...offer, ...(offer.fillerCandidates ? {fillerCandidates: offer.fillerCandidates.map(candidate =>
  currentBasketOffer(candidate, {now, links, fixtureOnly})).filter(Boolean)} : {})};
}
