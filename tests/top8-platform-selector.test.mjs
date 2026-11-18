import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {selectTop8PlatformDeals} from '../lib/top8-platform-selector.mjs';
import {top8PlatformEvidence} from '../scripts/top8-platform-evidence.mjs';
import {matchCrossMarketProducts} from '../lib/cross-market-matcher.mjs';

const now = Date.parse('2026-11-18T00:00:00Z'), hour = 3600000;
const iso = offset => new Date(now + offset).toISOString();
const source = () => ({label: 'fixture', checkedAt: iso(-1000), goPath: '/go/snapshot-fixture'});
const price = platform => ({platform, price_vnd: 100000, source: source()});
const deal = (id, platforms = ['shopee']) => ({id, title: 'Điện thoại, bản có dấu', platform: 'shopee',
 status: 'AVAILABLE', priceVnd: 100000, evidence_tier: 'E2', source: source(),
 observed_at: iso(-1000), expiresAt: iso(hour), goPath: '/go/snapshot-' + id,
 price_by_platform: platforms.map(price)});
const rich = id => deal(id, ['shopee', 'lazada', 'tiki']);
const select = (items, options = {}) => selectTop8PlatformDeals(items, {now, ...options});
const ids = items => items.map(item => item.id);
const passing = items => top8PlatformEvidence({shelves: [{id: 'deals', items}]}, {now}).passing;
const freeze = value => {
 if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
 return value;
};

test('chọn tám: đủ ứng viên sau vị trí tám -> tối đa tám thẻ đủ ba sàn', () => {
 const weak = Array.from({length: 9}, (_, index) => deal('weak-' + index));
 const proven = Array.from({length: 10}, (_, index) => rich('rich-' + index));
 const items = [...weak, ...proven], output = select(items);
 assert.equal(passing(output), Math.min(8, proven.length));
 assert.deepEqual(ids(output.slice(0, 8)), ids(proven.slice(0, 8)));
 assert.deepEqual(ids(output.slice(8)), ids([...weak, ...proven.slice(8)]));
 assert.equal(output.length, items.length);
});

test('chọn tám: thiếu ứng viên đủ bằng chứng -> bù theo thứ tự cũ, không thêm sàn', () => {
 const items = [deal('a'), rich('b'), deal('c'), deal('d'), deal('e'), deal('f'), deal('g'), deal('h'), rich('i')];
 const before = structuredClone(items), output = select(items);
 assert.equal(passing(output), 2);
 assert.deepEqual(ids(output), ['b', 'i', 'a', 'c', 'd', 'e', 'f', 'g', 'h']);
 assert.deepEqual(items, before);
 assert.ok(output.every(item => item === items.find(original => original.id === item.id)));
 assert.deepEqual(output.find(item => item.id === 'a').price_by_platform.map(row => row.platform), ['shopee']);
});

test('chọn tám: rỗng, dưới tám hoặc đúng tám -> giữ toàn bộ thứ tự cũ', () => {
 for (const count of [0, 1, 7, 8]) {
  const items = Array.from({length: count}, (_, index) => index % 2 ? rich('r-' + index) : deal('w-' + index));
  const output = select(items);
  assert.deepEqual(output, items);
  assert.notEqual(output, items);
 }
});

test('chọn tám: tối đa tám ứng viên thiếu bằng chứng -> không đọc giá hay bổ sung sàn', () => {
 for (const count of [0, 1, 7, 8]) {
  const items = Array.from({length: count}, (_, index) => Object.freeze({id: 'missing-' + index,
   get price_by_platform() { throw Error('Không cần đọc bằng chứng khi không có thẻ thay thế'); }}));
  Object.freeze(items);
  const output = select(items);
  assert.deepEqual(ids(output), ids(items));
  assert.ok(output.every((item, index) => item === items[index]));
  assert.notEqual(output, items);
 }
});

test('chọn tám: chỉ hai sàn, đếm khai báo hoặc trùng sàn -> không được ưu tiên', () => {
 const weak = Array.from({length: 8}, (_, index) => deal('weak-' + index));
 const two = deal('two', ['shopee', 'lazada']);
 two.marketplaces_count = 5;
 const repeated = deal('repeated', Array(100).fill('shopee'));
 repeated.price_by_platform.push(price('unknown'), price('lazada,tiki'));
 const output = select([...weak, two, repeated, rich('valid')]);
 assert.equal(passing(output), 1);
 assert.deepEqual(ids(output), ['valid', ...ids(weak), 'two', 'repeated']);
});

test('nguồn giá: thiếu nguồn hoặc giờ kiểm của sàn thứ ba -> không ưu tiên', () => {
 for (const mutate of [row => delete row.source, row => delete row.source.label,
  row => delete row.source.checkedAt, row => { row.source.label = ' '; }]) {
  const weak = Array.from({length: 8}, (_, index) => deal('weak-' + index)), invalid = rich('invalid');
  mutate(invalid.price_by_platform[2]);
  const output = select([...weak, invalid]);
  assert.deepEqual(ids(output), [...ids(weak), 'invalid']);
  assert.equal(passing(output), 0);
 }
});

test('nguồn giá: 72 giờ, tương lai và hạn đúng giờ kiểm -> chỉ ưu tiên bằng chứng còn mới', () => {
 for (const [age, expiry, expected] of [[72 * hour, 1, 1], [72 * hour + 1, 1, 0], [-1, 1, 0], [0, 0, 0], [0, -1, 0]]) {
  const weak = Array.from({length: 8}, (_, index) => deal('weak-' + index)), candidate = rich('boundary');
  candidate.price_by_platform[2].source.checkedAt = iso(-age);
  candidate.price_by_platform[2].expiresAt = iso(expiry);
  const output = select([...weak, candidate]);
  assert.equal(passing(output), expected);
  assert.equal(output[0].id, expected ? 'boundary' : 'weak-0');
 }
});

test('nguồn giá: giá sai, thiếu bậc hoặc thẻ không sẵn sàng -> không được ưu tiên', () => {
 for (const mutate of [item => delete item.evidence_tier, item => { item.status = 'HELD'; },
  item => { item.expiresAt = iso(0); }, ...[0, -1, '100000', NaN, Infinity].map(value =>
   item => { item.price_by_platform[2].price_vnd = value; })]) {
  const weak = Array.from({length: 8}, (_, index) => deal('weak-' + index)), invalid = rich('invalid');
  mutate(invalid);
  assert.deepEqual(select([...weak, invalid]), [...weak, invalid]);
 }
});

test('cùng sản phẩm: nhóm matcher đã chiếu giá -> đủ ba sàn, không nâng bậc hay đổi link', () => {
 const groups = matchCrossMarketProducts(['shopee', 'lazada', 'tiki'].map(platform => ({platform,
  id: platform + ':15', name: 'Apple iPhone 15 128GB', price_vnd: 15000000,
  source: 'fixture', observed_at: iso(-1000), evidence_tier: 'original'})), {now});
 const candidate = rich('shopee:15');
 candidate.price_by_platform = groups[0].members.map(row => ({platform: row.marketplace, price_vnd: row.price,
  source: {label: row.source, checkedAt: row.observed_at, goPath: '/go/snapshot-fixture'}}));
 const items = freeze([...Array.from({length: 8}, (_, index) => deal('weak-' + index)), candidate]);
 const output = select(items);
 assert.equal(output[0], candidate);
 assert.equal(passing(output), 1);
 assert.equal(output[0].evidence_tier, 'E2');
 assert.equal(output[0].goPath, candidate.goPath);
});

test('cùng sản phẩm: detail đúng khóa -> ưu tiên; khác khóa hoặc mã thẻ -> giữ thứ tự', () => {
 const items = [...Array.from({length: 8}, (_, index) => deal('weak-' + index)), deal('bound')];
 const detail = {itemId: 'bound', canonical_group_key: 'fixture-group', expiresAt: iso(hour),
  platform_prices: ['lazada', 'tiki'].map(platform => ({platform, price_vnd: 100000, source: 'fixture',
   observed_at: iso(-1000), expiresAt: iso(hour), canonical_group_key: 'fixture-group'}))};
 assert.equal(select(items, {productDetails: [detail]})[0].id, 'bound');
 const otherKey = structuredClone(detail);
 otherKey.platform_prices[1].canonical_group_key = 'other-variant';
 assert.deepEqual(select(items, {productDetails: [otherKey]}), items);
 assert.deepEqual(select(items, {productDetails: [{...detail, itemId: 'other-item'}]}), items);
});

test('tải: 20000 thẻ thiếu bằng chứng trước thẻ đủ -> vẫn lấy thẻ cuối, không mất hành động', () => {
 const items = [...Array.from({length: 20000}, (_, index) => deal('weak-' + index)), rich('last')];
 const output = select(items);
 assert.equal(output[0], items.at(-1));
 assert.equal(passing(output), 1);
 assert.deepEqual(output.slice(1), items.slice(0, -1));
 assert.deepEqual(select(items.slice(0, -1)), items.slice(0, -1));
});

test('thuần: cùng id và đầu vào bất biến -> giữ mọi object, giá, thông báo và link', () => {
 const repeated = rich('same'), items = freeze([deal('same'), ...Array.from({length: 8}, (_, index) => deal('w-' + index)),
  {...repeated, emptyReason: 'fixture reason'}, repeated]);
 const output = select(items);
 assert.equal(output.length, items.length);
 assert.deepEqual(output.slice(0, 2), items.slice(-2));
 assert.deepEqual(output.slice(2), items.slice(0, -2));
 assert.deepEqual(select(items), output);
 assert.ok(output.every(item => items.includes(item)));
});

test('hợp đồng: sai kiểu ứng viên, detail hoặc giờ -> báo lỗi rõ ràng', () => {
 for (const value of [undefined, null, {}, 'a,b']) assert.throws(() => select(value), /TOP8_CANDIDATES_INVALID/);
 for (const value of [NaN, Infinity, '2026-11-18']) assert.throws(() => select([], {now: value}), /TOP8_CANDIDATES_INVALID/);
 assert.throws(() => select([], {productDetails: {}}), /TOP8_CANDIDATES_INVALID/);
});

test('đột biến: hạ ngưỡng ba sàn xuống hai -> test đầu ra bắt được lỗi', async () => {
 const code = await readFile(new URL('../lib/top8-platform-selector.mjs', import.meta.url), 'utf8');
 const gateUrl = new URL('../scripts/top8-platform-evidence.mjs', import.meta.url).href;
 const broken = code.replace("'../scripts/top8-platform-evidence.mjs'", JSON.stringify(gateUrl))
  .replace('row.platforms_with_evidence >= 3', 'row.platforms_with_evidence >= 2');
 assert.ok(broken.includes('row.platforms_with_evidence >= 2'));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 const items = [...Array.from({length: 8}, (_, index) => deal('weak-' + index)), deal('two', ['shopee', 'lazada'])];
 const contract = fn => assert.deepEqual(fn(items, {now}), items);
 contract(selectTop8PlatformDeals);
 assert.throws(() => contract(mutant.selectTop8PlatformDeals), assert.AssertionError);
});
