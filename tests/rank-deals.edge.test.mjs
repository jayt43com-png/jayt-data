import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {rankDeals} from '../lib/rank-deals.mjs';

const now = Date.parse('2026-11-14T00:00:00Z');
const row = (id, extra = {}) => ({id, subType: id, priceVnd: 1000, saving_vnd: 100,
 evidence_level: 'original', observed_at: new Date(now).toISOString(), source: 'fixture', ...extra});
const ids = (rows, options = {}) => rankDeals(rows, {now, ...options}).map(item => item.id);

test('input: empty array -> empty output', () => assert.deepEqual(ids([]), []));
test('input: null and non-array -> reject invalid input', () => {
 assert.throws(() => rankDeals(null));
 assert.throws(() => rankDeals({}));
});
test('input: invalid row and accessor -> reject invalid input', () => {
 assert.throws(() => rankDeals([null], {now}));
 assert.throws(() => rankDeals([row('a')], {now, source: 1}));
});
test('saving: zero, negative and unsafe -> no score', () => {
 for (const saving_vnd of [0, -1, Number.MAX_SAFE_INTEGER + 1, 1.5, '100']) {
  assert.deepEqual(ids([row('bad', {saving_vnd}), row('good', {saving_vnd: 1})]), ['good', 'bad']);
 }
});
test('saving: largest safe integer -> ranks ahead', () => {
 assert.deepEqual(ids([row('small'), row('large', {saving_vnd: Number.MAX_SAFE_INTEGER})]), ['large', 'small']);
});
test('freshness: boundary included and one millisecond older excluded', () => {
 const at = offset => new Date(now - offset).toISOString();
 assert.deepEqual(ids([row('old', {observed_at: at(72 * 3600000 + 1)}), row('edge', {observed_at: at(72 * 3600000)})]), ['edge', 'old']);
});
test('freshness: future and invalid dates -> no score', () => {
 for (const observed_at of [new Date(now + 1).toISOString(), 'invalid', null]) {
  assert.deepEqual(ids([row('bad', {observed_at}), row('good')]), ['good', 'bad']);
 }
});
test('evidence and listing: unknown evidence or listing -> no score', () => {
 for (const extra of [{evidence_level: 'none'}, {evidence_level: null}, {priceKind: 'LISTING'}]) {
  assert.deepEqual(ids([row('bad', extra), row('good')]), ['good', 'bad']);
 }
});
test('source: listing is excluded and null falls back to row observation', () => {
 const rows = [row('bad'), row('good')];
 assert.deepEqual(ids(rows, {source: r => r.id === 'bad' ? {...r, priceKind: 'LISTING'} : r}), ['good', 'bad']);
 assert.deepEqual(ids(rows, {source: r => r.id === 'bad' ? null : r}), ['bad', 'good']);
});
test('commission: same score and price -> higher commission wins only then', () => {
 assert.deepEqual(ids([row('a', {commission: 1}), row('b', {commission: 2})]), ['b', 'a']);
 assert.deepEqual(ids([row('a', {commission: 1}), row('b', {priceVnd: 1001, commission: 2})]), ['a', 'b']);
 assert.deepEqual(ids([row('a', {saving_vnd: 101}), row('b', {commission: 999})]), ['a', 'b']);
});
test('diversity: third subtype deferred and all rows retained', () => {
 const rows = [row('a', {subType: 'x'}), row('b', {subType: 'x'}), row('c', {subType: 'x'}), row('d', {subType: 'y'})];
 assert.deepEqual(ids(rows), ['a', 'b', 'd', 'c']);
});
test('mutation: changing 72-hour boundary is caught by output assertion', async () => {
 const source = await readFile(new URL('../lib/rank-deals.mjs', import.meta.url), 'utf8');
 const importPath = new URL('../lib/catalog-hygiene-and-diversity.mjs', import.meta.url).href;
 const mutant = source.replace("'./catalog-hygiene-and-diversity.mjs'", JSON.stringify(importPath))
  .replace('now - observed <= 72 * 3600000', 'now - observed < 72 * 3600000');
 assert.notEqual(mutant, source);
 assert.ok(mutant.includes('now - observed < 72 * 3600000'));
 const {rankDeals: mutatedRank} = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 const rows = [row('old', {observed_at: new Date(now - 72 * 3600000 - 1).toISOString()}), row('edge', {observed_at: new Date(now - 72 * 3600000).toISOString()})];
 const check = rank => assert.deepEqual(rank(rows, {now}).map(item => item.id), ['edge', 'old']);
 check(rankDeals);
 assert.throws(() => check(mutatedRank), assert.AssertionError);
});
