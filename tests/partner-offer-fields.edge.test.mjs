import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {partnerOfferFields} from '../lib/partner-offer-fields.mjs';

const url = 'https://fixture.invalid/?tracking=jayt';
const base = {terms: 'Ưu đãi', source_url: url};

test('nội dung: có điều kiện và danh tính -> làm sạch và giữ nguồn', () => {
 assert.deepEqual(partnerOfferFields({terms: ' <b>Ưu đãi</b> ', brand: ' Nhãn ', publisher: ' Đà Nẵng '}, url),
  {...base, brand: 'Nhãn', publisher: 'Đà Nẵng'});
});
test('nội dung: thiếu hoặc sai kiểu -> không xuất ưu đãi', () => {
 for (const terms of ['', 0, -1, Number.MAX_VALUE, false, {}, []]) {
  assert.deepEqual(partnerOfferFields({terms, description: 'Không dùng'}, url), {});
 }
 assert.deepEqual(partnerOfferFields({}, url), {});
});
test('nội dung: null hoặc undefined -> chọn trường dự phòng', () => {
 assert.deepEqual(partnerOfferFields({terms: null, description: 'Ưu đãi'}, url), base);
 assert.deepEqual(partnerOfferFields({content: 'Ưu đãi'}, url), base);
});
test('hàng sai kiểu: null và undefined -> báo lỗi; nguyên thủy -> rỗng', () => {
 for (const row of [null, undefined]) assert.throws(() => partnerOfferFields(row, url), TypeError);
 for (const row of [0, -1, Number.MAX_VALUE, '', false]) assert.deepEqual(partnerOfferFields(row, url), {});
});
test('danh tính: rỗng hoặc sai kiểu -> bỏ trường', () => {
 for (const value of ['', null, 0, -1, Number.MAX_VALUE, false, {}, []]) {
  assert.deepEqual(partnerOfferFields({terms: base.terms, brand: value, publisher: value}, url), base);
 }
});

const windows = ['expires_at', 'expiresAt', 'provider_expires_at', 'provider_end_time', 'end_at',
 'ends_at', 'not_before', 'provider_start_time', 'conservative_time_window'];
function checkBoundaries(select) {
 for (const key of windows) {
  for (const value of ['', 0, -1, Number.MAX_VALUE, false, NaN]) {
   assert.deepEqual(select({terms: base.terms, [key]: value}, url), {...base, [key]: value});
  }
  for (const value of [null, undefined]) {
   assert.deepEqual(select({terms: base.terms, [key]: value}, url), base);
  }
 }
}
test('mốc thời gian: giá trị biên giữ nguyên, null và thiếu bị bỏ', () => {
 checkBoundaries(partnerOfferFields);
});
test('nguồn: destination được truyền -> giữ nguyên cả giá trị biên', () => {
 for (const value of ['', null, 0, -1, Number.MAX_VALUE, undefined]) {
  assert.deepEqual(partnerOfferFields({terms: base.terms, source_url: 'bỏ qua'}, value),
   {terms: base.terms, source_url: value});
 }
});
test('đột biến: thay lọc null bằng truthy -> kiểm tra mốc bắt được lỗi', async () => {
 const source = await readFile(new URL('../lib/partner-offer-fields.mjs', import.meta.url), 'utf8');
 const target = 'row[key] != null';
 assert.ok(source.includes(target));
 const changed = source.replace(target, 'Boolean(row[key])').replace("'./fixture-http.mjs'",
  JSON.stringify(new URL('../lib/fixture-http.mjs', import.meta.url).href));
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 assert.throws(() => checkBoundaries(mutant.partnerOfferFields), {code: 'ERR_ASSERTION'});
});
