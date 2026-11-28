import assert from 'node:assert/strict';
import {test} from 'node:test';
import {under50Sample, now} from './fixtures/V2-313/under50k.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';

// V2-10393 (harvester path): with deal pictures required and a deal ledger present, a deal without a proven
// feed picture is not on the shelf and snapshot.imageDrops says how many were held back and why.
test('deal images required: unproven cards are dropped and counted in snapshot.imageDrops', async () => {
 const before = process.env.JAYT_REQUIRE_DEAL_IMAGES;
 process.env.JAYT_REQUIRE_DEAL_IMAGES = '1';
 try {
  const input = await under50Sample();
  const loose = buildSnapshot({...input}, {now, allowFixtures: true});
  assert.equal(loose.imageDrops, undefined);
  const dealCount = loose.shelves.find(s => s.id === 'deals').items.length;
  assert.ok(dealCount > 0);
  const strict = buildSnapshot({...input, imageHarvest: {schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: [{id: 'none', kind: 'deal'}]}}, {now, allowFixtures: true});
  // imageDrops.deals counts every held-back CANDIDATE (before the shelf cap), so it is at least the loose shelf size; nothing is kept.
  assert.ok(strict.imageDrops.deals >= dealCount, `held back ${strict.imageDrops.deals} < shelf ${dealCount}`);
  assert.equal(strict.imageDrops.kept, 0);
  assert.equal(strict.shelves.find(s => s.id === 'deals').items.length, 0);
 } finally { if (before === undefined) delete process.env.JAYT_REQUIRE_DEAL_IMAGES; else process.env.JAYT_REQUIRE_DEAL_IMAGES = before; }
});