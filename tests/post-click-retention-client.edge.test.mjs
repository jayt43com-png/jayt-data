import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createLocalRetention} from '../lib/post-click-retention-client.mjs';

const now = Date.parse('2026-11-12T05:00:00Z');
const path = '/go/snapshot-fixture';
const iso = n => new Date(n).toISOString();
function snapshot(price = 100000) {
 return {schema: 'site-snapshot-v1', generatedAt: iso(now), shelves: [{items: [{
  id: 'fixture', platform: 'shopee', status: 'AVAILABLE', goPath: path, priceVnd: price,
  source: {label: 'fixture', goPath: path, checkedAt: iso(now)}, observed_at: iso(now),
  expiresAt: iso(now + 3600000)
 }]}]};
}
function harness(factory = createLocalRetention) {
 const values = new Map(), listeners = new Map();
 const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
 const target = {addEventListener: (type, fn) => listeners.set(type, fn),
  removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); }};
 const client = factory({storage: () => storage, target, now: () => now});
 const emit = (type, button, href = path) => listeners.get(type)({type, button,
  target: {closest: () => ({getAttribute: () => href})}});
 return {client, values, listeners, emit};
}
function middleButtonContract(factory) {
 const h = harness(factory);
 h.client.update(snapshot());
 const before = h.values.get('localClickHistory');
 h.emit('auxclick', 0);
 assert.equal(h.values.get('localClickHistory'), before);
 h.emit('auxclick', 1);
 assert.equal(JSON.parse(h.values.get('localClickHistory'))[0].finalPrice, 100000);
}

test('createLocalRetention: snapshot hợp lệ -> trả kết quả và lưu lượt tra', () => {
 const h = harness();
 const result = h.client.update(snapshot());
 assert.strictEqual(h.client.result, result);
 h.client.recordLookup('fixture');
 assert.equal(h.client.update(snapshot()).recap.lookedUpCount, 1);
 h.client.dispose();
 assert.equal(h.listeners.size, 0);
});
for (const [name, input] of [['rỗng', {}], ['null', null], ['số', 0], ['chuỗi', 'sai']]) {
 test(`createLocalRetention: snapshot ${name} -> không có cảnh báo hoặc lượt tra`, () => {
  const h = harness();
  const result = h.client.update(input);
  h.client.recordLookup('fixture');
  assert.deepEqual(result.alerts, []);
  assert.equal(h.client.update(input).recap.lookedUpCount, 0);
 });
}
for (const [name, price] of [['không', 0], ['âm', -1], ['quá lớn', Number.MAX_SAFE_INTEGER + 1], ['sai kiểu', '100000'], ['null', null]]) {
 test(`createLocalRetention: giá ${name} -> không lưu lịch sử giá`, () => {
  const h = harness();
  h.client.update(snapshot(price));
  h.emit('click', 0);
  assert.deepEqual(JSON.parse(h.values.get('localClickHistory')), []);
 });
}
test('createLocalRetention: id sai và đường dẫn sai -> không tạo dữ liệu', () => {
 const h = harness();
 h.client.update(snapshot());
 for (const id of [null, '', 0, -1, 'x'.repeat(10000)]) h.client.recordLookup(id);
 for (const href of [null, '', '/other', 'https://example.invalid']) h.emit('click', 0, href);
 assert.deepEqual(JSON.parse(h.values.get('localClickHistory')), []);
 assert.equal(h.client.update(snapshot()).recap.lookedUpCount, 0);
});
test('createLocalRetention: nút giữa -> chỉ nhận nút phụ đúng', () => middleButtonContract(createLocalRetention));
test('createLocalRetention: đảo điều kiện nút giữa -> hợp đồng bắt lỗi', async () => {
 const source = await readFile(new URL('../lib/post-click-retention-client.mjs', import.meta.url), 'utf8');
 const original = 'event.button !== 1';
 assert.ok(source.includes(original));
 const mutant = source.replace(original, 'event.button === 1')
  .replace("'./post-click-retention.mjs'", JSON.stringify(new URL('../lib/post-click-retention.mjs', import.meta.url).href));
 const changed = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 assert.throws(() => middleButtonContract(changed.createLocalRetention), {name: 'AssertionError'});
});
