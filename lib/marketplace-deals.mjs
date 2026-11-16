import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {sourceTime} from './data-window.mjs';
import {plain} from './fixture-http.mjs';
import {https} from './importers/shopee-csv-importer.mjs';
import {discoveryReason} from '../src/discovery.js';
import {guardRecord} from './truth-and-affiliate-guard.mjs';

export const DEAL_TTL = 72 * 3600000;
export const excludedDeal = /thực phẩm chức năng|tpcn|cá cược|crypto|cho vay|vay tiền|kh\u00e1ch s\u1ea1n|khach san|(?<![\p{L}\p{N}])b(?![\p{L}\p{N}])/iu;
const money = value => /^(?:[1-9]\d*)(?:\.0+)?$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
const fail = reason => { throw Error(reason); };

export function marketplaceSource(row) {
 const affiliate_url = row.affiliate_url ?? row.aff_link;
 const explicitSource = row.product_url ?? row.url ?? row.source_url;
 const source = explicitSource === undefined || explicitSource === affiliate_url ? https(https(affiliate_url)?.searchParams.get('url')) : https(explicitSource);
 const merchant = Object.keys(permissions.channels).filter(key => ['shopee', 'tiktokshop', 'lazada', 'tiki'].includes(key))
  .find(key => [permissions.channels[key].domain, 'www.' + permissions.channels[key].domain].includes(source?.hostname));
 return {source, merchant};
}

// Accept normalized job records or an explicitly captured AT datafeed envelope.
// price/discount in raw AT rows mean listing/sale, never the reverse.
export function marketplaceDeals(feed = {}, {now = Date.now()} = {}) {
 const rows = Array.isArray(feed) ? feed : feed.records ?? feed.data ?? [];
 if (!Array.isArray(rows)) return {records: [], held: [{reason: 'MARKETPLACE_FEED_INVALID'}], total: 0};
 const records = [], held = [], seen = new Set();
 for (const [index, row] of rows.entries()) {
  try {
   if (!row || row.state === 'HELD' || row.status !== undefined && !['AVAILABLE', 1].includes(row.status)) fail('UPSTREAM_HELD');
   const affiliate_url = row.affiliate_url ?? row.aff_link;
   const {source, merchant} = marketplaceSource(row);
   if (!merchant || row.platform && row.platform !== merchant || row.domain && row.domain !== permissions.channels[merchant].domain) fail('MARKETPLACE_SOURCE_INVALID');
   const title = plain(row.title ?? row.name), category = plain(row.category ?? row.cate);
   if (!title || !category || excludedDeal.test(title + ' ' + category)) fail('DEAL_CATEGORY_INVALID');
   const rawAT = row.price_vnd == null && row.salePrice == null && row.observedPrice == null && ('discount' in row || row.aff_link !== undefined);
   if (rawAT && !(money(row.discount) > 24)) fail('AT_SALE_PRICE_MISSING');
   const price_vnd = money(row.price_vnd ?? row.salePrice ?? row.observedPrice ?? row.discount);
   const listing_price_vnd = money(row.listing_price_vnd ?? row.listingPrice ?? row.price);
   if (!price_vnd || !listing_price_vnd || BigInt(price_vnd) * 100n > BigInt(listing_price_vnd) * 80n) fail('DISCOUNT_BELOW_20');
   if (row.discount_rate !== undefined) {
    const inputRate = typeof row.discount_rate === 'number' || typeof row.discount_rate === 'string' && row.discount_rate.trim() ? Number(row.discount_rate) : NaN;
    const rate = inputRate <= 1 ? inputRate * 100 : inputRate;
    if (!Number.isFinite(rate) || rate < 0 || rate > 100 || Math.abs(rate - (1 - price_vnd / listing_price_vnd) * 100) > 1) fail('DISCOUNT_RATE_MISMATCH');
   }
   const observed_at = row.observed_at ?? row.observedAt ?? feed.observed_at;
   const source_updated_at = row.source_updated_at ?? row.priceSource?.source_updated_at ?? row.update_time;
   const observed = sourceTime(observed_at), updated = sourceTime(source_updated_at);
   if (!(observed <= now && updated <= observed && now - updated < DEAL_TTL)) fail('PRICE_SOURCE_STALE_OR_MISSING');
   const provider = row.priceSource?.provider ?? row.provenance?.provider ?? feed.provider;
   if (!plain(provider)) fail('PRICE_PROVENANCE_REQUIRED');
   const providerExpiry = row.provider_expires_at ?? row.provider_end_time ?? row.end_date ?? row.end_time;
   const expires = Math.min(row.expires_at === undefined ? Infinity : sourceTime(row.expires_at),
    providerExpiry === undefined ? Infinity : sourceTime(providerExpiry), updated + DEAL_TTL);
   if (!(expires > now)) fail('DEAL_EXPIRED');
   const id = row.id ?? merchant + '-' + row.product_id;
   if (!row.id && !row.product_id || !/^[a-zA-Z0-9:_-]{1,160}$/.test(id)) fail('DEAL_ID_INVALID');
   if (seen.has(id) || seen.has(source.href)) fail('DUPLICATE_DEAL');
   const record = {id, sku: String(row.sku ?? row.spid ?? row.product_id ?? id), bucket: 'cross_sell', status: 'AVAILABLE',
    title, category, merchant, product_id: row.product_id, spid: row.spid, source_url: source.href, affiliate_url,
    affiliateEvidence: row.affiliateEvidence, observed_at, source_updated_at,
    expires_at: new Date(Math.min(expires, updated + DEAL_TTL)).toISOString(),
    not_before: row.not_before ?? row.start_date ?? row.start_time, price_vnd, listing_price_vnd,
    image_url: row.image_url ?? row.image, in_stock: row.in_stock === true || row.inventory_status === 'available',
    terms: plain(row.terms ?? row.desc ?? row.description), provider_expires_at: providerExpiry ?? null,
    priceSource: {provider, source_url: row.priceSource?.source_url ?? feed.endpoint ?? source.href, observed_at, source_updated_at},
    fixtureOnly: feed.fixtureOnly === true || row.fixtureOnly === true,
    go_path: '/go/discovery?id=' + encodeURIComponent(id)};
   const reason = discoveryReason(record, now);
   if (reason) fail(reason);
   if (guardRecord({...record, provider_end_time: providerExpiry, publicLinks: {source: affiliate_url}}, {now}).status !== 'AVAILABLE') fail('TRUTH_OR_AFFILIATE_INVALID');
   seen.add(id); seen.add(source.href); records.push(record);
  } catch (error) { held.push({id: row?.id ?? index, reason: /^[A-Z_0-9]+$/.test(error.message) ? error.message : 'DEAL_INVALID'}); }
 }
 return {records, held, total: rows.length};
}

// Internal provenance is retained in candidates, never in the public card URLs.
export function dealCard(record) {
 return {id: record.id, title: record.title, merchant: record.merchant, category: record.category,
  price_vnd: record.price_vnd, listing_price_vnd: record.listing_price_vnd, image_url: record.image_url,
  observed_at: record.observed_at, expires_at: record.expires_at, terms: record.terms,
  go_path: record.go_path, source_url: record.go_path};
}
