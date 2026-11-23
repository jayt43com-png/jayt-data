import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {attachSameProductOffers} from '../lib/same-product-offers.mjs';

const now = Date.parse('2026-11-19T05:00:00Z'), ttl = 72 * 3600000;
const row = (platform = 'shopee', patch = {}) => ({canonical_group_id: 'cùng món, bản 128 GB',
 platform, item_id: platform + '-1', price_vnd: 150000, source: 'fixture',
 observed_at: new Date(now - 1000).toISOString(), evidence_tier: 'original',
 go_path: '/go?b=' + platform + '&p=' + platform + '-1', ...patch});
const build = rows => attachSameProductOffers(rows, {now});
const absent = deal => {
 for (const key of ['same_product_offers', 'cheapest_platform', 'gap_vnd'])
  assert.equal(Object.hasOwn(deal, key), false, key);
};

test('so sánh: hai sàn hợp lệ -> giữ giá, giờ, bằng chứng và chênh lệch đúng', () => {
 const a = row(), b = row('lazada', {price_vnd: 120000});
 const result = build([a, b]);
 assert.deepEqual(result[0].same_product_offers, [b, a].map(({platform, item_id, price_vnd,
  observed_at, evidence_tier, go_path}) => ({platform, item_id, price_vnd, observed_at, evidence_tier, go_path})));
 assert.equal(result[0].cheapest_platform, 'lazada');
 assert.equal(result[0].gap_vnd, 30000);
 assert.equal(result[1].gap_vnd, 0);
 assert.equal(Object.hasOwn(result[0].same_product_offers[0], 'price_after_coupon_vnd'), false);
});

test('nhóm: thiếu khóa hoặc khác khóa dù cùng tên -> không ghép', () => {
 for (const canonical_group_id of [undefined, null, '', ' ', 'khác món']) {
  build([row(), row('tiki', {canonical_group_id, name: 'cùng tên'})]).forEach(absent);
 }
});

test('nhóm: nhiều món cùng một sàn hoặc mảng rỗng -> không có so sánh', () => {
 assert.deepEqual(build([]), []);
 build(Array.from({length: 30}, (_, i) => row('shopee', {item_id: String(i)}))).forEach(absent);
});

test('nhóm: nhiều nhóm và tên có dấu, dấu phẩy -> không lẫn giá', () => {
 const records = [row(), row('tiki', {price_vnd: 100000}),
  row('shopee', {canonical_group_id: 'món khác', price_vnd: 50000}),
  row('lazada', {canonical_group_id: 'món khác', price_vnd: 40000})];
 assert.deepEqual(build(records).map(deal => deal.gap_vnd), [50000, 0, 10000, 0]);
});

test('giờ: đúng 72 giờ và vừa quan sát -> nhận, hơn một mili giây hoặc tương lai -> loại', () => {
 for (const age of [ttl, 0]) {
  const result = build([row(), row('tiki', {observed_at: new Date(now - age).toISOString()})]);
  assert.equal(result[0].same_product_offers[1].platform, 'tiki');
 }
 for (const observed_at of [new Date(now - ttl - 1).toISOString(), new Date(now + 1).toISOString(),
  undefined, '', '2026-02-30T00:00:00Z', 'bad', 0]) {
  build([row(), row('tiki', {observed_at})]).forEach(absent);
 }
});

test('hạn thật: hết hạn, sai hạn -> loại; còn một mili giây -> nhận', () => {
 for (const expires_at of [new Date(now).toISOString(), 'bad'])
  build([row(), row('tiki', {expires_at})]).forEach(absent);
 assert.equal(build([row(), row('tiki', {expires_at: new Date(now + 1).toISOString()})])[0].gap_vnd, 0);
});

test('nguồn và danh tính: thiếu từng trường bắt buộc -> loại, không tự điền', () => {
 for (const key of ['source', 'evidence_tier', 'item_id', 'platform', 'price_vnd', 'go_path']) {
  for (const value of [undefined, null, '', ' '])
   build([row(), row('tiki', {[key]: value})]).forEach(absent);
 }
 build([row(), row('unknown')]).forEach(absent);
 assert.equal(build([row(), row('tiki', {item_id: 123, source: {url: 'fixture'}})])[0].gap_vnd, 0);
});

test('đường mua: đủ b và p đã mã hóa -> giữ nguyên link affiliate', () => {
 const go_path = '/go?b=tiki&p=m%C3%B3n%2C1';
 const result = build([row(), row('tiki', {go_path})]);
 assert.equal(result[0].same_product_offers.find(offer => offer.platform === 'tiki').go_path, go_path);
});

test('đường mua: link thô, sai tuyến, thiếu, rỗng hoặc trùng tham số -> loại', () => {
 for (const go_path of ['https://tiki.vn/product', '//tiki.vn/go?b=tiki&p=1', '/other?b=tiki&p=1',
  '/go', '/go?b=tiki', '/go?p=1', '/go?b=&p=1', '/go?b=tiki&p=', '/go?b=%20&p=1',
  '/go?b=tiki&p=%20', '/go?b=tiki&p=1&p=2', '/go?b=tiki&b=x&p=1', '/go?b=tiki#&p=1'])
  build([row(), row('tiki', {go_path})]).forEach(absent);
});

test('giá cuối: giá sau mã có sẵn -> đổi thứ tự và chênh lệch, không tự tính mã', () => {
 const result = build([row('shopee', {price_after_coupon_vnd: 90000}), row('tiki', {price_vnd: 100000})]);
 assert.equal(result[0].same_product_offers[0].platform, 'shopee');
 assert.equal(result[0].same_product_offers[0].price_after_coupon_vnd, 90000);
 assert.equal(result[0].cheapest_platform, 'shopee');
 assert.deepEqual(result.map(deal => deal.gap_vnd), [0, 10000]);
});

test('giá: không dương, không nguyên, sai kiểu, vượt số an toàn hoặc mã tăng giá -> loại', () => {
 for (const key of ['price_vnd', 'price_after_coupon_vnd']) {
  for (const value of [0, -1, 1.5, '100', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
   build([row(), row('tiki', {[key]: value})]).forEach(absent);
 }
 build([row(), row('tiki', {price_after_coupon_vnd: 150001})]).forEach(absent);
});

test('giá: một đồng, mã bằng giá gốc và đồng giá -> chênh lệch nguyên không âm', () => {
 const result = build([row('tiki', {price_vnd: 1, price_after_coupon_vnd: 1}), row('shopee', {price_vnd: 1})]);
 assert.deepEqual(result.map(deal => deal.gap_vnd), [0, 0]);
 assert.ok(result.every(deal => Number.isSafeInteger(deal.gap_vnd)));
 assert.deepEqual(result[0].same_product_offers.map(offer => offer.platform), ['shopee', 'tiki']);
});

test('giá sau mã: null hoặc vắng mặt -> dùng giá quan sát và bỏ trường tùy chọn', () => {
 const result = build([row('tiki', {price_after_coupon_vnd: null}), row()]);
 assert.ok(result[0].same_product_offers.every(offer => !Object.hasOwn(offer, 'price_after_coupon_vnd')));
 assert.equal(result[0].gap_vnd, 0);
});

test('giới hạn: hơn năm ưu đãi -> tối đa năm, tăng dần và vẫn có hai sàn', () => {
 const records = Array.from({length: 20}, (_, i) => row('shopee', {item_id: 's' + i, price_vnd: 100 + i}));
 records.push(row('tiki', {price_vnd: 200}));
 const result = build(records);
 for (const deal of result) {
  assert.equal(deal.same_product_offers.length, 5);
  assert.ok(new Set(deal.same_product_offers.map(offer => offer.platform)).size >= 2);
  assert.deepEqual(deal.same_product_offers.map(offer => offer.price_vnd), [100, 101, 102, 103, 200]);
 }
 assert.equal(result.at(-1).gap_vnd, 100);
});

test('sàn: đủ năm sàn hợp lệ -> giữ năm sàn và giá rẻ nhất', () => {
 const records = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].map((platform, i) => row(platform, {price_vnd: 100 + i}));
 assert.deepEqual(build(records)[0].same_product_offers.map(offer => offer.platform), records.map(deal => deal.platform));
});

test('trùng danh tính: lấy quan sát mới nhất, mã món trùng khác sàn -> vẫn riêng', () => {
 const records = [row('shopee', {item_id: '1', price_vnd: 100000}),
  row('shopee', {item_id: '1', price_vnd: 80000, observed_at: new Date(now - 2000).toISOString()}),
  row('tiki', {item_id: '1', price_vnd: 90000})];
 const offers = build(records)[0].same_product_offers;
 absent(build(records)[1]);
 assert.deepEqual(offers.map(offer => [offer.platform, offer.price_vnd]), [['tiki', 90000], ['shopee', 100000]]);
 assert.deepEqual(build(records.slice().reverse())[0].same_product_offers, offers);
});

test('đầu vào: không sửa dữ liệu, giữ hành động và lý do, xóa kết quả cũ khi không còn đủ sàn', () => {
 const records = [row('shopee', {action: 'buy', reason: 'còn hàng'}), row('tiki')];
 const before = structuredClone(records);
 const result = build(records);
 result[0].same_product_offers[0].price_vnd = 1;
 assert.deepEqual(records, before);
 assert.equal(result[0].action, 'buy');
 assert.equal(result[0].reason, 'còn hàng');
 const stale = build([result[0]])[0];
 absent(stale);
 assert.equal(stale.action, 'buy');
});

test('tải: hàng nghìn bản ghi lỗi -> không che cặp hợp lệ hoặc sinh dữ liệu', () => {
 const invalid = Array.from({length: 2000}, (_, i) => row('tiki', {item_id: String(i), source: null}));
 build(invalid).forEach(absent);
 const result = build([...invalid, row(), row('lazada', {price_vnd: 100000})]);
 result.slice(0, invalid.length).forEach(absent);
 assert.equal(result.at(-2).gap_vnd, 50000);
 assert.equal(result.at(-1).gap_vnd, 0);
});

test('đầu vào: sai kiểu hoặc giờ không hữu hạn -> lỗi rõ ràng', () => {
 assert.deepEqual(attachSameProductOffers(), []);
 assert.throws(() => build({}), /SAME_PRODUCT_RECORDS_INVALID/);
 assert.throws(() => attachSameProductOffers([], {now: NaN}), /SAME_PRODUCT_NOW_INVALID/);
 assert.deepEqual(build([null, 'bad', []]), [null, 'bad', []]);
});

test('hợp đồng: làm hỏng ranh giới 72 giờ -> phép kiểm bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/same-product-offers.mjs', import.meta.url), 'utf8');
 const mutant = source.replace('now - observed <= ttl', 'now - observed < ttl')
  .replace("'./data-window.mjs'", JSON.stringify(new URL('../lib/data-window.mjs', import.meta.url).href));
 assert.ok(source.includes('now - observed <= ttl'));
 const {attachSameProductOffers: broken} = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
 const records = [row(), row('tiki', {observed_at: new Date(now - ttl).toISOString()})];
 assert.equal(build(records)[0].same_product_offers.length, 2);
 assert.throws(() => assert.equal(broken(records, {now})[0].same_product_offers?.length, 2), {name: 'AssertionError'});
});

test('V2-10961: a snapshot route /go/snapshot-<id> is an affiliate path too; look-alikes are not', () => {
 const a = row('shopee', {go_path: '/go/snapshot-abc123'}), b = row('lazada', {price_vnd: 120000, go_path: '/go/snapshot-def_456'});
 assert.equal(build([a, b])[0].gap_vnd, 30000);
 for (const bad of ['/go/snapshot-', '/go/snapshot-a b', '/go/other-abc', '/go/snapshot-abc/x', 'https://x.test/go/snapshot-abc'])
  build([a, row('lazada', {go_path: bad})]).forEach(absent);
});