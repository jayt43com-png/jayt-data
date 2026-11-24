import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {dedupeShelfProducts as dedupe, shelfProductKey} from '../lib/shelf-product-dedupe.mjs';

const row = (id, patch = {}) => ({id, title: 'Điện thoại mẫu A 128GB đen', canonical_group_id: 'phone-a',
 platform: 'shopee', evidence_tier: 'E4', saving_vnd: 10000, source: 'fixture',
 observed_at: '2026-11-19T01:00:00Z', go_path: '/go/fixture-' + id, ...patch});
const ids = result => result.items.map(item => item.id);
const select = (a, b) => dedupe([row('a', a), row('b', b)]);

test('nhóm: hai SKU khác dung lượng -> giữ một SKU', () => {
 const result = select({}, {title: 'Điện thoại mẫu A 256GB trắng'});
 assert.deepEqual(ids(result), ['a']);
 assert.deepEqual(result.report, {input_count: 2, output_count: 1, dropped_duplicate_skus: 1});
});

test('nhóm: cùng sản phẩm khác sàn -> không đưa sàn vào khóa nhóm', () => {
 assert.deepEqual(ids(select({}, {platform: 'lazada'})), ['a']);
});

test('nhóm: cùng tên nhưng group khác -> giữ hai nhóm có nguồn', () => {
 const result = select({}, {canonical_group_id: 'phone-b'});
 assert.deepEqual(ids(result), ['a', 'b']);
 assert.equal(result.report.dropped_duplicate_skus, 0);
});

test('nhóm: số 0, khoảng trắng và chuỗi giống khóa tên -> không va chạm namespace', () => {
 assert.deepEqual(ids(select({canonical_group_id: 0}, {canonical_group_id: ' 0 '})), ['a']);
 assert.deepEqual(ids(select({canonical_group_id: 'name:phone'}, {canonical_group_id: null, title: 'phone'})), ['a', 'b']);
});

test('tên dự phòng: thiếu group và khác dung lượng/màu -> gộp sản phẩm', () => {
 const result = select({canonical_group_id: null, title: 'Samsung A55 128GB màu đen'},
  {canonical_group_id: '', title: 'Samsung A55 256 GB màu trắng'});
 assert.deepEqual(ids(result), ['a']);
});

test('tên dự phòng: khác sàn, dấu tiếng Việt, dấu tổ hợp và dấu câu -> cùng khóa', () => {
 const result = select({canonical_group_id: undefined, title: '  ĐIỆN THOẠI - MẪU A 128GB ĐEN '},
  {canonical_group_id: ' ', title: 'dien thoai mau a 256gb trang'.normalize('NFD'), platform: 'tiki'});
 assert.deepEqual(ids(result), ['a']);
});

test('tên dự phòng: thiếu tên hợp lệ -> không ghép các bản ghi không biết danh tính', () => {
 const a = row('a', {canonical_group_id: null, title: null});
 const b = row('b', {canonical_group_id: null, title: ' ', reason: 'Không có tên từ nguồn'});
 const result = dedupe([a, b]);
 assert.deepEqual(result.items, [a, b]);
 assert.equal(shelfProductKey(a), null);
 assert.equal(result.report.dropped_duplicate_skus, 0);
});

test('tên dự phòng: title thiếu nhưng có name -> dùng tên nguồn', () => {
 assert.deepEqual(ids(select({canonical_group_id: null, title: null, name: 'Mẫu A 128GB đen'},
  {canonical_group_id: null, title: '', name: 'Mẫu A 256GB trắng'})), ['a']);
});

test('tên dự phòng: khác model, công suất hoặc ấn bản -> không gộp', () => {
 for (const [a, b] of [['Samsung A55', 'Samsung A56'], ['Sạc Anker 20W', 'Sạc Anker 30W'],
  ['Sách mẫu ấn bản 2025', 'Sách mẫu ấn bản 2026'], ['Mẫu Pro', 'Mẫu Pro Max']]) {
  assert.deepEqual(ids(select({canonical_group_id: null, title: a}, {canonical_group_id: null, title: b})), ['a', 'b']);
 }
});

test('bằng chứng: E1 thắng E4 dù tiết kiệm thấp và giá cũ hơn -> chọn E1', () => {
 const result = select({evidence_tier: 'E4', saving_vnd: 900000, observed_at: '2026-11-20T00:00:00Z'},
  {evidence_tier: 'E1', saving_vnd: 0});
 assert.deepEqual(ids(result), ['b']);
 assert.equal(result.items[0].evidence_tier, 'E1');
});

test('bằng chứng: thiếu tier hoặc tier không được phê duyệt -> không vượt E4', () => {
 for (const evidence_tier of [undefined, null, '', 'E5', 'E6', 'unknown']) {
  assert.deepEqual(ids(select({evidence_tier, saving_vnd: 900000}, {})), ['b']);
 }
});

test('bằng chứng: các tier hợp lệ đứng đúng thứ tự -> bậc tốt hơn luôn thắng', () => {
 const tiers = ['E1', 'E2', 'E3', 'E4', 'E7'];
 for (let i = 0; i < tiers.length - 1; i++) {
  assert.deepEqual(ids(select({evidence_tier: tiers[i + 1]}, {evidence_tier: tiers[i]})), ['b']);
 }
});

test('bằng chứng: cả hai thiếu tier -> dùng tiền tiết kiệm mà không tự điền tier', () => {
 const result = select({evidence_tier: undefined}, {evidence_tier: undefined, saving_vnd: 20000});
 assert.deepEqual(ids(result), ['b']);
 assert.equal(result.items[0].evidence_tier, undefined);
});

test('tiết kiệm: bằng tier -> chọn saving_vnd cao hơn dù giá cũ hơn', () => {
 assert.deepEqual(ids(select({observed_at: '2026-11-20T00:00:00Z'}, {saving_vnd: 20000})), ['b']);
});

test('tiết kiệm: thiếu, sai kiểu hoặc không hữu hạn -> không vượt mức thật bằng 0', () => {
 for (const saving_vnd of [undefined, null, '999999', NaN, Infinity, -1]) {
  assert.deepEqual(ids(select({saving_vnd}, {saving_vnd: 0})), ['b']);
 }
});

test('tiết kiệm: cả hai thiếu -> giữ trường vắng và dùng giờ ghi giá', () => {
 const result = select({saving_vnd: undefined}, {saving_vnd: undefined, observed_at: '2026-11-20T00:00:00Z'});
 assert.deepEqual(ids(result), ['b']);
 assert.equal(result.items[0].saving_vnd, undefined);
});

test('tiết kiệm: cùng 0 -> giữ SKU đầu khi giờ bằng nhau', () => {
 assert.deepEqual(ids(select({saving_vnd: 0}, {saving_vnd: 0})), ['a']);
});

test('giờ giá: bằng tier và tiết kiệm -> chọn giá ghi mới hơn', () => {
 assert.deepEqual(ids(select({}, {observed_at: '2026-11-20T00:00:00Z'})), ['b']);
});

test('giờ giá: thiếu hoặc sai giờ -> không vượt giờ hợp lệ', () => {
 for (const observed_at of [undefined, null, '', 'not-a-date', 9999999999999]) {
  assert.deepEqual(ids(select({observed_at}, {})), ['b']);
 }
});

test('giờ giá: mốc epoch và hai múi giờ cùng thời điểm -> so giá trị thời gian chính xác', () => {
 assert.deepEqual(ids(select({observed_at: 'bad'}, {observed_at: '1970-01-01T00:00:00Z'})), ['b']);
 assert.deepEqual(ids(select({observed_at: '2026-11-19T08:00:00+07:00'}, {})), ['a']);
});

test('giờ giá: snapshot v1 dùng source.checkedAt hoặc observedAt -> chọn bản mới', () => {
 assert.deepEqual(ids(select({}, {observed_at: undefined, source: {label: 'fixture', checkedAt: '2026-11-20T00:00:00Z'}})), ['b']);
 assert.deepEqual(ids(select({}, {observed_at: undefined, observedAt: '2026-11-20T00:00:00Z'})), ['b']);
 assert.deepEqual(ids(select({observed_at: undefined}, {observed_at: undefined})), ['a']);
});

test('thứ tự: SKU thắng ở cuối -> thay đúng vị trí nhóm đầu và giữ thứ tự nhóm khác', () => {
 const input = [row('a'), row('x', {canonical_group_id: 'x'}), row('b', {evidence_tier: 'E1'}), row('y', {canonical_group_id: 'y'})];
 const before = structuredClone(input);
 for (const item of input) Object.freeze(item);
 Object.freeze(input);
 const result = dedupe(input);
 assert.deepEqual(ids(result), ['b', 'x', 'y']);
 assert.deepEqual(input, before);
 assert.equal(result.items[0], input[2]);
 assert.equal(result.items[0].go_path, '/go/fixture-b');
});

test('bù SKU: trùng trong tám thẻ đầu -> kéo nhóm khác từ đuôi lên đủ tám', () => {
 const input = [row('a'), row('b'), ...Array.from({length: 8}, (_, i) => row('other-' + i, {canonical_group_id: 'other-' + i}))];
 const result = dedupe(input);
 assert.deepEqual(ids(result), ['a', ...input.slice(2, 9).map(item => item.id)]);
 assert.deepEqual(result.report, {input_count: input.length, output_count: 8, dropped_duplicate_skus: 1});
 assert.equal(new Set(result.items.map(item => item.canonical_group_id)).size, result.items.length);
});

test('bù SKU: danh sách dự phòng có nhóm trùng -> bỏ trùng và lấy nhóm khác đúng thứ tự', () => {
 const result = dedupe([row('a'), row('b')], {limit: 3, reserveItems: [row('c'),
  row('x', {canonical_group_id: 'x'}), row('y', {canonical_group_id: 'y'}), row('z', {canonical_group_id: 'z'})]});
 assert.deepEqual(ids(result), ['a', 'x', 'y']);
 assert.deepEqual(result.report, {input_count: 6, output_count: 3, dropped_duplicate_skus: 2});
});

test('bù SKU: thiếu nhóm thay thế -> giữ số thật, không nhân bản hay tạo SKU', () => {
 const result = dedupe([row('a'), row('b')], {limit: 8});
 assert.deepEqual(ids(result), ['a']);
 assert.equal(result.report.output_count, 1);
});

test('giới hạn: mảng rỗng, limit 0 và limit lớn hơn nguồn -> báo đếm đúng', () => {
 assert.deepEqual(dedupe([]), {items: [], report: {input_count: 0, output_count: 0, dropped_duplicate_skus: 0}});
 assert.deepEqual(dedupe([row('a'), row('b')], {limit: 0}),
  {items: [], report: {input_count: 2, output_count: 0, dropped_duplicate_skus: 1}});
 assert.deepEqual(ids(dedupe([row('a')], {limit: 100})), ['a']);
});

test('biên tải: 10000 SKU trong 20 nhóm -> chọn đúng bằng chứng và đếm cả phần ngoài limit', () => {
 const input = Array.from({length: 10000}, (_, i) => row(String(i), {
  canonical_group_id: 'group-' + i % 20, evidence_tier: i >= 9980 ? 'E1' : 'E4'}));
 const result = dedupe(input);
 assert.deepEqual(ids(result), input.slice(9980, 9988).map(item => item.id));
 assert.equal(result.report.dropped_duplicate_skus, input.length - 20);
 assert.equal(result.report.output_count, 8);
});

test('đầu vào: sai mảng, phần tử hoặc limit -> báo lỗi, không xuất kết quả nửa chừng', () => {
 for (const input of [null, {}, 'bad']) assert.throws(() => dedupe(input), /SHELF_ITEMS_INVALID/);
 for (const item of [null, [], 1, 'bad']) assert.throws(() => dedupe([row('a'), item]), /SHELF_ITEM_INVALID/);
 assert.throws(() => dedupe([], {reserveItems: {}}), /SHELF_ITEMS_INVALID/);
 for (const limit of [-1, 1.5, NaN, Infinity, '8']) assert.throws(() => dedupe([], {limit}), /SHELF_LIMIT_INVALID/);
});

test('chạy độc lập: đọc snapshot hiện tại -> in báo cáo đúng, không sửa tệp nguồn', () => {
 const path = new URL('../state/site-snapshot.json', import.meta.url);
 const before = readFileSync(path);
 const snapshot = JSON.parse(before.toString('utf8').replace(/^\uFEFF/, ''));
 const expected = dedupe(snapshot.shelves.find(shelf => shelf.id === 'deals').items);
 const result = spawnSync(process.execPath, ['lib/shelf-product-dedupe.mjs'], {encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr);
 const output = JSON.parse(result.stdout);
 assert.deepEqual(output, {...expected.report, duplicate_canonical_pairs_first8: 0, item_ids: ids(expected)});
 assert.deepEqual(readFileSync(path), before);
});
