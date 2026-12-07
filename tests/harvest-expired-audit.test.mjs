import test from 'node:test';
import assert from 'node:assert/strict';
import {AUTO_OWNER} from '../lib/image-auto-gate.mjs';
import {dropExpiredHarvest, gateHarvestImages} from '../scripts/image-auto-harvester.mjs';

const now = Date.parse('2026-12-01T17:33:00Z');
// 07/12: bằng chứng chuyển hướng sống 7 ngày (lib/redirect-proof-age.mjs) -> mốc hết hạn là 24/11 17:33.
const feedImg = (itemId, checked_at, kind = 'deal', owner = AUTO_OWNER) => ({
 owner, itemId, kind,
 candidate: {provider: 'official-feed', ...(checked_at !== null ? {redirectReport: {checked_at}} : {})}
});
const danangRecord = (id = 'dn_quan_1', kind = 'restaurant') => {
 const url = 'https://upload.wikimedia.org/wikipedia/commons/a/a1/Pho.jpg';
 return {
  item: {id, kind},
  image: {
   id: AUTO_OWNER + ':' + id, owner: AUTO_OWNER, itemId: id, kind, imageUrl: url, url,
   aiGenerated: false, fixtureOnly: false, publication: 'READY', attributionDisplay: 'info-icon',
   candidate: {
    url, sourceUrl: 'https://commons.wikimedia.org/wiki/File:Pho.jpg', provider: 'commons',
    aiGenerated: false, observedAt: '2026-12-01T10:00:00Z', mediaType: 'photograph', subjectId: id,
    title: 'Mi Quang Da Nang', creator: 'Nguyen Van A',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', allowedHosts: ['upload.wikimedia.org']
   },
   quality: {
    httpStatus: 200, width: 800, height: 600, contentHash: 'a'.repeat(64),
    measurement: 'LOCAL_PIXELS', topBandRatio: 0.01, whiteRatio: 0.2
   }
  }
 };
};

test('expired deal drops only itself while Da Nang CC item still passes gate', () => {
 const dn = danangRecord();
 const reg = {schema: 'jayt-image-registry-v1', images: [feedImg('old_deal', '2026-11-24T17:32:59Z', 'deal'), dn.image]};
 const inp = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [{id: 'old_deal', kind: 'deal'}, dn.item]};
 const fresh = dropExpiredHarvest(reg, inp, {now});
 assert.equal(fresh.expired, 1);
 assert.deepEqual(fresh.input.items.map(i => i.id), ['dn_quan_1']);
 assert.equal(gateHarvestImages(fresh.registry, fresh.input, {now}).status, 'PASS');
});

test('expired book drops only that book; valid book and Da Nang stay', () => {
 const dn = danangRecord('dn_cafe_1', 'cafe');
 const reg = {schema: 'jayt-image-registry-v1', images: [
  feedImg('b_old', '2026-11-24T17:00:00Z', 'book'),
  feedImg('b_ok', '2026-12-01T10:00:00Z', 'book'),
  dn.image
 ]};
 const inp = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [
  {id: 'b_old', kind: 'book'}, {id: 'b_ok', kind: 'book'}, dn.item
 ]};
 const fresh = dropExpiredHarvest(reg, inp, {now});
 assert.equal(fresh.expired, 1);
 assert.deepEqual(fresh.registry.images.map(i => i.kind + ':' + i.itemId), ['book:b_ok', 'cafe:dn_cafe_1']);
 assert.deepEqual(fresh.input.items.map(i => i.kind + ':' + i.id), ['book:b_ok', 'cafe:dn_cafe_1']);
});

test('all items expired leaves empty ledger and gate fails closed (HELD)', () => {
 const reg = {schema: 'jayt-image-registry-v1', images: [feedImg('d1', '2026-11-24T17:32:59Z', 'deal')]};
 const inp = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [{id: 'd1', kind: 'deal'}]};
 const fresh = dropExpiredHarvest(reg, inp, {now});
 assert.equal(fresh.expired, 1);
 assert.equal(fresh.input.items.length, 0);
 const gate = gateHarvestImages(fresh.registry, fresh.input, {now});
 assert.equal(gate.status, 'HELD');
 assert.equal(gate.failures[0].reason, 'IMAGE_HARVEST_SCHEMA_INVALID');
});

test('fixtureOnly input is untouched and future checked_at is left for gate to reject', () => {
 const reg = {schema: 'jayt-image-registry-v1', images: [feedImg('d_old', '2026-11-30T00:00:00Z')]};
 const fixInp = {schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: [{id: 'd_old', kind: 'deal'}]};
 assert.equal(dropExpiredHarvest(reg, fixInp, {now}).expired, 0);

 const futReg = {schema: 'jayt-image-registry-v1', images: [feedImg('d_fut', '2026-12-01T18:00:00Z')]};
 const liveInp = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [{id: 'd_fut', kind: 'deal'}]};
 assert.equal(dropExpiredHarvest(futReg, liveInp, {now}).expired, 0);
 assert.equal(gateHarvestImages(futReg, liveInp, {now}).status, 'HELD');
});

test('item.redirectReport fallback expiry and null-safe handling', () => {
 assert.equal(dropExpiredHarvest(null, undefined, {now}).expired, 0);
 const reg = {schema: 'jayt-image-registry-v1', images: [null, feedImg('d_item', null, 'deal')]};
 const inp = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [null, {id: 'd_item', kind: 'deal', redirectReport: {checked_at: '2026-11-24T17:32:59Z'}}]};
 const fresh = dropExpiredHarvest(reg, inp, {now});
 assert.equal(fresh.expired, 1);
 assert.deepEqual(fresh.registry.images, [null]);
 assert.deepEqual(fresh.input.items, [null]);
 assert.equal(gateHarvestImages(fresh.registry, fresh.input, {now}).status, 'HELD');
});
