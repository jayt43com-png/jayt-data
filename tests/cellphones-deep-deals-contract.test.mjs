import test from 'node:test';
import assert from 'node:assert/strict';
import {collectAtDeepDeals} from '../scripts/at-deep-deals-job.mjs';
import {pickWithCategoryShare} from '../lib/at-scan-live-pool.mjs';

const at = '2026-12-10T00:00:00.000Z';
const row = (id, category) => ({
 product_id: `cps-${id}`, name: `${category} mẫu ${id}`, domain: 'cellphones.com.vn', cate: category,
 price: 1_000_000, discount: 700_000, price_original: 1_000_000, price_vnd: 700_000,
 image: `https://cdn2.cellphones.com.vn/${id}.jpg`, url: `https://cellphones.com.vn/san-pham-${id}.html`,
 aff_link: `https://go.isclix.com/deep_link/123?url=${encodeURIComponent(`https://cellphones.com.vn/san-pham-${id}.html`)}`
});
const shard = (block, items, totalPages = 40) => ({schema: 'jayt-at-scan-v1', domain: 'cellphones.com.vn', at, block, total_pages: totalPages, items});

test('CellphoneS shard merge: đọc mọi khối, giá gốc/bán thật, >=100 deal sâu và không để danh mục lấn pool', () => {
 const categories = ['Điện thoại', 'Máy tính bảng', 'Tai nghe', 'Gia dụng'];
 const items = Array.from({length: 160}, (_, i) => row(i, categories[i % categories.length]));
 const out = collectAtDeepDeals({
  'cellphones.com.vn-b0.json': shard(0, items.slice(0, 80)),
  'cellphones.com.vn-b1.json': shard(1, items.slice(80))
 }, {now: Date.parse('2026-12-10T01:00:00.000Z'), capPerPlatform: 150});
 const cps = out.platforms.cellphones;
 assert.equal(cps.status, 'READY');
 assert.equal(cps.files_expected, 2);
 assert.equal(cps.files_used, 2);
 assert.equal(cps.target_min_met, true);
 assert.equal(out.records.filter(r => r.platform === 'cellphones').length >= 100, true);
 assert.equal(out.records.filter(r => r.platform === 'cellphones').every(r => r.price_original === 1_000_000 && r.price_vnd === 700_000 && r.sale_pct_declared === 30), true);
 const counts = new Map();
 for (const r of out.records.filter(r => r.platform === 'cellphones')) counts.set(r.category, (counts.get(r.category) ?? 0) + 1);
 assert.equal(Math.max(...counts.values()) <= 60, true);
});

test('CellphoneS shard completeness: thiếu block trong total_pages thì giữ PARTIAL dù đã đủ 100 dòng', () => {
 const items = Array.from({length: 100}, (_, i) => row(i, 'Điện thoại'));
 const out = collectAtDeepDeals({'cellphones.com.vn-b1.json': shard(1, items)}, {
  now: Date.parse('2026-12-10T01:00:00.000Z'), capPerPlatform: 150
 });
 assert.equal(out.platforms.cellphones.kept, 100);
 assert.equal(out.platforms.cellphones.files_expected, 2);
 assert.equal(out.platforms.cellphones.files_missing, 1);
 assert.equal(out.platforms.cellphones.status, 'PARTIAL');
});

test('tỷ trọng danh mục: nhóm phụ kiện không lấn điện thoại khi có đủ nguồn thay thế', () => {
 const rows = Array.from({length: 200}, (_, i) => ({id: i, category: i < 180 ? 'phụ kiện' : 'điện thoại'}));
 const out = pickWithCategoryShare(rows, 100, {categoryOf: x => x.category});
 assert.equal(out.length, 100);
 assert.equal(out.filter(x => x.category === 'phụ kiện').length, 80);
 assert.equal(out.filter(x => x.category === 'điện thoại').length, 20);
});

test('tỷ trọng danh mục: không lọc khi dưới cap và từ chối cấu hình tỷ trọng sai', () => {
 const rows = [{category: 'a'}, {category: 'a'}];
 assert.deepEqual(pickWithCategoryShare(rows, 3), rows);
 assert.throws(() => pickWithCategoryShare([...rows, {category: 'b'}, {category: 'c'}], 2, {maxCategoryShare: 0}), /CATEGORY_SHARE_INVALID/);
});
