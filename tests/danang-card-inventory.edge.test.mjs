import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {collectDanangCards, recoverDanangCards} from '../lib/danang-card-inventory.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-308/candidates.json', import.meta.url), 'utf8'));
const now = Date.parse('2026-11-10T12:00:00+07:00');

for (const [kind, key] of [['cafe', 'danangCoffeeCandidates'], ['event', 'danangEventCandidates']]) {
 const options = {kind, now, fixtureOnly: true};
 const old = () => structuredClone(fixture[key].slice(0, 4));
 const accepted = rows => collectDanangCards(rows, options).records.map(row => row.id);

 test(`${kind}: đủ một nửa hợp lệ -> nhận nguồn mới`, () => {
  const previous = old(), incoming = previous.slice(0, 2);
  assert.deepEqual(accepted(recoverDanangCards(incoming, previous, options)), incoming.map(row => row.id));
 });
 test(`${kind}: thiếu nguồn bắt buộc -> tính là mất và giữ nguồn cũ`, () => {
  const previous = old(), incoming = structuredClone(previous.slice(0, 2));
  delete incoming[1].source_url;
  assert.deepEqual(accepted(recoverDanangCards(incoming, previous, options)), previous.map(row => row.id));
 });
 test(`${kind}: trùng id dưới nửa -> giữ nguồn cũ`, () => {
  const previous = old(), incoming = [previous[0], structuredClone(previous[0])];
  assert.deepEqual(accepted(recoverDanangCards(incoming, previous, options)), previous.map(row => row.id));
 });
 test(`${kind}: nhiều bản ghi lỗi và một bản cuối hợp lệ -> vẫn giữ nguồn cũ`, () => {
  const previous = old(), incoming = [...Array.from({length: 200}, (_, i) => ({id: `bad-${i}`})), previous[0]];
  assert.deepEqual(accepted(incoming), [previous[0].id]);
  assert.deepEqual(accepted(recoverDanangCards(incoming, previous, options)), previous.map(row => row.id));
  assert.deepEqual(accepted(recoverDanangCards(incoming.slice(0, -1), previous, options)), previous.map(row => row.id));
 });
 test(`${kind}: nguồn cũ hết hạn đúng ranh -> không làm mới bằng chứng`, () => {
  const previous = old();
  for (const row of previous) row.observed_at = new Date(now - 72 * 3600000).toISOString();
  const recovered = recoverDanangCards([], previous, options);
  assert.deepEqual(recovered, previous);
  assert.deepEqual(accepted(recovered), []);
 });
 test(`${kind}: cả hai nhánh -> trả bản sao sâu độc lập`, () => {
  for (const useFresh of [false, true]) {
   const previous = old(), incoming = useFresh ? structuredClone(previous.slice(0, 2)) : [];
   const result = recoverDanangCards(incoming, previous, options);
   const original = structuredClone(useFresh ? incoming : previous);
   result[0].district = 'Thay đổi';
   assert.deepEqual(useFresh ? incoming : previous, original);
  }
 });
 test(`${kind}: trùng id -> đưa bản trùng vào held và không tính thêm`, () => {
  const row = old()[0], result = collectDanangCards([row, structuredClone(row)], options);
  assert.deepEqual(result.records.map(item => item.id), [row.id]);
  assert.deepEqual(result.held, [{id: row.id, status: 'CHUA_XAC_MINH'}]);
 });
 test(`${kind}: sát hạn và đúng hạn 72 giờ -> chỉ nhận trước hạn`, () => {
  const row = old()[0];
  row.observed_at = new Date(now - 72 * 3600000).toISOString();
  assert.deepEqual(collectDanangCards([row], {...options, now: now - 1}).records.map(item => item.id), [row.id]);
  assert.deepEqual(collectDanangCards([row], options).held, [{id: row.id, status: 'CHUA_XAC_MINH'}]);
 });
 test(`${kind}: dữ liệu lồng ở hai nhánh -> thay bản trả về không đổi nguồn`, () => {
  for (const useFresh of [false, true]) {
   const previous = old(), incoming = useFresh ? structuredClone(previous.slice(0, 2)) : [];
   const source = useFresh ? incoming : previous;
   source[0].extra = {nested: [{value: 'gốc'}]};
   const result = recoverDanangCards(incoming, previous, options);
   result[0].extra.nested[0].value = 'đổi';
   assert.equal(source[0].extra.nested[0].value, 'gốc');
  }
 });
}
