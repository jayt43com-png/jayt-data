// V2-11150: Tiki "deal soc" from JayT's own price history. A product whose price today is far below ITS OWN 30-day median is a shock deal; the history only holds ids, prices and the AccessTrade link,
// so the record (name, picture, stock, rating, sales) is completed from Tiki's public product API before it goes through the usual redirect/picture/evidence gates. Nothing is guessed:
// no >=7 days of history, a price that does not match Tiki today, an unavailable product, a price floor (<35% of the median = unit error / glitch) or no rating/sales proof -> not a candidate.
const DAY = 86400000, OFFSET = 7 * 3600000, vnDay = ms => Math.floor((ms + OFFSET) / DAY);
export const SHOCK = Object.freeze({minDays: 7, minPriorDays: 6, maxRatio: 0.8, shockRatio: 0.7, floorRatio: 0.35, minGapVnd: 10000, windowDays: 30, freshHours: 72});
const DEEP = /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/4348614231480407268\?url=([^&]+)$/;
const productUrl = link => { const m = DEEP.exec(link ?? ''); if (!m) return null; try { return decodeURIComponent(m[1]); } catch { return null; } };
export const tikiIds = url => { const m = /^https:\/\/tiki\.vn\/[a-z0-9-]+-p(\d+)\.html\?spid=(\d+)$/.exec(url ?? ''); return m ? {productId: m[1], spid: m[2]} : null; };

// rows: lines of state/price-history/tiki.jsonl. Returns candidates ranked by how deep the drop is (ratio ascending), at most `limit`.
export function shockCandidates(rows, {now = Date.now(), limit = 80} = {}) {
 const byItem = new Map(), held = {}, hold = reason => { held[reason] = (held[reason] ?? 0) + 1; };
 for (const row of rows ?? []) {
  const at = Date.parse(row?.observed_at), price = Number(row?.price_vnd);
  if (row?.fixtureOnly || row?.platform !== 'tiki' || !Number.isSafeInteger(price) || price <= 0 || !(at <= now && now - at <= SHOCK.windowDays * DAY)) continue;
  if (!byItem.has(row.item_id)) byItem.set(row.item_id, []);
  byItem.get(row.item_id).push({at, price, link: row.source});
 }
 const out = [];
 for (const [item, points] of byItem) {
  points.sort((a, b) => a.at - b.at);
  const last = points.at(-1);
  if (now - last.at > SHOCK.freshHours * 3600000) { hold('STALE'); continue; }
  const days = new Map();
  for (const point of points) { const d = vnDay(point.at); if (!days.has(d) || point.price < days.get(d).price) days.set(d, point); }
  if (days.size < SHOCK.minDays) { hold('HISTORY_UNDER_7_DAYS'); continue; }
  const today = vnDay(last.at), prior = [...days.entries()].filter(([d]) => d < today).map(([, p]) => p).sort((a, b) => a.price - b.price);
  if (prior.length < SHOCK.minPriorDays) { hold('PRIOR_DAYS_UNDER_6'); continue; }
  const median = prior[Math.floor(prior.length / 2)], cur = last.price, ratio = cur / median.price;
  if (!(ratio <= SHOCK.maxRatio) || median.price - cur < SHOCK.minGapVnd) { hold('NOT_DEEP_ENOUGH'); continue; }
  if (ratio < SHOCK.floorRatio) { hold('PRICE_FLOOR_SUSPECT'); continue; }
  const url = productUrl(last.link), ids = tikiIds(url);
  if (!ids) { hold('NO_AFFILIATE_PRODUCT_URL'); continue; }
  out.push({item_id: item, ...ids, product_url: url, aff_link: last.link, price: cur, observed_at: new Date(last.at).toISOString(), median: median.price, median_at: new Date(median.at).toISOString(),
   ratio, days: days.size, shock: ratio <= SHOCK.shockRatio});
 }
 out.sort((a, b) => a.ratio - b.ratio || a.item_id.localeCompare(b.item_id));
 return {candidates: out.slice(0, limit), held, considered: byItem.size};
}

// product: JSON of https://tiki.vn/api/v2/products/<id>?spid=<spid>. Returns {ok, record} or {ok:false, reason}.
export function tikiShockRecord(candidate, product, {observedAt = new Date().toISOString()} = {}) {
 const no = reason => ({ok: false, reason});
 if (!product || typeof product !== 'object') return no('NO_PRODUCT');
 const price = Number(product.price), name = String(product.name ?? '').replace(/\s+/g, ' ').trim();
 if (!name || product.inventory_status !== 'available') return no('NOT_AVAILABLE');
 // Today's Tiki price must still be the price the history saw (within 2%, never higher): a stale history point is not a deal.
 if (!Number.isSafeInteger(price) || price > candidate.price * 1.02 || price < candidate.price * 0.98) return no('PRICE_NOT_CURRENT');
 const rating = Number(product.rating_average), reviews = Number(product.review_count), sold = Number(product.quantity_sold?.value ?? 0);
 if (!((rating >= 4 && reviews >= 3) || sold >= 20)) return no('NO_RATING_OR_SALES_PROOF');
 if (rating > 0 && rating < 3.5) return no('LOW_RATING');
 const image = product.images?.[0]?.base_url ?? null;
 if (typeof image !== 'string' || !/^https:\/\/salt\.tikicdn\.com\//.test(image)) return no('NO_FEED_IMAGE');
 const listing = candidate.median;
 return {ok: true, record: {domain: 'tiki.vn', product_id: '62_' + candidate.spid, product_url: candidate.product_url, name, category: null, price_vnd: price, listing_price_vnd: listing, discount_rate: Math.round((1 - price / listing) * 100),
  campaign: 'tikivn', promotion: null, image, affiliate_url: candidate.aff_link, source_updated_at: observedAt, observed_at: observedAt, listingPrice: listing, salePrice: price,
  discountEvidence: {basis: 'HISTORICAL_SELF_OBSERVED', listingPrice: listing, salePrice: price, observedAt, source_updated_at: observedAt, source_kind: 'SELF_OBSERVED_PRICE_HISTORY', source_url: candidate.aff_link, historicalObservedAt: candidate.median_at},
  discountEvidenceState: {status: 'AVAILABLE', reason: null}, rating_avg: rating || null, review_count: reviews || null, sold: sold || null,
  // Same sourced shape the feed rows carry: rating, review count and sales are only shown when they come with the product URL and the observation time.
  marketplaceEvidence: {productId: 'tiki:tiki.vn:62_' + candidate.spid, sourceUrl: candidate.product_url, observedAt, ...(rating > 0 && reviews > 0 ? {rating: {value: rating, max: 5, count: reviews}} : {}), ...(sold > 0 ? {sold} : {})},
  id: 'tiki.vn:62_' + candidate.spid, platform: 'tiki', fixtureOnly: false, shock: candidate.shock}};
}
