import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {normalizeVoucher} from '../lib/vouchers/voucher-normalizer.mjs';

// Synthetic, offline inputs only; these identifiers are never publishable vouchers.
const fixture = (extra = {}) => ({id: 'fixture-voucher', merchant: 'shopee', name: '[Shop thử] Giảm giá', shop_id: 12,
 source: 'fixture', observed_at: '2026-11-16T00:00:00Z', min_spend: 0, discount_value: 15000,
 start_time: '2026/11/01 00:00', end_time: '2026/11/30 23:59', coupons: [{coupon_code: 'FIXTURE_ONLY'}], ...extra});
const normalize = extra => normalizeVoucher(fixture(extra));

test('scope: shop_id rõ ràng -> đúng phạm vi và tên shop', () => {
 assert.equal(normalize({shop_id: 0}).scope, 'PLATFORM_OR_CLUB');
 const result = normalize({name: '[Điện máy Đà Nẵng] - Giảm 15K'});
 assert.equal(result.scope, 'SHOP'); assert.equal(result.shop_id, '12'); assert.equal(result.shop_name, 'Điện máy Đà Nẵng');
});
test('scope: thiếu hoặc sai shop_id -> không tự nhận toàn sàn', () => {
 for (const shop_id of [undefined, null, '', -1, 'abc', 0.5]) assert.equal(normalize({shop_id}).scope, null);
 assert.equal(normalize({name: 'Không có tên shop trong ngoặc'}).shop_name, null);
});
test('scope: prior_type hoặc FSV- -> freeship ưu tiên trên shop và toàn sàn', () => {
 assert.equal(normalize({prior_type: 1}).scope, 'FREESHIP');
 assert.equal(normalize({shop_id: '0', coupons: [{coupon_code: 'FSV-FIXTURE_ONLY'}]}).scope, 'FREESHIP');
 assert.equal(normalize({prior_type: '1', shop_id: 0}).shop_name, null);
 assert.equal(normalize({prior_type: 0}).scope, 'SHOP');
});
test('scope: tập lớn và dấu tiếng Việt tổ hợp -> không mất bản ghi', () => {
 const rows = Array.from({length: 1000}, (_, id) => fixture({id, shop_id: String(id), name: '[Đà Nẵng] Mã'}));
 const result = rows.map(row => normalizeVoucher(row));
 assert.equal(result.filter(row => row.scope === 'SHOP').length, rows.filter(row => Number(row.shop_id) > 0).length);
 assert.equal(result.at(-1).shop_name, 'Đà Nẵng');
});
test('Shopee phần trăm: có tỷ lệ -> discount_value là trần, không là giảm tiền', () => {
 const result = normalize({discount_percentage: 10, discount_value: 50000});
 assert.equal(result.discount_percentage, 10); assert.equal(result.max_discount_vnd, 50000); assert.equal(result.discount_value, null);
});
test('Shopee phần trăm: thiếu trần -> giữ chưa biết', () => {
 assert.equal(normalize({discount_percentage: 10, discount_value: undefined}).max_discount_vnd, null);
 assert.equal(normalize({discount_value: 15000}).discount_value, 15000);
});
test('Shopee phần trăm: tỷ lệ 0 và 100 -> phân biệt tiền với phần trăm', () => {
 assert.equal(normalize({discount_percentage: 0}).discount_value, 15000);
 assert.equal(normalize({discount_percentage: '100', discount_value: '50000'}).max_discount_vnd, 50000);
});
test('Shopee phần trăm: tập toàn thiếu trần -> không bịa mức trần', () => {
 for (const row of Array.from({length: 500}, (_, id) => fixture({id, discount_percentage: 10, discount_value: null}))) assert.equal(normalizeVoucher(row).max_discount_vnd, null);
});
test('Tiki phần trăm: giá trị nhỏ và content có % -> tỷ lệ và trần đúng', () => {
 const result = normalize({merchant: 'tikivn', discount_value: 15, content: 'Giảm 15% tối đa 50K cho đơn từ 699K'});
 assert.equal(result.platform, 'tiki'); assert.equal(result.discount_percentage, 15); assert.equal(result.max_discount_vnd, 50000); assert.equal(result.discount_value, null);
});
test('Tiki phần trăm: thiếu % hoặc thiếu trần -> không đoán', () => {
 assert.equal(normalize({merchant: 'tiki', discount_value: 15, name: 'Giảm 15%', content: 'Mã ưu đãi'}).discount_percentage, null);
 assert.equal(normalize({merchant: 'tiki', discount_value: 15, content: 'Giảm 15%'}).max_discount_vnd, null);
});
test('Tiki phần trăm: 100 và 101 -> đúng ranh giới', () => {
 assert.equal(normalize({merchant: 'tiki', discount_value: 100, content: 'Giảm 100% tối đa 10K'}).discount_percentage, 100);
 assert.equal(normalize({merchant: 'tiki', discount_value: 101, content: 'Giảm 10%'}).discount_value, 101);
 assert.equal(normalize({merchant: 'tiki', discount_value: 0, content: 'Giảm 10%'}).discount_percentage, null);
});
test('Tiki phần trăm: trần mâu thuẫn trong tập lớn -> giữ chưa biết', () => {
 for (let id = 0; id < 500; id++) assert.equal(normalizeVoucher(fixture({id, merchant: 'tiki', discount_value: 10, content: 'Giảm 10% tối đa 20K hoặc tối đa 30K'})).max_discount_vnd, null);
});
for (const [raw, expected] of [['45K', 45000], ['699K', 699000], ['1.8 triệu', 1800000], ['1,8 triệu', 1800000], ['1.800.000đ', 1800000], ['1,800,000 VNĐ', 1800000], ['₫50.000', 50000], ['0đ', 0]]) {
 test(`min_spend: content đơn từ ${raw} -> ${expected}`, () => {
  assert.equal(normalize({content: `Giảm 15K cho đơn hàng có giá trị từ ${raw}.`}).min_spend_vnd, expected);
 });
}
test('min_spend: name và coupon_desc bị cắt -> chỉ tin CONTENT', () => {
 const row = fixture({id: 'fixture-tiki-79581210', merchant: 'tiki', name: 'Đơn từ 1đ', content: '<p>Đơn tối thiểu 1.8 triệu</p>', coupons: [{coupon_code: 'FIXTURE_ONLY', coupon_desc: 'Đơn từ 1đ'}]});
 assert.equal(normalizeVoucher(row, row.coupons[0]).min_spend_vnd, 1800000);
 assert.equal(normalize({...row, content: ''}).min_spend_vnd, null);
});
test('min_spend: số nguồn dương -> giữ nguyên, số 0 cần content', () => {
 assert.equal(normalize({min_spend: 120000, content: 'Đơn từ 45K'}).min_spend_vnd, 120000);
 assert.equal(normalize({min_spend: undefined, minimum_spend: 69000}).min_spend_vnd, 69000);
 for (const content of ['', 'Giảm 15K', 'Đơn từ 1.8đ', 'Đơn từ 1.80.000đ', 'Đơn từ 45K hoặc đơn từ 699K']) assert.equal(normalize({content}).min_spend_vnd, null, content);
});
test('min_spend: tập toàn thiếu content -> không đọc chuỗi rút gọn', () => {
 const rows = Array.from({length: 500}, (_, id) => fixture({id, name: 'Đơn từ 1đ'}));
 assert.equal(rows.map(row => normalizeVoucher(row)).filter(row => row.min_spend_vnd !== null).length, 0);
});
test('CONTENT có dấu hai chấm: đủ số tiền -> đọc ngưỡng và trần Tiki', () => {
 const result = normalize({merchant: 'tikivn', discount_value: 15, content: 'Giảm 15% tối đa: 50K; đơn tối thiểu: 699K'});
 assert.equal(result.max_discount_vnd, 50000); assert.equal(result.min_spend_vnd, 699000);
});
test('CONTENT có dấu hai chấm: thiếu số tiền -> giữ chưa biết', () => {
 const result = normalize({merchant: 'tiki', discount_value: 15, content: 'Giảm 15% tối đa: ; đơn từ: '});
 assert.equal(result.max_discount_vnd, null); assert.equal(result.min_spend_vnd, null);
});
test('CONTENT có dấu hai chấm: số thập phân và nhóm sai -> không đọc thành 1đ', () => {
 assert.equal(normalize({content: 'Đơn từ: 1.8 triệu'}).min_spend_vnd, 1800000);
 assert.equal(normalize({content: 'Đơn từ: 1.80.000đ'}).min_spend_vnd, null);
});
test('CONTENT có dấu hai chấm: tập mâu thuẫn -> không chọn ngưỡng tùy ý', () => {
 for (let id = 0; id < 500; id++) assert.equal(normalize({id, content: 'Đơn từ: 45K hoặc đơn từ: 699K'}).min_spend_vnd, null);
});
test('coupon lồng: không truyền coupon riêng -> giữ trường thật của coupon đầu', () => {
 const result = normalize({coupons: [{discount_percentage: 10, discount_value: 50000, min_spend: 200000, coupon_code: 'FIXTURE_ONLY'}]});
 assert.equal(result.discount_percentage, 10); assert.equal(result.max_discount_vnd, 50000); assert.equal(result.min_spend_vnd, 200000);
});
test('coupon lồng: coupon tường minh -> ưu tiên coupon đã chọn rồi trường hàng', () => {
 const row = fixture({coupons: [{discount_value: 90000}], shop_id: 12});
 const result = normalizeVoucher(row, {discount_value: 25000, min_spend: 75000});
 assert.equal(result.discount_value, 25000); assert.equal(result.min_spend_vnd, 75000); assert.equal(result.shop_id, '12');
});
test('coupon lồng: mảng rỗng hoặc phần tử sai -> không bịa trường thiếu', () => {
 for (const coupons of [[], null, [null], [42]]) {
  const result = normalize({coupons, discount_value: undefined});
  assert.equal(result.discount_value, null); assert.equal(result.code, null);
 }
});
test('coupon lồng: tập lớn có số 0 -> giữ điều kiện và số lượt đã xác nhận', () => {
 for (let id = 0; id < 500; id++) {
  const result = normalize({id, coupons: [{shop_id: 0, remain_true: true, remain: 0, min_spend: 0}], content: 'Đơn từ 0đ'});
  assert.equal(result.scope, 'PLATFORM_OR_CLUB'); assert.equal(result.min_spend_vnd, 0); assert.equal(result.remain, 0);
 }
});
test('zombie: hai điều kiện độc lập -> gắn cờ', () => {
 assert.equal(normalize({end_time: '2038/01/01'}).is_zombie_2038, true);
 assert.equal(normalize({start_time: '2024/12/31 23:59'}).is_zombie_2038, true);
});
test('zombie: thiếu hoặc ngày không hợp lệ -> không suy ngày', () => {
 assert.equal(normalize({start_time: undefined, end_time: undefined}).is_zombie_2038, false);
 assert.equal(normalize({start_time: '2024/02/30', end_time: '2038/02/30'}).is_zombie_2038, false);
});
test('zombie: đúng biên 2025 và trước biên 2038 -> không gắn cờ', () => {
 assert.equal(normalize({start_time: '2025/01/01', end_time: '2037/12/31 23:59'}).is_zombie_2038, false);
 assert.equal(normalize({end_time: '2037-12-31T17:00:00Z'}).is_zombie_2038, true);
});
test('zombie: tập lớn chỉ đếm phần tử thỏa điều kiện -> đúng quan hệ', () => {
 const rows = Array.from({length: 1000}, (_, id) => fixture({id, end_time: id % 3 ? '2026/12/31' : '2038/01/01'}));
 assert.equal(rows.map(row => normalizeVoucher(row)).filter(row => row.is_zombie_2038).length, rows.filter(row => row.end_time === '2038/01/01').length);
});
test('remain: chỉ remain_true boolean true -> giữ số thật kể cả 0', () => {
 assert.equal(normalize({remain_true: true, remain: 7}).remain, 7);
 assert.equal(normalize({remain_true: true, remain: 0}).remain, 0);
});
test('remain: thiếu xác nhận hoặc số sai -> trường vắng mặt', () => {
 for (const remain_true of [false, undefined, 'true', 1]) assert.equal(Object.hasOwn(normalize({remain_true, remain: 100}), 'remain'), false);
 for (const remain of [-1, null, 0.5, 'abc']) assert.equal(Object.hasOwn(normalize({remain_true: true, remain}), 'remain'), false);
});
test('remain: chuỗi số và số nguyên an toàn lớn nhất -> giữ đúng', () => {
 assert.equal(normalize({remain_true: true, remain: '12'}).remain, 12);
 assert.equal(normalize({remain_true: true, remain: Number.MAX_SAFE_INTEGER}).remain, Number.MAX_SAFE_INTEGER);
 assert.equal(Object.hasOwn(normalize({remain_true: true, remain: Number.MAX_SAFE_INTEGER + 1}), 'remain'), false);
});
test('remain: tập toàn số chưa xác nhận -> không tạo khan hiếm', () => {
 for (let id = 0; id < 1000; id++) assert.equal(Object.hasOwn(normalize({id, remain: 99}), 'remain'), false);
});
test('danh tính và nguồn: trùng code khác id -> giữ hai danh tính, không sửa đầu vào', () => {
 const first = fixture({id: 'fixture-a'}), copy = structuredClone(first);
 assert.equal(normalizeVoucher(first).voucher_id, 'fixture-a');
 assert.equal(normalize({id: 'fixture-b'}).voucher_id, 'fixture-b');
 assert.deepEqual(first, copy); assert.equal(normalize({}).source, 'fixture');
});
test('danh tính và nguồn: thiếu id, nguồn, giờ hoặc sai kiểu -> loại', () => {
 for (const extra of [{id: undefined}, {source: null}, {observed_at: undefined}, {observed_at: 'bad'}, {merchant: 'unknown'}]) assert.equal(normalizeVoucher(fixture(extra)), null);
 for (const row of [null, [], 42]) assert.equal(normalizeVoucher(row), null);
});
test('danh tính và nguồn: id 0 và code thiếu -> không bịa code', () => {
 assert.equal(normalize({id: 0, coupons: []}).voucher_id, '0');
 assert.equal(normalize({coupons: []}).code, null);
 const row = fixture({source: undefined, observed_at: undefined});
 assert.equal(normalizeVoucher(row, {}, {source: 'fixture', observed_at: '2026-11-16T00:00:00Z'}).source, 'fixture');
});
test('danh tính và nguồn: tập rỗng hoặc toàn lỗi -> không tạo bản ghi', () => {
 assert.deepEqual([].map(row => normalizeVoucher(row)), []);
 assert.equal(Array.from({length: 1000}, () => fixture({source: null})).map(row => normalizeVoucher(row)).filter(Boolean).length, 0);
});

test('fixture V2-10505: mẫu tổng hợp có nhãn -> khớp đầu ra từng quy tắc ngoại tuyến', async () => {
 const sample = JSON.parse(await readFile(new URL('./fixtures/V2-10505/vouchers.json', import.meta.url), 'utf8'));
 assert.equal(sample.fixtureOnly, true);
 const results = sample.cases.map(({row, expected}) => {
  const result = normalizeVoucher(row);
  assert.ok(result, row.id);
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(result[key], value, row.id + ':' + key);
  assert.equal(result.source, 'fixture'); assert.equal(result.observed_at, row.observed_at);
  assert.equal(Object.hasOwn(result, 'remain'), row.remain_true === true);
  return result;
 });
 for (const platform of ['shopee', 'tiki']) {
  assert.equal(results.filter(row => row.platform === platform && row.discount_percentage > 0).length,
   sample.cases.filter(({row, expected}) => row.merchant === (platform === 'tiki' ? 'tikivn' : platform) && expected.discount_percentage > 0).length);
 }
});

test('mẫu thật V2-10505: các tỷ lệ và tiki-79581210 -> đối chiếu khi có capture', async t => {
 const load = async name => {
  try { const value = JSON.parse(await readFile(new URL('../state/raw-feed-samples/' + name, import.meta.url), 'utf8')); return Array.isArray(value) ? value : value.data?.data ?? value.data; }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
 };
 const shopee = await load('vouchers-shopee.json'), tiki = await load('vouchers-tikivn.json');
 if (!shopee || !tiki) return t.skip('Thiếu capture thật; các ca fixture ở trên chỉ chứng minh quy tắc chuẩn hóa.');
 const evidence = {source: 'fixture', observed_at: '2026-11-16T00:00:00Z'};
 const sho = shopee.slice(0, 40).map(row => normalizeVoucher({...row, merchant: 'shopee'}, row.coupons?.[0], evidence));
 const tik = tiki.slice(0, 40).map(row => normalizeVoucher({...row, merchant: 'tikivn'}, row.coupons?.[0], evidence));
 assert.ok(sho.every(Boolean) && tik.every(Boolean));
 assert.equal(sho.filter(row => row.shop_id === '0' && row.is_zombie_2038).length, 5);
 assert.equal(tik.filter(row => row.min_spend_vnd > 0).length, 39);
 assert.equal(sho.filter(row => row.discount_percentage > 0).length, 12);
 assert.equal(tik.filter(row => row.discount_percentage > 0).length, 8);
 assert.equal(tik.find(row => /(?:^|-)79581210$/u.test(row.voucher_id))?.min_spend_vnd, 1800000);
});
