import test from 'node:test';
import assert from 'node:assert/strict';
import {goLiveGate} from '../scripts/golive-gate.mjs';

const config = {blocks: {deals: {shelves: ['deals'], min: 2, fields: ['title', 'goPath']}, sach: {shelves: ['books'], min: 1, fields: ['title']}}, platformDeals: {min_platforms_in_top8: 2}};
const item = (platform, extra = {}) => ({title: 't', goPath: '/go/x', platform, ...extra});
const snap = shelves => ({shelves});
test('PASS when every block has enough items with required fields and 2 platforms in top 8', () => {
 const r = goLiveGate(snap([{id: 'deals', items: [item('tiki'), item('shopee')]}, {id: 'books', items: [item('tiki')]}]), config);
 assert.equal(r.status, 'PASS'); assert.deepEqual(r.failing, []);
});
test('empty block fails by name with NO_DATA, never hidden', () => {
 const r = goLiveGate(snap([{id: 'deals', items: [item('tiki'), item('shopee')]}, {id: 'books', items: []}]), config);
 assert.equal(r.status, 'FAIL'); assert.deepEqual(r.failing, ['sach']); assert.deepEqual(r.results.find(x => x.block === 'sach').reasons, ['NO_DATA']);
});
test('below minimum and missing field are reported', () => {
 const r = goLiveGate(snap([{id: 'deals', items: [item('tiki', {goPath: ''})]}, {id: 'books', items: [item('tiki')]}]), config);
 const deals = r.results.find(x => x.block === 'deals');
 assert.deepEqual(deals.reasons, ['BELOW_MIN', 'FIELD_MISSING']); assert.deepEqual(deals.missing, {goPath: 1});
});
test('platform mix: one platform in top 8 fails deals-platform-mix', () => {
 const r = goLiveGate(snap([{id: 'deals', items: [item('tiki'), item('tiki')]}, {id: 'books', items: [item('tiki')]}]), config);
 assert.deepEqual(r.failing, ['deals-platform-mix']);
});
test('malformed snapshot or config does not throw and fails closed', () => {
 assert.equal(goLiveGate(null, config).status, 'FAIL'); assert.equal(goLiveGate(snap([]), {}).status, 'PASS');
});
