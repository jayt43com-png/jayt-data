import assert from 'node:assert/strict';
import {test} from 'node:test';
import {similarItems} from '../lib/similar-items.mjs';

const now = Date.parse('2026-11-21T03:00:00Z'), H = 3600000;
const row = (id, price, extra = {}) => ({id, platform: 'cellphones', title: 'Món ' + id, category: 'may giat', canonical_group_id: 'cg_' + id, priceVnd: price,
 observed_at: new Date(now - H).toISOString(), evidence_tier: 'E7', goPath: '/go/snapshot-' + id, ...extra});
const base = row('base', 1000000);
const run = (pool, item = base) => similarItems(item, pool, {now});

test('three same-category items inside +-20% -> three, ordered by evidence tier then smaller price gap', () => {
 const out = run([row('a', 1100000, {evidence_tier: 'E7'}), row('b', 1050000, {evidence_tier: 'E1'}), row('c', 900000, {evidence_tier: 'E7'}), row('d', 1190000, {evidence_tier: 'E7'})]);
 assert.deepEqual(out.map(x => x.id), ['b', 'c', 'a']);
});
test('outside +-20% is dropped, exactly +-20% stays', () => {
 assert.deepEqual(run([row('lo', 800000), row('hi', 1200000), row('under', 799999), row('over', 1200001)]).map(x => x.id).sort(), ['hi', 'lo']);
});
test('the item itself, the same canonical group and other categories are excluded', () => {
 const out = run([row('base', 1000000), row('twin', 1000000, {canonical_group_id: base.canonical_group_id}), row('other', 1000000, {category: 'tu lanh'}), row('ok', 1000000)]);
 assert.deepEqual(out.map(x => x.id), ['ok']);
});
test('a price older than 72 hours, or one without a go path, is excluded', () => {
 const out = run([row('old', 1000000, {observed_at: new Date(now - 73 * H).toISOString()}), row('nogo', 1000000, {goPath: ''}), row('fresh', 1000000)]);
 assert.deepEqual(out.map(x => x.id), ['fresh']);
});
test('price_basis follows the coupon: after_coupon when a lower final price exists, listed otherwise', () => {
 const out = run([row('c1', 1100000, {price_after_coupon: 950000}), row('c2', 1000000)]);
 const by = Object.fromEntries(out.map(x => [x.id, x]));
 assert.deepEqual([by.c1.price_basis, by.c1.final_price_vnd, by.c2.price_basis, by.c2.final_price_vnd], ['after_coupon', 950000, 'listed', 1000000]);
});
test('the +-20% band is taken around the item final price (after coupon when it has one)', () => {
 const out = run([row('in', 1000000)], {...base, price_after_coupon: 900000});
 assert.equal(out.length, 1);
 assert.equal(run([row('edge', 1100000)], {...base, price_after_coupon: 900000}).length, 0);
});
test('no candidate -> empty array; missing category on the item -> empty (no guessing); output is deterministic and inputs are not mutated', () => {
 assert.deepEqual(run([]), []); assert.deepEqual(similarItems({...base, category: null}, [row('x', 1000000)], {now}), []);
 const pool = [row('a', 1000000), row('b', 1000000)], copy = structuredClone(pool);
 assert.deepEqual(run(pool), run([...pool].reverse())); assert.deepEqual(pool, copy);
});
test('every element carries the delta against the item and a /go path; at most three', () => {
 const out = run(Array.from({length: 6}, (_v, i) => row('n' + i, 1000000 + i * 1000)));
 assert.equal(out.length, 3); assert.ok(out.every(x => x.go_path.startsWith('/go/snapshot-') && Number.isInteger(x.delta_vnd)));
});

test('items with no canonical id are not "the same group" as each other (null !== a match)', () => {
 const out = similarItems({...base, canonical_group_id: null}, [row('x', 1000000, {canonical_group_id: null}), row('same', 1000000, {canonical_group_id: 'cg_s'})], {now});
 assert.deepEqual(out.map(x => x.id), ['same', 'x']);
 assert.deepEqual(similarItems({...base, canonical_group_id: 'cg_s'}, [row('same', 1000000, {canonical_group_id: 'cg_s'})], {now}), []);
});