import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateCopy} from '../scripts/copy-engine.mjs';
import {honestyGate, rewriteGate, validateCopy} from '../lib/copy-gate.mjs';

test('snapshot copy carries scoped price evidence through text, values and rewrite gates', async () => {
 const input = await snapshotSample();
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const shelf = snapshot.shelves.find(shelf => shelf.id === 'deals');
 const item = shelf.items.find(item => item.status === 'AVAILABLE');
 assert.ok(item);
 shelf.title = 'Rẻ nhất trong 2 sàn';
 snapshot.shelves = [{...shelf, items: [item]}];
 item.price_by_platform = [{platform: item.platform, price_vnd: item.priceVnd},
  {platform: item.platform === 'shopee' ? 'lazada' : 'shopee', price_vnd: item.priceVnd + 20000}];
 const copy = generateCopy(input, {snapshot, now});
 const entry = copy.blockLeads.deals;
 assert.ok(entry, 'scoped claim survives snapshot generation');
 assert.ok(entry.text.includes(shelf.title));
 assert.equal(validateCopy(copy, {snapshot, links: input.links, now}), true);
 assert.equal(rewriteGate(entry, item), true);
 assert.equal(rewriteGate(entry), false);

 const validPrices = item.price_by_platform;
 for (const prices of [undefined, [], validPrices.slice(0, 1),
  [validPrices[0], {...validPrices[1], price_vnd: 0}], [validPrices[0], validPrices[0]]]) {
  item.price_by_platform = prices;
  assert.equal(honestyGate(entry, {snapshot, now}), false);
  assert.equal(validateCopy(copy, {snapshot, now}), false);
  assert.equal(generateCopy(input, {snapshot, now}).blockLeads.deals, undefined);
 }
 item.price_by_platform = undefined;
 snapshot.shelves[0].items.push({...item, id: item.id + '-other', price_by_platform: validPrices});
 assert.equal(honestyGate(entry, {snapshot, now}), false, 'another item cannot supply the evidence');
});
