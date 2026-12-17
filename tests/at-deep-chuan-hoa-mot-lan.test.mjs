// 17/12 M1: mergeAtDeepIntoInput chuẩn hóa catalog (selectorInput) rồi vòng chuẩn hóa lần nữa; cờ fixtureOnly gốc = "có MỘT món mẫu"
// làm lần hai đánh dấu CẢ kho là mẫu -> món thật không được kiểm link, không lên kệ.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mergeAtDeepIntoInput} from '../lib/at-deep-deals-catalog.mjs';
import {selectorInput} from '../scripts/deal-selector.mjs';

const that = {id: 'lazada:1', platform: 'lazada', fixtureOnly: false}, mau = {id: 'shopee:9', platform: 'shopee', fixtureOnly: true};

test('dương: kho có một món mẫu, sau gộp + chuẩn hóa lần hai món thật vẫn là thật', () => {
 const input = {catalog: {records: [that, mau]}};
 mergeAtDeepIntoInput(input, null, {normalizeCatalog: selectorInput, incoming: [{id: 'tiki:5', platform: 'tiki', source: 'at-deep-deals', fixtureOnly: false}]});
 const lai = selectorInput(input.catalog).records;
 assert.deepEqual(lai.map(r => [r.id, r.fixtureOnly]), [['lazada:1', false], ['shopee:9', true], ['tiki:5', false]]);
});
test('âm: món mẫu vẫn là mẫu, gốc kho mẫu thì mọi món vẫn là mẫu', () => {
 const input = {catalog: {fixtureOnly: true, records: [{...that}]}};
 mergeAtDeepIntoInput(input, null, {normalizeCatalog: selectorInput, incoming: [{id: 'tiki:5', platform: 'tiki', source: 'at-deep-deals', fixtureOnly: false}]});
 assert.equal(selectorInput(input.catalog).records.find(r => r.id === 'lazada:1').fixtureOnly, true);
});
test('biên: không có món AT deep mới thì kho giữ nguyên, không chuẩn hóa', () => {
 const catalog = {records: [that, mau]}, input = {catalog};
 const r = mergeAtDeepIntoInput(input, null, {normalizeCatalog: selectorInput, incoming: []});
 assert.equal(r.added, 0); assert.equal(input.catalog, catalog);
});