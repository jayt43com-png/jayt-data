import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {neutralCopyFilterGate, normalizeT6Filters, filterActionGate} from '../lib/neutral-copy-filter-gate.mjs';
import {lintSource} from '../scripts/ui-string-lint.mjs';
import {copyGate, lengthGate} from '../lib/copy-gate.mjs';

const observed_at = '2026-11-20T01:00:00Z';
const source = {label: 'fixture', checkedAt: observed_at, goPath: '/go/snapshot-fixture'};
const item = () => ({id: 'fixture-item', title: 'Tai nghe', priceVnd: 60000, source: {...source},
 observed_at, expiresAt: '2026-11-20T02:00:00Z', status: 'AVAILABLE'});
const block = (status = 'ready') => ({id: 'T6', status, reason: 'fixture', filters: {
 districts: [{value: 'hai-chau', label: 'Hải Châu'}], types: [{value: 'cafe', label: 'Quán cà phê'}]
}});
const fixture = () => ({source: 'fixture', observed_at, generatedAt: observed_at,
 shelves: [{id: 'deals', title: 'Món hôm nay', items: [item()]}],
 copy: {leads: {deals: 'Tai nghe giá 60.000đ.'}}, blocks: {T6: block()}});
const audit = mutate => { const snapshot = fixture(); mutate?.(snapshot); return neutralCopyFilterGate(snapshot); };

test('NG-01: tiêu đề trung lập đủ thông tin -> không vi phạm', () => {
 assert.deepEqual(audit().counts, {'NG-01': 0, 'NG-02': 0, 'ND-01': 0, 'ND-03': 0});
 assert.equal(audit().status, 'PASS');
});
test('NG-01: lời hoa hồng trong luồng mua -> chặn đúng mã và đường dẫn', () => {
 const result = audit(s => { s.shelves[0].items[0].title = 'JayT nhận hoa hồng'; });
 assert.equal(result.counts['NG-01'], 1);
 assert.deepEqual(result.violations.find(v => v.rule_id === 'NG-01'),
  {rule_id: 'NG-01', path: '$.shelves[0].items[0].title', reason: 'FORBIDDEN_COPY'});
});
test('NG-01: dấu ghép, chữ hoa, từ liền và nơi công khai tối thiểu -> phân biệt đúng', () => {
 for (const title of ['HOA HỒNG', 'hoa   hong', 'affiliate', 'hoa hồng'.normalize('NFD')])
  assert.equal(audit(s => { s.shelves[0].items[0].title = title; }).counts['NG-01'], 1, title);
 assert.equal(audit(s => { s.shelves[0].title = 'commissioned'; s.footer = {text: 'JayT nhận hoa hồng'}; }).counts['NG-01'], 0);
 assert.equal(audit(s => { s.shelves[0].items[0].footer = {text: 'hoa hồng'}; }).counts['NG-01'], 1);
});
test('NG-01: 1000 tiêu đề lỗi -> báo đủ, không dừng ở lỗi đầu', () => {
 const result = audit(s => { s.shelves[0].items = Array.from({length: 1000}, (_, id) => ({...item(), id: String(id), title: 'affiliate'})); });
 assert.equal(result.counts['NG-01'], result.snapshot.shelves[0].items.length);
});

test('NG-02: mô tả trung lập và số tiền -> không chặn', () => {
 assert.equal(audit(s => { s.shelves[0].items[0].description = 'Tai nghe giá 60.000đ.'; }).counts['NG-02'], 0);
});
test('NG-02: từ giật tít và lời phòng thủ -> chặn', () => {
 for (const title of ['Giá sốc', 'SIÊU rẻ', 'Hot hôm nay', 'Đảm bảo', 'Cơ hội cuối', '100%', 'Xin lỗi bạn', 'Thiếu dữ liệu', 'Chưa tra được giá'])
  assert.equal(audit(s => { s.shelves[0].items[0].title = title; }).counts['NG-02'], 1, title);
});
test('NG-02: ranh giới từ, tiêu đề thiếu, dấu chấm than -> đúng kết quả', () => {
 assert.equal(audit(s => { s.shelves[0].items[0].title = 'Hotline quán'; }).counts['NG-02'], 0);
 for (const title of ['', null, 0, 'Tai nghe!'])
  assert.equal(audit(s => { s.shelves[0].items[0].title = title; }).counts['NG-02'], 1);
});
test('NG-02: tất cả 1000 tiêu đề thổi phồng -> đếm mỗi trường một lần', () => {
 const result = audit(s => { s.shelves[0].items = Array.from({length: 1000}, (_, id) => ({...item(), id: String(id), title: 'Siêu sốc khủng'})); });
 assert.equal(result.counts['NG-02'], result.snapshot.shelves[0].items.length);
});

test('ND-01: câu mở đầu nêu giá hoặc số món có nguồn -> đạt', () => {
 for (const lead of ['Giá 60.000đ cho bạn.', 'Giá 60000đ cho bạn.', '1 món hôm nay.'])
  assert.equal(audit(s => { s.copy.leads.deals = lead; }).counts['ND-01'], 0, lead);
});
test('ND-01: lời dẫn rỗng, chung chung, sai giá hoặc thông tin ở câu sau -> báo lỗi', () => {
 for (const lead of ['', null, 'Mỗi ngày chọn đáng tiền.', 'Giá 70.000đ.', 'Tai nghe giá 70.000đ.', '2 món tai nghe.', 'Bạn có biết tai nghe hôm nay.', 'Mời bạn chọn. Giá 60.000đ.'])
  assert.equal(audit(s => { s.copy.leads.deals = lead; }).counts['ND-01'], 1, String(lead));
});
test('ND-01: thiếu nguồn hoặc giờ quan sát -> không công nhận thông tin thật', () => {
 for (const mutate of [s => { delete s.shelves[0].items[0].source; }, s => { delete s.shelves[0].items[0].source.checkedAt; },
  s => { s.shelves[0].items[0].source.label = ''; }, s => { s.shelves[0].items[0].source.checkedAt = 'bad'; }])
  assert.equal(audit(mutate).counts['ND-01'], 1);
});
test('ND-01: hết hạn đúng ranh giới, thời gian tương lai và giá 0 -> báo lỗi', () => {
 for (const mutate of [s => { s.shelves[0].items[0].expiresAt = observed_at; },
  s => { s.shelves[0].items[0].source.checkedAt = '2026-11-20T01:00:00.001Z'; },
  s => { s.shelves[0].items[0].priceVnd = 0; s.copy.leads.deals = 'Giá 0đ.'; }])
  assert.equal(audit(mutate).counts['ND-01'], 1);
 assert.equal(audit(s => { s.shelves[0].items[0].expiresAt = '2026-11-20T01:00:00.001Z'; }).counts['ND-01'], 0);
});
test('ND-01: 14 từ đạt, 15 từ vượt giới hạn -> báo lỗi', () => {
 for (const [count, expected] of [[14, 0], [15, 1]])
  assert.equal(audit(s => { s.copy.leads.deals = 'Giá 60.000đ ' + Array(count - 2).fill('bạn').join(' '); }).counts['ND-01'], expected);
});
test('ND-01: nguồn liên kết của blockLeads phải khớp đúng món -> kiểm được tham chiếu', () => {
 const snapshot = fixture();
 snapshot.copy = {blockLeads: {deals: {text: 'Giá 60.000đ.', sources: [{shelfId: 'deals', itemId: 'fixture-item', ...source}]}}};
 assert.equal(neutralCopyFilterGate(snapshot).counts['ND-01'], 0);
 snapshot.copy.blockLeads.deals.sources[0].itemId = 'other';
 assert.equal(neutralCopyFilterGate(snapshot).counts['ND-01'], 1);
});
test('ND-01: mô tả món không mượn giá của món khác -> báo lỗi', () => {
 const result = audit(s => { s.shelves[0].items.push({...item(), id: 'other', priceVnd: 70000});
  s.shelves[0].items[0].description = 'Giá 70.000đ.'; });
 assert.equal(result.counts['ND-01'], 1);
});
test('ND-01: bản ghi trùng, mảng rỗng, 1000 câu lỗi -> số món không bị thổi phồng', () => {
 assert.equal(audit(s => { s.shelves[0].items.push(item()); s.copy.leads.deals = '2 món hôm nay.'; }).counts['ND-01'], 1);
 assert.equal(audit(s => { s.shelves[0].items = []; }).counts['ND-01'], 1);
 const result = audit(s => { s.copy.leads = Object.fromEntries(Array.from({length: 1000}, (_, i) => [i, 'Món đáng chọn.'])); });
 assert.equal(result.counts['ND-01'], Object.keys(result.snapshot.copy.leads).length);
});

for (const status of ['ready', 'stale']) test(`ND-03: T6 ${status} nhãn địa danh và hành động tách riêng -> không vi phạm cổng nút`, () => {
 const snapshot = fixture(); snapshot.blocks.T6 = block(status);
 const before = structuredClone(snapshot), result = neutralCopyFilterGate(snapshot);
 assert.equal(result.counts['ND-03'], 0);
 assert.deepEqual(snapshot, before);
 assert.equal(result.snapshot.blocks.T6.status, status);
 assert.equal(result.snapshot.blocks.T6.reason, 'fixture');
 for (const [kind, field, label, action] of [['districts', 'district_label', 'Hải Châu', 'Lọc quận'], ['types', 'type_label', 'Quán cà phê', 'Lọc loại']]) {
  const row = result.snapshot.blocks.T6.filters[kind][0];
  assert.equal(row[field], label); assert.equal(row.action_label, action);
  assert.equal(Object.hasOwn(row, 'label'), false);
  assert.equal(filterActionGate(row.action_label), true);
  assert.equal(copyGate(row.action_label) && lengthGate(row.action_label, 'button'), true);
  assert.deepEqual(lintSource(JSON.stringify(row.action_label), 'd4-app.js'), []);
 }
});
test('ND-03: nhãn thiếu, quận lạ, cấu trúc sai -> báo lỗi không tạo địa danh', () => {
 for (const row of [{}, null, 'Hải Châu', {value: 'other', label: 'Quận khác'}, {value: 'hai-chau', district_label: ''}])
  assert.equal(audit(s => { s.blocks.T6.filters.districts = [row]; }).counts['ND-03'], 1);
 for (const mutate of [s => { delete s.blocks.T6.filters; }, s => { s.blocks.T6 = null; }, s => { s.blocks.T6.filters.districts = {}; },
  s => { s.blocks.T6.status = 'unknown'; }]) assert.equal(audit(mutate).counts['ND-03'], 1);
});
test('ND-03: dấu ghép và khóa quận -> chuẩn hóa nhãn, giữ hành động hợp lệ', () => {
 const result = audit(s => { s.blocks.T6.filters.districts = [{value: 'ngu-hanh-son', label: 'Ngu Hanh Son', action_label: 'Xem quán', selected: true}]; });
 assert.equal(result.counts['ND-03'], 0);
 assert.deepEqual(result.snapshot.blocks.T6.filters.districts[0],
  {value: 'ngu-hanh-son', district_label: 'Ngũ Hành Sơn', action_label: 'Xem quán', selected: true});
 assert.equal(normalizeT6Filters(block()).filters.districts[0].action_label, 'Lọc quận');
 assert.equal(audit(s => { s.blocks.T6.filters.districts[0] = {value: 'hai-chau', district_label: 'Hải Châu', label: 0}; }).counts['ND-03'], 1);
});
test('ND-03: động từ thiếu đối tượng, nhãn quận làm nút và quá 3 từ -> chặn', () => {
 for (const action_label of ['Xem', 'Hải Châu', 'Xem quán ở đây', 'Xem 0', 'Lọc!', '', null]) {
  assert.equal(filterActionGate(action_label), false);
  assert.equal(audit(s => { s.blocks.T6.filters.districts[0].action_label = action_label; }).counts['ND-03'], 1);
 }
 assert.equal(filterActionGate('Xem địa điểm'), true);
});
test('ND-03: trùng khóa, nhãn gộp dấu phẩy và mảng rỗng stale -> kiểm đúng', () => {
 assert.equal(audit(s => { s.blocks.T6.filters.districts.push({...s.blocks.T6.filters.districts[0]}); }).counts['ND-03'], 1);
 assert.equal(audit(s => { s.blocks.T6.filters.districts[0].label = 'Hải Châu, Sơn Trà'; }).counts['ND-03'], 1);
 assert.equal(audit(s => { s.blocks.T6.status = 'stale'; s.blocks.T6.filters = {districts: [], types: []}; }).counts['ND-03'], 0);
});
test('ND-03: 1000 bộ lọc sai -> báo tất cả và không đổi khối khác', () => {
 const result = audit(s => { s.blocks.T6.filters.types = Array.from({length: 1000}, (_, i) => ({value: `bad-${i}`, label: 'Khác'}));
  s.blocks.other = {status: 'ready', filters: {label: 'Món hôm nay'}}; });
 assert.equal(result.counts['ND-03'], result.snapshot.blocks.T6.filters.types.length);
 assert.deepEqual(result.snapshot.blocks.other, {status: 'ready', filters: {label: 'Món hôm nay'}});
});
test('hợp đồng: sửa một điều kiện sạch -> cổng bắt được lỗi từng mã', () => {
 const mutations = {
  'NG-01': s => { s.shelves[0].title = 'affiliate'; },
  'NG-02': s => { s.shelves[0].title = 'Giá sốc'; },
  'ND-01': s => { s.copy.leads.deals = 'Mời bạn xem.'; },
  'ND-03': s => { s.blocks.T6.filters.districts[0].action_label = 'Hải Châu'; }
 };
 assert.equal(audit().passed, true);
 for (const [id, mutate] of Object.entries(mutations)) {
  const result = audit(mutate);
  assert.equal(result.status, 'FAIL'); assert.equal(result.counts[id], 1);
 }
});
test('CLI độc lập: stdin sạch/lỗi -> mã thoát và số đếm theo 4 quy tắc', () => {
 for (const bad of [false, true]) {
  const snapshot = fixture();
  if (bad) {
   snapshot.shelves[0].title = 'affiliate sốc';
   snapshot.copy.leads.deals = 'Mời bạn xem.';
   snapshot.blocks.T6.filters.districts[0].action_label = 'Hải Châu';
  }
  const run = spawnSync(process.execPath, ['lib/neutral-copy-filter-gate.mjs', '-'], {input: JSON.stringify(snapshot), encoding: 'utf8'});
  assert.equal(run.status, bad ? 1 : 0, run.stderr);
  const result = JSON.parse(run.stdout);
  assert.deepEqual(result.counts, {'NG-01': bad ? 1 : 0, 'NG-02': bad ? 1 : 0, 'ND-01': bad ? 1 : 0, 'ND-03': bad ? 1 : 0});
  assert.equal(result.status, bad ? 'FAIL' : 'PASS');
  assert.deepEqual(result.snapshot.blocks.T6.filters.districts[0],
   {value: 'hai-chau', district_label: 'Hải Châu', action_label: bad ? 'Hải Châu' : 'Lọc quận'});
  assert.deepEqual(result.snapshot.shelves[0].items[0].source, snapshot.shelves[0].items[0].source);
  assert.equal(snapshot.blocks.T6.filters.districts[0].label, 'Hải Châu');
 }
});
test('đầu vào: JSON sai, thiếu đối số hoặc giờ kiểm không hợp lệ -> không PASS rỗng', () => {
 for (const snapshot of [null, [], {}, {generatedAt: 'bad'}]) assert.throws(() => neutralCopyFilterGate(snapshot), /SNAPSHOT_INVALID/);
 assert.equal(spawnSync(process.execPath, ['lib/neutral-copy-filter-gate.mjs', '-'], {input: '{', encoding: 'utf8'}).status, 2);
 assert.equal(spawnSync(process.execPath, ['lib/neutral-copy-filter-gate.mjs'], {encoding: 'utf8'}).status, 2);
});
