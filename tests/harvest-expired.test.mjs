import test from 'node:test'; import assert from 'node:assert/strict'; import {dropExpiredHarvest} from '../scripts/image-auto-harvester.mjs';
const now = Date.parse('2026-12-01T17:33:00Z');
const img = (itemId, checked_at, owner = 'image-auto-harvester') => ({owner, itemId, kind: 'deal', candidate: {provider: 'official-feed', redirectReport: {checked_at}}});
const reg = {schema: 'jayt-image-registry-v1', images: [img('old', '2026-11-24T17:00:25Z'), img('new', '2026-12-01T09:00:00Z'), {owner: 'nguoi', itemId: 'old', kind: 'deal'}]};
const inp = {items: [{id: 'old', kind: 'deal'}, {id: 'new', kind: 'deal'}, {id: 'old', kind: 'event'}]};
test('only the expired product picture leaves, with its ledger row', () => {
 const r = dropExpiredHarvest(reg, inp, {now});
 assert.equal(r.expired, 1); assert.deepEqual(r.registry.images.map(i => i.owner + i.itemId), ['image-auto-harvesternew', 'nguoiold']);
 assert.deepEqual(r.input.items.map(i => i.kind + i.id), ['dealnew', 'eventold']);
});
test('boundary: exactly 7 days stays (07/12, was 24 h); 2 days stays; nothing expired returns the same objects', () => {
 for (const at of ['2026-11-24T17:33:00Z', '2026-11-29T17:33:00Z']) { const r = dropExpiredHarvest({images: [img('a', at)]}, inp, {now}); assert.equal(r.expired, 0); assert.equal(r.input, inp); }
 assert.equal(dropExpiredHarvest({images: [img('a', '2026-11-24T17:32:59Z')]}, inp, {now}).expired, 1);
});
test('missing proof is left for the gate to reject', () => { assert.equal(dropExpiredHarvest({images: [img('a', undefined)]}, inp, {now}).expired, 0); });