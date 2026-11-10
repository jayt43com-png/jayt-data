import {partnerOfferFields} from '../partner-offer-fields.mjs';
import {ratingFields} from '../product-ratings.mjs';
import columns from '../../config/inbox-columns.json' with {type: 'json'};
import {guardRecord} from '../truth-and-affiliate-guard.mjs';
import {sourceTime} from '../data-window.mjs';
import {https, shopeeIdentity, MAX_SOURCE_AGE_MS} from './shopee-csv-importer.mjs';

const headerKey = value => value.normalize('NFC').trim().toLowerCase().replace(/[_\s]+/g, ' ');
const aliases = new Map(Object.entries(columns.columns).flatMap(([key, names]) => [key, ...names].map(name => [headerKey(name), key])));

export function decodeCsv(bytes) {
 let encoding = 'utf-8', bom = 0;
 if (bytes[0] === 0xff && bytes[1] === 0xfe) { encoding = 'utf-16le'; bom = 2; }
 else if (bytes[0] === 0xfe && bytes[1] === 0xff) { encoding = 'utf-16be'; bom = 2; }
 else if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) bom = 3;
 // BOM-less UTF-16 is accepted only when ASCII header bytes establish byte order.
 else if (bytes[0] && bytes[1] === 0 && bytes[2] && bytes[3] === 0) encoding = 'utf-16le';
 else if (bytes[0] === 0 && bytes[1] && bytes[2] === 0 && bytes[3]) encoding = 'utf-16be';
 let text;
 try { text = new TextDecoder(encoding, {fatal: true}).decode(bytes.subarray(bom)); }
 catch { throw Error('CSV_ENCODING_INVALID'); }
 if (text.includes('\0') || text.includes('\ufffd')) throw Error('CSV_ENCODING_INVALID');
 return {text, encoding, bom: bom > 0};
}

function rowsFor(text, delimiter) {
 const rows = [];
 let cells = [], field = '', state = 'start';
 for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (state === 'quoted') { if (c === '"') state = 'closed'; else field += c; }
  else if (state === 'closed' && c === '"') { field += c; state = 'quoted'; }
  else if (c === delimiter || c === '\n' || c === '\r') {
   cells.push(field); field = ''; state = 'start';
   if (c !== delimiter) {
    if (cells.some(value => value !== '')) rows.push(cells);
    cells = [];
    if (c === '\r' && text[i + 1] === '\n') i++;
   }
  } else if (c === '"' && state === 'start') state = 'quoted';
  else {
   if (state === 'closed' || c === '"') throw Error('CSV_QUOTING_INVALID');
   field += c; state = 'plain';
  }
 }
 if (state === 'quoted') throw Error('CSV_QUOTING_INVALID');
 if (field !== '' || cells.length) { cells.push(field); rows.push(cells); }
 return rows;
}

export function csvNumber(value) {
 const raw = String(value ?? '').trim();
 if (!raw || !/^[0-9.,]+$/.test(raw)) return NaN;
 let normalized = raw;
 if (raw.includes('.') && raw.includes(',')) {
  const decimal = raw.lastIndexOf('.') > raw.lastIndexOf(',') ? '.' : ',';
  const group = decimal === '.' ? ',' : '.';
  const parts = raw.split(decimal);
  if (parts.length !== 2 || !/^\d+$/.test(parts[1]) || !new RegExp('^\\d{1,3}(?:\\' + group + '\\d{3})+$').test(parts[0])) return NaN;
  normalized = parts[0].split(group).join('') + '.' + parts[1];
 } else if (/[.,]/.test(raw)) {
  const separator = raw.includes('.') ? '.' : ',';
  if (new RegExp('^\\d{1,3}(?:\\' + separator + '\\d{3})+$').test(raw)) normalized = raw.split(separator).join('');
  else if (/^\d+[.,]\d+$/.test(raw)) normalized = raw.replace(',', '.');
  else return NaN;
 }
 const number = Number(normalized);
 return Number.isFinite(number) && number <= Number.MAX_SAFE_INTEGER ? number : NaN;
}

function normalizeRow(row, {platform, source, line, now}) {
 const product = https(row.product_url), image = https(row.image);
 const identity = platform === 'shopee' ? shopeeIdentity(row.product_url) : (() => {
  const match = product?.pathname.match(/-i([1-9]\d*)-s([1-9]\d*)\.html$/);
  return product && ['lazada.vn', 'www.lazada.vn'].includes(product.hostname) && match ? {item_id: match[1], sku_id: match[2]} : null;
 })();
 if (!identity || row.item_id !== identity.item_id || row.shop_id && !/^[1-9]\d*$/.test(row.shop_id) ||
     platform === 'shopee' && row.shop_id !== identity.shop_id) throw Error('PRODUCT_IDENTITY_INVALID');
 const observed = sourceTime(row.observed_at);
 if (!Number.isFinite(observed) || observed > now) throw Error('EXPORT_TIME_INVALID');
 const observedAt = new Date(observed).toISOString(), price = csvNumber(row.price);
 if (!Number.isFinite(price) || price <= 0) throw Error('PRICE_INVALID');
 if (!image) throw Error('IMAGE_REQUIRED');
 if (!row.name || /[<>]/.test(row.name) || /(?:thực phẩm chức năng|thuốc|cá cược|crypto|tiền mã hóa|cho vay)/iu.test(row.name)) throw Error('TITLE_OR_VERTICAL_INVALID');
 if (row.currency && row.currency !== 'VND') throw Error('NOT_VND');
 const provider = platform === 'shopee' ? 'SHOPEE_AFFILIATE' : 'LAZAFFILIATE';
 const provenance = {provider, file: source, row: line, exportedAt: observedAt};
 const record = {
  id: platform === 'shopee' ? `shopee-${identity.shop_id}-${identity.item_id}` : `lazada:${identity.item_id}:${identity.sku_id}`,
  platform, merchant: platform, domain: platform + '.vn', product_id: identity.item_id,
  ...(row.shop_id ? {shop_id: row.shop_id} : {}), ...(identity.sku_id ? {sku_id: identity.sku_id} : {}),
  ...partnerOfferFields(row, product.href),
  name: row.name, category: row.category || null, image: image.href, currency: 'VND',
  observedPrice: price, salePrice: price, observedAt, source_updated_at: observedAt,
  priceScope: 'PARTNER_FEED_NOT_WALLET_PRICE',
  priceSource: {...provenance, source_url: product.href, observed_at: observedAt, source_updated_at: observedAt},
  source: provenance, product_url: product.href, aff_link: row.aff_link, publicLinks: {source: row.aff_link},
  affiliateEvidence: {provider, ...(platform === 'shopee' ? {account: row.account} : {memberId: row.member_id}), issuedLink: row.aff_link},
  affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED', publication: 'HELD_REDIRECT_NOT_CHECKED',
  marketplaceEvidence: null, fieldEvidence: {}, fixtureOnly: row.fixture_only === 'true'
 };
 for (const field of ['rating', 'productSold', 'reviewCount']) {
  if (row[field] === undefined || row[field] === '') continue;
  const value = csvNumber(row[field]);
  if (field === 'rating' && (!Number.isFinite(value) || value <= 0 || value > 5)) continue;
  if (field !== 'rating' && !Number.isSafeInteger(value)) throw Error('METRIC_INVALID');
  record.marketplaceEvidence ||= {provider, observedAt};
  record.marketplaceEvidence[field] = value;
  record.fieldEvidence['marketplaceEvidence.' + field] = {...provenance, value, source_url: product.href, product_url: product.href, observed_at: observedAt};
 }
 if (record.fixtureOnly) record.publication = 'HELD_FIXTURE';
 if (now - observed > MAX_SOURCE_AGE_MS) throw Error('SOURCE_TIME_STALE');
 const ratings = ratingFields({rating_avg: record.marketplaceEvidence?.rating, review_count: record.marketplaceEvidence?.reviewCount,
  sold: record.marketplaceEvidence?.productSold, freeship: row.freeship}, platform,
  {sourceUrl: product.href, productUrl: product.href, observedAt, provider});
 if (Object.keys(ratings).length) Object.assign(record, {...ratings, marketplaceEvidence: {...record.marketplaceEvidence, ...ratings.marketplaceEvidence}, fieldEvidence: {...ratings.fieldEvidence, ...record.fieldEvidence}});
 const validation = guardRecord(record, {now});
 if (validation.status !== 'AVAILABLE') throw Error(validation.reasons.join(','));
 return record;
}

export function parseInboxCsv(bytes, {platform, source, now = Date.now()} = {}) {
 if (!['shopee', 'lazada'].includes(platform) || !Number.isFinite(now)) throw Error('INBOX_INPUT_INVALID');
 const decoded = decodeCsv(bytes);
 const candidates = [',', ';', '\t'].map(delimiter => {
  try {
   const rows = rowsFor(decoded.text, delimiter);
   const headers = rows[0]?.map(value => aliases.get(headerKey(value)) || headerKey(value)) ?? [];
   return {delimiter, rows, headers, score: headers.filter(key => Object.hasOwn(columns.columns, key)).length};
  } catch { return null; }
 }).filter(Boolean).sort((a, b) => b.score - a.score);
 const chosen = candidates[0];
 if (!chosen || !chosen.rows.length) throw Error('CSV_QUOTING_OR_EMPTY');
 const {delimiter, rows, headers} = chosen;
 const required = [...columns.required, ...(platform === 'shopee' ? ['shop_id', 'account'] : ['member_id'])];
 const missing = required.filter(key => !headers.includes(key));
 if (missing.length || new Set(headers).size !== headers.length) throw Error('CSV_HEADER_INVALID:' + missing.join(','));
 const records = [], held = [], seen = new Set();
 let latestExport = null;
 for (const [index, cells] of rows.slice(1).entries()) {
  const line = index + 2;
  const row = Object.fromEntries(headers.map((key, i) => [key, cells[i]?.trim()]));
  try {
   if (cells.length !== headers.length) throw Error('CSV_COLUMN_COUNT');
   const exported = sourceTime(row.observed_at);
   if (Number.isFinite(exported) && exported <= now) {
    const at = new Date(exported).toISOString();
    if (!latestExport || at > latestExport) latestExport = at;
   }
   const record = normalizeRow(row, {platform, source, line, now});
   if (!latestExport || record.observedAt > latestExport) latestExport = record.observedAt;
   if (seen.has(record.id)) throw Error('DUPLICATE_PRODUCT');
   seen.add(record.id); records.push(record);
  } catch (error) { held.push({status: 'HELD', source, row: line, reason: error.message}); }
 }
 return {records, held, latestExport, encoding: decoded.encoding, bom: decoded.bom, delimiter, version: columns.schema};
}

// Recheck cached intake at every job run. Never refresh source timestamps.
export function mergeInboxRecords(result, records, {platform, now = Date.now()} = {}) {
 const seen = new Set(result.records.map(row => row.id));
 for (const record of records.filter(row => row.platform === platform)) {
  const validation = guardRecord(record, {now});
  const observed = sourceTime(record.observedAt);
  const reason = !Number.isFinite(observed) || observed > now || now - observed > MAX_SOURCE_AGE_MS ? 'SOURCE_TIME_STALE' :
   validation.status !== 'AVAILABLE' ? validation.reasons.join(',') : null;
  if (reason) { result.held.push({source: record.source?.file, reason}); continue; }
  if (seen.has(record.id)) {
   const index = result.records.findIndex(row => row.id === record.id), current = result.records[index];
   // A matching CSV can add sourced metrics while retaining the feed's price/action.
   if (record.product_url === current.product_url && record.marketplaceEvidence) {
    const enriched = {...current, marketplaceEvidence: {...current.marketplaceEvidence},
     fieldEvidence: {...current.fieldEvidence}, inboxSource: record.source,
     fixtureOnly: current.fixtureOnly === true || record.fixtureOnly};
    for (const prefix of ['', 'marketplaceEvidence.']) for (const field of
     ['rating_avg', 'review_count', 'rating', 'reviewCount', 'sold', 'freeship', 'productSold']) {
     const path = prefix + field, proof = record.fieldEvidence?.[path];
     const value = (prefix ? record.marketplaceEvidence : record)[field];
     if (value === undefined || !proof || Date.parse(enriched.fieldEvidence[path]?.observed_at) > Date.parse(proof.observed_at)) continue;
     (prefix ? enriched.marketplaceEvidence : enriched)[field] = value;
     enriched.fieldEvidence[path] = proof;
    }
    if (guardRecord(enriched, {now}).status === 'AVAILABLE') result.records[index] = enriched;
   }
   result.held.push({source: record.source?.file, reason: 'DUPLICATE_PRODUCT'}); continue;
  }
  seen.add(record.id); result.records.push(record);
 }
 result.status = result.records.length ? 'READY_OFFLINE' : 'HELD';
 result.publication = result.publication === 'HELD_FIXTURE' || result.records.some(row => row.fixtureOnly) ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED';
 return result;
}
