import {feedPriceEvidence} from './feed-price-evidence.mjs';

// Shopee deals from JayT's own price history (the AT feed has no list price: discount=0).
// A product is a deal only when today's price is at least 20% below a HIGHER price JayT itself observed on an EARLIER Vietnam day within 30 days.
// Nothing here guesses: no earlier higher point -> no deal.
const DAY = 86400000, VN_OFFSET = 7 * 3600000, WINDOW_DAYS = 30, MIN_DROP_PERCENT = 20, PRICE_CEILING = 30_000_000;
const vnDay = ms => Math.floor((ms + VN_OFFSET) / DAY);
const integer = value => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : null; };

// points: [{item_id, price_vnd, observed_at}] (lines of state/price-history/shopee.jsonl). rows: raw AT datafeed rows seen in this run.
export function shopeeHistoryDeals(rows, points, {now = Date.now(), observedAt = new Date(now).toISOString(), platform = 'shopee', domain = 'shopee.vn'} = {}) {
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
  const sku = String(row?.sku ?? String(row?.product_id ?? '').split('_').pop() ?? '').trim(), id = platform + ':' + sku;
  const price = integer(row?.price), history = byId.get(id) ?? [];
  if (!/^\d{3,}$/.test(sku) || !price || price > PRICE_CEILING) { hold('ROW_INVALID'); continue; }
  const earlier = history.filter(point => vnDay(point.at) < today && point.price > price);
  if (!earlier.length) { hold('NO_EARLIER_HIGHER_PRICE'); continue; }
  const base = earlier.reduce((best, point) => point.price > best.price || point.price === best.price && point.at > best.at ? point : best);
  const evidence = feedPriceEvidence({sale: price, observedAt, sourceUpdatedAt: observedAt, sourceUrl: base.source_url, sourceKind: 'SELF_OBSERVED_PRICE_HISTORY',
   historicalListing: base.price, historicalObservedAt: new Date(base.at).toISOString()});
  if (evidence.discountEvidenceState.status !== 'AVAILABLE') { hold(evidence.discountEvidenceState.reason); continue; }
  const link = row.aff_link ?? row.affiliate_url;
  records.push({domain, product_id: row.product_id, name: row.name, category: row.cate || null, price_vnd: price, listing_price_vnd: base.price,
   discount_rate: Math.round((1 - price / base.price) * 100), campaign: platform, promotion: null, image: row.image, affiliate_url: link,
   shop_name: row.shop_name ?? null, source_updated_at: observedAt, observed_at: observedAt, listingPrice: evidence.listingPrice, salePrice: evidence.salePrice,
   discountEvidence: {...evidence.discountEvidence, price_vnd: price, listing_price_vnd: base.price}, discountEvidenceState: evidence.discountEvidenceState,
   id, platform, fixtureOnly: false});
 }
 return {records, held, rowsSeen: (rows ?? []).length, productsWithHistory: byId.size};
}

export {MIN_DROP_PERCENT};

// TikTok Shop (AT /v1/tiktokshop_product_feeds): only original_price exists (sales_price is empty), so a deal is again a drop against JayT's own earlier observation.
// Junk rows (price 1 dong, 513 million, ranges, no stock) never enter history.
export const TIKTOK_PRICE_FLOOR = 1000;
const TIKTOK_ACCOUNT = '7056405346456083290', TIKTOK_CAMPAIGN = '6648523843406889655';
export function tiktokRows(products) {
 const out = [];
 for (const p of products ?? []) {
  const min = Number(p?.original_price?.minimum_amount), max = Number(p?.original_price?.maximum_amount), id = String(p?.id ?? '');
  let link; try { const u = new URL(p?.detail_link); if (u.protocol !== 'https:' || !/(^|\.)tiktok\.com$/.test(u.hostname)) continue; link = u.href; } catch { continue; }
  if (!/^\d{6,}$/.test(id) || !Number.isSafeInteger(min) || min !== max || min < TIKTOK_PRICE_FLOOR || min > PRICE_CEILING || p.has_inventory !== true || !p.title) continue;
  out.push({sku: id, product_id: id, price: min, name: String(p.title), image: p.main_image_url, cate: p.category_chains?.at(-1)?.local_name ?? null, shop_name: p.shop?.name ?? null,
   url: link, aff_link: `https://go.isclix.com/deep_link/${TIKTOK_ACCOUNT}/${TIKTOK_CAMPAIGN}?url=${encodeURIComponent(link)}`});
 }
 return out;
}