import {feedPriceEvidence} from './feed-price-evidence.mjs';

// Shopee deals from JayT's own price history (the AT feed has no list price: discount=0).
// A product is a deal only when today's price is at least 20% below a HIGHER price JayT itself observed on an EARLIER Vietnam day within 30 days.
// Nothing here guesses: no earlier higher point -> no deal.
const DAY = 86400000, VN_OFFSET = 7 * 3600000, WINDOW_DAYS = 30, MIN_DROP_PERCENT = 20, PRICE_CEILING = 30_000_000;
const vnDay = ms => Math.floor((ms + VN_OFFSET) / DAY);
const integer = value => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : null; };

// points: [{item_id, price_vnd, observed_at}] (lines of state/price-history/shopee.jsonl). rows: raw AT datafeed rows seen in this run.
export function shopeeHistoryDeals(rows, points, {now = Date.now(), observedAt = new Date(now).toISOString()} = {}) {
 const byId = new Map();
 for (const point of points ?? []) {
  const at = Date.parse(point?.observed_at), price = integer(point?.price_vnd);
  if (!point?.item_id || !price || !Number.isFinite(at) || at > now || now - at > WINDOW_DAYS * DAY) continue;
  if (!byId.has(point.item_id)) byId.set(point.item_id, []);
  byId.get(point.item_id).push({at, price, source_kind: point.source_kind, source_url: point.source_url});
 }
 const records = [], held = {};
 const hold = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 const today = vnDay(now);
 for (const row of rows ?? []) {
  const sku = String(row?.sku ?? String(row?.product_id ?? '').split('_').pop() ?? '').trim(), id = 'shopee:' + sku;
  const price = integer(row?.price), history = byId.get(id) ?? [];
  if (!/^\d{3,}$/.test(sku) || !price || price > PRICE_CEILING) { hold('ROW_INVALID'); continue; }
  const earlier = history.filter(point => vnDay(point.at) < today && point.price > price);
  if (!earlier.length) { hold('NO_EARLIER_HIGHER_PRICE'); continue; }
  const base = earlier.reduce((best, point) => point.price > best.price || point.price === best.price && point.at > best.at ? point : best);
  const evidence = feedPriceEvidence({sale: price, observedAt, sourceUpdatedAt: observedAt, sourceUrl: base.source_url, sourceKind: 'SELF_OBSERVED_PRICE_HISTORY',
   historicalListing: base.price, historicalObservedAt: new Date(base.at).toISOString()});
  if (evidence.discountEvidenceState.status !== 'AVAILABLE') { hold(evidence.discountEvidenceState.reason); continue; }
  const link = row.aff_link ?? row.affiliate_url;
  records.push({domain: 'shopee.vn', product_id: row.product_id, name: row.name, category: row.cate || null, price_vnd: price, listing_price_vnd: base.price,
   discount_rate: Math.round((1 - price / base.price) * 100), campaign: 'shopee', promotion: null, image: row.image, affiliate_url: link,
   shop_name: row.shop_name ?? null, source_updated_at: observedAt, observed_at: observedAt, listingPrice: evidence.listingPrice, salePrice: evidence.salePrice,
   discountEvidence: {...evidence.discountEvidence, price_vnd: price, listing_price_vnd: base.price}, discountEvidenceState: evidence.discountEvidenceState,
   id, platform: 'shopee', fixtureOnly: false});
 }
 return {records, held, rowsSeen: (rows ?? []).length, productsWithHistory: byId.size};
}

export {MIN_DROP_PERCENT};
