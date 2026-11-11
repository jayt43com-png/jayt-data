import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createLocalRetention} from '../lib/post-click-retention-client.mjs';

// Inline fixtures keep this test-only change in the single requested file.
// All evidence is synthetic; no browser, D1, fetch or real storage is used.
const NOW = Date.parse('2026-11-12T05:00:00Z');
const iso = value => new Date(value).toISOString();
const HISTORY = 'localClickHistory';
const SMART = 'jayt-local-smart-state-v1';
const SAVINGS = 'jayt-local-savings-v1';
const PATH = '/go/snapshot-fixture-product';
function snapshot(at = NOW, priceVnd = 100000) {
 return {schema: 'site-snapshot-v1', generatedAt: iso(at), shelves: [{items: [{
  id: 'fixture-product', platform: 'shopee', status: 'AVAILABLE', goPath: PATH, priceVnd,
  source: {label: 'fixture', goPath: PATH, checkedAt: iso(at)}, observed_at: iso(at),
  expiresAt: iso(at + 3600000), decision: {label: 'Nên đợi'}
 }]}]};
}
function historyRow(index = 0) {
 return {itemId: `fixture-${index}`, platform: 'shopee', goPath: PATH, sourceLabel: 'fixture',
  finalPrice: 100000, clickedAt: iso(NOW - index), checkedAt: iso(NOW - index)};
}
function harness(factory = createLocalRetention, options = {}) {
 const values = new Map(), listeners = new Map(), writes = [], removals = [], updates = [];
 const storage = {
  getItem: key => values.get(key) ?? null,
  setItem(key, value) { writes.push(key); values.set(key, value); }
 };
 const target = {
  addEventListener(type, callback) { listeners.set(type, callback); },
  removeEventListener(type, callback) { removals.push([type, callback]);
   if (listeners.get(type) === callback) listeners.delete(type);
  }
 };
 const local = factory({storage: () => storage, target, now: () => NOW,
  onUpdate: value => updates.push(value), ...options});
 const emit = (type = 'click', button = 0, path = PATH) => listeners.get(type)({type, button,
  target: {closest(selector) { assert.equal(selector, 'a[href]');
   return {getAttribute(name) { assert.equal(name, 'href'); return path; }};
  }}
 });
 return {local, values, listeners, writes, removals, updates, emit,
  read: key => JSON.parse(values.get(key))};
}
function emptyResult(result) {
 assert.deepEqual(result.alerts, []);
 assert.equal(result.recap.lookedUpCount, 0);
 assert.equal(result.recap.waitAdviceCount, 0);
 assert.equal(result.recap.totalPotentialVnd, 0);
 assert.equal(result.recap.month, '2026-11');
 assert.equal(result.recap.equivalent, null);
}

test('Khởi tạo: chưa gọi update -> không truy cập storage và chưa có kết quả', () => {
 let accesses = 0;
 const h = harness(createLocalRetention, {storage: () => { accesses++; throw Error('blocked'); }});
 assert.equal(accesses, 0);
 assert.equal(h.local.result, undefined);
 assert.equal(h.updates.length, 0);
 assert.deepEqual([...h.listeners.keys()], ['click', 'auxclick']);
 h.local.dispose();
 assert.equal(accesses, 0);
});

test('Cập nhật: snapshot hợp lệ -> trả cùng kết quả cho getter và callback, giữ đầu vào', () => {
 const h = harness(), input = snapshot(), before = structuredClone(input);
 const result = h.local.update(input);
 emptyResult(result);
 assert.strictEqual(h.local.result, result);
 assert.strictEqual(h.updates[0], result);
 assert.deepEqual(input, before);
 assert.deepEqual(h.read(HISTORY), []);
 assert.deepEqual(h.read(SMART), {lookups: []});
 assert.deepEqual(h.writes, [HISTORY, SMART]);
});

for (const [name, input] of [['thiếu', undefined], ['null', null], ['rỗng', {}],
 ['sai kiểu', 'broken'], ['shelf hỏng', {schema: 'site-snapshot-v1', generatedAt: iso(NOW), shelves: [null, {}]}]]) {
 test(`Cập nhật: snapshot ${name} -> kết quả rỗng an toàn`, () => {
  const h = harness();
  emptyResult(h.local.update(input));
  h.emit();
  h.local.recordLookup('fixture-product');
  assert.deepEqual(h.read(HISTORY), []);
  assert.deepEqual(h.read(SMART), {lookups: []});
 });
}

for (const raw of ['{broken', 'null', '42', '"text"', '[]', '{}']) {
 test(`Storage: JSON ${raw} -> loại dữ liệu không hợp lệ`, () => {
  const h = harness();
  for (const key of [HISTORY, SMART, SAVINGS]) h.values.set(key, raw);
  emptyResult(h.local.update(snapshot()));
  assert.deepEqual(h.read(HISTORY), []);
  assert.deepEqual(h.read(SMART), {lookups: []});
 });
}

function recordsProductClick(factory) {
 const h = harness(factory);
 h.local.update(snapshot());
 h.emit();
 assert.deepEqual(h.read(HISTORY), [{...historyRow(), itemId: 'fixture-product'}]);
 assert.deepEqual(h.read(SMART), {lookups: [{itemId: 'fixture-product', platform: 'shopee',
  goPath: PATH, checkedAt: iso(NOW), occurredAt: iso(NOW), decision: 'Nên đợi'}]});
 // Clicks persist evidence; callbacks are published only on update.
 assert.equal(h.updates.length, 1);
 const result = h.local.update(snapshot());
 assert.equal(result.recap.lookedUpCount, 1);
 assert.equal(result.recap.waitAdviceCount, 1);
 assert.equal(result.recap.totalPotentialVnd, 0);
}
test('Nhấp: sản phẩm hợp lệ -> lưu đúng bằng chứng và ghi lượt tra Nên đợi', () => recordsProductClick(createLocalRetention));

function rejectOtherAuxButtons(factory) {
 const h = harness(factory);
 h.local.update(snapshot());
 const before = [...h.values], writes = h.writes.length;
 for (const button of [0, 2, null, -1]) h.emit('auxclick', button);
 h.listeners.get('auxclick')({type: 'auxclick', target: {closest() { assert.fail('must ignore missing button'); }}});
 assert.deepEqual([...h.values], before);
 assert.equal(h.writes.length, writes);
}
test('Nhấp phụ: nút khác nút giữa -> không ghi storage', () => rejectOtherAuxButtons(createLocalRetention));

test('Nhấp phụ: nút giữa -> ghi một giá và một lượt tra', () => {
 const h = harness();
 h.local.update(snapshot());
 h.emit('auxclick', 1);
 assert.equal(h.read(HISTORY)[0].finalPrice, 100000);
 assert.equal(h.local.update(snapshot()).recap.lookedUpCount, 1);
});

test('Nhấp: thiếu anchor, href hỏng hoặc link ngoài -> không ghi dữ liệu', () => {
 const h = harness();
 h.local.update(snapshot());
 const before = h.writes.length;
 for (const target of [undefined, {}, {closest: () => null}, {closest: null}])
  h.listeners.get('click')({type: 'click', target});
 for (const path of [null, '', '/go/snapshot-', '/go/snapshot-fixture-product?x=1',
  'https://example.invalid/fixture', '/other']) h.emit('click', 0, path);
 assert.equal(h.writes.length, before);
 assert.deepEqual(h.read(HISTORY), []);
});

test('Nhấp: đường go không có sản phẩm hoặc là mã -> không tạo lượt tra hay lịch sử giá', () => {
 const h = harness(), input = snapshot();
 input.shelves[0].items[0].code = 'FIXTURE';
 h.local.update(input);
 h.emit();
 h.emit('click', 0, '/go/snapshot-unknown');
 assert.deepEqual(h.read(HISTORY), []);
 assert.deepEqual(h.read(SMART), {lookups: []});
});

test('Ghi lượt tra: id đúng, lặp, sai và trước snapshot -> đếm duy nhất, không tự tạo sản phẩm', () => {
 const h = harness();
 h.local.recordLookup('fixture-product');
 assert.deepEqual(h.read(SMART), {lookups: []});
 h.local.update(snapshot());
 for (const id of ['fixture-product', 'fixture-product', null, '', 'unknown', 'x'.repeat(100000)])
  h.local.recordLookup(id);
 assert.equal(h.local.update(snapshot()).recap.lookedUpCount, 1);
 assert.equal(h.local.result.recap.waitAdviceCount, 1);
 assert.equal(h.read(SMART).lookups.length, 1);
});

test('Biên thời gian: hết hạn đúng now hoặc snapshot tương lai -> không ghi sản phẩm', () => {
 for (const input of [snapshot(NOW - 3600000), snapshot(NOW + 1)]) {
  const h = harness();
  h.local.update(input); h.emit(); h.local.recordLookup('fixture-product');
  assert.deepEqual(h.read(HISTORY), []);
  assert.deepEqual(h.read(SMART), {lookups: []});
 }
 const h = harness(), input = snapshot();
 input.shelves[0].items[0].expiresAt = iso(NOW + 1);
 h.local.update(input); h.emit();
 assert.equal(h.read(HISTORY)[0].finalPrice, 100000);
});

test('Biên tải: lịch sử lớn, dữ liệu lỗi và khóa riêng tư -> chỉ giữ 50 bằng chứng mới sạch', () => {
 const h = harness(), valid = Array.from({length: 2000}, (_, index) => historyRow(index));
 h.values.set(HISTORY, JSON.stringify([...valid.reverse().map(row => ({...row, secret: 'private'})),
  ...Array(2000).fill(null), {finalPrice: Number.MAX_SAFE_INTEGER}]));
 h.local.update(snapshot());
 const saved = h.read(HISTORY);
 assert.deepEqual(saved, Array.from({length: 50}, (_, index) => historyRow(index)));
 h.emit();
 const after = h.read(HISTORY);
 assert.equal(after.length, saved.length);
 assert.equal(after[0].itemId, 'fixture-product');
 assert.equal(after.at(-1).itemId, 'fixture-48');
});

test('Storage: tất cả bằng chứng hỏng -> xóa lịch sử thay vì tạo cảnh báo', () => {
 const h = harness();
 h.values.set(HISTORY, JSON.stringify(Array.from({length: 2000}, () => ({...historyRow(), finalPrice: 0}))));
 emptyResult(h.local.update(snapshot()));
 assert.deepEqual(h.read(HISTORY), []);
});

test('Storage: lỗi đọc hoặc quota -> giữ bằng chứng trong bộ nhớ qua lần cập nhật', () => {
 for (const mode of ['access', 'read', 'write']) {
  const h = harness(createLocalRetention, {storage: () => {
   if (mode === 'access') throw Error('SecurityError');
   return {getItem() { if (mode === 'read') throw Error('read blocked'); return null; },
    setItem() { throw Error('QuotaExceededError'); }};
  }});
  h.local.update(snapshot()); h.emit(); h.local.recordLookup('fixture-product');
  const result = h.local.update(snapshot());
  assert.equal(result.recap.lookedUpCount, 1);
  assert.equal(result.recap.waitAdviceCount, 1);
  assert.equal(result.recap.totalPotentialVnd, 0);
 }
});

test('Cập nhật: snapshot mới rẻ hơn -> cảnh báo chính xác và lần sau dùng snapshot mới', () => {
 let clock = NOW;
 const h = harness(createLocalRetention, {now: () => clock});
 h.local.update(snapshot()); h.emit();
 clock += 1000;
 const fresh = snapshot(clock, 80000), result = h.local.update(fresh);
 assert.equal(result.alerts.length, 1);
 assert.equal(result.alerts[0].previousFinalPrice, 100000);
 assert.equal(result.alerts[0].finalPrice, 80000);
 assert.equal(result.alerts[0].differenceVnd, 20000);
 assert.equal(result.alerts[0].goPath, PATH);
 assert.equal(result.alerts[0].sourceGoPath, PATH);
 h.emit();
 assert.equal(h.read(HISTORY)[0].finalPrice, 80000);
 assert.deepEqual(h.local.update(fresh).alerts, []);
});

test('Tải lại: instance mới -> đọc lượt tra và cảnh báo từ storage đã lưu', () => {
 const h = harness();
 h.local.update(snapshot()); h.emit(); h.local.dispose();
 const second = harness(createLocalRetention, {now: () => NOW + 1000, storage: () => ({
  getItem: key => h.values.get(key), setItem: (key, value) => h.values.set(key, value)
 })});
 const result = second.local.update(snapshot(NOW + 1000, 80000));
 assert.equal(result.recap.lookedUpCount, 1);
 assert.equal(result.alerts[0].differenceVnd, 20000);
});

test('Recap: ledger tiết kiệm riêng -> cộng tiềm năng, giữ nguồn và đơn vị được duyệt', () => {
 const savingsUnits = [{approved: true, label: 'ly cà phê', source_label: 'fixture',
  source_url: 'https://example.invalid/fixture', priceVnd: 20000,
  observed_at: iso(NOW), expires_at: iso(NOW + 3600000)}];
 const h = harness(createLocalRetention, {savingsUnits});
 const entry = {couponId: 'fixture-coupon', eventId: 'fixture-event', potentialVnd: 40000,
  occurredAt: iso(NOW), label: 'tiềm năng', source: 'fixture', observed_at: iso(NOW)};
 h.values.set(SAVINGS, JSON.stringify({entries: [entry, entry, null, {...entry, label: 'invalid'}]}));
 const result = h.local.update(snapshot());
 assert.equal(result.recap.totalPotentialVnd, 40000);
 assert.equal(result.recap.equivalent.count, 2);
 assert.equal(result.recap.equivalent.sourceLabel, 'fixture');
 assert.equal(h.read(SMART).entries, undefined);
 assert.equal(JSON.parse(h.values.get(SAVINGS)).entries.length, 4);
});

function removesBothListeners(factory) {
 const h = harness(factory), original = new Map(h.listeners);
 h.local.update(snapshot());
 const writes = h.writes.length;
 h.local.dispose();
 assert.equal(h.listeners.size, 0);
 assert.deepEqual(h.removals, [...original]);
 assert.equal(h.writes.length, writes);
 assert.doesNotThrow(() => h.local.dispose());
}
test('Dispose: có target -> gỡ đúng hai callback và gọi lặp an toàn', () => removesBothListeners(createLocalRetention));

test('Tùy chọn: không target hoặc callback -> update, recordLookup và dispose vẫn chạy', () => {
 const local = createLocalRetention({storage: () => ({getItem: () => null, setItem() {}}), now: () => NOW});
 emptyResult(local.update(snapshot()));
 local.recordLookup('fixture-product');
 assert.equal(local.update(snapshot()).recap.lookedUpCount, 1);
 assert.doesNotThrow(() => local.dispose());
});

// Exercise the same public-behavior oracles against in-memory mutants.
// Production files stay untouched; an undetected mutant fails this test.
for (const [name, from, to, oracle] of [
 ['đảo điều kiện nút giữa', "event.button !== 1", "event.button === 1", rejectOtherAuxButtons],
 ['đảo điều kiện đường go', 'if (!go(path)) return;', 'if (go(path)) return;', recordsProductClick],
 ['bỏ gỡ listener nhấp phụ', "target?.removeEventListener('auxclick', click);", '', removesBothListeners]
]) {
 test(`Đột biến: ${name} -> test hợp đồng bắt AssertionError`, async () => {
  const source = await readFile(new URL('../lib/post-click-retention-client.mjs', import.meta.url), 'utf8');
  assert.ok(source.includes(from), 'mutation must change the intended condition');
  const dependency = new URL('../lib/post-click-retention.mjs', import.meta.url).href;
  const mutant = source.replace(from, to).replace("'./post-click-retention.mjs'", JSON.stringify(dependency));
  assert.notEqual(mutant, source);
  const {createLocalRetention: changed} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
  assert.throws(() => oracle(changed), {name: 'AssertionError'});
 });
}
