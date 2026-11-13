import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, writeFile, mkdir, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {harvestImages, discoverImages, runImageHarvester, writeImageBundle} from '../scripts/image-auto-harvester.mjs';
import {gateAutoImages, ccLicense} from '../lib/image-auto-gate.mjs';
import {imageFixture, fixtureDiscover, fixtureTransport} from '../fixtures/image-auto-harvester.sample.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const now = Date.parse('2026-11-09T01:00:00Z');
const registry = {schema: 'jayt-image-registry-v1', feeds: [{provider: 'preserved'}], images: [{id: 'manual-photo'}]};
const options = {registry, now, transport: fixtureTransport, discover: fixtureDiscover, decoder: null};
async function temp(fn) {
 const root = await mkdtemp(join(process.cwd(), '.tmp-image-auto-'));
 try { return await fn(root); } finally { await rm(root, {recursive: true, force: true}); }
}
test('120 placements across five kinds pass byte decoding and rights gate, fixture held', async () => {
 const input = imageFixture(now);
 // This decoding/rights test places each repeated diagnostic asset on its own shelf.
 for (const item of input.items) if (item.product) item.product.block = item.id;
 const result = await harvestImages(input, options);
 assert.deepEqual(result.gate.failures, []);
 assert.equal(result.gate.checked, input.items.length);
 assert.equal(result.gate.status, 'PASS');
 assert.equal(result.gate.publication, 'HELD_FIXTURE');
 assert.equal(result.failures.length, 0);
 assert.equal(result.registry.images.length, registry.images.length + input.items.length);
 assert.deepEqual(result.registry.feeds, registry.feeds);
 for (const image of result.registry.images.slice(1)) {
  assert.ok(image.imageUrl.startsWith('https://'));
  assert.equal(image.quality.httpStatus, 200);
  assert.ok(Math.min(image.quality.width, image.quality.height) >= 300);
  assert.equal(image.aiGenerated, false);
  assert.equal(image.fixtureOnly, true);
 }
 assert.equal(result.credits.images.length, input.items.filter(item => !item.product).length);
 assert.ok(result.credits.images.every(image => image.attributionDisplay === 'info-icon' && image.modifications === 'none'));
});
test('reject AI names, noncommercial/unknown rights, wrong subject, stale evidence, tiny bytes, 404 and redirects to private hosts', async () => {
 const item = imageFixture(now).items[0], candidate = (await fixtureDiscover(item, {now}))[0];
 for (const change of [{url: 'https://upload.wikimedia.org/ChatGPT.png'}, {aiGenerated: true},
  {licenseUrl: 'https://creativecommons.org/licenses/by-nc/4.0/'}, {creator: ''}, {subjectId: 'other'},
  {observedAt: '2020-01-01T00:00:00Z'}, {sourceUrl: 'https://example.org/false-source'}]) {
  const result = await harvestImages({...imageFixture(now), items: [item]}, {...options, discover: async () => [{...candidate, ...change}]});
  assert.equal(result.gate.status, 'HELD', JSON.stringify(change));
 }
 for (const transport of [async () => new Response('', {status: 404}),
  async () => new Response('', {status: 302, headers: {location: 'https://127.0.0.1/a'}}),
  async () => new Response(await readFile(new URL('../fixtures/image-picker/small-a.png', import.meta.url)), {headers: {'content-type': 'image/png'}}),
  async () => new Response('not an image', {headers: {'content-type': 'image/png'}})]) {
  const result = await harvestImages({...imageFixture(now), items: [item]}, {...options, transport});
  assert.equal(result.gate.status, 'HELD');
 }
 assert.equal(ccLicense('https://creativecommons.org.evil.org/licenses/by/4.0/'), null);
});
test('official product image cannot be replaced with Commons or bypass terms and redirect review', async () => {
 const item = imageFixture(now).items[2];
 for (const change of [{rights: null}, {redirectReport: null}, {product: {...item.product, aff_link: item.product.product_url}}]) {
  const result = await harvestImages({...imageFixture(now), items: [{...item, ...change}]}, options);
  assert.equal(result.gate.status, 'HELD');
 }
 const wrong = (await fixtureDiscover(imageFixture(now).items[0], {now}))[0];
 assert.equal((await harvestImages({...imageFixture(now), items: [item]}, {...options, discover: async () => [wrong]})).gate.status, 'HELD');
});
test('bad first candidate falls through to a valid alternative; tampered registry fails gate', async () => {
 const input = {...imageFixture(now), items: [imageFixture(now).items[0]]};
 const good = (await fixtureDiscover(input.items[0], {now}))[0];
 const result = await harvestImages(input, {...options, discover: async () => [{...good, aiGenerated: true}, good]});
 assert.equal(result.gate.status, 'PASS');
 result.registry.images[1].quality.width = 299;
 assert.equal(gateAutoImages(result.registry, input, {now}).status, 'HELD');
});
test('Commons metadata discovery uses exact ledger file and strips markup from credits', async () => {
 let requested;
 const candidates = await discoverImages({id: 'venue', kind: 'cafe', commonsTitle: 'Real cafe.jpg'}, {now, transport: async url => {
  requested = new URL(url);
  return Response.json({query: {pages: {1: {title: 'File:Real cafe.jpg', imageinfo: [{url: 'https://upload.wikimedia.org/real.jpg',
   descriptionurl: 'https://commons.wikimedia.org/wiki/File:Real_cafe.jpg', extmetadata: {
    Categories: {value: 'Photographs of cafes'}, Artist: {value: '<a href="x">A photographer</a>'},
    LicenseUrl: {value: 'https://creativecommons.org/licenses/by/4.0/'}}}]}}}});
 }});
 assert.equal(requested.searchParams.get('titles'), 'File:Real cafe.jpg');
 assert.equal(candidates[0].creator, 'A photographer');
 assert.equal(candidates[0].subjectId, 'venue');
});
test('fixture writes separate credits and inventory; live missing sources does not invent records', async () => temp(async root => {
 const result = await runImageHarvester({root, fixture: true, now});
 assert.equal(result.checked, imageFixture(now).items.length);
 assert.equal(result.status, 'READY_OFFLINE');
 const credits = JSON.parse(await readFile(join(root, 'state/cloud-fixtures/images/photo-credits.json')));
 assert.equal(credits.fixtureOnly, true);
 await assert.rejects(readFile(join(root, 'IMAGE_REGISTRY.json')), {code: 'ENOENT'});
 assert.equal((await runImageHarvester({root, now})).status, 'NEEDS_DATA');
 const status = JSON.parse(await readFile(join(root, 'state/V2-277.status.json')));
 assert.equal(status.reason, 'IMAGE_SOURCE_LEDGER_MISSING');
 assert.equal(status.checked, 0);
 assert.ok(status.needs_data.length > 0);
 assert.match(status.assumption, /GIẢ ĐỊNH/);
}));
test('empty source-ledger contract records NEEDS_DATA without touching accepted inventory or calling network', async () => temp(async root => {
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 await mkdir(join(root, 'state/out'), {recursive: true});
 const input = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: []};
 await writeFile(join(root, 'state/inbox/image-auto-harvester.json'), JSON.stringify(input));
 await writeFile(join(root, 'IMAGE_REGISTRY.json'), JSON.stringify(registry));
 await writeFile(join(root, 'state/out/photo-credits.json'), 'accepted credits');
 const result = await runImageHarvester({root, now});
 assert.equal(result.status, 'NEEDS_DATA');
 assert.equal(result.reason, 'IMAGE_SOURCE_LEDGER_EMPTY');
 assert.equal(await readFile(join(root, 'IMAGE_REGISTRY.json'), 'utf8'), JSON.stringify(registry));
 assert.equal(await readFile(join(root, 'state/out/photo-credits.json'), 'utf8'), 'accepted credits');
 const status = JSON.parse(await readFile(join(root, 'state/V2-277.status.json')));
 assert.equal(status.status, 'NEEDS_DATA');
 assert.equal(status.rollback, true);
 await runImageHarvester({root, fixture: true, now});
 assert.equal(await readFile(join(root, 'state/V2-277.status.json'), 'utf8'), JSON.stringify(status, null, 1) + '\n');
 assert.equal(JSON.parse(await readFile(join(root, 'state/cloud-fixtures/images/V2-277.status.json'))).status, 'READY_OFFLINE');
}));
test('host-shaped mock writes state/out credits separately and the accepted inventory feeds snapshot only', async () => temp(async root => {
 const now = snapshotNow;
 const sample = await snapshotSample(), eventId = sample.entertainment.events[0].id;
 const input = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [{id: eventId, kind: 'event'}]};
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 await writeFile(join(root, 'state/inbox/image-auto-harvester.json'), JSON.stringify(input));
 const discover = async (item, options) => (await fixtureDiscover(item, options)).map(candidate => ({...candidate, fixtureOnly: false}));
 assert.equal((await runImageHarvester({root, now, discover, transport: fixtureTransport, decoder: null})).status, 'READY');
 const accepted = JSON.parse(await readFile(join(root, 'IMAGE_REGISTRY.json')));
 const credits = JSON.parse(await readFile(join(root, 'state/out/photo-credits.json')));
 assert.equal(credits.images.length, 1);
 assert.equal(credits.fixtureOnly, false);
 const snapshot = buildSnapshot({...sample, imageHarvest: input, imageRegistry: accepted}, {now, allowFixtures: true});
 assert.equal(snapshot.shelves.find(s => s.id === 'danang-events').items[0].image, accepted.images[0].imageUrl);
 assert.ok(!JSON.stringify(snapshot).includes('Fixture only'));
 accepted.images[0].quality.width = 299;
 const held = buildSnapshot({...sample, imageHarvest: input, imageRegistry: accepted}, {now, allowFixtures: true});
 assert.notEqual(held.shelves.find(s => s.id === 'danang-events').items[0].image, accepted.images[0].imageUrl);
}));
test('pending campaign review is recorded as a data dependency and cannot publish fixture rights', async () => temp(async root => {
 const input = imageFixture(now);
 input.items = [input.items[2]];
 input.items[0].rights = {status: 'PENDING'};
 const result = await harvestImages(input, options);
 assert.equal(result.gate.status, 'HELD');
 assert.ok(result.failures.some(failure => failure.reason === 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED'));
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 // An explicit fixture ledger must never enter the live inventory, even with valid pixels.
 await writeFile(join(root, 'state/inbox/image-auto-harvester.json'), JSON.stringify(input));
 await assert.rejects(runImageHarvester({root, now}), /IMAGE_FIXTURE_FORBIDDEN/);
 await assert.rejects(readFile(join(root, 'IMAGE_REGISTRY.json')), {code: 'ENOENT'});
}));
test('Openverse exact identity and license metadata produce a bounded photograph candidate', async () => {
 const id = '12345678-1234-1234-1234-123456789abc';
 const candidates = await discoverImages({id: 'event', kind: 'event', openverseId: id, allowedImageHosts: ['images.example.org']},
  {now, transport: async url => {
   assert.equal(url, 'https://api.openverse.org/v1/images/' + id + '/');
   return Response.json({id, category: 'photograph', url: 'https://images.example.org/photo.jpg',
    foreign_landing_url: 'https://example.org/photo', license_url: 'https://creativecommons.org/licenses/by/4.0/', creator: 'Photographer', title: 'Event'});
  }});
 assert.equal(candidates[0].subjectId, 'event');
 assert.equal(candidates[0].provider, 'openverse');
});
test('HELD batch keeps both previous outputs; write failure restores both files', async () => temp(async root => {
 const a = join(root, 'IMAGE_REGISTRY.json'), b = join(root, 'state/out/photo-credits.json');
 await mkdir(join(root, 'state/out'), {recursive: true});
 await writeFile(a, JSON.stringify(registry)); await writeFile(b, 'old credits');
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 await writeFile(join(root, 'state/inbox/image-auto-harvester.json'), JSON.stringify({schema: 'jayt-image-harvest-v1', items: [{id: 'missing', kind: 'event'}]}));
 assert.equal((await runImageHarvester({root, now})).status, 'NEEDS_DATA');
 const status = JSON.parse(await readFile(join(root, 'state/V2-277.status.json')));
 assert.deepEqual(status.dependencies, [{id: 'missing', reason: 'IMAGE_SOURCE_LEDGER_ENTRY_MISSING'}]);
 assert.equal(status.reason, 'IMAGE_SOURCE_OR_RIGHTS_INCOMPLETE');
 assert.deepEqual(status.acquisitionFailures, status.dependencies);
 assert.equal(status.failures[0].reason, 'IMAGE_RECORD_MISSING_OR_DUPLICATE');
 assert.equal(await readFile(a, 'utf8'), JSON.stringify(registry));
 assert.equal(await readFile(b, 'utf8'), 'old credits');
 let count = 0;
 await assert.rejects(writeImageBundle([[a, {}], [b, {}]], {move: async (from, to) => {
  if (++count === 2) throw Error('injected disk failure');
  await (await import('node:fs/promises')).rename(from, to);
 }}));
 assert.equal(await readFile(a, 'utf8'), JSON.stringify(registry));
 assert.equal(await readFile(b, 'utf8'), 'old credits');
}));
test('live pending campaign rights records NEEDS_DATA before any acquisition and preserves outputs', async () => temp(async root => {
 const item = imageFixture(now).items[2];
 item.rights = {status: 'PENDING'};
 const input = {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [item]};
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 await mkdir(join(root, 'state/out'), {recursive: true});
 await writeFile(join(root, 'state/inbox/image-auto-harvester.json'), JSON.stringify(input));
 await writeFile(join(root, 'IMAGE_REGISTRY.json'), JSON.stringify(registry));
 await writeFile(join(root, 'state/out/photo-credits.json'), 'accepted credits');
 let acquisitions = 0;
 const result = await runImageHarvester({root, now, discover: async () => { acquisitions++; throw Error('MUST_NOT_ACQUIRE'); }});
 assert.equal(result.status, 'NEEDS_DATA');
 assert.deepEqual(result.dependencies, [{id: item.id, reason: 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED'}]);
 assert.equal(acquisitions, 0);
 assert.equal(await readFile(join(root, 'IMAGE_REGISTRY.json'), 'utf8'), JSON.stringify(registry));
 assert.equal(await readFile(join(root, 'state/out/photo-credits.json'), 'utf8'), 'accepted credits');
 assert.equal(JSON.parse(await readFile(join(root, 'state/V2-277.status.json'))).status, 'NEEDS_DATA');
}));

test('incomplete, expired or mismatched approved campaign evidence needs data before acquisition or redirects', async () => temp(async root => {
 const original = imageFixture(now).items[2];
 await mkdir(join(root, 'state/inbox'), {recursive: true});
 await mkdir(join(root, 'state/out'), {recursive: true});
 await writeFile(join(root, 'IMAGE_REGISTRY.json'), JSON.stringify(registry));
 await writeFile(join(root, 'state/out/photo-credits.json'), 'accepted credits');
 const changes = [{evidenceUrl: undefined}, {evidenceUrl: 'http://example.org/terms'},
  {reviewedBy: ' '}, {reviewedBy: {}}, {reviewedAt: undefined},
  {reviewedAt: new Date(now + 1).toISOString()}, {expiresAt: new Date(now).toISOString()},
  {campaignId: undefined}, {campaignId: 'wrong-campaign'}];
 for (const change of changes) {
  const item = {...original, rights: {...original.rights, ...change}};
  await writeFile(join(root, 'state/inbox/image-auto-harvester.json'), JSON.stringify({
   schema: 'jayt-image-harvest-v1', fixtureOnly: false, items: [item]
  }));
  const forbidden = async () => { assert.fail('unreviewed campaign must not acquire or follow links'); };
  const result = await runImageHarvester({root, now, discover: forbidden, transport: forbidden});
  assert.equal(result.status, 'NEEDS_DATA');
  assert.deepEqual(result.dependencies, [{id: item.id, reason: 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED'}]);
  assert.equal(result.rollback, true);
  assert.equal(await readFile(join(root, 'IMAGE_REGISTRY.json'), 'utf8'), JSON.stringify(registry));
  assert.equal(await readFile(join(root, 'state/out/photo-credits.json'), 'utf8'), 'accepted credits');
 }
}));
