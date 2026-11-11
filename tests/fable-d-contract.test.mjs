import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import {visitor48h} from '../lib/visitor48h.mjs';

const root = new URL('../fixtures/fable-d/', import.meta.url);
const load = async name => JSON.parse(await readFile(new URL(name, root), 'utf8'));
const now = Date.parse('2026-11-10T03:00:00Z');
const DAY = 86400000;
const iso = time => new Date(time).toISOString();
const manifest = await load('contracts-manifest.json');
const timelineFixture = await load('v2-325-week-timeline.json');
const visitorFixture = await load('v2-329-visitor-48h.json');
const clone = value => structuredClone(value);
const snapshot = input => buildSnapshot(input, {now, allowFixtures: true});
const timeline = rows => snapshot({...clone(timelineFixture.snapshot_input), week_timeline: rows}).week_timeline;
const milestone = timelineFixture.snapshot_input.week_timeline[0];
const itinerary = input => visitor48h(visitorFixture.day_start, input);
const slots = result => result.days.flatMap(day => day.slots);
const items = result => slots(result).flatMap(slot => slot.items);

// No replacement implementation: active assertions exercise the production build/select functions.
test('fixture: đủ cờ và nguồn cho số -> mọi mẫu cách ly với số thật', async () => {
 const files = (await readdir(root)).filter(name => name.endsWith('.json'));
 assert.ok(files.length > 0);
 function sourced(value, path) {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) return value.forEach((row, i) => sourced(row, `${path}[${i}]`));
  if (Object.values(value).some(child => typeof child === 'number')) {
   assert.equal(value.source, 'fixture', path);
   assert.ok(Number.isFinite(Date.parse(value.observed_at)), path);
  }
  for (const [key, child] of Object.entries(value)) sourced(child, `${path}.${key}`);
 }
 for (const name of files) {
  const data = await load(name);
  assert.equal(data.fixtureOnly, true, name);
  sourced(data, name);
  assert.throws(() => buildSnapshot(data, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/, name);
 }
});

test('fixture: có đủ cặp đủ/thiếu của từng việc -> trường thiếu không được điền mặc định', async () => {
 assert.deepEqual(manifest.contracts.map(c => c.taskId), Array.from({length:9}, (_, i) => `V2-${321+i}`));
 for (const contract of manifest.contracts) {
  const data = await load(contract.fixtureFile);
  assert.equal(data.full_data.fixtureOnly, true);
  assert.equal(data.missing_data.fixtureOnly, true);
  for (const field of contract.fields) {
   assert.equal(Object.hasOwn(data.full_data, field), true, `${contract.taskId}.${field}`);
   assert.equal(Object.hasOwn(data.missing_data, field), false, `${contract.taskId}.${field}`);
  }
 }
});

test('fixture: buildSnapshot cho phép ngoại tuyến -> snapshot vẫn mang fixtureOnly', () => {
 const built = snapshot(timelineFixture.snapshot_input);
 assert.equal(built.fixtureOnly, true);
 assert.deepEqual(built.week_timeline, [{at:iso(Date.parse(milestone.at)),kind:'sale',label:milestone.label,source_ref:'fixture'}]);
});

test('fixture: currentSnapshot đọc snapshot dựng từ mẫu -> không còn mốc hoặc món mẫu', () => {
 const built = snapshot(timelineFixture.snapshot_input);
 const current = currentSnapshot(built, {now});
 assert.deepEqual(current.week_timeline, []);
 assert.ok(current.shelves.every(shelf => shelf.items.length === 0));
});

test('fixture: cờ lồng bên trong và allowFixtures false -> từ chối bản thật', () => {
 const nested = {week_timeline:[{...milestone,fixtureOnly:true}]};
 assert.throws(() => buildSnapshot(nested, {now,allowFixtures:false}), /SNAPSHOT_FIXTURE_FORBIDDEN/);
 assert.equal(snapshot(nested).fixtureOnly, true);
});

test('fixture: mảng rỗng không chứa mẫu -> dựng bản thật không tự sinh mốc', () => {
 const built = buildSnapshot({week_timeline:[]}, {now});
 assert.equal(built.fixtureOnly, false);
 assert.deepEqual(built.week_timeline, []);
});

test('fixture: từng cặp đủ/thiếu và đầu vào snapshot -> đều bị chặn khỏi bản thật', async () => {
 for (const contract of manifest.contracts) {
  const data = await load(contract.fixtureFile);
  for (const key of ['full_data','missing_data','snapshot_input']) {
   if (!Object.hasOwn(data, key)) continue;
   assert.equal(data[key].fixtureOnly, true, `${contract.taskId}.${key}`);
   assert.throws(() => buildSnapshot(data[key], {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/, `${contract.taskId}.${key}`);
  }
 }
});

test('fixture: snapshot mẫu qua schema offline -> cổng thật vẫn từ chối', async () => {
 const schema = JSON.parse(await readFile(new URL('../config/site-snapshot-v1.schema.json', import.meta.url), 'utf8'));
 const built = snapshot(timelineFixture.snapshot_input);
 assert.equal(validateSnapshot(built, schema, {now,allowFixtures:true}).status, 'PASS');
 const rejected = validateSnapshot(built, schema, {now});
 assert.equal(rejected.status, 'FAIL');
 assert.ok(rejected.errors.includes('SNAPSHOT_CLOCK_OR_FIXTURE'));
});

test('fixture: bỏ cờ ngoài nhưng giữ cờ trong mảng -> vẫn chặn xuất bản', async () => {
 for (const contract of manifest.contracts) {
  const data = await load(contract.fixtureFile);
  const wrapped = {records:[data.full_data,data.missing_data]};
  assert.throws(() => buildSnapshot(wrapped, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/, contract.taskId);
  assert.equal(snapshot(wrapped).fixtureOnly, true);
 }
});

test('fixture: 200 bản ghi mẫu lồng sâu -> không lọt snapshot thật', () => {
 const input = {feeds:{records:Array.from({length:200}, () => clone(timelineFixture.snapshot_input))}};
 assert.throws(() => buildSnapshot(input, {now}), /SNAPSHOT_FIXTURE_FORBIDDEN/);
 assert.equal(snapshot(input).fixtureOnly, true);
});

test('tự động: lịch sáu giờ gọi runner quét tests -> có bộ hợp đồng FABLE_D', async () => {
 const workflow = await readFile(new URL('../.github/workflows/purchase-latency.yml', import.meta.url), 'utf8');
 const runner = await readFile(new URL('../scripts/test-offline.mjs', import.meta.url), 'utf8');
 assert.match(workflow, /cron: '17 \*\/6 \* \* \*'/);
 assert.match(workflow, /import \{testOffline\} from '\.\/scripts\/test-offline\.mjs'; process\.exitCode = await testOffline\(\);/);
 assert.match(runner, /pattern = 'tests\/\*\*\/\*\.test\.\*'/);
 // The runner now expands the glob and sends each isolated worker its files.
 assert.match(runner, /glob\(pattern, \{cwd: root\}\)/);
 assert.match(runner, /groups\[.*\]\.push\(file\)/);
 assert.match(runner, /spawn\(process\.execPath, \['--test', '--test-concurrency=1', '--test-reporter=tap', \.\.\.files\]/);
 assert.ok((await readdir(new URL('.', import.meta.url))).includes('fable-d-contract.test.mjs'));
});

test('week_timeline: đủ nguồn và tương lai -> đúng giá trị trong snapshot', () => {
 assert.deepEqual(timeline([milestone]), [{at:iso(Date.parse(milestone.at)),kind:milestone.kind,label:milestone.label,source_ref:'fixture'}]);
});

test('week_timeline: thiếu nguồn -> mốc vắng mặt trên đầu ra', () => {
 for (const source_ref of [undefined, null, '', '   ']) {
  assert.deepEqual(timeline([{...milestone,source_ref}]), []);
 }
});

test('week_timeline: đúng giờ và quá giờ -> rơi; đúng bảy ngày -> giữ', () => {
 const rows = [-1,0,1,7*DAY,7*DAY+1].map(offset => ({...milestone,at:iso(now+offset)}));
 assert.deepEqual(timeline(rows).map(row => row.at), [iso(now+1),iso(now+7*DAY)]);
});

test('week_timeline: nhiều mốc trùng, đảo thứ tự và mốc lỗi -> giữ thứ tự, loại trùng', () => {
 const next = {...milestone,at:iso(now+1)};
 const invalid = Array.from({length:200}, () => ({...milestone,source_ref:''}));
 assert.deepEqual(timeline([...invalid,milestone,next,milestone]).map(row => row.at), [next.at,iso(Date.parse(milestone.at))]);
 assert.deepEqual(timeline(invalid), []);
});

test('visitor48h: đủ giờ mở và giá -> chọn đúng món và chi phí từ snapshot mẫu', () => {
 const result = itinerary(clone(visitorFixture.snapshot_input));
 assert.deepEqual(items(result).map(row => [row.id,row.priceVnd,row.source_ref]), [['TESTONLY-visitor',35000,'fixture']]);
 assert.equal(result.estimatedCostVnd,35000);
 assert.equal(slots(result)[0].slot,'sang');
});

test('visitor48h: thiếu giá hoặc nguồn -> khung giờ vắng mặt', () => {
 for (const field of ['priceVnd','source_ref']) {
  const input = clone(visitorFixture.snapshot_input);
  const row = input.shelves[0].items[0];
  delete row[field];
  if (field === 'source_ref') {
   delete row.source;
   delete row.goPath;
  }
  assert.deepEqual(slots(itinerary(input)), []);
 }
});

test('visitor48h: mở đúng 08:00 -> giữ; đóng đúng 08:00 -> không chọn', () => {
 for (const [open,close,expected] of [['08:00','10:00',1],['06:00','08:00',0],['09:00','10:00',0]]) {
  const input = clone(visitorFixture.snapshot_input);
  Object.assign(input.shelves[0].items[0].openingHours.schedule.intervals[0], {open,close});
  assert.equal(items(itinerary(input)).length,expected);
 }
});

test('visitor48h: nhiều mục đóng cửa và mảng rỗng -> không tạo ô trống giả', () => {
 const input = clone(visitorFixture.snapshot_input);
 const row = input.shelves[0].items[0];
 row.openingHours.schedule.intervals[0].open = '23:00';
 row.openingHours.schedule.intervals[0].close = '23:30';
 input.shelves[0].items = Array.from({length:200}, (_, i) => ({...row,id:`TESTONLY-closed-${i}`}));
 assert.deepEqual(slots(itinerary(input)), []);
 input.shelves[0].items = [];
 assert.deepEqual(slots(itinerary(input)), []);
});

// These jobs have no production entry point in this checkout. Do not assert canned output
// or implement their algorithms inside this test. Each skipped case describes the future assertion.
const pending = [
 ['V2-321','category_price_band', ['8 món có nguồn -> dải đúng','7 món -> vắng mặt','min bằng max -> vắng mặt','toàn bộ món lỗi -> vắng mặt']],
 ['V2-322','platform_lead_by_category', ['5 cặp có nguồn -> sàn dẫn đúng','4 cặp -> vắng mặt','cặp quá 72 giờ -> vắng mặt','cặp trùng không tăng ngưỡng -> vắng mặt']],
 ['V2-323','geo-index', ['tọa độ có nguồn -> đúng tọa độ','thiếu nguồn tọa độ -> vắng mặt','tọa độ 0 hoặc null -> vắng mặt','tất cả địa điểm thiếu nguồn -> rỗng']],
 ['V2-324','push gating', ['chưa gửi và dưới 3 tin -> cho gửi','thiếu kênh -> không gửi','đã 1 tin mỗi món hoặc 3 tin mỗi người -> chặn','hàng đợi vượt trần -> không gửi quá giới hạn']],
 ['V2-326','best_hours', ['20 quan sát và 5 phần trăm -> đúng giờ','19 quan sát -> vắng mặt','chênh dưới 5 phần trăm -> vắng mặt','toàn bộ quan sát lỗi -> vắng mặt']],
 ['V2-327','/tu', ['id trong snapshot -> đúng món','id lạ -> bị bỏ','đúng 12 và quá 12 id -> tối đa 12','id trùng và chuỗi dấu phẩy -> không nhân đôi']],
 ['V2-328','ships_free_to_danang', ['nguồn nêu Đà Nẵng -> true','không nêu phạm vi -> vắng mặt','false hoặc null -> vắng mặt','tất cả nguồn lỗi -> không sinh huy hiệu']]
];
for (const [task,field,cases] of pending) {
 for (const scenario of cases) {
  test(`${field}: ${scenario}`, {skip:`${task}: chưa có hàm build/select/gate sản phẩm cho ${field}; không dùng giá trị JSON mẫu để báo đạt.`}, () => {});
 }
}
