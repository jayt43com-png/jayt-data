import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {createLocalRetention} from '../lib/local-retention.mjs';

const now = Date.parse('2026-11-12T05:00:00Z');
const path = '/go/snapshot-fixture';
const snapshot = {schema: 'site-snapshot-v1', generatedAt: new Date(now).toISOString(), shelves: [{items: [{
 id: 'fixture', platform: 'shopee', status: 'AVAILABLE', priceVnd: 100,
 goPath: path, source: {label: 'fixture', goPath: path, checkedAt: new Date(now).toISOString()},
 expiresAt: new Date(now + 86400000).toISOString()
}]}]};

function setup(factory = createLocalRetention, initial = {}) {
 const values = new Map(Object.entries(initial));
 const listeners = new Map();
 const storage = {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)};
 const target = {addEventListener: (type, fn) => listeners.set(type, fn),
  removeEventListener: (type, fn) => { if (listeners.get(type) === fn) listeners.delete(type); }};
 const adapter = factory({storage: () => storage, target, now: () => now});
 const emit = (type, button, href = path) => listeners.get(type)?.({type, button,
  target: {closest: () => ({getAttribute: () => href})}});
 return {adapter, values, listeners, emit};
}

test('Khởi tạo: storage rỗng -> update và callback trả cùng kết quả', () => {
 const calls = [];
 const storage = {getItem: () => null, setItem() {}};
 const adapter = createLocalRetention({storage: () => storage, now: () => now, onUpdate: value => calls.push(value)});
 assert.equal(adapter.result, undefined);
 const result = adapter.update(snapshot);
 assert.equal(adapter.result, result);
 assert.deepEqual(calls, [result]);
 assert.deepEqual(result.alerts, []);
});

for (const value of [null, undefined, {}, [], 0, -1, Number.MAX_SAFE_INTEGER, 'sai']) {
 test(`Snapshot: ${String(value)} -> không có cảnh báo hay lượt tra`, () => {
  const h = setup();
  const result = h.adapter.update(value);
  assert.deepEqual(result.alerts, []);
  assert.equal(result.recap.lookedUpCount, 0);
 });
}

for (const value of ['{', 'null', '0', '-1', String(Number.MAX_SAFE_INTEGER), '"sai"']) {
 test(`Storage: ${value} -> bỏ dữ liệu sai`, () => {
  const h = setup(createLocalRetention, {'localClickHistory': value, 'jayt-local-smart-state-v1': value, 'jayt-local-savings-v1': value});
  const result = h.adapter.update(snapshot);
  assert.deepEqual(result.alerts, []);
  assert.equal(result.recap.lookedUpCount, 0);
  assert.deepEqual(JSON.parse(h.values.get('localClickHistory')), []);
 });
}

test('Storage: đọc và ghi bị từ chối -> update vẫn hoạt động', () => {
 const adapter = createLocalRetention({storage: () => { throw Error('denied'); }, now: () => now});
 assert.deepEqual(adapter.update(snapshot).alerts, []);
 assert.doesNotThrow(() => adapter.recordLookup('fixture'));
});

test('Tra cứu: id đúng, trùng và id sai -> chỉ giữ một lượt hợp lệ', () => {
 const h = setup();
 h.adapter.update(snapshot);
 for (const id of [null, '', 0, -1, Number.MAX_SAFE_INTEGER, {}, 'missing']) h.adapter.recordLookup(id);
 assert.deepEqual(JSON.parse(h.values.get('jayt-local-smart-state-v1')), {lookups: []});
 h.adapter.recordLookup('fixture');
 h.adapter.recordLookup('fixture');
 assert.equal(h.adapter.update(snapshot).recap.lookedUpCount, 1);
});

function middleClickContract(factory) {
 const h = setup(factory);
 h.adapter.update(snapshot);
 h.emit('auxclick', 0);
 assert.deepEqual(JSON.parse(h.values.get('localClickHistory')), []);
 h.emit('auxclick', 1);
 assert.equal(JSON.parse(h.values.get('localClickHistory'))[0].finalPrice, 100);
}

test('Click giữa: nút 0 bị bỏ qua, nút 1 được ghi', () => middleClickContract(createLocalRetention));

test('Click: đường dẫn rỗng hoặc sai -> không ghi lịch sử', () => {
 const h = setup();
 h.adapter.update(snapshot);
 for (const href of [null, '', 0, -1, Number.MAX_SAFE_INTEGER, 'https://example.invalid']) h.emit('click', 0, href);
 assert.deepEqual(JSON.parse(h.values.get('localClickHistory')), []);
});

test('Dispose: tháo listener -> không ghi thêm khi phát sự kiện', () => {
 const h = setup();
 h.adapter.update(snapshot);
 h.adapter.dispose();
 assert.equal(h.listeners.size, 0);
 h.emit('click', 0);
 assert.deepEqual(JSON.parse(h.values.get('localClickHistory')), []);
});

test('Đột biến: đảo điều kiện nút giữa -> hợp đồng phát hiện lỗi', async () => {
 const source = await readFile(new URL('../lib/local-retention.mjs', import.meta.url), 'utf8');
 const before = 'event.button !== 1';
 assert.equal(source.split(before).length, 2);
 const dependency = new URL('../lib/post-click-retention.mjs', import.meta.url).href;
 const mutant = source.replace(before, 'event.button === 1')
  .replace("'./post-click-retention.mjs'", JSON.stringify(dependency));
 const {createLocalRetention: factory} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 assert.throws(() => middleClickContract(factory), {code: 'ERR_ASSERTION'});
});
