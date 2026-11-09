import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, mkdir, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generateAssistant, assistantErrors, currentAssistant, distanceKm, mealSlot} from '../lib/assistant-and-combo-generator.mjs';
import {evaluateHours} from '../lib/editorial-ledger-hours.mjs';
import {schemaErrors, currentSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/assistant-combos.schema.json' with {type: 'json'};
import {assistantSample, config} from '../fixtures/assistant-combos.sample.mjs';
import {runAssistantJob} from '../scripts/assistant-and-combo-generator.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotFetch} from '../src/snapshot.js';

globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const at = time => Date.parse('2026-11-09T' + time + ':00+07:00');
const generate = (input, now) => generateAssistant(input, {now, fixtureOnly: true, config});
for (const [time, slot] of [['07:30', 'sang'], ['11:45', 'trua'], ['16:00', 'chieu'], ['20:00', 'khuya']]) {
 test(`four-slot acceptance ${time}: nonempty budgets, open primary/backup, three evening combos`, async () => {
  const now = at(time), input = await assistantSample(now), output = generate(input, now);
  assert.deepEqual(schemaErrors(output, schema), []);
  assert.deepEqual(assistantErrors(output, {now, links: input.links, allowFixtures: true, config}), []);
  assert.equal(output.currentMealSlot, slot);
  for (const [budget, cell] of Object.entries(output.budgets)) {
   assert.equal(cell.status, 'READY');
   assert.ok(cell.answer.finalPriceVnd <= Number(budget));
   assert.equal(cell.answer.finalPriceVnd, 70000);
   assert.match(cell.answer.product.goPath, /^\/go\//);
   assert.match(cell.answer.coupon.goPath, /^\/go\//);
  }
  const meal = output.meals[slot].answer;
  assert.ok(meal);
  for (const place of [meal.primary, meal.backup]) assert.ok(evaluateHours(place.hours, now).openNow);
  assert.equal(meal.primary.district, meal.backup.district);
  assert.ok(distanceKm(meal.primary, meal.backup) <= 3);
  assert.equal(output.tonight.length, 3);
  for (const combo of output.tonight) {
   assert.equal(combo.food.district, combo.coffee.district);
   assert.equal(combo.food.district, combo.cinema.district);
   assert.ok(distanceKm(combo.food, combo.cinema) <= 3);
   assert.ok(evaluateHours(combo.coffee.hours, Date.parse(combo.coffeeAt)).openNow);
   assert.ok(Date.parse(combo.showtime) > Date.parse(combo.coffeeAt) + 50 * 60000);
   assert.match(combo.shareText, /Phim:.*(?:20:00|22:00)/);
   const cinema = input.assistantLocations.records.find(row => row.id === combo.cinema.id);
   assert.equal(combo.cinema.directions, 'https://www.google.com/maps/dir/?api=1&destination=' + cinema.lat + ',' + cinema.lng);
   assert.ok(combo.shareText.includes('Chỉ đường đến rạp: ' + combo.cinema.directions));
   assert.ok(decodeURIComponent(combo.shareUrl).includes(combo.shareText));
  }
 });
}
test('holds missing/expired location, foreign district and distant backup without guessing', async () => {
 const now = at('11:45'), input = await assistantSample(now);
 for (const mutate of [
  x => { x.assistantLocations.records = []; },
  x => { x.assistantLocations.records.forEach(row => { row.expires_at = new Date(now).toISOString(); }); },
  x => { x.assistantLocations.records.forEach((row, i) => { row.district = ['hai-chau', 'son-tra', 'cam-le', 'lien-chieu', 'thanh-khe'][i]; }); },
  x => { x.assistantLocations.records.forEach((row, i) => { row.lat += i * 0.05; }); }
 ]) {
  const copy = structuredClone(input); mutate(copy);
  assert.equal(generate(copy, now).meals.trua.status, 'EMPTY');
 }
});
test('hours, breaks, exceptions and exact close exclude every unavailable recommendation', async () => {
 const now = at('11:45'), input = await assistantSample(now);
 for (const place of input.danang.places) {
  const hours = place.facts.find(row => row.type === 'venue_hours');
  hours.value.exceptions = {'2026-11-09': [['06:00', '11:45'], ['14:00', '22:00']]};
 }
 assert.equal(generate(input, now).meals.trua.status, 'EMPTY');
 assert.equal(generate(input, now).tonight.length, 0);
});
test('coupon mismatch, expiry, shipping-only and untracked final URL cannot make a budget answer', async () => {
 const now = at('11:45'), input = await assistantSample(now);
 for (const mutate of [
  x => { x.coupons[0].platform = 'tiki'; },
  x => { x.coupons[0].expires_at = new Date(now).toISOString(); },
  x => { x.coupons[0].classification.kind = 'FREESHIP'; },
  x => { x.links[0].redirect_report.results[0].final_url = x.links[0].destination_url; }
 ]) {
  const copy = structuredClone(input); mutate(copy);
  assert.ok(Object.values(generate(copy, now).budgets).every(cell => cell.status === 'EMPTY'));
 }
});
test('runtime clears stale, fixture and closed answers; gate catches arithmetic and distance mutations', async () => {
 const now = at('20:00'), input = await assistantSample(now), output = generate(input, now);
 for (const clock of [at('22:00'), at('23:00')]) {
  const current = currentAssistant(output, {now: clock, links: input.links, config, allowFixtures: true});
  assert.equal(current.tonight.length, 0);
  assert.ok(Object.values(current.meals).every(cell => !cell.answer));
 }
 assert.ok(Object.values(currentAssistant(output, {now, links: input.links, config}).budgets).every(cell => !cell.answer));
 for (const mutate of [x => { x.budgets[100000].answer.finalPriceVnd++; }, x => { x.meals.khuya.answer.backup.district = 'son-tra'; }]) {
  const copy = structuredClone(output); mutate(copy);
  assert.ok(assistantErrors(copy, {now, links: input.links, allowFixtures: true, config}).length);
 }
});
test('snapshot carries generator output with no new UI route; runtime handles legacy snapshots', () => {
 const now = at('11:45'), snapshot = buildSnapshot({}, {now});
 assert.deepEqual(schemaErrors(snapshot.assistantCombos, schema), []);
 assert.deepEqual(currentSnapshot(snapshot, {now}).assistantCombos, snapshot.assistantCombos);
 assert.equal(mealSlot(at('00:30')), 'khuya');
});
test('assistant-only affiliate actions resolve through snapshot registry and expire with the package', async () => {
 const now = at('11:45'), input = await assistantSample(now), bundle = generate(input, now);
 // Simulated HOST capture only; no network and no production publication.
 bundle.fixtureOnly = false; bundle.tonight = [];
 const routes = [structuredClone(input.links[0])];
 routes[0].fixtureOnly = false;
 routes[0].redirect_report.fixtureOnly = false;
 routes[0].redirect_report.mode = 'HOST';
 const data = {...buildSnapshot({}, {now}), assistantCombos: bundle};
 const request = new Request('https://jayt43.com' + routes[0].goPath);
 const response = await snapshotFetch(request, {data, routes, now});
 assert.equal(response.status, 302);
 assert.equal(response.headers.get('Location'), routes[0].aff_link);
 assert.equal((await snapshotFetch(request, {data, routes, now: now + 2 * 3600000})).status, 410);
});
test('atomic output and rollback rebuild previous accepted input without renewing evidence', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-assistant-'));
 try {
  const now = at('11:45');
  const first = await runAssistantJob({root, input: {}, now});
  assert.deepEqual(schemaErrors(first, schema), []);
  await mkdir(join(root, 'state/inbox'), {recursive: true});
  await writeFile(join(root, 'state/inbox/assistant-locations.json'), '{broken');
  const second = await runAssistantJob({root, now: now + 1000});
  assert.equal(second.schema, first.schema);
  const saved = JSON.parse(await readFile(join(root, 'state/out/assistant-combos.json')));
  assert.deepEqual(saved, second);
  await assert.rejects(runAssistantJob({root, input: {fixtureOnly: true}, now}), /FIXTURE/);
 } finally { await rm(root, {recursive: true, force: true}); }
});
