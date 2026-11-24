import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {prioritizePlatformWideVouchers} from '../lib/platform-wide-voucher-first.mjs';

const now = Date.parse('2026-11-20T00:00:00Z');
const at = hours => new Date(now + hours * 3600000).toISOString();
const voucher = (voucher_id, patch = {}) => ({voucher_id, code: 'SAME_CODE', platform: 'shopee',
 scope: 'platform', shop_id: 0, source: 'fixture', observed_at: at(-1), checked_at: at(-1),
 expires_at: at(4), terms_summary: 'Mã thử nghiệm', min_spend_vnd: 100000,
 new_user_only: false, category_ids: [], discount_type: 'fixed', discount_value: 10000, ...patch});
const deal = (item_id = 'item-1', patch = {}) => ({item_id, platform: 'shopee', shop_id: '12',
 price_vnd: 100000, category_ids: ['sách'], source: 'fixture', observed_at: at(-1), ...patch});
const select = (vouchers = [], deals = [deal()], options = {now}) => prioritizePlatformWideVouchers(vouchers, deals, options);
const ids = result => result.vouchers.map(v => v.voucher_id);

test('ưu tiên: toàn sàn và ngành có món -> vé 1 và 2 trước shop', () => {
 const result = select([voucher('shop', {scope: 'shop', shop_id: '12'}),
  voucher('category', {scope: 'category', category_ids: ['sách']}), voucher('platform')]);
 assert.deepEqual(ids(result), ['platform', 'category', 'shop']);
 assert.deepEqual(result.vouchers.map(v => v.matched_deals_count), [1, 1, 1]);
 assert.deepEqual(result.byPlatform, {shopee: {platformWideCount: 1, validVoucherCount: 3}});
});

test('hạn: shop hết hạn hoặc dưới hai giờ -> loại cứng', () => {
 const result = select([-1, 0, 1, 2 - 1 / 3600000].map((hours, i) =>
  voucher(`expired-${i}`, {scope: 'shop', shop_id: '12', expires_at: at(hours)})));
 assert.deepEqual(ids(result), []);
 assert.deepEqual(result.byPlatform.shopee, {platformWideCount: 0, validVoucherCount: 0});
});

test('hạn: đúng hai giờ và hơn một mili giây -> giữ', () => {
 assert.deepEqual(ids(select([voucher('boundary', {expires_at: at(2)}),
  voucher('later', {expires_at: at(2 + 1 / 3600000)})])), ['boundary', 'later']);
});

test('hạn: thiếu, sai ngày hoặc chỉ có hạn làm mới -> không suy hạn thật', () => {
 for (const expires_at of [null, undefined, '', 'invalid', '2026-02-30T00:00:00Z']) {
  assert.deepEqual(ids(select([voucher('bad', {expires_at, refresh_by: at(72), expiresAt: at(72)})])), []);
 }
});

test('hạn: hạn ngừng hiển thị dưới hai giờ hoặc chưa bắt đầu -> loại', () => {
 for (const patch of [{stop_display_at: at(1)}, {stop_display_at: 'invalid'},
  {starts_at: at(1)}, {not_before: at(1)}]) assert.deepEqual(ids(select([voucher('bad', patch)])), []);
 assert.deepEqual(ids(select([voucher('boundary', {stop_display_at: at(2), starts_at: at(0)})])), ['boundary']);
});

test('món khớp: shop không có món -> loại dù số đếm đầu vào dương', () => {
 assert.deepEqual(ids(select([voucher('shop', {scope: 'shop', shop_id: '99', matched_deals_count: 999})])), []);
 assert.deepEqual(ids(select([voucher('shop', {scope: 'shop', shop_id: null})])), []);
});

test('món khớp: toàn sàn hoặc ngành không áp được -> không chiếm vé đầu', () => {
 assert.deepEqual(ids(select([voucher('broad', {min_spend_vnd: 100001}),
  voucher('category', {scope: 'category', category_ids: ['điện tử']})])), []);
 assert.deepEqual(ids(select([voucher('empty')], [])), []);
});

test('món khớp: trùng món, nhiều shop và sàn -> đếm món duy nhất đúng sàn', () => {
 const result = select([voucher('all'), voucher('shop', {scope: 'shop', shop_id: '12'})],
  [deal(), deal(), deal('item-1', {shop_id: 12}), deal('item-1', {shop_id: '13'}),
   deal('item-2'), deal('other-platform', {platform: 'tiki'}), deal('expired', {expires_at: at(0)})]);
 assert.deepEqual(result.vouchers.map(v => v.matched_deals_count), [3, 2]);
});

test('thứ tự: cùng hạng -> giữ ổn định và tất định, không phụ thuộc số món', () => {
 const input = [voucher('z', {scope: 'category', category_ids: ['sách']}), voucher('b'), voucher('a'),
  voucher('c', {scope: 'category', category_ids: ['sách']})];
 const first = select(input, [deal(), deal('other', {category_ids: ['khác']})]);
 assert.deepEqual(ids(first), ['b', 'a', 'z', 'c']);
 assert.deepEqual(select(input, [deal(), deal('other', {category_ids: ['khác']})]), first);
});

test('danh tính: cùng code khác id, trùng id và id giống nhau khác sàn -> độc lập', () => {
 const result = select([voucher('a'), voucher('b'), voucher('a'), voucher('a', {platform: 'tiki'})],
  [deal(), deal('tiki-item', {platform: 'tiki'})]);
 assert.deepEqual(ids(result), ['a', 'b', 'a']);
 assert.equal(result.byPlatform.shopee.validVoucherCount, 2);
 assert.equal(result.byPlatform.tiki.validVoucherCount, 1);
});

test('danh tính số: số nguyên an toàn -> ghép được và giữ id nguồn', () => {
 const result = select([voucher(123)]);
 assert.deepEqual(ids(result), [123]);
 assert.equal(result.vouchers[0].matched_deals_count, 1);
 assert.deepEqual(result.byPlatform.shopee, {platformWideCount: 1, validVoucherCount: 1});
});

test('danh tính số: thiếu id hoặc số không hợp lệ -> loại', () => {
 for (const id of [null, undefined, '', ' ', -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  assert.deepEqual(ids(select([voucher(id)])), []);
 }
});

test('danh tính số: số 0 và số nguyên an toàn lớn nhất -> giữ đúng hai mã', () => {
 const result = select([voucher(0), voucher(Number.MAX_SAFE_INTEGER)]);
 assert.deepEqual(ids(result), [0, Number.MAX_SAFE_INTEGER]);
 assert.deepEqual(result.vouchers.map(v => v.matched_deals_count), [1, 1]);
});

test('danh tính số: nhiều id số trùng chuỗi -> chỉ đếm một lần mỗi id và sàn', () => {
 const input = Array.from({length: 120}, (_, i) => [voucher(i), voucher(String(i))]).flat();
 const result = select([...input, voucher(0, {platform: 'tiki'})], [deal(), deal('tiki', {platform: 'tiki'})]);
 assert.deepEqual(ids(result), [...input.filter(v => typeof v.voucher_id === 'number').map(v => v.voucher_id), 0]);
 assert.equal(result.byPlatform.shopee.validVoucherCount, input.length / 2);
 assert.equal(result.byPlatform.tiki.validVoucherCount, 1);
});

test('đo theo sàn: bốn sàn, bí danh và sàn bị loại hết -> đúng số đếm', () => {
 const platforms = ['shopee', 'TikTok Shop', 'lazada', 'tikivn'];
 const result = select(platforms.flatMap(platform => [voucher(`${platform}-all`, {platform}),
  voucher(`${platform}-category`, {platform, scope: 'category', category_ids: ['sách']})]),
 platforms.map(platform => deal('1', {platform})));
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki']) {
  assert.deepEqual(result.byPlatform[platform], {platformWideCount: 1, validVoucherCount: 2});
  assert.deepEqual(result.vouchers.filter(v => v.platform === platforms[['shopee', 'tiktokshop', 'lazada', 'tiki'].indexOf(platform)])
   .map(v => v.matched_deals_count), [1, 1]);
 }
 assert.equal(select([voucher('bad', {platform: 'tiki'})]).byPlatform.tiki.validVoucherCount, 0);
});

test('phạm vi: các bí danh toàn sàn -> cùng hạng; thiếu phạm vi -> loại', () => {
 for (const scope of ['platform', 'platform_wide', 'toan_san', 'toàn sàn']) {
  assert.equal(select([voucher('all', {scope})]).byPlatform.shopee.platformWideCount, 1);
 }
 for (const scope of [null, undefined, 'unknown']) assert.deepEqual(ids(select([voucher('bad', {scope})])), []);
});

test('nguồn: thiếu danh tính, nguồn hoặc giờ quan sát -> loại', () => {
 for (const patch of [{voucher_id: null}, {source: null}, {observed_at: null}, {checked_at: null},
  {checked_at: at(-24 - 1 / 3600000)}, {observed_at: at(1)}]) assert.deepEqual(ids(select([voucher('bad', patch)])), []);
 for (const patch of [{item_id: null}, {source: null}, {observed_at: null}, {price_vnd: 0}]) {
  assert.deepEqual(ids(select([voucher('all')], [deal('1', patch)])), []);
 }
});

test('điều kiện: chưa biết ngưỡng, khách mới hoặc ngành -> không đoán', () => {
 for (const patch of [{min_spend_vnd: null}, {new_user_only: null}, {new_user_only: true},
  {category_ids: null}, {category_ids: 'sách,điện tử'}]) assert.deepEqual(ids(select([voucher('bad', patch)])), []);
 for (const min_spend_vnd of [0, 100000]) assert.equal(select([voucher('ok', {min_spend_vnd})]).vouchers[0].matched_deals_count, 1);
 assert.equal(select([voucher('alias', {min_spend_vnd: undefined, min_spend: 100000})]).vouchers[0].matched_deals_count, 1);
});

test('tiền: phần trăm có trần -> áp; thiếu trần, freeship, giảm hết giá -> loại', () => {
 assert.equal(select([voucher('percent', {discount_type: 'percent', discount_value: 10, max_discount_vnd: 20000})])
  .vouchers[0].matched_deals_count, 1);
 for (const patch of [{discount_type: 'percent', discount_value: 10}, {discount_type: 'freeship'},
  {discount_value: 100000}, {discount_value: 100001}]) assert.deepEqual(ids(select([voucher('bad', patch)])), []);
});

test('đầu vào: không sửa mảng, số đếm, đường mua hoặc bản ghi nguồn', () => {
 const input = [voucher('all', {matched_deals_count: 999, go_path: '/go/snapshot-fixture'})], inventory = [deal()];
 const before = structuredClone({input, inventory});
 const result = select(input, inventory);
 assert.equal(result.vouchers[0].matched_deals_count, 1);
 assert.equal(result.vouchers[0].go_path, '/go/snapshot-fixture');
 assert.deepEqual({input, inventory}, before);
 assert.notEqual(result.vouchers[0], input[0]);
});

test('đầu vào: mảng rỗng, mọi bản ghi lỗi và sai kiểu -> xử lý tường minh', () => {
 assert.deepEqual(prioritizePlatformWideVouchers(), {vouchers: [], byPlatform: {}});
 assert.deepEqual(select([null, false, [], {}, voucher('bad', {expires_at: at(0)})]).vouchers, []);
 for (const args of [[null, []], [[], null], [[], [], {now: NaN}], [[], [], {now: 'today'}]]) {
  assert.throws(() => prioritizePlatformWideVouchers(...args), /PLATFORM_WIDE_VOUCHER_INPUT_INVALID/);
 }
});

test('tải: nhiều mã lỗi và mã hợp lệ cuối danh sách -> vẫn chọn đúng, không cắt cụt', () => {
 const input = Array.from({length: 1000}, (_, i) => voucher(`bad-${i}`, {expires_at: at(1)}));
 const inventory = Array.from({length: 120}, (_, i) => deal(`item-${i}`));
 const result = select([...input, voucher('valid')], inventory);
 assert.deepEqual(ids(result), ['valid']);
 assert.equal(result.vouchers[0].matched_deals_count, inventory.length);
 assert.deepEqual(result.byPlatform.shopee, {platformWideCount: 1, validVoucherCount: 1});
});

test('test bắt lỗi: làm hỏng id, hạn, ưu tiên hoặc món khớp -> oracle thất bại', async () => {
 const moduleUrl = new URL('../lib/platform-wide-voucher-first.mjs', import.meta.url);
 const source = (await readFile(moduleUrl, 'utf8')).replace(/from '(\.[^']+)'/g,
  (_, path) => `from '${new URL(path, moduleUrl).href}'`);
 for (const [before, after, input, inventory, expected] of [
  ['voucher_id: id, ', '', [voucher(123)], [deal()], [123]],
  ['expiry - now >= TWO_HOURS', 'expiry - now > TWO_HOURS', [voucher('boundary', {expires_at: at(2)})], [deal()], ['boundary']],
  ['platform_wide: 0', 'platform_wide: 3', [voucher('shop', {scope: 'shop', shop_id: '12'}), voucher('all')], [deal()], ['all', 'shop']],
  ['if (!matches.size) continue;', '', [voucher('no-deals')], [], []]
 ]) {
  assert.ok(source.includes(before));
  const mutant = await import(`data:text/javascript;base64,${Buffer.from(source.replace(before, after)).toString('base64')}`);
  const oracle = fn => assert.deepEqual(ids(fn(input, inventory, {now})), expected);
  oracle(prioritizePlatformWideVouchers);
  assert.throws(() => oracle(mutant.prioritizePlatformWideVouchers), assert.AssertionError);
 }
});
