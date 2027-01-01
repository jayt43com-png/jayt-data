import {readIdentity} from '../lib/offer-identity40.mjs';
import {partnerOfferFields} from '../lib/partner-offer-fields.mjs';
import {ratingFields} from '../lib/product-ratings.mjs';
import {readFile} from 'node:fs/promises';
import {feedPriceEvidence} from '../lib/feed-price-evidence.mjs';
import {appendFeedPriceHistory} from '../lib/feed-price-history.mjs';
import {pathToFileURL} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {freshTime, https} from '../lib/importers/shopee-csv-importer.mjs';
import {parseSourceUpdatedAt} from './deal-feed-job.mjs';
import {mergeInboxRecords} from '../lib/importers/inbox-csv.mjs';
import {loadInboxRecords} from './inbox-intake.mjs';

const ENDPOINT = 'https://api.accesstrade.vn/v1/datafeeds?domain=lazada.vn';
const LAZADA_AFF_PREFIX = 'https://go.isclix.com/deep_link/7056405346456083290/5087153089503673507';
const text = value => typeof value === 'string' ? value.normalize('NFC').replace(/\s+/g, ' ').trim() : '';
const money = value => /^(?:\d+)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) && Number(value) > 0 ? Number(value) : null;
const time = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? Date.parse(value) : NaN;
const needClock = now => { if (!Number.isFinite(now)) throw Error('LAZADA_CLOCK_INVALID'); };

function parseDeclaredRate(row) {
 for (const key of ['discount_rate', 'discount_percent', 'discount_pct', 'percent_discount']) {
  const raw = row?.[key];
  if (raw === undefined || raw === null || raw === '') continue;
  if (typeof raw === 'number') {
   if (!Number.isFinite(raw)) return {present: true, valid: false, value: null};
   const pct = raw > 0 && raw < 1 ? raw * 100 : raw;
   return pct >= 0 && pct <= 100 ? {present: true, valid: true, value: pct} : {present: true, valid: false, value: null};
  }
  if (typeof raw === 'string') {
   const m = /^\s*(-)?\s*(\d+(?:\.\d+)?)\s*(%)?\s*$/.exec(raw);
   if (!m || (m[1] && !m[3])) return {present: true, valid: false, value: null};
   const n = Number(m[2]);
   const pct = !m[3] && n > 0 && n < 1 ? n * 100 : n;
   return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? {present: true, valid: true, value: pct} : {present: true, valid: false, value: null};
  }
  return {present: true, valid: false, value: null};
 }
 return {present: false, valid: true, value: null};
}

function resolveLazadaPrice(row, {minDiscountPct = null, maxDiscountPct = 90, maxDeclaredDiffPct = 2} = {}) {
 const explicitList = money(row.original_price) ?? money(row.list_price) ?? money(row.listing_price) ?? money(row.regular_price);
 const explicitSale = money(row.sale_price) ?? money(row.sales_price) ?? money(row.discount_price) ?? money(row.special_price);
 const discountSale = money(row.discount);
 const basePrice = money(row.price);
 if (explicitSale === null && row.discount != null && row.discount !== '' && discountSale === null) return {held:'INVALID_DISCOUNT_PRICE'};
 const observedPrice = explicitSale ?? discountSale ?? basePrice;
 if (!observedPrice) return {held: 'PRICE_INVALID'};
 const rawListing = explicitList ?? (explicitSale !== null || discountSale !== null ? basePrice : null);
 let verifiedListing = null, discountPct = null;
 if (rawListing !== null) {
  if (rawListing === observedPrice) {
   if (minDiscountPct !== null) return {held: 'FAKE_STRIKETHROUGH_EQUAL_PRICE'};
  } else if (rawListing < observedPrice) {
   if (minDiscountPct !== null) return {held: 'FAKE_STRIKETHROUGH_SALE_ABOVE_LIST'};
  } else {
   const diff = rawListing - observedPrice;
   const exactPct = (diff / rawListing) * 100;
   const declared = parseDeclaredRate(row);
   if (declared.present && (!declared.valid || Math.abs(declared.value - exactPct) > maxDeclaredDiffPct)) {
    if (minDiscountPct !== null) return {held: 'FAKE_DISCOUNT_RATE_MISMATCH'};
   } else if (BigInt(diff) * 100n > BigInt(rawListing) * BigInt(maxDiscountPct)) {
    if (minDiscountPct !== null) return {held: 'SUSPECT_EXTREME_DISCOUNT'};
   } else {
    verifiedListing = rawListing;
    discountPct = Number((BigInt(diff) * 100n) / BigInt(rawListing));
   }
  }
 }
 if (minDiscountPct !== null) {
  if (verifiedListing === null) return {held: 'MISSING_PRICE_PAIR'};
  if (BigInt(verifiedListing - observedPrice) * 100n < BigInt(verifiedListing) * BigInt(minDiscountPct)) return {held: 'DISCOUNT_BELOW_THRESHOLD'};
 }
 return {observedPrice, listing: verifiedListing, discountPct};
}

function offerEnd(offer, observedAt) {
 const explicit = offer.expires_at ?? offer.expiresAt ?? offer.end_time;
 if (explicit !== undefined) return time(explicit);
 // The source gives local Vietnamese wall time, down to the minute. No countdown.
 const window = text(offer.windowDisplay).match(/^(\d{2})\/(\d{2}) (\d{2}):(\d{2}) ~ (\d{2})\/(\d{2}) (\d{2}):(\d{2})$/);
 if (!window || !Number.isFinite(time(observedAt))) return NaN;
 const year = new Date(observedAt).getUTCFullYear();
 const local = (day, month, hour, minute) => {
  const value = `${year}-${month}-${day}T${hour}:${minute}:00+07:00`, parsed = Date.parse(value);
  const check = new Date(parsed + 7 * 3600000);
  return check.getUTCFullYear() === year && check.getUTCMonth() + 1 === Number(month) &&
   check.getUTCDate() === Number(day) && Number(hour) < 24 && Number(minute) < 60 ? parsed : NaN;
 };
 const start = local(...window.slice(1, 5)), end = local(...window.slice(5, 9));
 // A window without a year that crosses New Year is ambiguous; hide it.
 return start <= end ? end + 60000 : NaN;
}

// Pure projection: never refresh source times or mutate the captured record.
export function expireWalletOffers(record, {now = Date.now()} = {}) {
 needClock(now);
 const result = structuredClone(record), wallet = result.sourceWalletOffers;
 if (!wallet) return result;
 const reviewed = time(wallet.observedAt), reviewUntil = time(wallet.reviewUntil);
 const hide = reason => {
  result.sourceWalletOffers = null;
  result.walletOffersState = {status: 'EXPIRED', reason};
  return result;
 };
 if (!Number.isFinite(reviewed) || !Number.isFinite(reviewUntil) || reviewed > now || reviewUntil <= reviewed) return hide('WALLET_REVIEW_TIME_INVALID');
 if (reviewUntil <= now) return hide('WALLET_REVIEW_EXPIRED');
 if (!Array.isArray(wallet.offers)) return hide('WALLET_OFFERS_INVALID');
 const offers = wallet.offers.filter(offer => offer && typeof offer === 'object' && offerEnd(offer, wallet.observedAt) > now);
 if (!offers.length) return hide('WALLET_OFFERS_EXPIRED_OR_UNDATED');
 const hidden = wallet.offers.length - offers.length;
 result.sourceWalletOffers.offers = offers;
 result.walletOffersState = {status: 'AVAILABLE', hidden};
 return result;
}

// RFC 4180 parser for a documented local interchange layout, not a guessed portal layout.
export function parseLazAffiliateCsv(input, {requiredHeaders} = {}) {
 const rows = [];
 let cells = [], field = '', state = 'start';
 input = input.replace(/^\uFEFF/, '');
 for (let i = 0; i < input.length; i++) {
  const c = input[i];
  if (state === 'quoted') { if (c === '"') state = 'closed'; else field += c; }
  else if (state === 'closed' && c === '"') { field += c; state = 'quoted'; }
  else if (c === ',' || c === '\r' || c === '\n') {
   cells.push(field); field = ''; state = 'start';
   if (c !== ',') {
    if (cells.some(value => value !== '')) rows.push(cells);
    cells = [];
    if (c === '\r' && input[i + 1] === '\n') i++;
   }
  } else if (c === '"' && state === 'start') state = 'quoted';
  else { if (state === 'closed' || c === '"') throw Error('LAZAFFILIATE_CSV_INVALID'); field += c; state = 'plain'; }
 }
 if (state === 'quoted') throw Error('LAZAFFILIATE_CSV_INVALID');
 if (field !== '' || cells.length) { cells.push(field); rows.push(cells); }
 const [rawHeaders, ...body] = rows;
 const headers = rawHeaders?.map(value => value.trim().toLowerCase());
 const required = requiredHeaders ?? ['product_id', 'product_url', 'name', 'price', 'currency', 'image', 'member_id', 'aff_link', 'observed_at'];
 if (!headers || new Set(headers).size !== headers.length || required.some(key => !headers.includes(key))) throw Error('LAZAFFILIATE_CSV_HEADER_INVALID');
 return body.map(cells => {
  if (cells.length !== headers.length) return null;
  return Object.fromEntries(headers.map((key, index) => [key, cells[index].trim()]));
 });
}

function parseRow(row, {provider, observedAt, now, config, minDiscountPct = null, wrapMissingAffiliate = false}) {
 const reject = held => ({held});
 if (!row || typeof row !== 'object' || Array.isArray(row)) return reject('ROW_INVALID');
 const atApproved = config?.lazada_at_approved === true ||
  (!Object.hasOwn(config ?? {}, 'lazada_at_approved') && config?.channels?.lazada?.campaign === 'APPROVED');
 if (provider === 'ACCESSTRADE' && !atApproved) return reject('AT_CAMPAIGN_143_PENDING');
 const product = https(row.product_url ?? row.url);
 const identity = product?.pathname.match(/-i([1-9]\d*)-s([1-9]\d*)\.html$/);
 if (!product || !['lazada.vn', 'www.lazada.vn'].includes(product.hostname) || !identity ||
     String(row.product_id ?? '') !== identity[1] || row.domain && row.domain !== 'lazada.vn') return reject('PRODUCT_IDENTITY_INVALID');
 const name = text(row.name), category = text(row.category ?? row.cate);
 if (!name || /[<>]/.test(name) || /[<>]/.test(category)) return reject('TITLE_OR_CATEGORY_INVALID');
 if (/(?:thực phẩm chức năng|thuốc|cá cược|crypto|tiền mã hóa|cho vay)/iu.test(name)) return reject('EXCLUDED_PRODUCT');
 if (row.currency !== 'VND') return reject('NOT_VND');
 const observed_at = freshTime(row.observed_at ?? observedAt, now);
 const updated = row.update_time === undefined ? undefined : parseSourceUpdatedAt(row.update_time);
 const updatedAt = updated === undefined ? row.source_updated_at ?? row.observed_at ?? observedAt :
  updated === null ? null : new Date(updated).toISOString();
 const source_updated_at = freshTime(updatedAt, now);
 if (!observed_at || !source_updated_at || Date.parse(source_updated_at) > Date.parse(observed_at) ||
     observedAt && (!freshTime(observedAt, now) || Date.parse(observed_at) > Date.parse(observedAt))) return reject('SOURCE_TIME_INVALID');
 const priceResult = resolveLazadaPrice(row, {minDiscountPct});
 if (priceResult.held) return reject(priceResult.held);
 const {observedPrice} = priceResult, image = https(row.image ?? row.image_url);
 if (!image) return reject('IMAGE_REQUIRED');
 const aff_link = !row.aff_link && wrapMissingAffiliate && provider === 'ACCESSTRADE'
  ? `${LAZADA_AFF_PREFIX}?url=${encodeURIComponent(product.href)}`
  : row.aff_link;
 const affiliateEvidence = provider === 'LAZAFFILIATE' ? {provider, memberId: row.member_id, issuedLink: aff_link} : undefined;
 const record = {
  id: 'lazada:' + identity[1] + ':' + identity[2], product_id: identity[1], platform: 'lazada', merchant: 'lazada', domain: 'lazada.vn',
  ...readIdentity(row,product.href,observedPrice,observed_at),
   ...partnerOfferFields(row, product.href),
  name, category: category || null, sellerName: text(row.seller_name) || null, image: image.href, currency: 'VND',
  observedPrice, salePrice: observedPrice, priceScope: 'PARTNER_FEED_NOT_WALLET_PRICE', observedAt: observed_at, source_updated_at,
  ...feedPriceEvidence({listing: priceResult.listing, sale: observedPrice,
   observedAt: observed_at, sourceUpdatedAt: source_updated_at,
   sourceUrl: provider === 'ACCESSTRADE' ? ENDPOINT : product.href, sourceKind: provider + '_DATAFEED'}),
  ...(priceResult.listing ? {listPrice: priceResult.listing, discountPct: priceResult.discountPct} : {}),
  priceSource: {provider, source_kind: provider + '_DATAFEED', source_url: provider === 'ACCESSTRADE' ? ENDPOINT : product.href, observed_at, source_updated_at},
  product_url: product.href, aff_link, publicLinks: {source: aff_link}, marketplaceEvidence: null,
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED', sourceWalletOffers: null
 };
 Object.assign(record, ratingFields(row, 'lazada', {sourceUrl: product.href, productUrl: product.href, observedAt: source_updated_at, provider}));
 if (affiliateEvidence) record.affiliateEvidence = affiliateEvidence;
 const gateConfig = atApproved ? {...config, channels: {...config?.channels,
  lazada: {...config?.channels?.lazada, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD'}}} : config;
 const validation = guardRecord(record, {now, config: gateConfig});
 if (validation.status !== 'AVAILABLE') return reject(validation.reasons.join(','));
 // Wallet provenance must match this exact listing/SKU before it can accompany it.
 if (row.sourceWalletOffers) {
  const wallet = row.sourceWalletOffers;
  const cleaned = expireWalletOffers({sourceWalletOffers: wallet}, {now});
  record.walletOffersState = cleaned.walletOffersState;
  if (wallet.productId !== record.id || https(wallet.sourceUrl)?.href !== product.href) {
   record.walletOffersState = {status: 'HELD', reason: 'WALLET_PRODUCT_MISMATCH'};
  } else if (cleaned.sourceWalletOffers) record.sourceWalletOffers = {...cleaned.sourceWalletOffers, sourceUrl: aff_link};
 }
 return {record};
}

export function collectLazadaProducts({csv, lazaffiliate, accessTrade, snapshots = []} = {}, {now = Date.now(), config = permissions, minDiscountPct = null, wrapMissingAffiliate = false} = {}) {
 needClock(now);
 const records = [], held = [], seen = new Set();
 const batches = [];
 const fixtureOnly = lazaffiliate?.fixtureOnly === true || accessTrade?.fixtureOnly === true;
 if (csv !== undefined) batches.push({provider: 'LAZAFFILIATE', rows: parseLazAffiliateCsv(csv)});
 for (const [provider, feed] of [['LAZAFFILIATE', lazaffiliate], ['ACCESSTRADE', accessTrade]]) {
  if (feed === undefined) continue;
  const rows = Array.isArray(feed?.data) ? feed.data : feed?.data?.data;
  if (feed?.success === false || !Array.isArray(rows)) throw Error('LAZADA_FEED_INVALID');
  batches.push({provider, rows, observedAt: feed.observed_at});
 }
 for (const batch of batches) for (const [index, row] of batch.rows.entries()) {
  const result = parseRow(row, {...batch, now, config, minDiscountPct, wrapMissingAffiliate});
  const reason = result.held || (seen.has(result.record?.id) ? 'DUPLICATE_PRODUCT' : null);
  if (reason) { held.push({provider: batch.provider, row: index + 1, reason}); continue; }
  result.record.fixtureOnly = fixtureOnly || batch.rows[index]?.fixture_only === 'true';
  seen.add(result.record.id); records.push(result.record);
 }
 // Historical input is cleaned independently even when there is no current feed.
 const historical = snapshots.map(record => expireWalletOffers(record, {now}));
 return {job: 'deal-lazada', status: records.length ? 'READY_OFFLINE' : 'HELD', writes: 0,
  publication: fixtureOnly || batches.some(batch => batch.rows.some(row => row?.fixture_only === 'true')) ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', records, held, historical};
}

// Local captures in, JSON out plus append-only local price history. No network or SQL.
export async function runLazadaFeedJob({csvFile, feedFile, directFeedFile, snapshotFile, configFile, inboxState = 'state/inbox/status.json', historyDir, now = Date.now()} = {}) {
 const intake = await loadInboxRecords(inboxState, {optional: inboxState === 'state/inbox/status.json'});
 if (!csvFile && !feedFile && !directFeedFile && !snapshotFile && !intake.some(row => row.platform === 'lazada')) throw Error('LAZADA_INPUT_REQUIRED');
 const json = async file => file ? JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')) : undefined;
 const snapshot = await json(snapshotFile);
 const result = collectLazadaProducts({csv: csvFile ? await readFile(csvFile, 'utf8') : undefined,
  accessTrade: await json(feedFile), lazaffiliate: await json(directFeedFile),
  snapshots: snapshot === undefined ? [] : Array.isArray(snapshot) ? snapshot : [snapshot]},
  {now, config: await json(configFile) ?? permissions});
 const merged = mergeInboxRecords(result, intake, {platform: 'lazada', now});
 await appendFeedPriceHistory(merged.records, {directory: historyDir});
 return merged;
}
export function argumentsFor(args) {
 const options = {}, keys = {'--csv': 'csvFile', '--feed': 'feedFile', '--direct-feed': 'directFeedFile', '--snapshot': 'snapshotFile', '--config': 'configFile', '--inbox-state': 'inboxState', '--now': 'now'};
 for (let index = 0; index < args.length; index++) {
  const flag = args[index];
  if (flag === '--dry-run' && !options.dryRun) { options.dryRun = true; continue; }
  const key = keys[flag], value = args[++index];
  if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('LAZADA_ARGUMENT_INVALID');
  options[key] = key === 'now' ? time(value) : value;
  if (key === 'now') needClock(options.now);
 }
 return options;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const result = await runLazadaFeedJob(argumentsFor(process.argv.slice(2)));
  process.stdout.write(JSON.stringify(result) + '\n');
  process.exitCode = result.status === 'HELD' ? 2 : 0;
 } catch { process.stderr.write('LAZADA_FEED_JOB_FAILED\n'); process.exitCode = 1; }
}
