import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {createLocalRetention} from '../lib/local-retention.mjs';

// Synthetic evidence only; storage and DOM events never leave this process.
const NOW = Date.parse('2026-11-12T05:00:00Z');
const DAY = 86400000;
const iso = value => new Date(value).toISOString();
const HISTORY = 'localClickHistory';
const SMART = 'jayt-local-smart-state-v1';
const SAVINGS = 'jayt-local-savings-v1';
const PATH = '/go/snapshot-fixture';
function snapshot(patch = {}, at = NOW) {
 return {schema: 'site-snapshot-v1', generatedAt: iso(at), shelves: [{items: [{
  id: 'fixture-item', platform: 'shopee', status: 'AVAILABLE', priceVnd: 100000,
  goPath: PATH, source: {label: 'fixture', goPath: PATH, checkedAt: iso(at)},
  observed_at: iso(at), expiresAt: iso(at + DAY), decision: {label: 'Nên đợi'}, ...patch
 }]}]};
}
function historyRow(patch = {}) {
 return {itemId: 'fixture-item', platform: 'shopee', goPath: PATH, sourceLabel: 'fixture',
  finalPrice: 130000, clickedAt: iso(NOW - 3600000), checkedAt: iso(NOW - 3600000), ...patch};
}
function harness(factory = createLocalRetention, initial = {}, options = {}) {
 const values = new Map(Object.entries(initial).map(([key, value]) => [key, JSON.stringify(value)]));
 const writes = [], listeners = new Map(), updates = [];
 const storage = {getItem: key => values.get(key) ?? null, setItem(key, value) {
  writes.push(key); values.set(key, value);
 }};
 const target = {
  addEventListener(type, listener) { assert.equal(listeners.has(type), false); listeners.set(type, listener); },
  removeEventListener(type, listener) { assert.equal(listeners.get(type), listener); listeners.delete(type); }
 };
 const adapter = factory({storage: () => storage, target, now: () => NOW,
  onUpdate: result => updates.push(result), ...options});
 const emit = (path = PATH, type = 'click', button = 0) => listeners.get(type)?.({type, button,
  target: {closest(selector) {
   assert.equal(selector, 'a[href]');
   return {getAttribute(name) { assert.equal(name, 'href'); return path; }};
  }}});
 return {adapter, values, storage, writes, listeners, updates, emit,
  read: key => JSON.parse(values.get(key))};
}

test('Khởi tạo: chưa update -> không đọc storage và chưa có kết quả', () => {
 let accesses = 0;
 const h = harness(createLocalRetention, {}, {storage() { accesses++; throw Error('denied'); }});
 assert.equal(accesses, 0);
 assert.equal(h.adapter.result, undefined);
 assert.deepEqual([...h.listeners.keys()], ['click', 'auxclick']);
 assert.deepEqual(h.updates, []);
});

test('Update: snapshot hợp lệ -> trả đúng cảnh báo, getter và callback', () => {
 const h = harness(createLocalRetention, {[HISTORY]: [historyRow()]});
 const result = h.adapter.update(snapshot());
 assert.equal(result, h.adapter.result);
 assert.deepEqual(h.updates, [result]);
 assert.equal(result.alerts[0].differenceVnd, 30000);
 assert.equal(result.alerts[0].finalPrice, 100000);
 assert.equal(result.alerts[0].goPath, PATH);
 assert.equal(result.alerts[0].sourceGoPath, PATH);
 assert.equal(result.recap.month, '2026-11');
 assert.equal(result.recap.lookedUpCount, 0);
 assert.deepEqual(h.writes, [HISTORY, SMART]);
});

for (const [name, current] of [['thiếu', undefined], ['null', null], ['rỗng', {}],
 ['sai schema', {schema: 'broken', shelves: []}], ['shelves sai kiểu', {schema: 'site-snapshot-v1', shelves: 'broken'}]]) {
 test(`Update: snapshot ${name} -> không cảnh báo và recap bằng không`, () => {
  const h = harness();
  const result = h.adapter.update(current);
  assert.deepEqual(result.alerts, []);
  assert.equal(result.recap.lookedUpCount, 0);
  assert.equal(result.recap.totalPotentialVnd, 0);
  assert.equal(result.recap.equivalent, null);
  assert.deepEqual(h.read(HISTORY), []);
  assert.deepEqual(h.read(SMART), {lookups: []});
 });
}

for (const value of ['{invalid', 'null', '42', '"broken"', '[]']) {
 test(`Storage: JSON ${value} -> loại dữ liệu hỏng mà vẫn update được`, () => {
  const h = harness();
  for (const key of [HISTORY, SMART, SAVINGS]) h.values.set(key, value);
  const result = h.adapter.update(snapshot());
  assert.deepEqual(result.alerts, []);
  assert.equal(result.recap.lookedUpCount, 0);
  assert.equal(result.recap.totalPotentialVnd, 0);
 });
}

test('Storage: đọc và ghi bị chặn -> giữ lịch sử trong bộ nhớ cho lần update sau', () => {
 let clock = NOW;
 const h = harness(createLocalRetention, {}, {now: () => clock, storage() { throw Error('denied'); }});
 h.adapter.update(snapshot());
 h.emit();
 clock += 3600000;
 const result = h.adapter.update(snapshot({priceVnd: 70000}, clock));
 assert.equal(result.alerts[0].previousFinalPrice, 100000);
 assert.equal(result.alerts[0].differenceVnd, 30000);
 assert.equal(result.recap.lookedUpCount, 1);
});

test('Storage: setItem hết dung lượng -> click và recordLookup vẫn hoạt động', () => {
 const h = harness();
 h.storage.setItem = () => { throw Error('quota'); };
 assert.doesNotThrow(() => {
  h.adapter.update(snapshot()); h.emit(); h.adapter.recordLookup('fixture-item');
 });
 assert.equal(h.adapter.result.recap.totalPotentialVnd, 0);
});

function clickContract(factory, type, button, expected) {
 const h = harness(factory);
 h.adapter.update(snapshot());
 h.writes.length = 0;
 h.emit(PATH, type, button);
 assert.deepEqual(h.read(HISTORY), expected ? [historyRow({finalPrice: 100000,
  clickedAt: iso(NOW), checkedAt: iso(NOW)})] : []);
 assert.deepEqual(h.writes, expected ? [SMART, HISTORY] : []);
 if (expected) {
  const recap = h.adapter.update(snapshot()).recap;
  assert.equal(recap.lookedUpCount, 1);
  assert.equal(recap.waitAdviceCount, 1);
 }
}
for (const [type, button, expected] of [['click', 0, true], ['auxclick', 1, true],
 ['auxclick', 0, false], ['auxclick', 2, false]]) {
 test(`Click: ${type} nút ${button} -> ${expected ? 'ghi đúng giá và lượt tra' : 'bỏ qua hoàn toàn'}`,
  () => clickContract(createLocalRetention, type, button, expected));
}

function pathContract(factory, path) {
 const h = harness(factory);
 h.adapter.update(snapshot());
 h.writes.length = 0;
 h.emit(path);
 assert.deepEqual(h.writes, [], 'invalid links must not write storage');
 assert.deepEqual(h.read(HISTORY), []);
}
for (const path of [null, '', '/go/other', '/go/snapshot-fixture?x=1',
 'https://example.invalid/item', '//example.invalid', 'javascript:void(0)']) {
 test(`Link: ${String(path)} -> không ghi dữ liệu hay điều hướng`, () => pathContract(createLocalRetention, path));
}

test('Click: không có anchor hoặc target -> bỏ qua an toàn', () => {
 const h = harness();
 h.adapter.update(snapshot());
 h.writes.length = 0;
 h.listeners.get('click')({type: 'click'});
 h.listeners.get('click')({type: 'click', target: {closest: () => null}});
 assert.deepEqual(h.writes, []);
});

test('Click: goPath hợp lệ nhưng không có sản phẩm -> không tạo lịch sử hay lượt tra', () => {
 const h = harness();
 h.adapter.update(snapshot());
 h.emit('/go/snapshot-missing');
 assert.deepEqual(h.read(HISTORY), []);
 assert.deepEqual(h.read(SMART), {lookups: []});
 h.emit(PATH);
 assert.equal(h.read(HISTORY)[0].finalPrice, 100000);
});

for (const patch of [{code: 'FIXTURE'}, {priceVnd: 0}, {expiresAt: iso(NOW)}, {status: 'HELD'},
 {source: {label: 'fixture', checkedAt: iso(NOW)}}]) {
 test(`Click: sản phẩm ${JSON.stringify(patch)} -> không lưu giá mua`, () => {
  const h = harness();
  h.adapter.update(snapshot(patch)); h.emit();
  assert.deepEqual(h.read(HISTORY), []);
 });
}

test('RecordLookup: trước update, id lạ, id đúng và trùng -> chỉ một lượt tra đúng', () => {
 const h = harness();
 h.adapter.recordLookup('fixture-item');
 assert.deepEqual(h.read(SMART), {lookups: []});
 h.adapter.update(snapshot());
 for (const id of [undefined, null, '', 'missing']) h.adapter.recordLookup(id);
 assert.deepEqual(h.read(SMART), {lookups: []});
 h.adapter.recordLookup('fixture-item'); h.adapter.recordLookup('fixture-item');
 assert.deepEqual(h.read(SMART), {lookups: [{itemId: 'fixture-item', platform: 'shopee',
  goPath: PATH, checkedAt: iso(NOW), occurredAt: iso(NOW), decision: 'Nên đợi'}]});
 assert.equal(h.adapter.update(snapshot()).recap.lookedUpCount, 1);
});

test('Update: đọc lại storage đã thay đổi -> callback và recap dùng trạng thái mới', () => {
 const h = harness();
 const first = h.adapter.update(snapshot());
 h.values.set(SAVINGS, JSON.stringify({entries: [{couponId: 'fixture-coupon', eventId: 'fixture-event',
  label: 'tiềm năng', potentialVnd: 30000, occurredAt: iso(NOW), source: 'fixture', observed_at: iso(NOW)}]}));
 const second = h.adapter.update(snapshot());
 assert.notEqual(first, second);
 assert.equal(first.recap.totalPotentialVnd, 0);
 assert.equal(second.recap.totalPotentialVnd, 30000);
 assert.deepEqual(h.updates, [first, second]);
 assert.equal(h.values.has(SAVINGS), true);
 assert.equal(h.writes.includes(SAVINGS), false);
});

test('SavingsUnits: đơn vị đã duyệt -> chuyển đúng cấu hình vào recap', () => {
 const h = harness(createLocalRetention, {[SAVINGS]: {entries: [{couponId: 'fixture-coupon',
  eventId: 'fixture-event', label: 'tiềm năng', potentialVnd: 30000, occurredAt: iso(NOW),
  source: 'fixture', observed_at: iso(NOW)}]}}, {savingsUnits: [{approved: true,
  label: 'ly cà phê', priceVnd: 15000, source_label: 'fixture', source: 'fixture',
  source_url: 'https://example.invalid/fixture', observed_at: iso(NOW), expires_at: iso(NOW + DAY)}]});
 const recap = h.adapter.update(snapshot()).recap;
 assert.equal(recap.totalPotentialVnd, 30000);
 assert.equal(recap.equivalent.count, 2);
 assert.equal(recap.equivalent.label, 'ly cà phê');
});

test('History: đúng ranh 30 ngày, tương lai, thiếu nguồn và trùng -> chỉ giữ bản hợp lệ', () => {
 const good = historyRow({clickedAt: iso(NOW - 30 * DAY + 1), checkedAt: iso(NOW - 30 * DAY)});
 const h = harness(createLocalRetention, {[HISTORY]: [null, {}, historyRow({sourceLabel: ''}),
  historyRow({clickedAt: iso(NOW + 1)}), historyRow({clickedAt: iso(NOW - 30 * DAY),
   checkedAt: iso(NOW - 30 * DAY)}), good]});
 h.adapter.update(snapshot());
 assert.deepEqual(h.read(HISTORY), [good]);
});

test('History: tải lớn và tất cả lỗi -> chuẩn hóa giới hạn và không kẹt click tiếp', () => {
 const rows = Array.from({length: 10000}, (_, i) => historyRow({itemId: `fixture-${i}`,
  clickedAt: iso(NOW - i), checkedAt: iso(NOW - i), privateData: 'must disappear'}));
 const h = harness(createLocalRetention, {[HISTORY]: rows});
 h.adapter.update(null);
 assert.deepEqual(h.read(HISTORY), rows.slice(0, 50).map(({privateData, ...row}) => row));
 h.values.set(HISTORY, JSON.stringify(Array(10000).fill({finalPrice: -1})));
 h.adapter.update(snapshot());
 assert.deepEqual(h.read(HISTORY), []);
 h.emit();
 assert.equal(h.read(HISTORY)[0].finalPrice, 100000);
});

test('RecordLookup: vượt giới hạn -> giữ đúng 500 lượt mới nhất và không mất sổ tiết kiệm', () => {
 const visits = Array.from({length: 501}, (_, i) => ({itemId: `fixture-${i}`, platform: 'shopee',
  goPath: PATH, checkedAt: iso(NOW), occurredAt: iso(NOW), decision: null}));
 const ledger = {entries: [{couponId: 'fixture-coupon', eventId: 'fixture-event',
  label: 'tiềm năng', potentialVnd: 30000, occurredAt: iso(NOW), source: 'fixture', observed_at: iso(NOW)}]};
 const h = harness(createLocalRetention, {[SMART]: {lookups: visits}, [SAVINGS]: ledger});
 h.adapter.update(snapshot());
 h.adapter.recordLookup('fixture-item');
 assert.deepEqual(h.read(SMART).lookups, [...visits.slice(-499), {itemId: 'fixture-item',
  platform: 'shopee', goPath: PATH, checkedAt: iso(NOW), occurredAt: iso(NOW), decision: 'Nên đợi'}]);
 const recap = h.adapter.update(snapshot()).recap;
 assert.equal(recap.lookedUpCount, 500);
 assert.equal(recap.waitAdviceCount, 1);
 assert.equal(recap.totalPotentialVnd, 30000);
 assert.deepEqual(h.read(SAVINGS), ledger);
});

test('RecordLookup: tải lớn toàn bộ lỗi -> bỏ dữ liệu hỏng và vẫn nhận lượt tra mới', () => {
 const h = harness(createLocalRetention, {[SMART]: {lookups: Array(10000).fill({itemId: null})}});
 assert.equal(h.adapter.update(snapshot()).recap.lookedUpCount, 0);
 assert.deepEqual(h.read(SMART), {lookups: []});
 h.adapter.recordLookup('fixture-item');
 assert.equal(h.adapter.update(snapshot()).recap.lookedUpCount, 1);
});

test('Snapshot: cập nhật giá và hạn -> click dùng bản mới, không ghi món vừa hết hạn', () => {
 const h = harness();
 h.adapter.update(snapshot());
 h.adapter.update(snapshot({priceVnd: 80000}));
 h.emit();
 assert.equal(h.read(HISTORY)[0].finalPrice, 80000);
 const recorded = h.read(HISTORY);
 h.adapter.update(snapshot({priceVnd: 70000, expiresAt: iso(NOW)}));
 h.emit();
 assert.deepEqual(h.read(HISTORY), recorded);
});

test('Dispose: tháo đúng hai listener -> không còn click được ghi, update vẫn dùng được', () => {
 const h = harness();
 h.adapter.update(snapshot());
 h.adapter.dispose();
 assert.equal(h.listeners.size, 0);
 h.emit(); h.emit(PATH, 'auxclick', 1);
 assert.deepEqual(h.read(HISTORY), []);
 assert.equal(h.adapter.update(snapshot()).recap.lookedUpCount, 0);
});

test('Target: không truyền DOM và tùy chọn -> vẫn dùng update và dispose', () => {
 const h = harness(createLocalRetention, {}, {target: undefined});
 h.adapter.update(snapshot());
 h.adapter.dispose();
 assert.deepEqual(h.adapter.result.alerts, []);
 const adapter = createLocalRetention();
 assert.equal(adapter.result, undefined);
 adapter.dispose();
});

// Execute actual adapter mutants in memory, leaving production sources untouched.
// The same behavioral contracts above must throw AssertionError for each mutant.
for (const [name, before, after, contract] of [
 ['đảo điều kiện click giữa', "event.button !== 1", "event.button === 1",
  factory => clickContract(factory, 'auxclick', 1, true)],
 ['bỏ chặn link sai', 'if (!go(path)) return;', 'if (false) return;',
  factory => pathContract(factory, '/go/other')]
]) {
 test(`Đột biến: ${name} -> hợp đồng bắt được lỗi`, async () => {
  const source = await readFile(new URL('../lib/local-retention.mjs', import.meta.url), 'utf8');
  assert.equal(source.split(before).length, 2, 'mutation must change exactly one condition');
  const dependency = new URL('../lib/post-click-retention.mjs', import.meta.url).href;
  const mutated = source.replace(before, after).replace("'./post-click-retention.mjs'", JSON.stringify(dependency));
  const {createLocalRetention: factory} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  assert.throws(() => contract(factory), {code: 'ERR_ASSERTION'});
 });
}
