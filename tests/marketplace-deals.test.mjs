import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {marketplaceDeals} from '../lib/marketplace-deals.mjs';
import {sampleDeal, sampleNow as now} from '../fixtures/coffee-cross-sell.sample.mjs';

const row = () => sampleDeal(101, 'Sạc dự phòng', 'Phụ kiện');
const run = rows => marketplaceDeals({fixtureOnly: true, records: rows}, {now});
const raw = value => { const {price_vnd, listing_price_vnd, ...rest} = row(); return {...rest, price: listing_price_vnd, discount: value}; };

test('giá AT: đủ giá -> giữ giá bán thật', () => {
 assert.equal(run([raw(80000)]).records[0].price_vnd, 80000);
});
test('giá AT: thiếu hoặc bằng không -> giữ lại có lý do', () => {
 for (const value of [undefined, 0, '0.00']) assert.equal(run([raw(value)]).held[0].reason, 'AT_SALE_PRICE_MISSING');
});
test('giá AT: 7 đến 24 bất thường và ranh giới -> giữ lại', () => {
 for (const value of [7, 17, 24]) assert.equal(run([raw(value)]).held[0].reason, 'AT_SALE_PRICE_MISSING');
 assert.equal(run([raw(25)]).records[0].price_vnd, 25);
});
test('giá AT: nhiều dòng lỗi -> vẫn xử lý dòng tốt', () => {
 const rows = Array.from({length: 30}, () => raw(0)); rows.push(raw(80000));
 const result = run(rows); assert.equal(result.held.length, 30); assert.equal(result.records[0].price_vnd, 80000);
});

test('giá AT: mẫu 200 dòng Shopee có tỷ lệ 1 -> giữ đúng lý do thiếu giá bán', () => {
 const rows = Array.from({length: 200}, (_, i) => ({...raw(i < 170 ? 0 : 7 + (i - 170) % 18),
  discount_rate: 1, discount_amount: 20000}));
 const result = run(rows);
 assert.deepEqual(result.records, []);
 assert.equal(result.held.length, rows.length);
 assert.ok(result.held.every(item => item.reason === 'AT_SALE_PRICE_MISSING'));
});
test('đơn vị tiền: đuôi không thập phân -> nhận giá chính xác', () => {
 assert.deepEqual(run([{...row(), price_vnd: '80000.00', listing_price_vnd: '100000.0'}]).records.map(x => [x.price_vnd, x.listing_price_vnd]), [[80000, 100000]]);
});
test('đơn vị tiền: thiếu hoặc có phần lẻ -> giữ lại', () => {
 for (const value of [undefined, '80000.01', '0.0']) assert.equal(run([{...row(), price_vnd: value}]).held[0].reason, 'DISCOUNT_BELOW_20');
});
test('đơn vị tiền: số nguyên an toàn và vượt ngưỡng -> phân loại', () => {
 assert.equal(run([{...row(), price_vnd: '80000.0'}]).records[0].price_vnd, 80000);
 assert.equal(run([{...row(), price_vnd: '9007199254740992.00'}]).held[0].reason, 'DISCOUNT_BELOW_20');
});
test('đơn vị tiền: nhiều dòng sai -> không cản dòng hợp lệ', () => {
 const result = run([...Array.from({length: 20}, () => ({...row(), price_vnd: '1.1'})), row()]);
 assert.equal(result.held.length, 20); assert.equal(result.records[0].price_vnd, 80000);
});
test('tỷ lệ: hai thang -> nhận cùng giá', () => {
 for (const rate of [0.2, 20, '0.20', '20']) assert.equal(run([{...row(), discount_rate: rate}]).records[0].price_vnd, 80000);
});
test('tỷ lệ: sai hoặc rỗng -> giữ lại', () => {
 for (const rate of [0.3, 30, '', -1, 101]) assert.equal(run([{...row(), discount_rate: rate}]).held[0].reason, 'DISCOUNT_RATE_MISMATCH');
});

test('tỷ lệ: kiểu không phải số hoặc chuỗi -> giữ lại dù có thể ép thành 100 phần trăm', () => {
 for (const discount_rate of [true, false, null, [], [1], {}]) {
  const result = run([{...row(), price_vnd: 25, discount_rate}]);
  assert.deepEqual(result.records, []);
  assert.equal(result.held[0].reason, 'DISCOUNT_RATE_MISMATCH');
 }
});

test('tỷ lệ: sát mức giảm 100 phần trăm ở hai thang -> giữ giá thật', () => {
 for (const discount_rate of [0.99975, 99.975, '0.99975', '99.975']) {
  assert.equal(run([{...row(), price_vnd: 25, discount_rate}]).records[0].price_vnd, 25);
 }
});

test('Tiki: giá chuẩn và giá AT cùng một quan sát -> đầu ra không đổi', () => {
 const normalized = sampleDeal(102, 'Quạt mini', 'Điện gia dụng', 'tiki');
 const {price_vnd, listing_price_vnd, ...rest} = normalized;
 assert.deepEqual(run([{...rest, price: listing_price_vnd + '.00', discount: price_vnd + '.0', discount_rate: 20}]), run([normalized]));
});
test('tỷ lệ: ranh giới 0 và 1 -> không nhầm thang', () => {
 for (const rate of [0, 1]) assert.equal(run([{...row(), discount_rate: rate}]).held[0].reason, 'DISCOUNT_RATE_MISMATCH');
 assert.equal(run([{...row(), discount_rate: undefined}]).records[0].price_vnd, 80000);
});
test('tỷ lệ: nhiều dòng sai -> vẫn xử lý dòng tốt', () => {
 const result = run([...Array.from({length: 20}, () => ({...row(), discount_rate: 1})), {...row(), discount_rate: 0.2}]);
 assert.equal(result.held.length, 20); assert.equal(result.records[0].price_vnd, 80000);
});
test('lọc rác: sản phẩm bình thường -> giữ lại', () => assert.equal(run([row()]).records[0].price_vnd, 80000));
test('lọc rác: khách sạn và b -> giữ lại', () => {
 for (const title of ['Khách sạn biển', 'KHACH SAN', 'b']) assert.equal(run([{...row(), title}]).held[0].reason, 'DEAL_CATEGORY_INVALID');
});
test('lọc rác: chữ b trong từ và danh mục -> phân biệt', () => {
 assert.equal(run([{...row(), title: 'Bàn học'}]).records[0].price_vnd, 80000);
 assert.equal(run([{...row(), category: 'b'}]).held[0].reason, 'DEAL_CATEGORY_INVALID');
});
test('lọc rác: nhiều dòng rác -> vẫn xử lý dòng tốt', () => {
 const result = run([...Array.from({length: 20}, () => ({...row(), title: 'khách sạn'})), row()]);
 assert.equal(result.held.length, 20); assert.equal(result.records[0].price_vnd, 80000);
});
test('đột biến: bỏ chặn giá AT -> kiểm thử phát hiện', async () => {
 const url = new URL('../lib/marketplace-deals.mjs', import.meta.url), original = await readFile(url, 'utf8');
 let changed = original.replace('money(row.discount) > 24', 'money(row.discount) > 0');
 assert.notEqual(changed, original);
 for (const path of ['../config/campaign-permissions.json', './data-window.mjs', './fixture-http.mjs', './importers/shopee-csv-importer.mjs', '../src/discovery.js', './truth-and-affiliate-guard.mjs']) changed = changed.replace(path, new URL(path, url).href);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const contract = result => assert.equal(result.held[0]?.reason, 'AT_SALE_PRICE_MISSING');
 contract(run([raw(24)]));
 assert.throws(() => contract(mutant.marketplaceDeals({records: [raw(24)]}, {now})), assert.AssertionError);
});
