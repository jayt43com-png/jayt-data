import {readIdentity} from '../lib/offer-identity40.mjs';
import {partnerOfferFields} from '../lib/partner-offer-fields.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {freshTime, https} from '../lib/importers/shopee-csv-importer.mjs';
import {parsePage} from './tiktok-feed-job.mjs';
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';

const ENDPOINT = 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds';
export const PRICE_SCOPE = 'PRODUCT_FEED_NOT_LIVE_VOUCHER';
export const RANGE_PRICE_SCOPE = 'CURRENT_SOURCE_RANGE_NOT_SELECTED_VARIANT';
const integer = value => (typeof value === 'number' || typeof value === 'string' && /^\d+(?:\.0+)?$/.test(value)) && Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : null;
const text = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
const positive = value => integer(value) > 0 ? integer(value) : null;
const supplied = value => value !== undefined && value !== null && value !== '';

function affiliateLink(value, product) {
 const link = https(value), channel = permissions.channels.tiktokshop;
 if (!link || !product || !['tiktok.com', 'www.tiktok.com'].includes(product.hostname) || product.pathname === '/' || link.hostname !== 'go.isclix.com') return null;
 const path = link.pathname.match(/^\/deep_link\/([0-9a-z]+)(?:\/([0-9]+))?$/i);
 if (!path || path[2] && path[2] !== channel.campaignId || link.searchParams.getAll('url').length !== 1 ||
     [...link.searchParams.keys()].some(key => key !== 'url') || https(link.searchParams.get('url'))?.href !== product.href) return null;
 // Rebind an issued deep link only; never manufacture one from a bare product URL.
 link.pathname = '/deep_link/' + permissions.publisherId + '/' + channel.campaignId;
 return link.href;
}

// Pure parser. Source URLs are private provenance; every public href is affiliate.
export function parseTikTokShopRow(row, {observedAt, now = Date.now()} = {}) {
 const reject = reason => ({held: reason});
 if (!row || typeof row !== 'object' || Array.isArray(row)) return reject('ROW_INVALID');
 const observed_at = freshTime(observedAt, now);
 if (!observed_at) return reject('SOURCE_TIME_INVALID');
 const id = row.product_id;
 if (typeof id !== 'string' || !/^[1-9]\d*$/.test(id)) return reject('PRODUCT_ID_INVALID');
 const name = text(row.title ?? row.name), shop = text(row.shop_name ?? (typeof row.shop === 'string' ? row.shop : row.shop?.name ?? row.shop?.shop_name));
 if (!name || /[<>]/.test(name)) return reject('TITLE_INVALID');
 if (!shop || /[<>]/.test(shop)) return reject('SHOP_REQUIRED');
 if (/(?:thực phẩm chức năng|thuốc|cá cược|crypto|tiền mã hóa|cho vay)/iu.test(name)) return reject('EXCLUDED_PRODUCT');
 if (row.currency !== 'VND' || supplied(row.sale_region) && row.sale_region !== 'VN') return reject('NOT_VND_OR_VN');
 const product = https(row.product_url ?? row.url);
 const aff_link = affiliateLink(row.aff_link, product);
 if (!aff_link) return reject(supplied(row.aff_link) ? 'AFFILIATE_LINK_INVALID' : 'MISSING_AFF_LINK');
 const image = https(row.image_url ?? row.image), category = text(row.category);
 if (!image) return reject('IMAGE_REQUIRED');
 if (!category || /[<>]/.test(category)) return reject('CATEGORY_REQUIRED');
 const hasRange = supplied(row.priceMin) || supplied(row.priceMax);
 const fixed = positive(row.sale_price ?? row.sales_price ?? row.discount ?? row.price);
 const priceMin = hasRange ? positive(row.priceMin) : fixed, priceMax = hasRange ? positive(row.priceMax) : fixed;
 if (!priceMin || !priceMax || priceMin > priceMax) return reject('PRICE_INVALID');
 const soldValues = [row.productSold, row.sold_count, row.units_sold, row.sold].filter(supplied).map(integer);
 if (soldValues.some(value => value === null) || new Set(soldValues).size > 1) return reject('SOLD_INVALID');
 const productSold = soldValues[0] ?? null;
 // A row's older source time wins over the file capture time. Never refresh it.
 const sourceTimes = [row.observed_at, row.observedAt].filter(supplied).map(value => freshTime(value, now));
 if (sourceTimes.some(value => !value || Date.parse(value) > Date.parse(observed_at))) return reject('SOURCE_TIME_INVALID');
 const source_updated_at = sourceTimes.sort()[0] ?? observed_at;
 if (!source_updated_at || Date.parse(source_updated_at) > Date.parse(observed_at)) return reject('SOURCE_TIME_INVALID');
 const fieldEvidence = productSold === null ? {} : {'marketplaceEvidence.productSold': {
  value: productSold, source_url: ENDPOINT, product_url: product.href, observed_at: source_updated_at
 }};
 const ratings = ratingFields(row, 'tiktokshop', {sourceUrl: ENDPOINT, productUrl: product.href, observedAt: source_updated_at, provider: 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEEDS'});
 const record = {
  id: 'tiktokshop-' + id, product_id: id, platform: 'tiktokshop', merchant: 'tiktokshop', domain: 'tiktok.com',
  ...readIdentity(row,product.href,hasRange?null:fixed,observed_at),
   ...partnerOfferFields(row, product.href),
  name, shop, sellerName: shop, image: image.href, category, currency: 'VND',
  // A range minimum is not a guaranteed price for the customer's chosen variant.
  observedPrice: hasRange ? null : fixed, priceMin, priceMax,
  ...feedPriceEvidence({listing: row.original_price ?? row.list_price ?? row.listing_price ??
   (supplied(row.sale_price) || supplied(row.sales_price) || supplied(row.discount) ? row.price : null),
   sale: fixed, range: hasRange, observedAt: observed_at, sourceUpdatedAt: source_updated_at,
   sourceUrl: ENDPOINT, sourceKind: 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEED'}),
  priceScope: hasRange ? RANGE_PRICE_SCOPE : PRICE_SCOPE, priceKind: hasRange ? 'VARIANT_RANGE' : 'FIXED',
  priceSource: {provider: 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEEDS', source_kind: 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEED', source_url: ENDPOINT, observed_at, source_updated_at},
  observedAt: observed_at, source_updated_at, product_url: product.href, aff_link, publicLinks: {source: aff_link},
  ...ratings,
  marketplaceEvidence: ratings.marketplaceEvidence ? {rating: null, reviewCount: null, ...ratings.marketplaceEvidence, ...(productSold === null ? {} : {productSold})} :
   (productSold === null ? null : {productSold, rating: null, reviewCount: null, provider: 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEEDS', observedAt: source_updated_at}),
  fieldEvidence: {...fieldEvidence, ...ratings.fieldEvidence}, affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED'
 };
 const validation = validateTikTokShopRecord(record, {now});
 if (validation.status !== 'AVAILABLE') return reject(validation.reasons.join(','));
 return {record, internal: {id: record.id, commission: {rate: row.commission?.rate ?? null}}};
}

export function validateTikTokShopRecord(record, {now = Date.now()} = {}) {
 if (!record || typeof record !== 'object' || Array.isArray(record)) return {status: 'HELD', reasons: ['INVALID_RECORD']};
 const guard = guardRecord(record, {now}), reasons = [...guard.reasons];
 if (record.platform !== 'tiktokshop' || record.currency !== 'VND') reasons.push('NOT_TIKTOKSHOP_VND');
 if (!freshTime(record.observedAt, now) || !freshTime(record.source_updated_at, now) ||
     Date.parse(record.source_updated_at) > Date.parse(record.observedAt)) reasons.push('SOURCE_TIME_INVALID');
 const isRange = record.priceKind === 'VARIANT_RANGE';
 if (record.priceScope !== (isRange ? RANGE_PRICE_SCOPE : PRICE_SCOPE)) reasons.push('PRICE_SCOPE_INVALID');
 if (!positive(record.priceMin) || !positive(record.priceMax) || record.priceMin > record.priceMax ||
     !['FIXED', 'VARIANT_RANGE'].includes(record.priceKind) || !isRange && record.priceMin !== record.priceMax ||
     record.observedPrice !== (isRange ? null : record.priceMin)) reasons.push('PRICE_INVALID');
 if ('commission' in record || 'internal' in record) reasons.push('PUBLIC_COMMISSION_FORBIDDEN');
 return {status: reasons.length ? 'HELD' : 'AVAILABLE', reasons};
}

export function collectTikTokShopProducts(feed, {now = Date.now()} = {}) {
 const {rows} = parsePage(feed);
 const observedAt = freshTime(feed.observed_at, now);
 if (!observedAt) throw Error('TIKTOKSHOP_FEED_TIME_INVALID');
 const records = [], internal = [], held = [], seen = new Set();
 for (const [index, row] of rows.entries()) {
  const result = parseTikTokShopRow(row, {observedAt, now});
  const reason = result.held || (seen.has(result.record?.id) ? 'DUPLICATE_PRODUCT' : null);
  if (reason) { held.push({row: index + 1, reason}); continue; }
  result.record.fixtureOnly = feed.fixtureOnly === true;
  seen.add(result.record.id); records.push(result.record); internal.push(result.internal);
 }
 // This job has no publisher or redirect transport. Offline candidates are never live evidence.
 return {status: records.length ? 'READY_OFFLINE' : 'HELD', job: 'deal-tiktokshop', writes: 0,
  publication: feed.fixtureOnly === true ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', records, internal, held};
}

// node scripts/tiktokshop-feed-job.mjs --feed capture.json
export async function runTikTokShopFeedJob({feedFile, historyDir, now = Date.now()} = {}) {
 if (!feedFile) throw Error('TIKTOKSHOP_FEED_FILE_REQUIRED');
 const result = collectTikTokShopProducts(JSON.parse(await readFile(feedFile, 'utf8')), {now});
 await appendFeedPriceHistory(result.records, {directory: historyDir});
 return result;
}
export function argumentsFor(args) {
 if (args.length !== 2 || args[0] !== '--feed' || !args[1] || args[1].startsWith('--')) throw Error('TIKTOKSHOP_ARGUMENT_INVALID');
 return {feedFile: args[1]};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runTikTokShopFeedJob(argumentsFor(process.argv.slice(2)));
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.status === 'HELD' ? 2 : 0;
 } catch { process.stderr.write('TIKTOKSHOP_FEED_JOB_FAILED\n'); process.exitCode = 1; }
}
