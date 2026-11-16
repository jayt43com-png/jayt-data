import assert from 'node:assert/strict';
import {test} from 'node:test';
import {bookCandidates} from '../scripts/books-feed-job.mjs';
import {buildBookImageLedger} from '../scripts/deal-image-ledger-job.mjs';
import {inventoryRecords} from '../lib/books-inventory.mjs';

const aff = id => 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent(`https://tiki.vn/sach-a-p${id}.html?spid=${id + 1}`);
const row = (id, price, list) => ({platform: 'tiki', domain: 'tiki.vn', id: 'tiki.vn:62_' + id, product_id: '62_' + id, name: 'x', price_vnd: price, listing_price_vnd: list,
 affiliate_url: aff(id), image: 'https://salt.tikicdn.com/a.jpg', observed_at: '2026-11-15T00:00:00Z', category: null, discount_rate: 0, campaign: 'tikivn', promotion: null,
 affiliate_url_: null, source_updated_at: '2026-11-15T00:00:00Z', listingPrice: list, salePrice: price, fixtureOnly: false});
const product = crumbs => ({status: 200, body: {name: 'Sach A', breadcrumbs: crumbs.map(name => ({name})), description: '<p>none</p>', thumbnail_url: 'https://salt.tikicdn.com/t.jpg'}});

test('book candidates: only Tiki rows with >=20% off whose Tiki breadcrumb is a book category; no ISBN is invented', async () => {
 const http = {async get(url) { return /p1\b|\/1\?/.test(url) ? product(['Nhà Sách Tiki', 'Sách tiếng Việt', 'Sách kỹ năng sống']) : product(['Điện Thoại - Máy Tính Bảng']); }};
 const catalog = {records: [row(1, 70000, 100000), row(5, 50000, 100000), row(3, 90000, 100000)], priceObservations: []};
 const {inventory, affiliates} = await bookCandidates(catalog, {http, paceMs: 0});
 assert.equal(inventory.allowNoIsbn, true);
 assert.equal(inventory.stats.probed, 2);
 assert.deepEqual(inventory.candidates.map(c => c.spid), ['2'], 'only the book-category row with a discount');
 for (const c of inventory.candidates) { assert.equal(c.book.isbn, null); assert.equal(c.status, 'HELD'); assert.ok(affiliates[c.spid]); }
});

test('book without ISBN is publishable only with the TIKI_SPID identity', () => {
 const confirmed = {id: 'book-tiki-2', spid: '2', status: 'AVAILABLE', title: 't', category: 'Nhà Sách Tiki>Sách kỹ năng sống', image_url: 'https://salt.tikicdn.com/a.jpg',
  book: {isbn: null, identity: 'TIKI_SPID', author: 'a', publisher: 'p', pageCount: 10, coverType: 'Bìa mềm'}};
 assert.equal(inventoryRecords({candidates: [{...confirmed, book: {...confirmed.book, identity: undefined}}]}, {now: Date.now()}).length, 0);
});

test('book image ledger: only AVAILABLE non-fixture books with a picture and an affiliate link', () => {
 const rights = {channels: {tiki: {status: 'APPROVED', evidenceUrl: 'https://api.accesstrade.vn/v1/campaigns', reviewedBy: 'x', reviewedAt: '2026-11-15T00:00:00Z', expiresAt: '2026-12-01T00:00:00Z'}}};
 const base = {id: 'book-tiki-2', status: 'AVAILABLE', product_id: '1', spid: '2', source_url: 'https://tiki.vn/a-p1.html?spid=2', affiliate_url: aff(1), image_url: 'https://salt.tikicdn.com/a.jpg', observed_at: '2026-11-15T00:00:00Z'};
 const items = buildBookImageLedger({candidates: [base, {...base, id: 'b2', status: 'HELD'}, {...base, id: 'b3', fixtureOnly: true}, {...base, id: 'b4', image_url: null}]}, rights);
 assert.deepEqual(items.map(i => [i.id, i.kind]), [['book-tiki-2', 'book']]);
});