import test from 'node:test';
import assert from 'node:assert/strict';
import {dealSelectorSample, now} from '../fixtures/deal-selector.sample.mjs';
import {selectDeals, honestyGate} from '../scripts/deal-selector.mjs';

// V2-11140: a record with only the platform's declared percent (no list price) is a tier B deal in the selector; no list price or dong saving is invented.
const withDeclared = async (pct, extra = {}) => {
 const input = await dealSelectorSample(), base = input.records.find(row => row.platform === 'shopee');
 const {listingPrice, discountEvidence, listingPriceEvidence, ...rest} = base;
 input.records = [{...rest, id: 'TESTONLY-declared-1', product_id: '900777', declaredSalePct: pct, ...extra}];
 return input;
};
const run = async (input, options = {}) => selectDeals(input, {now, allowFixtures: true, ...options});

test('dương: % khai báo 10-50 không có giá gốc -> vào xếp hạng, không có giá gốc/tiết kiệm đồng, honestyGate PASS', async () => {
 const input = await withDeclared(30), result = await run(input), row = result.ranking.find(r => r.id === 'TESTONLY-declared-1');
 assert.ok(row, JSON.stringify(result.exclusions?.slice(0, 2)));
 assert.equal(row.listingPrice, null); assert.equal(row.savingVnd, 0); assert.equal(row.discountBasisPoints, 3000); assert.equal(row.declaredSalePct, 30);
 assert.match(row.reason, /^Giảm 30% · kiểm /u);
 assert.equal(honestyGate(result, input, {allowFixtures: true}).status, 'PASS');
});
test('âm/biên: dưới 10, trên 50, không nguyên, giá rác đều không vào; không có % và không có giá gốc cũng không vào', async () => {
 for (const pct of [9, 51, 25.5, '30', 0]) assert.equal((await run(await withDeclared(pct))).ranking.some(r => r.id === 'TESTONLY-declared-1'), false, String(pct));
 assert.equal((await run(await withDeclared(30, {observedPrice: 4000, salePrice: 4000}))).ranking.some(r => r.id === 'TESTONLY-declared-1'), false);
 const none = await withDeclared(undefined); delete none.records[0].declaredSalePct;
 assert.equal((await run(none)).ranking.some(r => r.id === 'TESTONLY-declared-1'), false);
});
