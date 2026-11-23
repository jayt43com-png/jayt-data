import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import fsPromises, {writeFile} from 'node:fs/promises';
import {syncBuiltinESMExports} from 'node:module';
import {compareSnapshotRuns} from '../lib/snapshot-determinism-check.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

// Small synthetic comparison fixture; no publishable offer or external link.
const observed_at = '2026-11-18T00:00:00.000Z';
const fixture = () => ({generated_at: observed_at, deals: [
 {id: 'fixture-a', title: 'Sách, bút', price: 10000, source: 'fixture', observed_at},
 {id: 'fixture-b', title: 'Cốc', price: 20000, source: 'fixture', observed_at}
]});
const equal = {equal: true, diff_paths: [], diff_count: 0};
const different = (...paths) => ({equal: false, diff_paths: paths, diff_count: paths.length});
const freeze = value => {
 if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
 return value;
};
// Observe this process's writes, not shared state changed by parallel tests/jobs.
function forbidWrites(t) {
 const mocks = [];
 const methods = ['appendFile', 'copyFile', 'cp', 'mkdir', 'mkdtemp', 'open', 'rename', 'rm', 'rmdir', 'truncate', 'unlink', 'writeFile'];
 for (const name of methods) {
  for (const [api, method] of [[fsPromises, name], [fs, name], [fs, name + 'Sync']])
   mocks.push(t.mock.method(api, method, () => { throw Error('SNAPSHOT_WRITE_FORBIDDEN:' + method); }));
 }
 syncBuiltinESMExports();
 t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
 return mocks;
}

for (const [label, api, method, args] of [
 ['ghi bất đồng bộ', fsPromises, 'writeFile', ['state/fixture.json', '{}']],
 ['ghi đồng bộ', fs, 'writeFileSync', ['state/fixture.json', '{}']],
 ['đổi tên', fsPromises, 'rename', ['state/fixture.tmp', 'state/fixture.json']],
 ['xóa cả thư mục', fs, 'rmSync', ['state/fixture', {recursive: true}]]
]) test('chặn ghi: ' + label + ' -> bắt thao tác trước khi chạm đĩa', t => {
 forbidWrites(t);
 assert.throws(() => api[method](...args), {message: 'SNAPSHOT_WRITE_FORBIDDEN:' + method});
});

test('chặn ghi: import có tên như buildSnapshot -> vẫn bắt thao tác ghi', t => {
 forbidWrites(t);
 assert.throws(() => writeFile('state/fixture.json', '{}'), {message: 'SNAPSHOT_WRITE_FORBIDDEN:writeFile'});
});

test('so sánh: hai bản giống -> bằng và không sửa đầu vào', () => {
 const a = freeze(fixture()), b = freeze(fixture());
 assert.deepEqual(compareSnapshotRuns(a, b), equal);
 assert.deepEqual(a, fixture()); assert.deepEqual(b, fixture());
});

test('khóa object: đổi thứ tự chèn ở mọi cấp -> vẫn bằng', () => {
 const a = fixture();
 const b = {deals: a.deals.map(row => Object.fromEntries(Object.entries(row).reverse())), generated_at: observed_at};
 assert.deepEqual(compareSnapshotRuns(a, b), equal);
});

test('mảng deal: đảo thứ tự -> khác đúng vị trí, không sắp xếp lại mảng', () => {
 const a = fixture(), b = fixture(); b.deals.reverse();
 assert.deepEqual(compareSnapshotRuns(a, b), different(
  '$.deals[0].id', '$.deals[0].price', '$.deals[0].title',
  '$.deals[1].id', '$.deals[1].price', '$.deals[1].title'));
 assert.equal(b.deals[0].id, 'fixture-b');
});

test('giờ dựng: chỉ đổi generated_at hoặc generatedAt -> bằng', () => {
 const a = fixture(), b = fixture(); b.generated_at = '2026-11-18T01:00:00.000Z';
 a.generatedAt = observed_at; b.generatedAt = b.generated_at;
 assert.deepEqual(compareSnapshotRuns(a, b), equal);
 delete b.generated_at;
 assert.deepEqual(compareSnapshotRuns(a, b), equal);
});

test('giờ dữ liệu: đổi observed_at và hạn dùng -> báo cả hai, không bỏ qua', () => {
 const a = fixture(), b = fixture();
 a.deals[0].expires_at = observed_at; b.deals[0].expires_at = '2026-11-19T00:00:00.000Z';
 b.deals[0].observed_at = '2026-11-18T01:00:00.000Z';
 assert.deepEqual(compareSnapshotRuns(a, b), different('$.deals[0].expires_at', '$.deals[0].observed_at'));
});

test('giá: đổi một deal -> đúng một đường dẫn và bắt giá 0', () => {
 for (const price of [10001, 0]) {
  const a = fixture(), b = fixture(); b.deals[0].price = price;
  assert.deepEqual(compareSnapshotRuns(a, b), different('$.deals[0].price'));
 }
});

test('thiếu trường: xóa giá hoặc cả nhánh -> đúng đường dẫn theo cả hai chiều', () => {
 for (const [change, path] of [
  [b => delete b.deals[0].price, '$.deals[0].price'],
  [b => delete b.deals, '$.deals']
 ]) {
  const a = fixture(), b = fixture(); change(b);
  assert.deepEqual(compareSnapshotRuns(a, b), different(path));
  assert.deepEqual(compareSnapshotRuns(b, a), different(path));
 }
 assert.deepEqual(compareSnapshotRuns({}, {price: undefined}), different('$.price'));
});

test('kiểu dữ liệu: số và chuỗi, null, mảng và object -> khác tại nhánh đổi kiểu', () => {
 for (const [a, b] of [[0, '0'], [false, 0], [null, {}], [[], {}], [undefined, null]])
  assert.deepEqual(compareSnapshotRuns(a, b), different('$'));
 const a = fixture(), b = fixture(); b.deals[0].price = '10000';
 assert.deepEqual(compareSnapshotRuns(a, b), different('$.deals[0].price'));
});

test('rỗng: hai object, hai mảng, null và chuỗi rỗng -> bằng; thêm phần tử -> khác', () => {
 for (const value of [{}, [], null, '', 0, false])
  assert.deepEqual(compareSnapshotRuns(value, structuredClone(value)), equal);
 assert.deepEqual(compareSnapshotRuns({deals: []}, {deals: [{}]}), different('$.deals[0]'));
 assert.deepEqual(compareSnapshotRuns([null], []), different('$[0]'));
});

test('ignore: danh sách rỗng -> giờ dựng vẫn được kiểm', () => {
 const a = fixture(), b = fixture(); b.generated_at = 'khác';
 assert.deepEqual(compareSnapshotRuns(a, b, {ignore: []}), different('$.generated_at'));
});

test('ignore: tên khóa và đường dẫn cụ thể -> chỉ bỏ qua phần được chọn', () => {
 const a = fixture(), b = fixture(); b.deals[0].price++; b.deals[1].price++;
 assert.deepEqual(compareSnapshotRuns(a, b, {ignore: ['$.deals[0].price']}), different('$.deals[1].price'));
 assert.deepEqual(compareSnapshotRuns(a, b, {ignore: ['price']}), equal);
 assert.deepEqual(compareSnapshotRuns([1], [2], {ignore: ['$[0]']}), equal);
 assert.deepEqual(compareSnapshotRuns({meta: {generated_at: 'a'}}, {meta: {}}, {ignore: ['generated_at']}), equal);
});

test('ignore: sai kiểu hoặc tên rỗng -> lỗi rõ ràng, không bỏ qua ngầm', () => {
 for (const ignore of [null, 'price', {}, [0], ['']])
  assert.throws(() => compareSnapshotRuns({}, {}, {ignore}), TypeError);
});

test('đường dẫn: khóa có dấu chấm, tiếng Việt và chỉ số mảng -> không nhập nhằng', () => {
 assert.deepEqual(compareSnapshotRuns({'a.b': [1], a: {b: 1}, 'giá': 0}, {'giá': 1, a: {b: 2}, 'a.b': [2]}),
  different('$.a.b', '$["a.b"][0]', '$["giá"]'));
});

test('biên tải: nhiều deal cùng id khác giá -> kiểm hết, giữ thứ tự vị trí', () => {
 const deals = Array.from({length: 2000}, () => fixture().deals[0]);
 const b = structuredClone({deals}); b.deals.forEach(row => row.price++);
 const result = compareSnapshotRuns({deals}, b);
 assert.deepEqual(result, different(...deals.map((_, index) => '$.deals[' + index + '].price')));
});

test('chạy lần hai: kết quả độc lập -> không giữ đường dẫn của lần trước', () => {
 const a = fixture(), b = fixture(); b.deals[0].price++;
 const first = compareSnapshotRuns(a, b); first.diff_paths.push('thay đổi của bên gọi');
 assert.deepEqual(compareSnapshotRuns(a, b), different('$.deals[0].price'));
 assert.deepEqual(compareSnapshotRuns(a, fixture()), equal);
});

test('dựng thật: cùng fixture hai lần -> diff_count = 0 và không ghi tệp', async t => {
 t.mock.method(globalThis, 'fetch', () => { throw Error('NETWORK_FORBIDDEN'); });
 const input = await snapshotSample();
 const writes = forbidWrites(t);
 const options = {now, allowFixtures: true};
 const a = buildSnapshot(structuredClone(input), options);
 const b = buildSnapshot(structuredClone(input), options);
 assert.ok(a.shelves.some(shelf => shelf.items.length > 0));
 const result = compareSnapshotRuns(a, b);
 assert.deepEqual(result, equal);
 // A changed built price must fail the equality assertion at its exact path.
 const changed = structuredClone(b);
 const shelfIndex = changed.shelves.findIndex(shelf => shelf.items.some(item => typeof item.priceVnd === 'number'));
 assert.notEqual(shelfIndex, -1);
 const itemIndex = changed.shelves[shelfIndex].items.findIndex(item => typeof item.priceVnd === 'number');
 changed.shelves[shelfIndex].items[itemIndex].priceVnd++;
 const mismatch = compareSnapshotRuns(a, changed);
 assert.deepEqual(mismatch, different('$.shelves[' + shelfIndex + '].items[' + itemIndex + '].priceVnd'));
 assert.throws(() => assert.deepEqual(mismatch, equal), assert.AssertionError);
 assert.deepEqual(compareSnapshotRuns(a, b), equal);
 assert.ok(writes.every(method => method.mock.callCount() === 0));
 assert.equal(globalThis.fetch.mock.callCount(), 0);
 console.log('SNAPSHOT_DETERMINISM_FIXTURE', JSON.stringify(result));
});
