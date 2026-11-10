import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assessFeedImage, processImageFeed} from '../scripts/image-fetch-host.mjs';
import {harvestImages, runImageHarvester, gateHarvestImages} from '../scripts/image-auto-harvester.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';
import {imageFixture, fixtureDiscover} from '../fixtures/image-auto-harvester.sample.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/v2-359/quality.json', import.meta.url)));
const root = new URL('../fixtures/image-picker/', import.meta.url);
const input = JSON.parse(await readFile(new URL('feed.json', root)));
const now = Date.parse(fixture.observed_at) + 3600000;
const image = name => ({url: `https://cf.shopee.vn/file/${name}.png`, fixtureFile: `${name}.png`});
const product = names => ({...input.products[0], images: names.map(image)});
const run = products => processImageFeed({...input, products}, {fixtureRoot: fileURLToPath(root), now, decoder: null,
 transport() { throw Error('NETWORK_FORBIDDEN'); }});
const pixels = {width: 480, height: 480, whiteRatio: .979, topBandRatio: .034,
 measurement: 'LOCAL_PIXELS', byteLength: 5000, contentHash: 'a'.repeat(64), perceptualHash: '0000000000000000'};

test('quality: white, small and band fixtures -> rejected with reasons; good retained', async () => {
 const result = await run([product([...fixture.bad, fixture.good])]);
 const selection = result.selections[0];
 assert.equal(selection.selected.url, image(fixture.good).url);
 for (const [index, reason] of ['WHITE_BACKGROUND', 'LOW_RESOLUTION', 'TOP_BAND_SUSPECT'].entries()) {
  assert.ok(selection.media.rejected.find(entry => entry.url === image(fixture.bad[index]).url).reasons.includes(reason));
 }
 assert.equal(result.registry.images[0].url, image(fixture.good).url);
});

test('quality: only bad fixtures or no candidates -> no registry image, fallback preserved', async () => {
 for (const names of [fixture.bad, []]) {
  const result = await run([product(names)]);
  assert.equal(result.selections[0].selected, null);
  assert.deepEqual(result.registry.images, []);
  assert.equal(result.selections[0].media.rejected.length, names.length);
 }
});

test('quality: exact boundaries and missing measurements -> strict rejection', () => {
 assert.equal(assessFeedImage(image('good'), pixels).eligible, true);
 for (const patch of [{width: 479}, {height: 479}, {whiteRatio: .98}, {topBandRatio: .035}, {width: undefined}, {whiteRatio: undefined}]) {
  assert.equal(assessFeedImage(image('bad'), {...pixels, ...patch}).eligible, false, JSON.stringify(patch));
 }
 assert.equal(assessFeedImage({...image('hint'), ...pixels}, null).eligible, false);
});

test('duplicates: same shelf -> later duplicate rejected and distinct alternative retained', async () => {
 const first = product([fixture.good]);
 const second = {...product([fixture.duplicate, fixture.alternative]), id: '900002',
  product_url: input.products[1].product_url, aff_link: input.products[1].aff_link};
 const result = await run([first, second]);
 assert.equal(result.selections[0].selected.url, image(fixture.good).url);
 assert.equal(result.selections[1].selected.url, image(fixture.alternative).url);
 assert.deepEqual(result.selections[1].media.rejected[0].reasons, ['DUPLICATE_IMAGE']);
 const allDuplicate = await run([first, {...second, images: [image(fixture.duplicate)]}]);
 assert.equal(allDuplicate.selections[1].selected, null);
 assert.equal(allDuplicate.registry.images.some(entry => entry.productId === second.id), false);
 const otherShelf = await run([first, {...second, block: 'another-shelf', images: [image(fixture.duplicate)]}]);
 assert.equal(otherShelf.selections[1].selected.url, image(fixture.duplicate).url);
});

test('duplicates: perceptual distance six inclusive, seven exclusive and exact bytes -> correct decisions', () => {
 const previous = [{...pixels, url: image('other').url, contentHash: 'b'.repeat(64)}];
 assert.equal(assessFeedImage(image('new'), {...pixels, perceptualHash: '000000000000003f'}, previous).eligible, false);
 assert.equal(assessFeedImage(image('new'), {...pixels, perceptualHash: '000000000000007f'}, previous).eligible, true);
 assert.equal(assessFeedImage(image('new'), pixels, [{...previous[0], contentHash: pixels.contentHash}]).eligible, false);
});

test('quality: missing SKU proof -> held without fetching even good images', async () => {
 const result = await run([{...product([fixture.good]), aff_link: null}]);
 assert.equal(result.selections[0].selected, null);
 assert.equal(result.measuredImages, 0);
 assert.deepEqual(result.registry.images, []);
});

test('load: twenty failed candidates -> next product processed; foreign host never fetched', async () => {
 const cacheDir = await mkdtemp(join(tmpdir(), 'v2-359-'));
 try {
  const bad = product(Array.from({length: 20}, (_, i) => `bad-${i}`));
  const good = {...input.products[1], images: [image(fixture.good)]};
  const foreign = {...input.products[2], images: [{url: 'https://foreign.invalid/image.png'}]};
  const calls = [];
  const result = await processImageFeed({...input, fixtureOnly: false, products: [bad, good, foreign]}, {
   host: true, cacheDir, now, decoder: null, transport: async url => {
    calls.push(url);
    assert.equal(new URL(url).hostname, 'cf.shopee.vn');
    return url === image(fixture.good).url
     ? new Response(await readFile(new URL(`${fixture.good}.png`, root)), {headers: {'content-type': 'image/png'}})
     : new Response(null, {status: 503});
   }
  });
  assert.equal(result.selections[0].selected, null);
  assert.equal(result.selections[0].media.rejected.length, bad.images.length);
  assert.equal(result.selections[1].selected.url, image(fixture.good).url);
  assert.deepEqual(result.selections[2].media.rejected[0].reasons, ['IMAGE_HOST_NOT_ALLOWED']);
  assert.equal(calls.length, bad.images.length + good.images.length);
 } finally { await rm(cacheDir, {recursive: true, force: true}); }
});

test('scheduled harvester: feed pixels use shared gate and retain rejected reasons', async () => {
 const item = imageFixture(now).items.find(entry => entry.kind === 'deal');
 item.product.images = [image('blank'), image(fixture.good)].map(entry => ({...entry, aiGenerated: false}));
 const result = await harvestImages({schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: [item]}, {
  registry: {schema: 'jayt-image-registry-v1', images: []}, now, decoder: null, discover: fixtureDiscover,
  transport: async url => new Response(await readFile(new URL(new URL(url).pathname.split('/').pop(), root)), {headers: {'content-type': 'image/png'}})
 });
 assert.equal(result.registry.images[0].url, image(fixture.good).url);
 assert.deepEqual(result.registry.images[0].media.rejected[0].reasons, ['WHITE_BACKGROUND']);
 assert.equal(result.gate.status, 'PASS');
});

const scheduledInput = (names, at = now) => {
 const item = imageFixture(at).items.find(entry => entry.kind === 'book');
 item.product.images = names.map(name => ({...image(name), aiGenerated: false}));
 return {schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: [item]};
};
const scheduledOptions = at => ({registry: {schema: 'jayt-image-registry-v1', images: []}, now: at,
 decoder: null, discover: fixtureDiscover, transport: async url => new Response(
  await readFile(new URL(new URL(url).pathname.split('/').pop(), root)), {headers: {'content-type': 'image/png'}})});

test('scheduled rejection: only bad pixels replace old registry image and suppress raw snapshot image', async () => {
 const input = scheduledInput(fixture.bad, snapshotNow), options = scheduledOptions(snapshotNow);
 const old = await harvestImages(scheduledInput([fixture.good], snapshotNow), options);
 const result = await harvestImages(input, {...options, registry: old.registry});
 assert.equal(result.gate.status, 'PASS');
 assert.equal(result.registry.images.some(record => record.itemId === input.items[0].id), false);
 assert.deepEqual(result.registry.rejections[0].media.rejected.map(entry => entry.reasons[0]),
  ['WHITE_BACKGROUND', 'LOW_RESOLUTION', 'TOP_BAND_SUSPECT']);
 const sample = await snapshotSample();
 const row = sample.books.records[0];
 row.id = input.items[0].id; row.platform = 'shopee';
 row.image_url = image(fixture.bad[0]).url;
 const snapshot = buildSnapshot({...sample, imageHarvest: input, imageRegistry: result.registry}, {now: snapshotNow, allowFixtures: true});
 const item = snapshot.shelves.find(shelf => shelf.id === 'books').items.find(item => item.id === 'shopee:' + row.id);
 assert.ok(item);
 assert.equal(item.image, null);
 assert.ok(item.goPath);
 const recovered = await harvestImages(scheduledInput([fixture.good], snapshotNow), {...options, registry: result.registry});
 assert.deepEqual(recovered.registry.rejections, []);
 assert.equal(recovered.registry.images[0].url, image(fixture.good).url);
});

test('scheduled rejection: missing candidates or rights -> held without rejection exemption', async () => {
 for (const patch of [{images: []}, {aff_link: null}]) {
  const input = scheduledInput(fixture.bad);
  Object.assign(input.items[0].product, patch);
  const result = await harvestImages(input, scheduledOptions(now));
  assert.equal(result.gate.status, 'HELD');
  assert.deepEqual(result.registry.rejections, []);
 }
});

test('scheduled rejection: missing or foreign rejection evidence -> held', async () => {
 const input = scheduledInput([fixture.bad[0]]);
 const result = await harvestImages(input, scheduledOptions(now));
 for (const patch of [{media: {rejected: []}}, {platform: 'tiki'}, {media: {rejected: [{url: image('foreign').url, reasons: ['WHITE_BACKGROUND']}]}}]) {
  const registry = structuredClone(result.registry);
  Object.assign(registry.rejections[0], patch);
  assert.equal(gateHarvestImages(registry, input, {now}).status, 'HELD');
 }
});

test('scheduled rejection load: twenty bad candidates -> next distinct product retained', async () => {
 const input = scheduledInput(Array(20).fill(fixture.bad[0]));
 const second = imageFixture(now).items.filter(item => item.kind === 'book')[1];
 second.product.images = [{...image(fixture.good), aiGenerated: false}];
 input.items.push(second);
 const result = await harvestImages(input, scheduledOptions(now));
 assert.equal(result.gate.status, 'PASS');
 assert.equal(result.registry.rejections[0].media.rejected.length, 20);
 assert.equal(result.registry.images[0].itemId, second.id);
});

for (const [label, blocks, alternative, expected] of [
 ['missing block', [undefined, undefined], false, null],
 ['null default boundary', [undefined, null], false, null],
 ['distinct shelf', ['one', 'two'], false, fixture.duplicate],
 ['valid alternative', [undefined, undefined], true, fixture.alternative]
]) test('scheduled duplicates: ' + label + ' -> correct selected image', async () => {
 const input = scheduledInput([fixture.good]);
 const second = imageFixture(now).items.filter(item => item.kind === 'book')[1];
 second.product.images = [fixture.duplicate, ...(alternative ? [fixture.alternative] : [])]
  .map(name => ({...image(name), aiGenerated: false}));
 input.items[0].product.block = blocks[0]; second.product.block = blocks[1];
 input.items.push(second);
 const result = await harvestImages(input, scheduledOptions(now));
 assert.equal(result.gate.status, 'PASS');
 assert.equal(result.registry.images.find(record => record.itemId === second.id)?.url ?? null, expected ? image(expected).url : null);
 if (!expected) assert.deepEqual(result.registry.rejections[0].media.rejected[0].reasons, ['DUPLICATE_IMAGE']);
});

test('scheduled writer: duplicate-only items persist rejection metadata instead of rolling back inventory', async () => {
 const directory = await mkdtemp(join(tmpdir(), 'v2-359-writer-'));
 try {
  const result = await runImageHarvester({root: directory, fixture: true, now, decoder: null});
  assert.equal(result.status, 'READY_OFFLINE');
  const registry = JSON.parse(await readFile(join(directory, 'state/cloud-fixtures/images/IMAGE_REGISTRY.json')));
  assert.ok(registry.rejections.length > 0);
  assert.ok(registry.rejections.every(record => !registry.images.some(image => image.itemId === record.itemId)));
 } finally { await rm(directory, {recursive: true, force: true}); }
});

for (const [label, shelf, kind, merchant, patch, rejected] of [
 ['quick deal', 'quick-picks', 'deal', false, {}, true],
 ['quick book via merchant', 'quick-picks', 'book', true, {}, true],
 ['book via merchant', 'books', 'book', true, {}, true],
 ['different SKU', 'quick-picks', 'deal', true, {itemId: 'another-sku'}, false],
 ['different platform', 'quick-picks', 'deal', true, {platform: 'tiki'}, false],
 ['different kind', 'quick-picks', 'deal', true, {kind: 'event'}, false],
 ['no rejection evidence', 'quick-picks', 'deal', true, {media: {rejected: []}}, false],
 ['normalized merchant', 'quick-picks', 'book', ' Shopee ', {}, true]
]) test('snapshot rejection: ' + label + ' -> only matching product loses its image', async () => {
 const input = scheduledInput([fixture.bad[0]], snapshotNow);
 input.items[0].kind = kind;
 const result = await harvestImages(input, scheduledOptions(snapshotNow));
 assert.equal(result.gate.status, 'PASS');
 const sample = await snapshotSample();
 const row = shelf === 'books' ? sample.books.records[0] : sample.quickPicks.records[0];
 row.kind = kind;
 row.id = input.items[0].id;
 row.platform = shelf === 'books' ? 'tiki' : 'shopee';
 result.registry.rejections[0].platform = row.platform;
 if (merchant) { row.merchant = typeof merchant === 'string' ? merchant : row.platform; delete row.platform; }
 row.image_url = image(fixture.bad[0]).url;
 // An independently valid registry entry must not revive a rejected feed image.
 const registered = {url: row.image_url, sourceUrl: row.source_url ?? row.product_url,
  observedAt: new Date(snapshotNow).toISOString(), aiGenerated: false,
  license: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY', quality: {...pixels, sharpness: 100}};
 sample.imageRegistry = {schema: 'jayt-image-registry-v1', images: [registered]};
 result.registry.images.push(registered);
 const find = snapshot => snapshot.shelves.find(entry => entry.id === shelf).items.find(item => item.id.endsWith(':' + row.id));
 const baseline = find(buildSnapshot(sample, {now: snapshotNow, allowFixtures: true}));
 assert.ok(baseline);
 assert.equal(baseline.image, row.image_url);
 Object.assign(result.registry.rejections[0], patch);
 const item = find(buildSnapshot({...sample, imageHarvest: input, imageRegistry: result.registry}, {now: snapshotNow, allowFixtures: true}));
 assert.ok(item);
 assert.equal(item.image, rejected ? null : row.image_url);
 assert.equal(item.goPath, baseline.goPath);
 assert.equal(item.statusReason, baseline.statusReason);
});

for (const kind of ['deal', 'book']) test('snapshot quality: good ' + kind + ' -> quick pick retains selected image', async () => {
 const input = scheduledInput([fixture.bad[0], fixture.good], snapshotNow);
 input.items[0].kind = kind;
 const result = await harvestImages(input, scheduledOptions(snapshotNow));
 assert.equal(result.gate.status, 'PASS');
 const sample = await snapshotSample(), row = sample.quickPicks.records[0];
 row.kind = kind;
 row.id = input.items[0].id; row.platform = 'shopee';
 row.image_url = image(fixture.bad[0]).url;
 const snapshot = buildSnapshot({...sample, imageHarvest: input, imageRegistry: result.registry}, {now: snapshotNow, allowFixtures: true});
 const item = snapshot.shelves.find(entry => entry.id === 'quick-picks').items.find(item => item.id === 'shopee:' + row.id);
 assert.ok(item);
 assert.equal(item.image, image(fixture.good).url);
});

for (const approved of [true, false]) for (const kind of ['deal', 'book']) {
 for (const mismatch of ['platform', 'kind', 'missing kind']) test(`snapshot identity: ${approved ? 'approved' : 'rejected'} ${kind}, different ${mismatch} -> raw image retained`, async () => {
  const input = scheduledInput([approved ? fixture.good : fixture.bad[0]], snapshotNow);
  input.items[0].kind = kind;
  const result = await harvestImages(input, scheduledOptions(snapshotNow));
  assert.equal(result.gate.status, 'PASS');
  const sample = await snapshotSample(), row = sample.quickPicks.records[0];
  row.id = input.items[0].id;
  row.kind = mismatch === 'kind' ? (kind === 'book' ? 'deal' : 'book') : kind;
  if (mismatch === 'missing kind') delete row.kind;
  row.platform = mismatch === 'platform' ? 'tiki' : 'shopee';
  row.image_url = 'https://salt.tikicdn.com/TESTONLY.jpg';
  // Unrelated harvest decisions preserve an image only with valid registry proof.
  result.registry.images.push({url: row.image_url, sourceUrl: row.source_url ?? row.product_url,
   observedAt: new Date(snapshotNow).toISOString(), aiGenerated: false,
   license: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY', quality: {...pixels, sharpness: 100}});
  const snapshot = buildSnapshot({...sample, imageHarvest: input, imageRegistry: result.registry}, {now: snapshotNow, allowFixtures: true});
  const item = snapshot.shelves.find(entry => entry.id === 'quick-picks').items.find(item => item.id === row.platform + ':' + row.id);
  assert.ok(item);
  assert.equal(item.image, row.image_url);
 });
}
