import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assessFeedImage, processImageFeed} from '../scripts/image-fetch-host.mjs';
import {harvestImages} from '../scripts/image-auto-harvester.mjs';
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
