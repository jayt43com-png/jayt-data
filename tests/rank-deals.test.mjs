import test from 'node:test';
import assert from 'node:assert/strict';
import {rankDeals} from '../lib/rank-deals.mjs';
const now = Date.parse('2026-11-14T00:00:00Z');
const row = (id, extra = {}) => ({id, subType: 'type' + id, priceVnd: 1000, saving_vnd: 100,
 evidence_level: 'original', observed_at: new Date(now).toISOString(), source: 'fixture', ...extra});
const rank = rows => rankDeals(rows, {now});
test('score: savings and trust -> strongest first', () => {
 assert.deepEqual(rank([row('a', {evidence_level: 'drop_week'}), row('b', {saving_vnd: 80})]).map(x => x.id), ['b', 'a']);
});
test('score: missing evidence -> no saving rank', () => {
 assert.deepEqual(rank([row('a', {evidence_level: undefined}), row('b')]).map(x => x.id), ['b', 'a']);
});
test('freshness: 72 hours included; older and future excluded', () => {
 const at = hours => new Date(now - hours * 3600000).toISOString();
 assert.deepEqual(rank([row('old', {observed_at: at(73)}), row('edge', {observed_at: at(72)}), row('future', {observed_at: at(-1)})]).map(x => x.id), ['edge', 'old', 'future']);
});
test('listing: claimed saving is ignored', () => {
 assert.deepEqual(rank([row('listing', {priceKind: 'LISTING', saving_vnd: 999}), row('deal')]).map(x => x.id), ['deal', 'listing']);
});
test('diversity: first eight contain at most two per subtype', () => {
 const out = rank(Array.from({length: 30}, (_, i) => row(i, {subType: 'group' + (i % 5), saving_vnd: 1000 - i})));
 for (const type of new Set(out.slice(0, 8).map(x => x.subType))) assert.ok(out.slice(0, 8).filter(x => x.subType === type).length <= 2);
 assert.equal(out.length, 30);
});
test('diversity: insufficient groups -> retain every action', () => {
 const rows = Array.from({length: 20}, (_, i) => row(i, {subType: 'same'}));
 assert.deepEqual(rank(rows).map(x => x.id), rows.map(x => x.id));
 const mixed = [row('a', {subType: 'x'}), row('b', {subType: 'x'}), row('c', {subType: 'x'}), row('d', {subType: 'y'})];
 assert.deepEqual(rank(mixed).map(x => x.id), ['a', 'b', 'd', 'c']);
 assert.deepEqual(rank([]), []);
});
test('commission: 100 searches never favor a higher price', () => {
 for (let i = 0; i < 100; i++) {
  const cheap = row('cheap', {priceVnd: 1000, commission: 0}), expensive = row('expensive', {priceVnd: 1001, commission: 100 + i});
  assert.deepEqual(rank([cheap, expensive]).map(x => x.id), ['cheap', 'expensive']);
  const first = row('first', {priceVnd: 1000, commission: 0}), middle = row('middle', {priceVnd: 900, commission: 0}), last = row('last', {priceVnd: 1000, commission: 10 + i});
  assert.deepEqual(rank([first, middle, last]).map(x => x.id), ['first', 'middle', 'last']);
 }
});
test('commission: equal price and saving -> higher commission wins', () => {
 assert.deepEqual(rank([row('a', {commission: 1}), row('b', {commission: 2})]).map(x => x.id), ['b', 'a']);
});
