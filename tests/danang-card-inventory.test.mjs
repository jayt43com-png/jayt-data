import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {collectDanangCards, recoverDanangCards} from '../lib/danang-card-inventory.mjs';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {validateSnapshot, SNAPSHOT_MIN_REMAINING_MS} from '../lib/site-snapshot.mjs';
import {renderSnapshot} from '../snapshot-render-demo.js';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-308/candidates.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-10T12:00:00+07:00');
const options = {kind: 'cafe', now, fixtureOnly: true};
const sample = () => structuredClone(fixture);
const cards = (input, clock = now) => buildSnapshot(input, {now: clock, allowFixtures: true});
const shelf = (snapshot, id) => snapshot.shelves.find(row => row.id === id);

test('snapshot: đủ bằng chứng -> ít nhất 8 cà phê và 6 sự kiện, đúng giá và nguồn', () => {
 const result = cards(sample());
 for (const [key, id, minimum] of [['danangCoffeeCandidates', 'danang-coffee', 8], ['danangEventCandidates', 'danang-events', 6]]) {
  const items = shelf(result, id).items;
  assert.ok(items.length >= minimum);
  assert.equal(items.length, fixture[key].length);
  items.forEach((item, index) => {
   assert.equal(item.priceVnd, key === 'danangCoffeeCandidates' ? fixture[key][index].verified_price_vnd : null);
   assert.equal(item.source.label, new URL(fixture[key][index].source_url).hostname);
   assert.equal(item.source.checkedAt, new Date(fixture[key][index].verified_at).toISOString());
   // Images reach a card only through a sourced registry entry (jayt-anh); a bare fixture URL never does.
   assert.equal(item.image, null);
   assert.ok(item.reason.includes(fixture[key][index].district));
   assert.ok(item.reason.includes(fixture[key][index].verified_hours ?? fixture[key][index].schedule_info));
   assert.equal(item.goPath, null); // Never invent an affiliate binding for a source URL.
   assert.equal(item.source.goPath, null);
  });
 }
 assert.equal(validateSnapshot(result, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.throws(() => buildSnapshot(sample(), {now}), /FIXTURE_FORBIDDEN/);
});

for (const [key, kind, id] of [['danangCoffeeCandidates', 'cafe', 'danang-coffee'], ['danangEventCandidates', 'event', 'danang-events']]) {
 test(`${kind}: thiếu từng bằng chứng -> chỉ loại mục thiếu, không điền mặc định`, () => {
  const fields = ['source_url', 'observed_at', 'verified_at', 'expires_at', 'verified_by', 'source_type', 'district', 'image_url',
   'verification_status', 'can_xac_minh', ...(kind === 'cafe' ? ['verified_hours', 'verified_price_vnd', 'address_approx'] : ['schedule_info', 'location'])];
  for (const field of fields) {
   const input = sample(); delete input[key][0][field];
   assert.equal(shelf(cards(input), id).items.length, input[key].length - 1, field);
  }
 });
 test(`${kind}: chờ xác minh, giờ sai, tương lai và đúng hạn 72 giờ -> loại`, () => {
  for (const change of [
   {can_xac_minh: true}, {verification_status: 'CHUA_XAC_MINH'}, {source_url: 'http://unsafe.example.com'},
   {verified_at: '2026-11-11T00:00:00+07:00'}, {expires_at: new Date(now).toISOString()},
   {[kind === 'cafe' ? 'verified_hours' : 'schedule_info']: '99:00 - 22:00'},
   {[kind === 'cafe' ? 'verified_hours' : 'schedule_info']: '07:00 - 07:00'}
  ]) {
   const input = sample(); Object.assign(input[key][0], change);
   assert.equal(shelf(cards(input), id).items.length, input[key].length - 1);
  }
  // 07/12 TĐH 0c37f8df: món còn dưới 90 phút là đủ 72 giờ thì không vào snapshot.
  const expiry = Date.parse(fixture[key][0].verified_at) + 72 * 3600000;
  assert.equal(shelf(cards(sample(), expiry - SNAPSHOT_MIN_REMAINING_MS - 1), id).items.length, fixture[key].length);
  assert.equal(shelf(cards(sample(), expiry - SNAPSHOT_MIN_REMAINING_MS), id).items.length, 0);
  assert.equal(shelf(cards(sample(), expiry), id).items.length, 0);
 });
 test(`${kind}: trùng id, tiếng Việt và mảng rỗng -> không nhân thẻ hay mất dấu`, () => {
  const input = sample(); input[key].push(structuredClone(input[key][0]));
  const result = cards(input);
  assert.equal(shelf(result, id).items.length, fixture[key].length);
  assert.ok(shelf(result, id).items[0].reason.includes('Hải Châu'));
  input[key] = [];
  assert.equal(shelf(cards(input), id).items.length, 0);
 });
 test(`${kind}: nhiều mục sai -> vẫn xử lý mục hợp lệ ở cuối`, () => {
  const input = sample(), good = input[key][0];
  input[key] = [...Array.from({length: 200}, (_, i) => ({id: `bad-${i}`})), good];
  assert.equal(shelf(cards(input), id).items.length, 1);
  input[key].pop();
  assert.equal(shelf(cards(input), id).items.length, 0);
 });
}

for (const [key, id] of [['danangCoffeeCandidates', 'danang-coffee'], ['danangEventCandidates', 'danang-events']]) {
 test(`${id}: quan sát trước xác minh -> giữ giờ nguồn và hạn 72 giờ gốc`, () => {
  const input = sample(), row = input[key][0];
  row.observed_at = new Date(now - 48 * 3600000).toISOString();
  const item = shelf(cards(input), id).items[0];
  assert.equal(item.source.checkedAt, row.observed_at);
  assert.equal(item.expiresAt, new Date(Date.parse(row.observed_at) + 72 * 3600000).toISOString());
 });
 test(`${id}: thiếu hoặc sai giờ quan sát -> loại, không lấy giờ xác minh thay thế`, () => {
  for (const observed of [undefined, null, 'không rõ', '2026-11-10T00:00:00', '2026-02-30T00:00:00+07:00',
   new Date(now + 1).toISOString(), new Date(now - 1).toISOString()]) {
   const input = sample(); input[key][0].observed_at = observed;
   assert.equal(shelf(cards(input), id).items.length, input[key].length - 1);
  }
 });
 test(`${id}: đúng ranh 72 giờ quan sát -> loại dù vừa xác minh lại`, () => {
  const input = sample(); input[key][0].observed_at = new Date(now - 72 * 3600000).toISOString();
  assert.equal(shelf(cards(input, now - SNAPSHOT_MIN_REMAINING_MS - 1), id).items.length, input[key].length);
  assert.equal(shelf(cards(input, now - SNAPSHOT_MIN_REMAINING_MS), id).items.length, input[key].length - 1);
  assert.equal(shelf(cards(input), id).items.length, input[key].length - 1);
 });
 test(`${id}: 200 giờ quan sát lỗi -> giữ mục hợp lệ cuối, tất cả lỗi -> rỗng`, () => {
  const input = sample(), good = input[key][0];
  input[key] = [...Array.from({length: 200}, (_, i) => ({...good, id: `stale-${i}`, observed_at: null})), good];
  assert.equal(shelf(cards(input), id).items.length, 1);
  input[key].pop();
  assert.equal(shelf(cards(input), id).items.length, 0);
 });
}

test('giá: số 0, âm, chuỗi và số lẻ -> loại, không dùng giá khoảng ứng viên', () => {
 for (const price of [0, -1, '25000', 1.5]) {
  const input = sample(); input.danangCoffeeCandidates[0].verified_price_vnd = price;
  assert.equal(shelf(cards(input), 'danang-coffee').items.length, input.danangCoffeeCandidates.length - 1);
 }
});

test('rollback: mất quá nửa hoặc nguồn hỏng -> giữ nguồn cũ, đúng nửa -> nhận', () => {
 const old = fixture.danangCoffeeCandidates;
 for (const fresh of [undefined, [], [{id: 'broken'}], old.slice(0, 3)])
  assert.deepEqual(recoverDanangCards(fresh, old, options), old);
 assert.deepEqual(recoverDanangCards(old.slice(0, 4), old, options), old.slice(0, 4));
 const expired = now + 80 * 3600000;
 assert.equal(collectDanangCards(recoverDanangCards([], old, {...options, now: expired}), {...options, now: expired}).records.length, 0);
});

test('cloud: nguồn thật đã nhận -> giữ khi nguồn tụt và không gia hạn đồng hồ', () => {
 const real = sample(); delete real.fixtureOnly;
 for (const key of ['danangCoffeeCandidates', 'danangEventCandidates']) for (const row of real[key]) {
  delete row.fixtureOnly; row.source_url = row.source_url.replace('fixture.example.com', 'danang.gov.vn');
 }
 const first = mergeSnapshotFeeds(real, {}, {}, {}, {now});
 assert.equal(shelf(cards(first), 'danang-coffee').items.length, real.danangCoffeeCandidates.length);
 assert.equal(shelf(cards(first), 'danang-events').items.length, real.danangEventCandidates.length);
 const second = mergeSnapshotFeeds({danangCoffeeCandidates: [], danangEventCandidates: []}, first, {}, {}, {now});
 assert.deepEqual(second.danangCoffeeCandidates, first.danangCoffeeCandidates);
 assert.deepEqual(second.danangEventCandidates, first.danangEventCandidates);
 assert.equal(shelf(cards(second, now + 80 * 3600000), 'danang-coffee').items.length, 0);
});

test('nối dây: đọc docs-argon, chặn cờ mâu thuẫn và workflow kiểm trước xuất bản', async () => {
 const input = await snapshotInputs();
 assert.ok(input.danangCoffeeCandidates.length >= 8);
 assert.ok(input.danangEventCandidates.length >= 6);
 for (const [key, kind] of [['danangCoffeeCandidates', 'cafe'], ['danangEventCandidates', 'event']]) {
  const result = collectDanangCards(input[key], {kind, now});
  assert.equal(result.records.length + result.held.length, input[key].length);
  assert.ok(result.records.every(row => row.can_xac_minh === false));
 }
 const workflow = await readFile('.github/workflows/feed-jobs.yml', 'utf8');
 assert.ok(workflow.includes("cron: '0 */2 * * *'"));
 assert.ok(workflow.indexOf('node --test tests/danang-card-inventory.test.mjs') < workflow.indexOf('node scripts/cloud-feed-jobs.mjs --live'));
});

test('renderer: snapshot 8/6 -> hiển thị từng thẻ, giá, ảnh và giữ nhánh thiếu affiliate', () => {
 class Element {
  constructor(tag) { this.tag = tag; this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
 }
 const previous = globalThis.document;
 globalThis.document = {createElement: tag => new Element(tag)};
 try {
  const data = cards(sample()), target = new Element('main');
  // Only this in-memory renderer test bypasses the production fixture rejection.
  data.fixtureOnly = false;
  renderSnapshot(data, target, {now});
  for (const id of ['danang-coffee', 'danang-events']) {
   const index = data.shelves.findIndex(row => row.id === id);
   const rendered = target.children[index].children.filter(row => row.tag === 'article');
   assert.equal(rendered.length, data.shelves[index].items.length);
   // No sourced registry image in this fixture: a card shows its text, never an img with a bare fixture URL (jayt-anh).
   assert.ok(rendered.every(row => row.children.length > 0 && !row.children.some(child => child.tag === 'img')));
   assert.ok(rendered.every(row => !row.children.some(child => child.tag === 'a')));
  }
 } finally { globalThis.document = previous; }
});
