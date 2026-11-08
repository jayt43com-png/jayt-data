import {sourceTime} from './data-window.mjs';
import {marketplaceDeals, marketplaceSource} from './marketplace-deals.mjs';
import {discoveryReason} from '../src/discovery.js';

const voucherIdentity = row => /voucher|phiếu|ẩm thực|đồ uống/iu.test(row.category ?? row.cate ?? '') &&
 /voucher|phiếu/iu.test((row.title ?? row.name ?? '') + ' ' + (row.category ?? row.cate ?? '')) &&
 /cà phê|coffee|highlands|đồ uống|trà sữa/iu.test(row.title ?? row.name ?? '');

export function coffeeVouchers(feed, {now = Date.now()} = {}) {
 const sourceRows = Array.isArray(feed) ? feed : feed?.records ?? feed?.data ?? [];
 if (!Array.isArray(sourceRows)) return {records: [], held: [{reason: 'MARKETPLACE_FEED_INVALID'}], tracked: []};
 const rows = sourceRows.filter(row => row && voucherIdentity(row));
 const prepared = marketplaceDeals({...feed, records: rows}, {now}), records = [], held = [...prepared.held];
 for (const row of prepared.records) {
  if (!row.terms || !(sourceTime(row.provider_expires_at) > now)) {
   held.push({id: row.id, reason: 'VOUCHER_TERMS_OR_EXPIRY_MISSING'}); continue;
  }
  records.push({...row, bucket: 'coffee_offers', kind: 'E_VOUCHER', product_deal: true});
 }
 return {records, held, tracked: rows.map(row => ({merchant: marketplaceSource(row).merchant ?? 'unknown'}))};
}

// Physical goods use the sourced price window, not a voucher redemption date.
// Both title and category must match; never turn an arbitrary SKU into coffee.
export function coffeeGoods(feed, {now = Date.now()} = {}) {
 const sourceRows = Array.isArray(feed) ? feed : feed?.records ?? feed?.data ?? [];
 if (!Array.isArray(sourceRows)) return {records: [], held: [{reason: 'MARKETPLACE_FEED_INVALID'}], tracked: []};
 const rows = sourceRows.filter(row => row && !voucherIdentity(row) && (
  /(?:ly|bình|cốc) giữ nhiệt/iu.test(row.title ?? row.name ?? '') && /giữ nhiệt|gia dụng|nhà cửa/iu.test(row.category ?? row.cate ?? '') ||
  /cà phê (?:gói|hòa tan|hoà tan|phin giấy|văn phòng)|coffee (?:bag|instant)/iu.test(row.title ?? row.name ?? '') &&
   /cà phê|coffee|đồ uống|thực phẩm/iu.test(row.category ?? row.cate ?? '')));
 const prepared = marketplaceDeals({...feed, records: rows}, {now});
 return {records: prepared.records.map(row => ({...row, id: 'coffee-' + row.id, bucket: 'coffee_offers', kind: 'COFFEE_GOODS', product_deal: true,
  go_path: '/go/discovery?id=' + encodeURIComponent('coffee-' + row.id)})), held: prepared.held,
  tracked: rows.map(row => ({merchant: marketplaceSource(row).merchant ?? 'unknown'}))};
}

export function coffeeInventoryStatus(records, {now = Date.now(), fixtureOnly = false, publication, held = [], tracked} = {}) {
 const coffee = records.filter(row => row.bucket === 'coffee_offers');
 tracked ??= coffee;
 const fresh = coffee.filter(row => !discoveryReason(row, now));
 const sources = [...new Set(['highlands', 'thecoffeehouse', 'phela', 'shopee', 'tiktokshop', 'lazada', 'tiki', ...tracked.map(row => row.merchant)])];
 return {schema: 'jayt-coffee-inventory-v1', prepared_at: new Date(now).toISOString(), fixtureOnly,
  publication, writes: 0, fresh_count: fresh.length, total_count: tracked.length, minimum: 5,
  status: fresh.length >= 5 ? 'ENOUGH_CANDIDATES' : fresh.length ? 'LOW' : 'MISSING_DATA',
  by_source: Object.fromEntries(sources.map(source => [source, {fresh: fresh.filter(row => row.merchant === source).length,
   total: tracked.filter(row => row.merchant === source).length}])), held_count: held.length};
}
