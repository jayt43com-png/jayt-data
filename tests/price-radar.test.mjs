import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {radarRecords} from '../lib/price-radar.mjs';
import {shopeeObservations} from '../scripts/observe-prices-job.mjs';
import {tiktokRows} from '../lib/shopee-history-deals.mjs';

const at = '2026-11-17T03:00:00.000Z', now = Date.parse(at);
const shop = (extra = {}) => ({sku: '900001', price: 12000, url: 'https://shopee.vn/product/800001/900001', ...extra});
const tik = (extra = {}) => ({id: '1733724538346374522', title: 'Mẫu kiểm thử', has_inventory: true,
 original_price: {minimum_amount: '12000', maximum_amount: '12000', currency: 'VND'},
 detail_link: 'https://shop.tiktok.com/view/product/1733724538346374522?region=VN', ...extra});
const run = (rows, platform = 'shopee') => radarRecords(rows, platform, {now});
const rejected = (rows, reason, platform = 'shopee') => {
 const out = run(rows, platform);
 assert.deepEqual(out.records, []);
 assert.deepEqual(out.rejected, {[reason]: rows.length});
 assert.deepEqual(out.health, {rows: rows.length, valid_pct: 0, junk: rows.length});
};

test('bản ghi: đủ dữ liệu Shopee -> đúng năm trường và thời điểm caller', () => {
 assert.deepEqual(run([shop()]), {records: [{platform: 'shopee', item_key: 'shopee:900001',
  price: 12000, observed_at: at, source: shop().url}], rejected: {}, health: {rows: 1, valid_pct: 100, junk: 0}});
 assert.deepEqual(radarRecords([shop()], 'shopee', {now: at}), run([shop()]));
});
test('bản ghi: thiếu mã hàng hoặc hàng không phải object -> loại đúng lý do', () => {
 rejected([shop({sku: undefined}), shop({sku: ''}), shop({sku: '12'}), shop({sku: 'abc'})], 'PRODUCT_ID');
 rejected([null, undefined, 5, [], 'row'], 'ROW_INVALID');
});
test('bản ghi: product_id có campaign và sku ưu tiên -> cùng định danh job', () => {
 const rows = [shop({sku: undefined, product_id: '322_900001'}), shop({sku: ' 900002 ', product_id: '322_900003'})];
 assert.deepEqual(run(rows).records.map(r => r.item_key), ['shopee:900001', 'shopee:900002']);
});
test('bản ghi: nhiều hàng lỗi rồi hàng đúng -> vẫn giữ hàng cuối', () => {
 const out = run([...Array.from({length: 10000}, () => null), shop()]);
 assert.equal(out.records[0].price, 12000);
 assert.equal(out.rejected.ROW_INVALID, 10000);
 assert.equal(out.health.junk, 10000);
});
test('giá: số và chuỗi nguyên -> không lấy discount thay giá quan sát', () => {
 assert.equal(run([shop({price: '12000.00', discount: 1})]).records[0].price, 12000);
});
test('giá: thiếu, sai kiểu, số lẻ, chuỗi dấu phẩy -> không ép thành giá thật', () => {
 rejected([undefined, null, '', true, [], {}, '5,000', '5.000 đ', NaN, Infinity, 5000.5, Number.MAX_SAFE_INTEGER + 1]
  .map(price => shop({price})), 'PRICE_INVALID');
});
const checkBounds = radar => {
 const rows = [4999, 5000, 30000000, 30000001].map((price, i) => shop({sku: String(900001 + i), price}));
 const out = radar(rows, 'shopee', {now});
 assert.deepEqual(out.records.map(r => r.price), [5000, 30000000]);
 assert.deepEqual(out.rejected, {PRICE_BELOW_FLOOR: 1, PRICE_ABOVE_CEILING: 1});
};
test('giá: 4999, 5000, 30000000, 30000001 -> chỉ nhận hai biên trong', () => checkBounds(radarRecords));
test('giá: lô toàn giá rác 0 và âm -> không bỏ sót số đếm', () => {
 rejected(Array.from({length: 10000}, (_, i) => shop({price: -i})), 'PRICE_BELOW_FLOOR');
});
test('giá khoảng: min bằng max TikTok -> đúng giá đơn', () => {
 assert.equal(run([tik()], 'tiktok').records[0].price, 12000);
 assert.equal(run([shop({price_min: 12000, price_max: 12000})]).records[0].price, 12000);
});
test('giá khoảng: khác hai đầu, thiếu đầu hoặc chuỗi khoảng -> loại', () => {
 rejected(['5000-9000', '5000 – 9000', '5000~9000'].map(price => shop({price})), 'PRICE_RANGE');
 rejected([shop({priceMin: 5000, priceMax: 9000}), shop({price_min: 5000}), shop({price_max: 9000})], 'PRICE_RANGE');
 rejected([tik({original_price: {minimum_amount: '5000', maximum_amount: '9000'}}),
  tik({original_price: {minimum_amount: '5000'}})], 'PRICE_RANGE', 'tiktok');
});
test('giá khoảng: đảo hai đầu, thiếu giá gốc -> không dùng giá khác thay thế', () => {
 rejected([tik({original_price: {minimum_amount: '9000', maximum_amount: '5000'}})], 'PRICE_RANGE', 'tiktok');
 rejected([tik({original_price: null, sales_price: 12000})], 'PRICE_INVALID', 'tiktok');
});
test('giá khoảng: 10000 hàng có khoảng -> loại tất cả', () => {
 rejected(Array.from({length: 10000}, () => shop({priceMin: 5000, priceMax: 9000})), 'PRICE_RANGE');
});
test('tồn kho: Shopee không báo hết và TikTok has_inventory true -> nhận', () => {
 assert.equal(run([shop({out_of_stock: false})]).records[0].price, 12000);
 assert.equal(run([tik()], 'tiktok').records[0].price, 12000);
});
test('tồn kho: hết hàng hoặc TikTok thiếu xác nhận -> loại', () => {
 rejected([shop({out_of_stock: true}), shop({has_inventory: false})], 'OUT_OF_STOCK');
 rejected([tik({has_inventory: false}), tik({has_inventory: undefined}), tik({has_inventory: 'true'})], 'OUT_OF_STOCK', 'tiktok');
});
test('tồn kho: stock 0 và chuỗi 0 -> loại, stock 1 -> nhận', () => {
 rejected([shop({stock: 0}), shop({stock: '0'}), shop({out_of_stock: 'true'}), shop({out_of_stock: 1})], 'OUT_OF_STOCK');
 assert.equal(run([shop({stock: 1})]).records[0].price, 12000);
});
test('tồn kho: cả lô hết hàng -> junk bằng tổng hàng', () => {
 rejected(Array.from({length: 10000}, () => shop({out_of_stock: true})), 'OUT_OF_STOCK');
});
test('nguồn: affiliate có target https -> cùng URL bằng chứng với job', () => {
 const row = shop({url: undefined, aff_link: 'https://go.isclix.com/deep_link/1/2?url=' + encodeURIComponent(shop().url)});
 assert.equal(run([row]).records[0].source, shopeeObservations([row], {observedAt: at}).records[0].source_url);
 assert.equal(run([shop({aff_link: 'broken'})]).records[0].source, shop().url);
});
test('nguồn: thiếu URL, http, sai sàn, userinfo và port -> loại', () => {
 rejected([undefined, 'http://shopee.vn/x', 'https://shopee.vn.evil.example/x', 'https://evil.example/x',
  'https://user:pass@shopee.vn/x', 'https://shopee.vn:444/x', 'https://www.tiktok.com/x']
  .map(url => shop({url})), 'SOURCE_URL');
 rejected([tik({detail_link: 'https://tiktok.com.evil.example/x'}), tik({detail_link: 'http://shop.tiktok.com/x'}),
  tik({detail_link: 'https://u:p@shop.tiktok.com/x'})], 'SOURCE_URL', 'tiktok');
});
test('nguồn: TikTok gốc và tên miền con -> giữ URL không cắt tham số', () => {
 for (const host of ['tiktok.com', 'www.tiktok.com', 'shop.tiktok.com']) {
  const row = tik({detail_link: `https://${host}/view/product/1733724538346374522?region=VN`});
  assert.equal(run([row], 'tiktok').records[0].source, row.detail_link);
 }
});
test('nguồn: lô toàn URL không hợp lệ -> không sinh nguồn mặc định', () => {
 rejected(Array.from({length: 10000}, () => shop({url: 'invalid'})), 'SOURCE_URL');
});
test('trùng khóa: mã khác nhau -> giữ cả hai giá', () => {
 assert.deepEqual(run([shop(), shop({sku: '900002', price: 15000})]).records.map(r => r.price), [12000, 15000]);
});
test('trùng khóa: sku và product_id cùng món -> giữ hàng hợp lệ đầu', () => {
 const out = run([shop(), shop({sku: undefined, product_id: '322_900001', price: 15000})]);
 assert.deepEqual(out.records.map(r => r.price), [12000]);
 assert.deepEqual(out.rejected, {DUPLICATE: 1});
});
test('trùng khóa: hàng lỗi trước không chiếm khóa -> hàng sau được nhận', () => {
 const out = run([shop({price: 0}), shop()]);
 assert.equal(out.records[0].price, 12000);
 assert.deepEqual(out.rejected, {PRICE_BELOW_FLOOR: 1});
});
test('trùng khóa: lô 10000 cùng khóa -> giữ đầu và đếm toàn bộ phần trùng', () => {
 const rows = Array.from({length: 10000}, () => shop()), out = run(rows);
 assert.equal(out.rejected.DUPLICATE, rows.length - out.records.length);
 assert.deepEqual(out.records.map(r => r.item_key), ['shopee:900001']);
});
test('health: hỗn hợp đúng sai -> phần trăm làm tròn hai chữ số', () => {
 const out = run([shop(), shop({price: 0}), shop({url: 'invalid'})]);
 assert.deepEqual(out.health, {rows: 3, valid_pct: 33.33, junk: 2});
 assert.equal(Object.values(out.rejected).reduce((a, b) => a + b, 0), out.health.junk);
});
test('health: mảng rỗng -> không NaN và không báo 100 phần trăm', () => {
 assert.deepEqual(run([]), {records: [], rejected: {}, health: {rows: 0, valid_pct: 0, junk: 0}});
});
test('đầu vào: sai sàn, sai mảng hoặc thiếu giờ -> báo lỗi, không tự bịa freshness', () => {
 for (const platform of ['lazada', 'tiktokshop', null]) assert.throws(() => run([], platform), /PLATFORM_INVALID/);
 for (const rows of [null, {}, 'rows']) assert.throws(() => run(rows), /ROWS_INVALID/);
 for (const time of [undefined, null, '', 'invalid', '2026-11-17', Infinity, NaN, true]) {
  assert.throws(() => radarRecords([shop()], 'shopee', {now: time}), /OBSERVED_AT_INVALID/);
 }
});
test('tiền tệ: VND hoặc không có trường -> nhận; currency khác hoặc null -> loại', () => {
 assert.equal(run([shop({currency: 'VND'})]).records[0].price, 12000);
 rejected([shop({currency: 'USD'}), shop({currency: null})], 'CURRENCY');
 rejected([tik({original_price: {minimum_amount: '12000', maximum_amount: '12000', currency: 'USD'}})], 'CURRENCY', 'tiktok');
});
test('tương thích: raw TikTok và tiktokRows -> bản ghi giống nhau, không đổi đầu vào', () => {
 const products = [tik()], before = structuredClone(products);
 assert.deepEqual(run(products, 'tiktok'), run(tiktokRows(products), 'tiktok'));
 assert.deepEqual(products, before);
 const row = shop(), clone = structuredClone(row), record = run([row]).records[0];
 const legacy = shopeeObservations([row], {observedAt: at}).records[0];
 assert.deepEqual(record, {platform: legacy.platform, item_key: legacy.id, price: legacy.price_vnd,
  observed_at: legacy.observed_at, source: legacy.source_url});
 assert.deepEqual(row, clone);
});
test('mẫu offline: shopee.json và tiktok-products.json -> báo tỷ lệ fixture, không coi là capture thật', async t => {
 const shopee = JSON.parse(await readFile(new URL('./fixtures/V2-10589/shopee.json', import.meta.url), 'utf8'));
 const tiktok = JSON.parse(await readFile(new URL('./fixtures/V2-10589/tiktok-products.json', import.meta.url), 'utf8'));
 for (const [name, fixture, rows, platform, pct] of [
  ['shopee.json', shopee, shopee.data, 'shopee', 33.33],
  ['tiktok-products.json', tiktok, tiktok.data.products, 'tiktok', 20]
 ]) {
  assert.equal(fixture.source, 'fixture');
  const out = radarRecords(rows, platform, {now: fixture.observed_at});
  assert.equal(out.health.valid_pct, pct);
  assert.equal(out.health.junk + out.records.length, rows.length);
  assert.ok(out.records.every(r => r.source && r.observed_at === fixture.observed_at));
  t.diagnostic(`${name}: ${out.health.valid_pct}% hợp lệ (fixture), ${out.health.junk}/${out.health.rows} loại`);
 }
});
test('đột biến: đổi trần thành loại cả 30 triệu -> ca biên phát hiện', async () => {
 const original = await readFile(new URL('../lib/price-radar.mjs', import.meta.url), 'utf8');
 const mutant = original.replace('price > PRICE_CEILING', 'price >= PRICE_CEILING');
 assert.notEqual(mutant, original);
 const module = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 assert.throws(() => checkBounds(module.radarRecords), assert.AssertionError);
});
