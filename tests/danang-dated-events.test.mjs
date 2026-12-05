import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {collectDanangCards, recoverDanangCards} from '../lib/danang-card-inventory.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const {events, ...common} = JSON.parse(await readFile(new URL('./fixtures/V2-11715/events.json', import.meta.url), 'utf8'));
const now = Date.parse(common.observed_at), DAY = 86400000;
const options = {kind: 'event', now, fixtureOnly: true};
const rows = () => events.map(row => ({...common, ...row}));
const collect = input => collectDanangCards(input, options);
const row = patch => ({...rows()[0], ...patch});

test('sự kiện có ngày: đủ fixture bốn loại nguồn, trước ít nhất 7 ngày -> giữ đủ trong 14 ngày', () => {
 const input = rows(), out = collect(input);
 assert.ok(input.length >= 8);
 assert.equal(out.records.length, input.length);
 assert.deepEqual(out.held, []);
 for (const event of out.records) {
  assert.ok(Date.parse(event.starts_at) >= now + 7 * DAY);
  assert.ok(Date.parse(event.starts_at) < now + 14 * DAY);
  assert.ok(Date.parse(event.ends_at) > Date.parse(event.starts_at));
  assert.equal(event.source, 'fixture');
  assert.equal(event.observed_at, common.observed_at);
  assert.equal(event.source_url, input.find(item => item.id === event.id).source_url);
  assert.equal(event.location, common.location);
 }
});

for (const field of ['starts_at', 'ends_at', 'location', 'district', 'schedule_info', 'verified_price_vnd',
 'source_url', 'observed_at', 'verified_at', 'expires_at', 'verified_by', 'source_type']) {
 test(`sự kiện có ngày: thiếu ${field} -> loại, không dùng lịch định kỳ thay thế`, () => {
  const item = row({schedule_info: '19:00 - 21:00 hàng ngày'});
  delete item[field];
  const out = collect([item]);
  assert.deepEqual(out.records, []);
  assert.equal(out.held.length, 1);
 });
}

test('ngày giờ: ranh giới hiện tại và ngày thứ 14 -> nhận đầu, loại cuối', () => {
 for (const [offset, kept] of [[-1, false], [0, true], [14 * DAY - 1, true], [14 * DAY, false]]) {
  const item = row({starts_at: new Date(now + offset).toISOString(), ends_at: new Date(now + offset + 3600000).toISOString()});
  item.schedule_info = `${new Date(now + offset + 7 * 3600000).toISOString().slice(11, 16)} - ${new Date(now + offset + 8 * 3600000).toISOString().slice(11, 16)}`;
  assert.equal(collect([item]).records.length, Number(kept), String(offset));
 }
});

test('giờ hiển thị: lệch giờ bắt đầu hoặc kết thúc -> giữ lại kiểm; khớp giờ Việt Nam -> nhận', () => {
 for (const schedule_info of ['10:00 - 12:00', '18:00 - 21:00', '19:00 - 22:00', 'Không rõ giờ']) {
  const item = row({schedule_info}), out = collect([item]);
  assert.deepEqual(out.records, []);
  assert.deepEqual(out.held, [{id: item.id, status: 'CHUA_XAC_MINH'}]);
 }
 for (const patch of [
  {},
  {starts_at: '2026-12-12T12:00:00Z', ends_at: '2026-12-12T14:00:00Z'},
  {starts_at: '2026-12-12T20:00:00+08:00', ends_at: '2026-12-12T22:00:00+08:00'},
  {starts_at: '2026-12-12T23:00:00+07:00', ends_at: '2026-12-13T01:00:00+07:00', schedule_info: '23:00 - 01:00'}
 ]) {
  const item = row(patch), out = collect([item]);
  assert.deepEqual(out.held, []);
  assert.equal(out.records[0].selection_reason, `${item.district} · ${item.schedule_info}`);
 }
});

test('ngày giờ: đã qua, giờ không rõ, ngày không tồn tại và kết thúc sai -> loại', () => {
 const changes = [
  {starts_at: new Date(now - DAY).toISOString(), ends_at: new Date(now - 1).toISOString()},
  {starts_at: '2026-12-12'}, {starts_at: '2026/12/12'}, {starts_at: '2026-12-12T19:00:00'},
  {starts_at: '2026-02-30T19:00:00+07:00'}, {starts_at: null}, {ends_at: null},
  {ends_at: events[0].starts_at}, {ends_at: '2026-12-12T18:00:00+07:00'}
 ];
 for (const patch of changes) assert.deepEqual(collect([row(patch)]).records, [], JSON.stringify(patch));
});

test('giá vé: miễn phí, giá rẻ, cùng giá -> xếp theo tiền rồi ngày, giữ ưu đãi và địa điểm', () => {
 const input = rows(), out = collect(input).records;
 assert.equal(out[0].price_vnd, 0);
 assert.equal(out[1].price_vnd, 0);
 assert.ok(out[0].starts_at < out[1].starts_at);
 assert.equal(out[2].price_vnd, 20000);
 assert.equal(out[2].terms, `${common.location} · Vé sinh viên 20.000đ (fixture)`);
 assert.deepEqual(out.map(item => item.price_vnd), input.map(item => item.verified_price_vnd).sort((a, b) => a - b));
});

test('giá vé: thiếu, âm, chuỗi, số lẻ và vô hạn -> loại, không suy miễn phí', () => {
 for (const value of [undefined, null, -1, '0', '50000', 1.5, Infinity])
  assert.deepEqual(collect([row({verified_price_vnd: value})]).records, []);
 assert.equal(collect([row({verified_price_vnd: Number.MAX_SAFE_INTEGER})]).records[0].price_vnd, Number.MAX_SAFE_INTEGER);
});

test('nguồn và hạn kiểm: thiếu hoặc giả nguồn, tương lai, đúng hạn 72 giờ -> loại', () => {
 for (const patch of [
  {source_url: 'http://ticketbox.vn/event'}, {source_url: 'https://user@ticketbox.vn/event'},
  {verification_status: 'CHUA_XAC_MINH'}, {can_xac_minh: true},
  {observed_at: new Date(now + 1).toISOString()}, {expires_at: new Date(now).toISOString()},
  {observed_at: new Date(now - 72 * 3600000).toISOString()}, {terms: '<b>Miễn phí</b>'}
 ]) assert.deepEqual(collect([row(patch)]).records, [], JSON.stringify(patch));
 assert.equal(collect([row({observed_at: new Date(now - 72 * 3600000 + 1).toISOString()})]).records.length, 1);
 assert.deepEqual(collectDanangCards(rows(), {...options, fixtureOnly: false}).records, []);
});

test('danh tính: trùng id hoặc cùng tên nơi giờ khác nguồn -> không nhân sự kiện; buổi khác -> giữ', () => {
 const first = row(), duplicate = row({id: 'copy', title: first.title.toLocaleUpperCase('vi'), source_url: 'https://www.facebook.com/events/copy'});
 const next = row({id: 'next', starts_at: '2026-12-13T19:00:00+07:00', ends_at: '2026-12-13T21:00:00+07:00'});
 const out = collect([first, first, duplicate, next]);
 assert.deepEqual(out.records.map(item => item.id), [first.id, next.id]);
 assert.equal(out.held.length, 2);
});

test('lô lớn: rỗng, tất cả lỗi và 200 lỗi trước bản hợp lệ -> xử lý hết, không sửa đầu vào', () => {
 assert.deepEqual(collect([]), {records: [], held: []});
 const bad = Array.from({length: 200}, (_, i) => row({id: `bad-${i}`, title: i, source_url: null}));
 assert.deepEqual(collect(bad).records, []);
 const input = [...bad, ...rows()], original = structuredClone(input), out = collect(input);
 assert.equal(out.held.length, bad.length);
 assert.equal(out.records.length, input.length - bad.length);
 assert.deepEqual(input, original);
});

test('ảnh: sự kiện có ngày thiếu ảnh -> giữ chữ; ảnh sai -> loại; ảnh hợp lệ -> giữ', () => {
 assert.equal(collect([row()]).records.length, 1);
 assert.equal(collect([row({image_url: null})]).records.length, 1);
 assert.deepEqual(collect([row({image_url: 'javascript:alert(1)'})]).records, []);
 assert.equal(collect([row({image_url: 'https://ticketbox.vn/fixture.jpg'})]).records.length, 1);
});

test('cầu chì: tụt quá nửa -> giữ bản cũ, đúng nửa -> nhận, hết hạn -> không hồi sinh', () => {
 const previous = rows();
 assert.deepEqual(recoverDanangCards(previous.slice(0, 3), previous, options), previous);
 const half = previous.slice(0, previous.length / 2);
 assert.deepEqual(recoverDanangCards(half, previous, options), half);
 const retained = recoverDanangCards([], previous, options);
 assert.deepEqual(collectDanangCards(retained, {...options, now: now + 72 * 3600000}).records, []);
});

test('nối snapshot: ứng viên có ngày -> kệ có ngày, giá trả tiền, nguồn; thiếu affiliate -> không lộ link thô', () => {
 const input = {fixtureOnly: true, danangEventCandidates: rows()};
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const items = snapshot.shelves.find(shelf => shelf.id === 'danang-events').items;
 assert.equal(items.length, input.danangEventCandidates.length);
 for (const item of items) {
  const original = input.danangEventCandidates.find(row => item.id.endsWith(':' + row.id));
  assert.equal(item.start_date, original.starts_at.slice(0, 10));
  assert.equal(item.end_date, original.ends_at.slice(0, 10));
  assert.equal(item.source.checkedAt, original.observed_at);
  assert.equal(item.priceVnd, original.verified_price_vnd || null);
  assert.equal(item.goPath, null);
  assert.equal(item.source.goPath, null);
  assert.equal(item.status, 'NEEDS_AFFILIATE');
 }
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.throws(() => buildSnapshot(input, {now}), /FIXTURE_FORBIDDEN/);
});

test('miễn phí thiếu terms: giữ giá 0 ở collector và thông tin miễn phí tới snapshot', () => {
 const free = rows().find(item => item.verified_price_vnd === 0 && item.terms == null);
 for (const item of [free, {...free, terms: null}]) {
  const [record] = collect([item]).records;
  assert.equal(record.price_vnd, 0);
  assert.equal(record.terms, `${item.location} · Miễn phí`);
  const snapshot = buildSnapshot({fixtureOnly: true, danangEventCandidates: [item]}, {now, allowFixtures: true});
  const [visible] = snapshot.shelves.find(shelf => shelf.id === 'danang-events').items;
  assert.equal(visible.terms, record.terms);
  assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 }
 assert.equal(collect([row()]).records[0].terms, common.location);
});

test('nối tự động: collector được cloud và build gọi -> lịch hai giờ và đầu vào snapshot hiện hữu', async () => {
 const [cloud, build, workflow] = await Promise.all([
  readFile('scripts/cloud-feed-jobs.mjs', 'utf8'), readFile('scripts/build-snapshot.mjs', 'utf8'),
  readFile('.github/workflows/feed-jobs.yml', 'utf8')
 ]);
 assert.match(cloud, /recoverDanangCards\(base\[key\]/);
 assert.match(build, /collectDanangCards\(input\[key\]/);
 assert.match(build, /danangEventCandidates: 'docs-argon\/danang_su_kien_tuan.json'/);
 assert.ok(workflow.includes("cron: '0 */2 * * *'"));
 assert.match(workflow, /node scripts\/cloud-feed-jobs.mjs --live/);
});
