import test from 'node:test';
import assert from 'node:assert/strict';
import {hotListingRow, hotScore, orderByHot, tikiDeepLinkPrefix, fetchHotRows} from '../lib/books-hot.mjs';
import {bookCandidateLinkRows} from '../scripts/cloud-feed-jobs.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {inventoryRecords} from '../lib/books-inventory.mjs';

const AFF = 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=' + encodeURIComponent('https://tiki.vn/sach-a-p415822.html?spid=118954');
const PREFIX = tikiDeepLinkPrefix(['not a url', 'https://example.com/x', AFF]);
const NOW = Date.parse('2026-12-03T14:00:00Z');
const item = over => ({id: 279000001, seller_product_id: 279000002, url_key: 'sach-tam-ly-hoc-ve-tien', price: 143400, original_price: 239000,
 quantity_sold: {value: 29284}, rating_average: 4.8, review_count: 5000, inventory_status: 'available', primary_category_path: '1/2/8322/316/846', thumbnail_url: 'https://salt.tikicdn.com/a.jpg', ...over});

test('tiền tố deep link lấy từ link Tiki đã có, không viết cứng', () => {
 assert.equal(PREFIX, 'https://go.isclix.com/deep_link/7056405346456083290/4348614231480407268?url=');
 assert.equal(tikiDeepLinkPrefix(['https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent('https://shopee.vn/a')]), null);
 assert.equal(tikiDeepLinkPrefix([]), null);
});

test('dòng bán chạy giảm sâu: link bọc về đúng trang Tiki, mang số bán + sao', () => {
 const row = hotListingRow(item(), {prefix: PREFIX, category: 'Kinh tế', now: NOW});
 const dest = new URL(new URL(row.affiliate_url).searchParams.get('url'));
 assert.equal(dest.href, 'https://tiki.vn/sach-tam-ly-hoc-ve-tien-p279000001.html?spid=279000002');
 assert.deepEqual([row.price_vnd, row.listing_price_vnd, row.popularity.sold, row.popularity.rating, row.popularity.category], [143400, 239000, 29284, 4.8, 'Kinh tế']);
 assert.equal(guardRecord({merchant: 'tiki', product_id: row.product_id, spid: '279000002', source_url: dest.href, aff_link: row.affiliate_url}, {now: NOW}).status, 'AVAILABLE');
});

test('loại: bớt < 20%, bán < 100, sao < 4.5, sách bé, hết hàng, thiếu tiền tố', () => {
 const o = {prefix: PREFIX, now: NOW};
 assert.equal(hotListingRow(item({price: 200000}), o), null);
 assert.equal(hotListingRow(item({quantity_sold: {value: 99}}), o), null);
 assert.equal(hotListingRow(item({rating_average: 4.2}), o), null);
 assert.equal(hotListingRow(item({primary_category_path: '1/2/8322/316/393/856'}), o), null);
 assert.equal(hotListingRow(item({inventory_status: 'out_of_stock'}), o), null);
 assert.equal(hotListingRow(item(), {now: NOW}), null);
 assert.ok(hotListingRow(item({rating_average: 0, review_count: 0}), o), 'chưa có sao vẫn giữ nếu bán chạy');
});

test('điểm hot: bớt sâu + bán nhiều lên trước; không số bán = 0 và giữ thứ tự cũ', () => {
 const deep = {price_vnd: 110800, listing_price_vnd: 195000, popularity: {sold: 3179, rating: 4.7}};
 const shallow = {price_vnd: 190000, listing_price_vnd: 239000, popularity: {sold: 29284, rating: 4.8}};
 const plainA = {id: 'a', price_vnd: 100000, listing_price_vnd: 200000}, plainB = {id: 'b', price_vnd: 100000, listing_price_vnd: 300000};
 assert.ok(hotScore(deep) > hotScore(shallow));
 assert.equal(hotScore(plainA), 0);
 assert.deepEqual(orderByHot([plainA, shallow, plainB, deep]), [deep, shallow, plainA, plainB]);
});

test('fetchHotRows: gom nhiều ngành, bỏ trùng, chịu lỗi từng trang', async () => {
 let calls = 0;
 const http = {fixtureOnly: true, async get(url) { calls++; if (/page=2/.test(url)) throw Error('HTTP'); return {status: 200, body: {data: [item(), item({id: 279000009, seller_product_id: 279000010, price: 150000, original_price: 300000})]}}; }};
 const {rows, stats} = await fetchHotRows(http, {prefix: PREFIX, now: NOW, categories: [{id: 1, label: 'A'}, {id: 2, label: 'B'}], pages: 2, paceMs: 0, sleep: async () => {}});
 assert.equal(calls, 4); assert.equal(stats.failed, 2); assert.equal(rows.length, 2);
 assert.equal(rows[0].product_id, '279000009', '50% bớt đứng trước');
 assert.equal((await fetchHotRows(http, {now: NOW})).stats.reason, 'NO_TIKI_DEEPLINK_PREFIX');
});

test('sách bán chạy ngoài 5 nhu cầu (văn học) vẫn vào kho kệ chung; sách không số bán ngoài nhu cầu vẫn bị loại', () => {
 const base = {id: 'book-tiki-1', bucket: 'books', merchant: 'tiki', spid: '1', product_id: '2', title: 'Tiểu thuyết X', category: 'Nhà Sách Tiki>Sách tiếng Việt>Sách văn học>Tiểu thuyết',
  source_url: 'https://tiki.vn/x-p2.html?spid=1', affiliate_url: PREFIX + encodeURIComponent('https://tiki.vn/x-p2.html?spid=1'), image_url: 'https://salt.tikicdn.com/ts/product/a.jpg',
  price_vnd: 100000, listing_price_vnd: 150000, book: {author: 'A', publisher: 'B', pageCount: 200, coverType: 'Bìa mềm', isbn: null, identity: 'TIKI_SPID'},
  fixtureOnly: false, status: 'AVAILABLE', in_stock: true, observed_at: '2026-12-03T13:00:00.000Z', confirmed_at: '2026-12-03T13:00:00.000Z', expires_at: '2026-12-06T13:00:00.000Z',
  go_path: '/go/discovery?id=book-tiki-1', price_source: {provider: 'TIKI_API_V2', api: 'https://tiki.vn/api/v2/products/2?spid=1', observed_at: '2026-12-03T13:00:00.000Z'}};
 assert.equal(inventoryRecords({candidates: [base]}, {now: NOW}).length, 0);
 const [hot] = inventoryRecords({candidates: [{...base, popularity: {sold: 900, rating: 4.9}}]}, {now: NOW});
 assert.equal(hot?.editorial.need, 'Bán chạy');
});

test('link sách bán chạy được đưa vào khâu kiểm redirect, chỉ dòng AVAILABLE có số bán', () => {
 const ok = {id: 'book-tiki-1', fixtureOnly: false, status: 'AVAILABLE', popularity: {sold: 500}, affiliate_url: AFF, source_url: 'https://tiki.vn/sach-a-p415822.html?spid=118954', product_id: '415822', spid: '118954', title: 'A', price_vnd: 1, listing_price_vnd: 2};
 const rows = bookCandidateLinkRows({candidates: [ok, {...ok, id: 'h', status: 'HELD'}, {...ok, id: 'p', popularity: null}, {...ok, id: 'f', fixtureOnly: true}]});
 assert.deepEqual(rows.map(r => r.id), ['book-tiki-1']);
 assert.equal(rows[0].platform, 'tiki'); assert.equal(rows[0].product_url, ok.source_url);
 assert.equal(guardRecord(rows[0], {now: NOW}).status, 'AVAILABLE');
});
