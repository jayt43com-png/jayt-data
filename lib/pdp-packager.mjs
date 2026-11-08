import {canonicalGroupKey, canonicalIdentity} from './canonical-matcher.mjs';
import {prepareOffer, compareCustomerBenefit, fairPlatformInterleave, platformKey} from './fair-ranking.mjs';
import {guardRecord} from './truth-and-affiliate-guard.mjs';
import {freshTime} from './importers/shopee-csv-importer.mjs';
import {expireWalletOffers} from '../scripts/lazada-feed-job.mjs';
import {calculateFinalPrice, compareFinalPrices} from './final-price.mjs';

const plain = value => typeof value === 'string' ? value.replace(/<[^>]*>/g, '').trim() : null;
const money = value => Number.isSafeInteger(value) && value > 0 ? value : null;
const offerKey = record => JSON.stringify([record.platform, record.id]);
export const variantKey = record => JSON.stringify(canonicalIdentity(record).variants);
// A payload is customer-facing: even provenance links must use the validated affiliate.
function publicEvidence(value, affiliate) {
 if (Array.isArray(value)) return value.map(item => publicEvidence(item, affiliate));
 if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, publicEvidence(item, affiliate)]));
 if (typeof value === 'string' && /^(?:https?:|\/go\/)/i.test(value)) return affiliate;
 return value ?? null;
}
function couponsFor(record, options) {
 const now = options.now ?? Date.now(), attached = record.suggestedCoupons || [];
 return [...attached, ...(options.coupons || []).filter(c => c.item_id === record.id || c.product_url && c.product_url === record.product_url)]
  .filter(c => plain(c.code) && plain(c.terms) && freshTime(c.observed_at, now) &&
   Number.isFinite(Date.parse(c.expires_at)) && Date.parse(c.expires_at) > now &&
   (!c.starts_at || Number.isFinite(Date.parse(c.starts_at)) && Date.parse(c.starts_at) <= now) &&
   (!c.platform || platformKey(c) === record.platform) && (!c.item_id || c.item_id === record.id) &&
   (!c.product_url || c.product_url === record.product_url) &&
   guardRecord({...c, platform: record.platform, merchant: record.platform, domain: record.domain}, {...options, now}).status === 'AVAILABLE')
  .filter((c, i, all) => all.findIndex(other => other.code === c.code) === i).slice(0, 5)
  .map(c => ({code: plain(c.code), terms: plain(c.terms), aff_link: c.aff_link || c.affiliate_url,
   observed_at: c.observed_at, expires_at: c.expires_at}));
}
function historyFor(record, options) {
 const now = options.now ?? Date.now(), key = record.variant_key ?? variantKey(record);
 const points = (options.priceObservations || []).filter(point => point.item_id === record.id && point.variant_key === key &&
  money(point.price_vnd) && point.source_kind && point.source_url &&
  /(?:Z|[+-]\d{2}:\d{2})$/.test(point.observed_at || '') && Date.parse(point.observed_at) <= now);
 return points.filter(point => !points.some(other => other.observed_at === point.observed_at && other.price_vnd !== point.price_vnd))
  .filter((point, i, all) => all.findIndex(other => other.observed_at === point.observed_at) === i)
  .sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at)).slice(-10)
  .map(point => ({price: point.price_vnd, observedAt: point.observed_at, sourceKind: point.source_kind, sourceUrl: record.aff_link}));
}
function offerView(record, options) {
 const price = money(record.observedPrice ?? record.price_vnd ?? record.priceVnd ?? record.salePrice);
 const listing = money(record.listingPrice ?? record.listing_price_vnd ?? record.listingPriceVnd);
 const proof = record.discountEvidence;
 const provenDiscount = proof && (proof.observedPrice ?? proof.salePrice) === price && proof.listingPrice === listing &&
  Date.parse(proof.observedAt || proof.observed_at) === Date.parse(record.observed_at);
 return {id: record.id, platform: record.platform, price, priceMin: price ? null : record.priceMin ?? null,
  priceMax: price ? null : record.priceMax ?? null, priceScope: record.priceScope || (price ? 'OBSERVED_PRICE' : 'SOURCE_OFFER_TERMS'),
  listingPrice: price && listing > price && provenDiscount ? listing : null,
  discountEvidence: provenDiscount ? publicEvidence(proof, record.aff_link) : null,
  seller: publicEvidence(record.seller || record.pdp?.seller || null, record.aff_link),
  sellerName: plain(record.sellerName || record.pdp?.sellerName),
  marketplaceEvidence: publicEvidence(record.marketplaceEvidence, record.aff_link),
  metrics: {rating: record.rating ?? null, reviewCount: record.reviewCount ?? record.review_count ?? null,
   productSold: record.productSold ?? record.sold_count ?? null, stock: record.stock ?? null},
  fieldEvidence: publicEvidence(record.fieldEvidence || {}, record.aff_link),
  observedAt: record.observed_at, expiresAt: record.expires_at || record.expiresAt || record.conservative_time_window?.stop_display_at || null,
  aff_link: record.aff_link, publicLinks: {source: record.aff_link, ...record.publicLinks},
  coupons: couponsFor(record, options),
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED'};
}

export function packagePdp(record, options = {}) {
 const prepared = prepareOffer(record, options);
 if (!prepared.record) throw Error(prepared.reason);
 const item = prepared.record, groupKey = canonicalGroupKey(item), seen = new Set();
 const peers = [item, ...(options.records || [])].map(row => prepareOffer(row, options).record)
  .filter(row => row && canonicalGroupKey(row) === groupKey && !seen.has(offerKey(row)) && seen.add(offerKey(row))).sort(compareCustomerBenefit);
 const comparison = peers.map(row => offerView(row, options));
 const history = historyFor(item, options), pdp = item.pdp || {};
 const images = [...new Set([...(item.images || pdp.images || []), item.image].filter(value => typeof value === 'string' &&
  (/^https:\/\//.test(value) || /^assets\/[\w/.-]+$/.test(value))))];
 const wallet = expireWalletOffers(item, {now: options.now ?? Date.now()});
 if (wallet.sourceWalletOffers && wallet.sourceWalletOffers.productId !== item.id) {
  wallet.sourceWalletOffers = null; wallet.walletOffersState = {status: 'HELD', reason: 'WALLET_PRODUCT_MISMATCH'};
 }
 const specs = item.specs || pdp.specifications || [], book = item.book || pdp.book || null;
 const missing = [...new Set([...(pdp.missing || []), ...(!images.length ? ['images'] : []),
  ...(!specs.length && !book ? ['details'] : []), ...(!history.length ? ['priceHistory'] : [])])];
 const payload = {schema: 'jayt-pdp-v1', id: item.id, canonical_group_key: groupKey, variant_key: variantKey(item),
  name: plain(item.name), category: plain(item.category), variant: plain(item.variant), kind: item.kind || 'PRODUCT',
  terms: plain(item.terms), codes: Array.isArray(item.codes) ? item.codes.map(plain).filter(Boolean) : [],
  type: book ? 'BOOK' : item.applicability ? 'PLACE' : 'PRODUCT',
  images, shortDescription: plain(pdp.shortDescription || item.shortDescription),
  specs: publicEvidence(specs, item.aff_link), book: publicEvidence(book, item.aff_link),
  editorialGuide: publicEvidence(item.editorialGuide, item.aff_link),
  applicability: publicEvidence(item.applicability, item.aff_link),
  source: publicEvidence(pdp.source || item.priceSource || {observed_at: item.observed_at}, item.aff_link),
  offer: comparison.find(row => offerKey(row) === offerKey(item)), comparison, ...compareFinalPrices(peers, options),
  priceHistory: history, canDrawPriceHistory: history.length >= 2,
  coupons: couponsFor(item, options), walletOffers: publicEvidence(wallet.sourceWalletOffers, item.aff_link),
  walletOffersState: wallet.walletOffersState || {status: 'MISSING'},
  alternatives: [], status: missing.length ? 'PARTIAL' : 'AVAILABLE', missing, fixtureOnly: item.fixtureOnly === true,
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED'};
 return {canonical_group_key: groupKey, pdp_payload_json: JSON.stringify(payload)};
}

// Local projection only. No network, D1 writes or implicit publication.
export function packageCatalog(records, options = {}) {
 const valid = [], held = [], seen = new Set();
 for (const row of records) {
  const offer = prepareOffer(row, options);
  if (!offer.record) { held.push({id: row?.id ?? null, reason: offer.reason}); continue; }
  if (seen.has(offerKey(offer.record))) { held.push({id: row.id, reason: 'DUPLICATE_OFFER'}); continue; }
  seen.add(offerKey(offer.record)); valid.push(offer.record);
 }
 const packed = valid.map(row => ({...row, ...packagePdp(row, {...options, records: valid})}));
 const byOffer = new Map(packed.map(row => [offerKey(row), row]));
 const finalByOffer = new Map(packed.map(row => [offerKey(row), calculateFinalPrice(row, options)]));
 const representatives = fairPlatformInterleave(packed, options).map(row => byOffer.get(offerKey(row)));
 for (const row of packed) {
  const payload = JSON.parse(row.pdp_payload_json), price = finalByOffer.get(offerKey(row)).finalPrice, groups = new Set();
  payload.alternatives = packed.filter(other => other.platform !== row.platform && other.category === row.category &&
   other.canonical_group_key !== row.canonical_group_key).map(other => ({other, final: finalByOffer.get(offerKey(other))}))
   .filter(candidate => price && candidate.final.finalPrice !== null && candidate.final.finalPrice >= price * .8 && candidate.final.finalPrice <= price * 1.2)
   .sort((a, b) => a.final.finalPrice - b.final.finalPrice || compareCustomerBenefit(a.other, b.other))
   .filter(({other}) => !groups.has(other.canonical_group_key) && groups.add(other.canonical_group_key)).slice(0, 3)
   .map(({other, final}) => ({id: other.id, name: plain(other.name), offer: JSON.parse(other.pdp_payload_json).offer, finalPrice: final}));
  row.pdp_payload_json = JSON.stringify(payload);
 }
 return {records: packed, ranked: representatives, held, writes: 0,
  publication: valid.some(row => row.fixtureOnly === true) ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED'};
}
