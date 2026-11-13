import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {evidenceSample, historyFor, quickRow, now} from './fixtures/V2-335/evidence.mjs';

const build = input => buildSnapshot(input, {now, allowFixtures: true});
const deals = snapshot => snapshot.shelves.find(shelf => shelf.id === 'deals').items;
async function sample() {
 const input = await evidenceSample(), row = input.catalog.records[0];
 input.catalog.priceObservations = historyFor(row, 7);
 input.quickPicks.records = [quickRow(input, row)];
 return input;
}
test('saving_vnd: có giá niêm yết thật -> bằng price_original trừ priceVnd, qua cổng', async () => {
 const input = await sample(), snapshot = build(input), item = deals(snapshot)[0];
 assert.equal(item.price_original, 200000);
 assert.equal(item.saving_vnd, item.price_original - item.priceVnd);
 assert.ok(item.saving_vnd > 0);
 assert.equal(validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});
test('saving_vnd: mọi món có price_original đều có, món không có thì vắng mặt', async () => {
 const snapshot = build(await sample());
 for (const item of snapshot.shelves.flatMap(shelf => shelf.items)) {
  if (item.price_original > item.priceVnd) assert.equal(item.saving_vnd, item.price_original - item.priceVnd);
  else assert.equal(Object.hasOwn(item, 'saving_vnd'), false);
 }
});
test('saving_vnd: sửa sai số -> cổng bắt SAVING_VND_INVALID', async () => {
 const input = await sample(), snapshot = build(input);
 deals(snapshot)[0].saving_vnd += 1;
 const gate = validateSnapshot(snapshot, schema, {now, links: input.links, allowFixtures: true});
 assert.ok(gate.errors.includes('SAVING_VND_INVALID'));
});
test('saving_vnd: bỏ bằng chứng giá niêm yết khỏi dữ liệu -> mọi trường saving_vnd còn lại vẫn đúng công thức', async () => {
 const input = await sample();
 for (const row of input.catalog.records) { delete row.discountEvidence; delete row.listingPrice; }
 const snapshot = build(input);
 for (const item of snapshot.shelves.flatMap(shelf => shelf.items))
  if (Object.hasOwn(item, 'saving_vnd')) assert.equal(item.saving_vnd, item.price_original - item.priceVnd);
 assert.deepEqual(deals(snapshot), []);
});