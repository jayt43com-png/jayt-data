import test from 'node:test';
import assert from 'node:assert/strict';
import {findBad, hideBad, pickSlice, PARTS} from '../scripts/recheck-live-deals.mjs';
import {HIDDEN_AT} from '../scripts/publish-live-deals-multi.mjs';

const deals = (n, p = 'Tiki') => Array.from({length: n}, (_, i) => ({id: p + i, platform: p, priceVnd: 100000}));
const fake = badOf => { let call = 0; return async ({liveDealsMulti: l}) => { const bad = badOf(++call); return {kept: l.filter(d => !bad.has(d.id)), report: {perPlatform: {}, verdicts: Object.fromEntries([...bad].map(id => [id, {verdict: 'gia-tang', pagePrice: 150000}]))}}; }; };

test('chi an mon hong o ca hai lan doc', async () => {
  const r = await findBad(deals(100), {pauseMs: 0, verify: fake(c => new Set(c === 1 ? ['Tiki1', 'Tiki2'] : ['Tiki2']))});
  assert.deepEqual(r.bad.map(b => b.d.id), ['Tiki2']); assert.equal(r.bad[0].v.pagePrice, 150000);
});
test('hong qua 30% mot san thi khong an, bao dong', async () => {
  const bad = new Set(deals(40).map(d => d.id));
  const r = await findBad(deals(100), {pauseMs: 0, verify: fake(() => bad)});
  assert.equal(r.bad.length, 0); assert.deepEqual(r.held, ['Tiki']);
});
test('san chan may doc khong bi dung toi', async () => {
  const r = await findBad(deals(20, 'Shopee'), {pauseMs: 0, verify: fake(() => new Set(['Shopee1']))});
  assert.equal(r.bad.length, 0);
});
test('an giu nguyen link mua va ghi ly do', async () => {
  const calls = [];
  await hideBad(async (sql, p) => { calls.push([sql, p]); }, [{d: {id: 'a', goPath: '/go/snapshot-x', route: {aff_link: 'L'}}, v: {verdict: 'het-hang'}}], '2026-12-09T03:00:00.000Z');
  assert.equal(calls[0][1][0], HIDDEN_AT); const j = JSON.parse(calls[0][1][1]);
  assert.equal(j.hiddenReason, 'het-hang'); assert.equal(j.route.aff_link, 'L'); assert.equal(calls.length, 2);
});test('bon luot phu du mon, san dang nghi thi bo qua', () => {
  const list = [...deals(37), ...deals(21, 'CellphoneS'), ...deals(5, 'Shopee')], seen = new Set();
  for (let i = 0; i < PARTS; i++) for (const d of pickSlice(list, i * 1200000)) seen.add(d.id);
  assert.equal(seen.size, 58);
  assert.equal(pickSlice(list, 0, {Tiki: 5}).some(d => d.platform === 'Tiki'), false);
});
