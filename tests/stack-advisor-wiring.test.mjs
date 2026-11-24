import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {stackAdvisor} from '../lib/stack-advisor.mjs';
import {voucherHub} from '../lib/vouchers/voucher-hub.mjs';
import {buildSnapshot, VOUCHER_SHELF_MAX} from '../scripts/build-snapshot.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

const sample = await snapshotSample();
const baskets = [100000, 300000, 500000];
const seeds = sample.feeds.coupons.records;
function inputFor(specs) {
 const input = structuredClone(sample);
 input.feeds.coupons.records = specs.map((extra, index) => {
  const platform = extra.platform ?? 'shopee';
  const seed = seeds.find(row => (row.platform ?? row.merchant) === platform);
  const row = {...seed, id: 'STACK-' + index, source: 'fixture', code: 'STACK' + index, scope: 'shop', shop_id: '12',
   title: '[Shop mẫu] Mã kiểm thử', description: 'Điều kiện mã kiểm thử', terms: 'Điều kiện mã kiểm thử',
   minimum_spend: 100000, new_customer_only: false, discount_value: 20000, discount_percentage: null, max_value: null, ...extra};
  row.classification = {kind: row.code.startsWith('FSV-') ? 'FREESHIP' : row.discount_percentage != null ? 'PERCENT' : 'AMOUNT',
   discount_value: row.discount_value, discount_percentage: row.discount_percentage, max_value: row.max_value,
   minimum_spend: row.minimum_spend, all_categories: true, categories: null, new_customer_only: row.new_customer_only};
  return row;
 });
 return input;
}
const build = specs => buildSnapshot(inputFor(specs), {now, allowFixtures: true});
const hubCodes = snapshot => Object.values(snapshot.voucherHub?.segments ?? {}).flat();
const empty = reason => baskets.map(basket => ({basket, found: false, reason}));

test('snapshot.stackAdvisor: sáu mã trong segments -> chọn đúng mã cho ba giỏ và giữ đường mua', () => {
 const snapshot = build([
  {code: 'SHOP100', minimum_spend: 100000, discount_value: 15000},
  {code: 'ALT100', shop_id: '34', minimum_spend: 100000, discount_value: 20000},
  {code: 'SHOP300', minimum_spend: 300000, discount_value: 40000},
  {code: 'ALT300', shop_id: '34', minimum_spend: 300000, discount_value: 35000},
  {code: 'SHOP500', minimum_spend: 500000, discount_value: 70000},
  {code: 'ALT500', shop_id: '34', minimum_spend: 500000, discount_value: 90000}
 ]);
 const vouchers = hubCodes(snapshot);
 assert.deepEqual(vouchers.map(code => code.code).sort(), ['ALT100', 'ALT300', 'ALT500', 'SHOP100', 'SHOP300', 'SHOP500']);
 assert.deepEqual(snapshot.stackAdvisor.map(row => [row.basket, row.found, row.saving_vnd, row.basket_after_vnd]),
  [[100000, true, 20000, 80000], [300000, true, 40000, 260000], [500000, true, 90000, 410000]]);
 assert.deepEqual(snapshot.stackAdvisor.map(row => row.codes.map(code => code.code)), [['ALT100'], ['SHOP300'], ['ALT500']]);
 for (const row of snapshot.stackAdvisor) for (const code of row.codes) {
  const original = vouchers.find(item => item.platform === code.platform && item.voucher_id === code.voucher_id);
  assert.equal(code.goPath, original.goPath);
  assert.ok(sample.links.some(link => link.goPath === code.goPath));
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('fix V2-10612: only an explicit false source customer restriction is usable', () => {
 for (const new_customer_only of [null, undefined, true, false]) {
  const snapshot = build([{new_customer_only, description: 'Giảm 20.000 VNĐ cho đơn tối thiểu 100.000 VNĐ'}]);
  assert.ok(hubCodes(snapshot).length > 0);
  assert.ok(snapshot.stackAdvisor.every(row => row.found === (new_customer_only === false)));
 }
});

test('fix V2-10612: maximize valid same-platform combinations for each basket', () => {
 // Exercise the hub-to-snapshot boundary with valid shop and platform source rows.
 const source = readFileSync(new URL('../scripts/build-snapshot.mjs', import.meta.url), 'utf8');
 const wiring = source.slice(source.indexOf('  const advisorCodes ='), source.indexOf(' if (input.platformLeadWeek)')).replace(/\n }\s*$/, '');
 const advise = (specs, goPath) => {
  const input = inputFor(specs.map(spec => ({...spec, scope: 'shop'})));
  const snapshot = buildSnapshot(input, {now, allowFixtures: true});
  input.feeds.coupons.records.forEach((row, index) => {row.scope = specs[index].scope ?? 'shop';});
  const hubRows = new Map(input.feeds.coupons.records.map(row => [row.platform + ':' + row.id, row]));
  const items = snapshot.shelves.filter(shelf => shelf.id.startsWith('vouchers-')).flatMap(shelf => shelf.items)
   .map(item => ({...item, source: {...item.source, label: item.source.label.replace(/^www\./, '')}}));
  snapshot.voucherHub = voucherHub(items, hubRows, {now, minimumOf: row => row.minimum_spend});
  assert.equal(hubCodes(snapshot).length, specs.length);
  if (goPath !== undefined) hubCodes(snapshot).forEach(code => {code.goPath = goPath;});
  Function('snapshot', 'hubRows', 'stackAdvisor', 'now', wiring)(snapshot, hubRows, stackAdvisor, now);
  return snapshot;
 };
 const specs = [
  {code: 'SHOPEE20', discount_value: 20000},
  {code: 'LAZADA15', platform: 'lazada', discount_value: 15000},
  {code: 'LAZADA30', platform: 'lazada', scope: 'platform', discount_value: 30000},
  {code: 'SHOPEE40', scope: 'platform', minimum_spend: 300000, discount_value: 40000}
 ];
 const snapshot = advise(specs);
 assert.deepEqual(snapshot.stackAdvisor.map(row => [row.basket, row.saving_vnd, row.basket_after_vnd]),
  [[100000, 45000, 55000], [300000, 60000, 240000], [500000, 60000, 440000]]);
 assert.deepEqual(snapshot.stackAdvisor.map(row => row.codes.map(code => code.code)),
  [['LAZADA15', 'LAZADA30'], ['SHOPEE20', 'SHOPEE40'], ['SHOPEE20', 'SHOPEE40']]);
 const platformOnly = advise([specs[0], specs[2]]);
 assert.ok(platformOnly.stackAdvisor.every(row => row.saving_vnd === 30000 && row.codes.length === 1 && row.codes[0].code === 'LAZADA30'));
 for (const row of snapshot.stackAdvisor) for (const code of row.codes) {
  assert.equal(code.goPath, hubCodes(snapshot).find(item => item.voucher_id === code.voucher_id && item.platform === code.platform).goPath);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 for (const goPath of [null, '', 'https://shopee.vn/raw', '/go/unregistered']) {
  assert.deepEqual(advise(specs, goPath).stackAdvisor, empty('NO_VOUCHER_DATA'));
 }
});

test('snapshot.stackAdvisor: mã shop theo giỏ -> đúng tiền và giữ goPath thật', () => {
 const snapshot = build([
  {code: 'SHOP', minimum_spend: 100000},
  {code: 'MIDSHOP', minimum_spend: 300000, discount_value: 30000},
  {code: 'BIGSHOP', minimum_spend: 500000, discount_value: 100000}
 ]);
 assert.deepEqual(snapshot.stackAdvisor.map(row => [row.basket, row.saving_vnd, row.basket_after_vnd]),
  [[100000, 20000, 80000], [300000, 30000, 270000], [500000, 100000, 400000]]);
 assert.deepEqual(snapshot.stackAdvisor.map(row => row.codes.map(code => code.code)), [['SHOP'], ['MIDSHOP'], ['BIGSHOP']]);
 for (const row of snapshot.stackAdvisor) for (const code of row.codes) {
  const original = hubCodes(snapshot).find(voucher => voucher.voucher_id === code.voucher_id && voucher.platform === code.platform);
  assert.equal(code.goPath, original.goPath);
  assert.ok(sample.links.some(link => link.goPath === code.goPath));
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('snapshot.stackAdvisor: sáu mã trong segments -> chọn đúng mã cho giỏ 100K/300K/500K', () => {
 const snapshot = build([
  {code: 'S100', minimum_spend: 100000, discount_value: 20000},
  {code: 'S100ALT', shop_id: '34', minimum_spend: 100000, discount_value: 15000},
  {code: 'S300', minimum_spend: 300000, discount_value: 40000},
  {code: 'S300ALT', shop_id: '34', minimum_spend: 300000, discount_value: 45000},
  {code: 'S500', minimum_spend: 500000, discount_value: 80000},
  {code: 'S500ALT', shop_id: '34', minimum_spend: 500000, discount_value: 90000}
 ]);
 const vouchers = hubCodes(snapshot);
 assert.deepEqual(vouchers.map(row => row.code).sort(), ['S100', 'S100ALT', 'S300', 'S300ALT', 'S500', 'S500ALT']);
 assert.deepEqual(snapshot.stackAdvisor.map(row => [row.basket, row.codes.map(code => code.code), row.saving_vnd, row.basket_after_vnd]),
  [[100000, ['S100'], 20000, 80000], [300000, ['S300ALT'], 45000, 255000], [500000, ['S500ALT'], 90000, 410000]]);
 for (const row of snapshot.stackAdvisor) for (const code of row.codes) {
  const original = vouchers.find(voucher => voucher.voucher_id === code.voucher_id && voucher.platform === code.platform);
  assert.equal(code.goPath, original.goPath);
  assert.ok(sample.links.some(link => link.goPath === code.goPath));
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('snapshot.stackAdvisor: thiếu link affiliate -> không tạo đường mua', () => {
 const input = inputFor([{}]); input.links = [];
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.deepEqual(snapshot.stackAdvisor, empty('NO_VOUCHER_DATA'));
 assert.ok(snapshot.shelves.some(shelf => shelf.items.some(item => item.status === 'NEEDS_AFFILIATE')));
});

test('snapshot.stackAdvisor: không có mã -> đủ ba giỏ với lý do riêng', () => {
 const snapshot = build([]);
 assert.equal(snapshot.voucherHub, undefined);
 assert.deepEqual(snapshot.stackAdvisor, empty('NO_VOUCHER_DATA'));
});

test('snapshot.stackAdvisor: trần phần trăm từ hub -> giữ giảm tối đa thật', () => {
 const snapshot = build([{discount_percentage: 10, discount_value: null, max_value: 25000}]);
 assert.deepEqual(snapshot.stackAdvisor.map(row => row.saving_vnd), [10000, 25000, 25000]);
 assert.deepEqual(snapshot.stackAdvisor.map(row => row.basket_after_vnd), [90000, 275000, 475000]);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

for (const [max_value, expected] of [[15000, 15000], [20000, 20000], [25000, 20000], [1, 1], [null, 20000]]) {
 test(`snapshot.stackAdvisor: mã giảm tiền có trần ${max_value} -> chỉ giảm ${expected}`, () => {
  const snapshot = build([{discount_value: 20000, max_value}]);
  const original = hubCodes(snapshot).find(code => code.voucher_id === 'STACK-0');
  assert.equal(original.savingVnd, expected);
  for (const row of snapshot.stackAdvisor) {
   assert.equal(row.saving_vnd, expected);
   assert.equal(row.basket_after_vnd, row.basket - expected);
   assert.deepEqual(row.codes.map(code => [code.voucher_id, code.amount, code.goPath]),
    [[original.voucher_id, expected, original.goPath]]);
  }
  assert.deepEqual(schemaErrors(snapshot, schema), []);
 });
}

test('snapshot.stackAdvisor: thiếu trần phần trăm hoặc shop_id -> không khuyên mã', () => {
 for (const row of [{discount_percentage: 10, discount_value: null, max_value: null}, {shop_id: null}]) {
  assert.deepEqual(build([row]).stackAdvisor, empty('NO_VOUCHER_DATA'));
 }
});

test('snapshot.stackAdvisor: chưa biết giỏ tối thiểu và freeship -> giữ thẻ nhưng không trừ giá giỏ', () => {
 for (const extra of [{minimum_spend: 0}, {code: 'FSV-STACK', max_value: 20000}]) {
  const snapshot = build([extra]);
  assert.ok(hubCodes(snapshot).some(code => code.voucher_id === 'STACK-0'));
  assert.deepEqual(snapshot.stackAdvisor, empty('NO_VOUCHER_DATA'));
 }
});

test('snapshot.stackAdvisor: min_spend vượt giỏ và khách mới -> NO_CODE_VALID_FOR_BASKET', () => {
 const above = build([{minimum_spend: 500001}]);
 assert.deepEqual(above.stackAdvisor, empty('NO_CODE_VALID_FOR_BASKET'));
 const newUser = build([{new_customer_only: true}]);
 assert.ok(hubCodes(newUser).some(code => code.new_user_only));
 assert.deepEqual(newUser.stackAdvisor, empty('NO_CODE_VALID_FOR_BASKET'));
});

test('snapshot.stackAdvisor: thời gian đúng biên 24 giờ và hết hạn -> không hồi sinh mã', () => {
 for (const extra of [{observed_at: new Date(now - 86400000).toISOString()}, {expires_at: new Date(now).toISOString()}]) {
  assert.deepEqual(build([extra]).stackAdvisor, empty('NO_VOUCHER_DATA'));
 }
 const fresh = build([{observed_at: new Date(now - 86400000 + 1).toISOString()}]);
 assert.equal(fresh.stackAdvisor[0].saving_vnd, 20000);
});

test('snapshot.stackAdvisor: trùng code khác id và shop -> chọn đúng danh tính, không ghép hai shop', () => {
 const snapshot = build([{code: 'SAME', shop_id: '12'}, {code: 'SAME', shop_id: '34', discount_value: 30000}]);
 assert.deepEqual(hubCodes(snapshot).map(code => code.voucher_id).sort(), ['STACK-0', 'STACK-1']);
 for (const row of snapshot.stackAdvisor) {
  assert.deepEqual(row.codes.map(code => code.voucher_id), ['STACK-1']);
  assert.equal(row.saving_vnd, 30000);
 }
});

test('snapshot.stackAdvisor: mã chưa vào segments -> không được chọn từ feed trực tiếp', () => {
 const snapshot = build([{}, {platform: 'tiki', scope: 'toan_san', discount_value: 30000}]);
 assert.ok(snapshot.shelves.find(shelf => shelf.id === 'vouchers-tiki').items.some(item => item.code === 'STACK1'));
 for (const row of snapshot.stackAdvisor) {
  assert.deepEqual(row.codes.map(code => code.platform), ['shopee']);
  assert.equal(row.saving_vnd, 20000);
 }
});

test('snapshot.stackAdvisor: đầu vào vượt giới hạn kệ -> chỉ dùng mã đã xuất trong segments', () => {
 const specs = Array.from({length: VOUCHER_SHELF_MAX + 5}, (_, i) => ({discount_value: 10000 + i}));
 const snapshot = build(specs);
 assert.ok(hubCodes(snapshot).length < specs.length);
 for (const row of snapshot.stackAdvisor) {
  assert.equal(row.saving_vnd, 10000 + specs.length - 1);
  assert.ok(row.codes.every(code => hubCodes(snapshot).some(v => v.voucher_id === code.voucher_id)));
 }
 const rejected = build(specs.map(row => ({...row, shop_id: null})));
 assert.deepEqual(rejected.stackAdvisor, empty('NO_VOUCHER_DATA'));
});

test('schema stackAdvisor: đầu ra có và không có trường tùy chọn -> hợp lệ', () => {
 const snapshot = build([]);
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 delete snapshot.stackAdvisor;
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('schema stackAdvisor: thiếu trường hoặc đường mua thô -> bị chặn', () => {
 const snapshot = build([{}]);
 for (const change of [row => {delete row.codes[0].goPath;}, row => {row.codes[0].goPath = 'https://shopee.vn/raw';},
  row => {delete row.saving_vnd;}, row => {row.basket_after_vnd = 0;}, row => {row.codes = [];}, row => {row.basket = 0;}]) {
  const broken = structuredClone(snapshot); change(broken.stackAdvisor[0]);
  assert.ok(schemaErrors(broken, schema).length > 0);
 }
});

test('schema stackAdvisor: số giỏ sai hoặc nhánh rỗng chứa tiền -> bị chặn', () => {
 const snapshot = build([]);
 for (const value of [snapshot.stackAdvisor.slice(1), [...snapshot.stackAdvisor, snapshot.stackAdvisor[0]],
  snapshot.stackAdvisor.map(row => ({...row, saving_vnd: 0})), snapshot.stackAdvisor.map(row => ({...row, reason: ''}))]) {
  assert.ok(schemaErrors({...snapshot, stackAdvisor: value}, schema).length > 0);
 }
});

test('snapshot.stackAdvisor: thiếu scope cạnh mã hợp lệ -> chỉ khuyên mã đủ điều kiện', () => {
 const snapshot = build([{code: 'VALID'}, {code: 'UNKNOWN', scope: undefined, discount_value: 30000}]);
 for (const row of snapshot.stackAdvisor) {
  assert.deepEqual(row.codes.map(code => code.code), ['VALID']);
  assert.equal(row.saving_vnd, 20000);
  assert.equal(row.basket_after_vnd, row.basket - 20000);
 }
 assert.deepEqual(schemaErrors(snapshot, schema), []);
});

test('schema stackAdvisor: thiếu danh tính mã đã chọn -> bị chặn', () => {
 const snapshot = build([{}]);
 for (const field of ['code', 'voucher_id', 'platform', 'scope', 'amount']) {
  const broken = structuredClone(snapshot);
  delete broken.stackAdvisor[0].codes[0][field];
  assert.ok(schemaErrors(broken, schema).length > 0, field);
 }
});

test('schema stackAdvisor: sàn hoặc phạm vi ngoài hợp đồng -> bị chặn', () => {
 const snapshot = build([{}]);
 for (const change of [{platform: 'unknown'}, {scope: 'category'}, {amount: 0}, {amount: 0.5}]) {
  const broken = structuredClone(snapshot);
  Object.assign(broken.stackAdvisor[0].codes[0], change);
  assert.ok(schemaErrors(broken, schema).length > 0);
 }
});

test('schema stackAdvisor: hai mã hợp lệ và quá trần hai mã -> giữ đúng giới hạn', () => {
 const snapshot = build([{}]);
 const row = snapshot.stackAdvisor[0];
 row.codes.push({...row.codes[0], code: 'PLATFORM', voucher_id: 'platform-fixture', scope: 'platform'});
 assert.deepEqual(schemaErrors(snapshot, schema), []);
 row.codes.push({...row.codes[0], code: 'EXTRA', voucher_id: 'extra-fixture'});
 assert.ok(schemaErrors(snapshot, schema).length > 0);
});
