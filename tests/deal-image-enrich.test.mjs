import test from 'node:test';
import assert from 'node:assert/strict';
import {enrichDealImages} from '../lib/deal-image-enrich.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
const src = 'https://salt.tikicdn.com/image.jpg';
const cell = 'https://cdn2.cellphones.com.vn/image.jpg';
const deal = {item_id: '1', platform: 'tiki', source: 'fixture', observed_at: '2026-11-15T00:00:00Z'};
const feed = (image, extra = {}) => ({...deal, image, ...extra});
test('ảnh feed: trùng item -> gắn cả hai trường', () => { const result = enrichDealImages([deal], [feed(src)]); assert.equal(result.deals[0].image, src); assert.equal(result.deals[0].media.src, src); assert.equal(result.excluded.length, 0); assert.equal(deal.image, undefined); });
test('ảnh feed: thiếu ảnh -> loại và ghi lý do', () => { const r = enrichDealImages([deal], [feed(null)]); assert.equal(r.deals.length, 0); assert.equal(r.excluded[0].reason, 'NO_VALID_IMAGE'); });
test('ảnh feed: host lạ -> loại', () => { assert.equal(enrichDealImages([deal], [feed('https://salt.tikicdn.com.evil.test/a')]).excluded[0].reason, 'NO_VALID_IMAGE'); });
test('ảnh feed: http -> loại', () => { assert.equal(enrichDealImages([deal], [feed('http://salt.tikicdn.com/a')]).deals.length, 0); });
test('ảnh feed: item trùng cùng ảnh -> giữ một deal', () => { const r = enrichDealImages([deal], [feed(src), feed(src)]); assert.equal(r.deals.length, 1); assert.equal(r.deals[0].image, src); });
test('ảnh feed: item trùng khác ảnh -> loại vì mơ hồ', () => { assert.equal(enrichDealImages([deal], [feed(src), feed(cell)]).excluded[0].reason, 'AMBIGUOUS_FEED_IMAGE'); });
test('ảnh feed: URL trùng và đúng sàn -> ghép ảnh', () => { const d = {platform:'cellphones', url:'https://example.test/p'}; const r = enrichDealImages([d], [{platform:'cellphones', url:d.url, image:cell}]); assert.equal(r.deals[0].media.src, cell); });
test('ảnh feed: nhiều bản ghi lỗi hoặc khác sàn -> đều bị loại', () => { const ds = Array.from({length:20}, (_, i) => ({...deal, item_id:String(i)})); const r = enrichDealImages(ds, ds.map(d => ({...d, platform:'cellphones', image:cell}))); assert.equal(r.deals.length, 0); assert.equal(r.excluded.length, ds.length); });
test('kệ deal: bật cổng ảnh -> thẻ chưa có ảnh đã kiểm bị loại, có lý do và imageDrops', async () => {
 const before = process.env.JAYT_REQUIRE_DEAL_IMAGES;
 process.env.JAYT_REQUIRE_DEAL_IMAGES = '1';
 try {
  const sample = await snapshotSample(), diagnostics = {};
  const loose = buildSnapshot(sample, {now, allowFixtures: true});
  assert.ok(loose.shelves.find(row => row.id === 'deals').items.length > 0);
  assert.equal(loose.imageDrops, undefined, 'without a deal ledger nothing is dropped');
  const snapshot = buildSnapshot({...sample, imageHarvest: {schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: [{id: 'x', kind: 'deal'}]}}, {now, allowFixtures: true, evidenceDiagnostics: diagnostics});
  const shelf = snapshot.shelves.find(row => row.id === 'deals');
  assert.equal(shelf.items.length, 0);
  assert.equal(shelf.emptyReason, 'Chưa có deal có ảnh đã qua kiểm tra');
  assert.equal(snapshot.imageDrops.kept, 0);
  assert.ok(snapshot.imageDrops.deals > 0);
  assert.equal(Object.values(snapshot.imageDrops.reasons).reduce((sum, count) => sum + count, 0), snapshot.imageDrops.deals);
  assert.deepEqual(diagnostics.imageExcluded, snapshot.imageDrops.reasons);
 } finally { if (before === undefined) delete process.env.JAYT_REQUIRE_DEAL_IMAGES; else process.env.JAYT_REQUIRE_DEAL_IMAGES = before; }
});