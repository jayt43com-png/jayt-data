import {readIdentity} from '../lib/offer-identity40.mjs';
import {partnerOfferFields} from '../lib/partner-offer-fields.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {readFile, readdir, writeFile, mkdir} from 'node:fs/promises';
import {basename, join, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {parseSourceUpdatedAt} from './deal-feed-job.mjs';
import {freshTime, https, importShopeeCsv, shopeeIdentity} from '../lib/importers/shopee-csv-importer.mjs';
import {mergeInboxRecords} from '../lib/importers/inbox-csv.mjs';
import {loadInboxRecords} from './inbox-intake.mjs';
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';

const ENDPOINT = 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn';
const FOCUS_CATEGORIES = ['Công nghệ', 'Phụ kiện', 'Gia dụng', 'Sách', 'Đời sống'];
// 14/11: the Shopee feed leaves `cate` empty (2,250/2,250 rows). A vertical is inferred from the product NAME only when the name states it; otherwise the row stays outside the JayT verticals.
const fold = value => String(value ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/giu, 'd').toLowerCase();
export function inferShopeeCategory(name) {
 const t = ' ' + fold(name) + ' ';
 if (/\b(sach|truyen tranh|tieu thuyet)\b/.test(t)) return 'Sách';
 if (/\b(tai nghe|cap sac|sac du phong|cu sac|chuot|ban phim|loa bluetooth|usb|the nho|router|webcam|man hinh|laptop|op lung|kinh cuong luc|gia do dien thoai)\b/.test(t)) return 'Công nghệ';
 if (/\b(binh giu nhiet|noi chien|noi com|may xay|am dun|quat|den ban|khay|ke de|hop dung|gia treo|chao|dao|thot)\b/.test(t)) return 'Gia dụng';
 if (/\b(balo|vi nam|vi nu|tui deo|day nit|kinh mat|dong ho)\b/.test(t)) return 'Phụ kiện';
 return '';
}
const positiveMoney = value => /^(?:\d+)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const plain = value => typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim() : '';

function jaytLink(value, productUrl) {
 const link = https(value), product = shopeeIdentity(productUrl);
 if (!link || !product || link.hostname !== 'go.isclix.com') return null;
 const path = link.pathname.match(/^\/deep_link\/([0-9a-z]+)(?:\/([0-9]+))?$/i);
 if (!path || path[2] && path[2] !== permissions.channels.shopee.campaignId ||
     link.searchParams.getAll('url').length !== 1 || [...link.searchParams.keys()].some(key => key !== 'url')) return null;
 const destination = link.searchParams.get('url');
 if (https(destination)?.href !== https(productUrl)?.href) return null;
 // Rebind only a structurally valid issued AT link, preserving its encoded target.
 link.pathname = '/deep_link/' + permissions.publisherId + '/' + permissions.channels.shopee.campaignId;
 return link.href;
}
function csvFor(identity, rows) {
 const matches = rows.filter(row => row.item_id === identity.item_id && (!row.shop_id || row.shop_id === identity.shop_id));
 if (!matches.length) return null;
 const newest = matches.reduce((a, b) => a.observed_at > b.observed_at ? a : b);
 const peers = matches.filter(row => row.observed_at === newest.observed_at);
 const signature = row => JSON.stringify([row.rating, row.productSold, row.reviewCount, row.freeship, row.aff_link]);
 return peers.some(row => signature(row) !== signature(newest)) ? null : newest;
}

// A listing price is the shop's own list price when the feed carries no sale price. Bounds reject junk (placeholder 1 VND, absurd values).
export const LISTING_MIN_VND = 1000, LISTING_MAX_VND = 200000000;
function listingOnly(row, identity, name, observed_at, now, held, seen, category) {
 const reject = reason => { held.push({reason}); return null; };
 const listing = positiveMoney(row.price);
 if (!listing) return reject('LISTING_PRICE_MISSING');
 if (listing < LISTING_MIN_VND || listing > LISTING_MAX_VND) return reject('LISTING_PRICE_IMPLAUSIBLE');
 const image = https(row.image); if (!image) return reject('IMAGE_REQUIRED');
 const updated = parseSourceUpdatedAt(row.update_time), sourceAt = updated === null ? null : freshTime(new Date(updated).toISOString(), now);
 if (!sourceAt || updated > Date.parse(observed_at)) return reject('SOURCE_TIME_INVALID');
 const aff_link = jaytLink(row.aff_link, row.url); if (!aff_link) return reject('AFFILIATE_LINK_INVALID');
 if (seen.has(identity.key)) return reject('DUPLICATE_PRODUCT'); seen.add(identity.key);
 return {id: 'shopee-' + identity.shop_id + '-' + identity.item_id, platform: 'shopee', merchant: 'shopee', domain: 'shopee.vn', product_id: identity.item_id, shop_id: identity.shop_id,
  name, category, image: image.href, product_url: row.url, aff_link, publicLinks: {source: aff_link},
  priceKind: 'LISTING', listingPrice: listing, checked_at: observed_at, source_updated_at: sourceAt,
  priceSource: {provider: 'ACCESSTRADE_DATAFEED', source_url: ENDPOINT, observed_at, source_updated_at: sourceAt},
  // never a deal: no sale/original price pair, no saving, no deal evidence; comparable only with other LISTING prices
  salePrice: null, observedPrice: null, saving_vnd: null, price_original: null, dealEligible: false, note: 'Gia niem yet can kiem lai o san'};
}

// Offline projection only: input files are captures, never a live fetch or a D1 write.
export function collectShopeeProducts(feed, {csv = [], now = Date.now(), approvedCategories = FOCUS_CATEGORIES, urlCoupons = [], couponLimit = 10} = {}) {
 const rows = Array.isArray(feed?.data) ? feed.data : feed?.data?.data;
 if (!Array.isArray(rows) || feed.success === false) throw Error('SHOPEE_FEED_INVALID');
 const observed_at = freshTime(feed.observed_at, now);
 if (!observed_at) throw Error('SHOPEE_FEED_TIME_INVALID');
 if (!Number.isSafeInteger(couponLimit) || couponLimit < 0) throw Error('SHOPEE_COUPON_LIMIT_INVALID');
 const imported = csv.map(input => importShopeeCsv(input.text, {now, source: input.source, observedAt: input.observedAt}));
 const csvRows = imported.flatMap(result => result.records), records = [], held = imported.flatMap(result => result.held), seen = new Set();
 const listings = [], listingHeld = [], listingSeen = new Set();
 for (const [index, row] of rows.entries()) {
  const reject = reason => held.push({row: index + 1, reason});
  if (!row || row.domain !== 'shopee.vn') { reject('DOMAIN_MISMATCH'); continue; }
  const identity = shopeeIdentity(row.url);
  if (!identity || row.item_id && String(row.item_id) !== identity.item_id || row.shop_id && String(row.shop_id) !== identity.shop_id) { reject('PRODUCT_IDENTITY_INVALID'); continue; }
  const name = plain(row.name), category = plain(row.cate || row.category) || inferShopeeCategory(name);
  if (!name) { reject('TITLE_REQUIRED'); continue; }
  if (!approvedCategories.includes(category)) { reject('NOT_A_JAYT_VERTICAL'); continue; }
  if (/(?:thực phẩm chức năng|thuốc|cá cược|crypto|tiền mã hóa|cho vay)/iu.test(name)) { reject('EXCLUDED_PRODUCT'); continue; }
 let observedPrice = positiveMoney(row.sale_price ?? row.salePrice ?? row.current_sale_price);
 let listing = positiveMoney(row.price_original ?? row.original_price ?? row.price_before_discount ?? row.listing_price);
 let priceProvider = 'ACCESSTRADE_DATAFEED', priceObserved = observed_at;
 // Shopee's own export (CSV) wins over the feed price when it carries a sale price (the AT feed's sale price is unreliable, 14/11).
 const csvPrice = csvFor(identity, csvRows);
 if (csvPrice?.sale_price && freshTime(csvPrice.observed_at, now)) { observedPrice = csvPrice.sale_price; listing = csvPrice.listing_price ?? listing; priceProvider = 'SHOPEE_AFFILIATE_CSV'; priceObserved = csvPrice.observed_at; }
  // discount=0 means no sale price supplied, never a free item or a guessed price.
  // V2-731: such a row can still be a real LISTING price (not a deal): kept apart in `listings`, never in `records` (no strike-through, no saving, no deal ranking).
  if (!observedPrice) { reject('NO_SALE_PRICE'); const l = listingOnly(row, identity, name, observed_at, now, listingHeld, listingSeen, category); if (l) listings.push(l); continue; }
  // 14/11: the feed sometimes carries a placeholder sale price (14 VND for a 100,000 VND remote). A real discount rarely exceeds 90%; below that it is feed noise, never a deal.
  if (listing !== null && observedPrice * 10 < listing) { reject('IMPLAUSIBLE_SALE_PRICE'); continue; }
  const image = https(row.image);
  if (!image) { reject('IMAGE_REQUIRED'); continue; }
  const updated = parseSourceUpdatedAt(row.update_time);
  const source_updated_at = updated === null ? null : freshTime(new Date(updated).toISOString(), now);
  if (!source_updated_at || updated > Date.parse(observed_at)) { reject('SOURCE_TIME_INVALID'); continue; }
  const aff_link = jaytLink(row.aff_link, row.url);
  if (!aff_link) { reject('AFFILIATE_LINK_INVALID'); continue; }
  if (seen.has(identity.key)) { reject('DUPLICATE_PRODUCT'); continue; }
  const match = csvFor(identity, csvRows), fieldEvidence = {};
  let marketplaceEvidence = null;
  if (match && [match.rating, match.productSold, match.reviewCount].some(value => value !== null)) {
   marketplaceEvidence = {rating: match.rating, productSold: match.productSold, reviewCount: match.reviewCount,
    provider: 'SHOPEE_AFFILIATE_CSV', observedAt: match.observed_at};
   for (const field of ['rating', 'productSold', 'reviewCount']) if (match[field] !== null) fieldEvidence['marketplaceEvidence.' + field] = {
    value: match[field], source_url: row.url, product_url: row.url, observed_at: match.observed_at,
    provider: 'SHOPEE_AFFILIATE_CSV', file: match.source, row: match.row
   };
  }
  // Opaque Shopee short links cannot prove tritran7 ownership offline. Keep AT.
  const csvLink = match?.aff_link ? jaytLink(match.aff_link, row.url) : null;
   const hasDiscount = listing !== null && listing > observedPrice;
  const feedRatings = ratingFields(row, 'shopee',
   {sourceUrl: row.url, productUrl: row.url, observedAt: source_updated_at, provider: 'ACCESSTRADE_DATAFEED'});
  const csvRatings = match ? ratingFields({rating_avg: match.rating, review_count: match.reviewCount, sold: match.productSold, freeship: match.freeship}, 'shopee',
   {sourceUrl: row.url, productUrl: row.url, observedAt: match.observed_at, provider: 'SHOPEE_AFFILIATE_CSV'}) : {};
  const ratings = {...feedRatings, ...csvRatings, fieldEvidence: {...feedRatings.fieldEvidence, ...csvRatings.fieldEvidence}};
  const record = {
   id: 'shopee-' + identity.shop_id + '-' + identity.item_id, platform: 'shopee', merchant: 'shopee', domain: 'shopee.vn',
   ...readIdentity(row,row.url,observedPrice,priceObserved),
   ...partnerOfferFields(row, row.url),
   product_id: identity.item_id, shop_id: identity.shop_id, name, category, image: image.href,
   observedPrice, salePrice: observedPrice, listingPrice: hasDiscount ? listing : null,
   priceScope: hasDiscount ? 'PARTNER_FEED_SALE_PRICE' : 'OBSERVED_NO_DISCOUNT',
   priceSource: {provider: priceProvider, source_url: priceProvider === 'ACCESSTRADE_DATAFEED' ? ENDPOINT : row.url, observed_at: priceObserved, source_updated_at},
   ...feedPriceEvidence({listing, sale: observedPrice, observedAt: priceObserved, sourceUpdatedAt: source_updated_at,
    sourceUrl: priceProvider === 'ACCESSTRADE_DATAFEED' ? ENDPOINT : row.url, sourceKind: priceProvider}),
   fixtureOnly: feed.fixtureOnly === true || /synthetic|not a live/i.test(feed.fixtureNote ?? ''),
   observedAt: observed_at, source_updated_at, aff_link: csvLink || aff_link,
   publicLinks: {source: csvLink || aff_link}, product_url: row.url,
   ...ratings,
   marketplaceEvidence: marketplaceEvidence || feedRatings.marketplaceEvidence || csvRatings.marketplaceEvidence ?
    {...marketplaceEvidence, ...feedRatings.marketplaceEvidence, ...csvRatings.marketplaceEvidence} : null,
   fieldEvidence: {...ratings.fieldEvidence, ...fieldEvidence},
   csvAffiliateStatus: match?.aff_link ? (csvLink ? 'VALIDATED_AT_LINK' : 'HELD_OWNERSHIP_UNVERIFIED') : null,
   affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED', suggestedCoupons: []
  };
  // Optional captured shopee-url-coupons results; never infer eligibility by shop/name.
  if (records.length < couponLimit) for (const coupon of urlCoupons) {
   if (shopeeIdentity(coupon.product_url)?.key !== identity.key || !plain(coupon.code) || !plain(coupon.terms) ||
       !freshTime(coupon.observed_at, now) || !Number.isFinite(Date.parse(coupon.expires_at)) || Date.parse(coupon.expires_at) <= now) continue;
   if (guardRecord({...coupon, platform: 'shopee', merchant: 'shopee', domain: 'shopee.vn'}, {now}).status !== 'AVAILABLE') continue;
   record.suggestedCoupons.push({code: coupon.code, terms: plain(coupon.terms), aff_link: coupon.aff_link,
    observed_at: coupon.observed_at, expires_at: coupon.expires_at});
  }
  const guard = guardRecord(record, {now});
  if (guard.status !== 'AVAILABLE') { reject(guard.reasons.join(',')); continue; }
  seen.add(identity.key); records.push(record);
 }
 // Per-run count of rows dropped by reason, so each intake reports how many items the gates removed (14/11).
 const heldCounts = {};
 for (const entry of held) heldCounts[entry.reason] = (heldCounts[entry.reason] ?? 0) + 1;
 const listingHeldCounts = {}; for (const h of listingHeld) listingHeldCounts[h.reason] = (listingHeldCounts[h.reason] || 0) + 1;
 return {status: records.length ? 'READY_OFFLINE' : 'HELD', records, held, heldCounts, listings, listingsReport: {kept: listings.length, held: listingHeld.length, heldCounts: listingHeldCounts}};
}

// Example: node scripts/shopee-product-job.mjs --feed capture.json --csv export.csv
// --csv-observed-at is required only when the portal export omits its capture time.
export async function runShopeeProductJob({feedFile, csvFiles, inbox = 'state/inbox/shopee-affiliate', inboxState = 'state/inbox/status.json', csvObservedAt, approvedCategories, couponsFile, historyDir, listingsOut, now = Date.now()} = {}) {
 const intake = await loadInboxRecords(inboxState, {optional: inboxState === 'state/inbox/status.json'});
 if (!feedFile) {
  if (!intake.some(row => row.platform === 'shopee')) throw Error('SHOPEE_FEED_FILE_REQUIRED');
  const result = mergeInboxRecords({status: 'HELD', records: [], held: []}, intake, {platform: 'shopee', now});
  await appendFeedPriceHistory(result.records, {directory: historyDir});
  return result;
 }
 if (csvFiles === undefined) {
  try { csvFiles = (await readdir(inbox)).filter(file => /\.csv$/i.test(file)).sort().map(file => join(inbox, file)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; csvFiles = []; }
 }
 const feed = JSON.parse(await readFile(feedFile, 'utf8'));
 const csv = await Promise.all(csvFiles.map(async file => ({text: await readFile(file, 'utf8'), source: basename(file), observedAt: csvObservedAt})));
 const urlCoupons = couponsFile ? JSON.parse(await readFile(couponsFile, 'utf8')) : [];
 const collected = collectShopeeProducts(feed, {csv, now, approvedCategories, urlCoupons});
 // V2-731: listing-only rows go to their own file (input.listings of the snapshot build); written only when asked, atomically, never mixed into deal records.
 if (listingsOut) {
  await mkdir(dirname(listingsOut), {recursive: true});
  const tmp = listingsOut + '.tmp' + process.pid;
  await writeFile(tmp, JSON.stringify({schema: 'shopee-listings-v1', observed_at: feed.observed_at, report: collected.listingsReport, listings: collected.listings}));
  const {rename} = await import('node:fs/promises'); await rename(tmp, listingsOut);
 }
 const result = {...mergeInboxRecords(collected, intake, {platform: 'shopee', now}), listingsReport: collected.listingsReport};
 await appendFeedPriceHistory(result.records, {directory: historyDir});
 return result;
}
export function argumentsFor(args) {
 const options = {};
 const fields = {'--feed': 'feedFile', '--inbox': 'inbox', '--inbox-state': 'inboxState', '--csv-observed-at': 'csvObservedAt', '--coupons': 'couponsFile', '--listings-out': 'listingsOut'};
 for (let i = 0; i < args.length; i++) {
  const flag = args[i], value = args[++i];
  if (!value || value.startsWith('--')) throw Error('SHOPEE_ARGUMENT_INVALID');
  if (flag === '--domain' && value === 'shopee.vn') continue;
  if (flag === '--csv') (options.csvFiles ||= []).push(value);
  else if (flag === '--category') (options.approvedCategories ||= []).push(value);
  else if (fields[flag] && options[fields[flag]] === undefined) options[fields[flag]] = value;
  else throw Error('SHOPEE_ARGUMENT_INVALID');
 }
 return options;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runShopeeProductJob(argumentsFor(process.argv.slice(2)));
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.status === 'HELD' ? 2 : 0;
 } catch { process.stderr.write('SHOPEE_PRODUCT_JOB_FAILED\n'); process.exitCode = 1; }
}
