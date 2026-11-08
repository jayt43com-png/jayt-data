import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdtemp, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {analyzeRaster, rankImages, pickFeedImages, duplicateImages, hashDistance, feedImagePolicy} from '../lib/image-picker.mjs';
import {decodeImage, decodePng, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';
import {gateFeedImages} from '../lib/feed-image-gate.mjs';
import {processImageFeed, runImageFetch, allowedImageUrl} from '../scripts/image-fetch-host.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const root = new URL('../fixtures/image-picker/', import.meta.url), now = Date.parse('2026-11-08T01:00:00Z');
const input = JSON.parse(await readFile(new URL('feed.json', root), 'utf8'));
const labels = JSON.parse(await readFile(new URL('labels.json', root), 'utf8'));
const imageUrl = name => 'https://cf.shopee.vn/file/jayt-fixture-' + name + '.png';
const measurements = new Map();
for (const name of new Set([...labels.cases.flatMap(c => c.images), ...labels.duplicatePairs.flat()])) {
 const bytes = await readFile(new URL(name + '.png', root));
 measurements.set(imageUrl(name), analyzeRaster(await decodeImage(bytes, {decoder: null}), {byteLength: bytes.length, contentHash: createHash('sha256').update(bytes).digest('hex')}));
}
const options = {now, measurements, fixtureOnly: true};
const product = input.products[0], clean = measurements.get(imageUrl('clean-a'));
const temp = async fn => {
 const dir = await mkdtemp(join(process.cwd(), '.tmp-image-picker-'));
 try { return await fn(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};

test('diagnostic labels: at least 90% correct choices, including second and third images', () => {
 let correct = 0;
 for (const c of labels.cases) {
  const result = rankImages(c.images.map(name => imageUrl(name)), {measurements});
  if (result.selected.url === imageUrl(c.expected)) correct++;
  assert.equal(result.selected.url, imageUrl(c.expected), c.id);
 }
 assert.ok(correct / labels.cases.length >= .9);
 process.stdout.write(`Diagnostic choices: ${correct}/${labels.cases.length}; synthetic, not a real-feed benchmark.\n`);
});
test('top-edge color bands, black bands and white text strips are flagged from pixels', () => {
 for (const name of ['band-a', 'band-black', 'band-white']) assert.ok(measurements.get(imageUrl(name)).topBandRatio >= .035, name);
 assert.equal(clean.topBandRatio, 0);
 assert.ok(clean.whiteRatio > .25 && clean.whiteRatio < .92);
});
test('all labelled duplicate pairs are flagged; different diagnostic objects remain distinct', () => {
 for (const [a, b] of labels.duplicatePairs) assert.ok(duplicateImages({...measurements.get(imageUrl(a)), url: imageUrl(a)}, {...measurements.get(imageUrl(b)), url: imageUrl(b)}), a + '/' + b);
 for (const [a, b] of labels.distinctPairs) assert.equal(duplicateImages({...measurements.get(imageUrl(a)), url: imageUrl(a)}, {...measurements.get(imageUrl(b)), url: imageUrl(b)}), null);
 assert.equal(hashDistance(clean.perceptualHash, clean.perceptualHash), 0);
 assert.equal(hashDistance(null, null), Infinity);
 assert.equal(duplicateImages({url: 'same'}, {url: 'same'}), 'SAME_URL');
 assert.equal(measurements.get(imageUrl('blank')).perceptualHash, null);
});
test('perceptual match catches re-encoded bytes, resized pixels and brightness changes', () => {
 for (const name of ['duplicate-a', 'resized-a', 'bright-a']) {
  const other = measurements.get(imageUrl(name));
  assert.notEqual(other.contentHash, clean.contentHash);
  assert.ok(hashDistance(clean.perceptualHash, other.perceptualHash) <= 6, name);
 }
});
test('URL-only candidates remain metadata-only; local pixels override misleading feed hints', () => {
 const metadata = rankImages([{url: imageUrl('band-a'), width: 900, height: 900}, {url: imageUrl('clean-a'), width: 640, height: 640}]);
 assert.equal(metadata.selected.url, imageUrl('band-a'));
 assert.equal(metadata.selected.measurement, 'FEED_METADATA');
 assert.equal(metadata.selected.perceptualHash, null);
 const scored = rankImages([{url: imageUrl('band-a'), width: 900, height: 900, topBandRatio: 0}, imageUrl('clean-a')], {measurements});
 assert.equal(scored.selected.url, imageUrl('clean-a'));
 assert.equal(rankImages([imageUrl('clean-a')]).selected.reasons[0], 'DIMENSIONS_UNKNOWN');
 assert.equal(rankImages([]).selected, null);
 assert.equal(rankImages(['javascript:alert(1)']).selected, null);
});
test('feed metadata signals affect resolution, aspect ratio, file size and top-band preference', () => {
 const images = [
  {url: imageUrl('a'), width: 800, height: 800, topBandRatio: .12},
  {url: imageUrl('b'), width: 640, height: 640, byteLength: 50000, whiteRatio: .7},
  {url: imageUrl('c'), width: 64, height: 64, byteLength: 1000},
  {url: imageUrl('d'), width: 900, height: 100}
 ];
 assert.equal(rankImages(images).selected.index, 1);
});
test('SKU and block duplicates are flagged on both selected records', () => {
 const result = pickFeedImages(input.products, options);
 assert.equal(result.duplicates.length, 3);
 for (const image of result.registry.images.filter(i => i.productId !== '900003')) assert.equal(image.quality.duplicate, true);
 assert.equal(result.registry.images.find(i => i.productId === '900003').quality.duplicate, false);
 assert.equal(result.selections[0].selected.index, 1);
 assert.equal(result.selections[2].selected.index, 1);
});
test('a clean distinct alternative prevents reuse across blocks without selecting a bad strip', () => {
 const a = {...product, images: [imageUrl('clean-a')]};
 const b = {...product, block: 'other', images: [imageUrl('duplicate-a'), imageUrl('clean-b'), imageUrl('band-a')]};
 const result = pickFeedImages([a, b], options);
 assert.equal(result.selections[1].selected.index, 1);
 assert.equal(result.registry.images.every(i => !i.quality.duplicate), true);
 const heldDuplicate = pickFeedImages([a, {...b, images: [imageUrl('duplicate-a'), imageUrl('band-a')]}], options);
 assert.equal(heldDuplicate.selections[1].selected.index, 0);
 assert.equal(heldDuplicate.registry.images.every(i => i.quality.duplicate), true);
});
test('official feed provenance, campaign, image permission and matching JayT affiliate are required', () => {
 assert.equal(feedImagePolicy(product, {now}).status, 'ELIGIBLE');
 for (const patch of [{feed: {...product.feed, official: false}}, {feed: {...product.feed, type: 'scraped'}},
  {feed: {...product.feed, campaignId: 'wrong'}}, {feed: {...product.feed, source_url: 'https://example.invalid/datafeeds'}},
  {feed: {...product.feed, observed_at: '2026-11-09T00:00:00Z'}},
  {aff_link: product.product_url}, {aff_link: product.aff_link.replace('7056405346456083290', '123')},
  {product_url: 'https://shopee.vn/product/800001/999999'}, {platform: 'shopee-direct'}]) {
  const result = pickFeedImages([{...product, ...patch}], options);
  assert.equal(result.selections[0].policy.status, 'HELD', JSON.stringify(patch));
  assert.equal(result.registry.images.length, 0);
 }
});
test('registry is idempotent, keeps existing feed declarations and unrelated image records', () => {
 const registry = {schema: 'jayt-image-registry-v1', feeds: [{provider: 'existing'}], images: [{id: 'unrelated', type: 'owned-photo'}]};
 const before = JSON.stringify({registry, input});
 const result = pickFeedImages(input.products, {...options, registry});
 assert.equal(result.registry.images.length, 5);
 const replay = pickFeedImages(input.products, {...options, registry: result.registry});
 assert.deepEqual(replay.registry, result.registry);
 assert.deepEqual(result.registry.feeds, registry.feeds);
 assert.equal(JSON.stringify({registry, input}), before);
 for (const image of result.registry.images.slice(1)) {
  assert.equal(image.type, 'feed'); assert.equal(image.attributionDisplay, 'none');
  assert.equal(image.publication, 'HELD_FIXTURE'); assert.equal(image.rightsReview, 'PENDING_CAMPAIGN_TERMS_REVIEW');
  assert.equal(image.affiliateUrl, input.products.find(p => p.id === image.productId).aff_link);
 }
});
test('local inventory gate passes the generated registry and rejects tampered rights, sources and holds', () => {
 const result = pickFeedImages(input.products, options);
 assert.equal(gateFeedImages(result.registry, input, {now}).status, 'PASS');
 assert.equal(gateFeedImages(result.registry, input, {now}).publication, 'HELD');
 for (const patch of [{url: imageUrl('outside-feed')}, {affiliateUrl: product.product_url}, {campaignId: 'wrong'},
  {attributionDisplay: 'overlay'}, {publication: 'PUBLISHED'}, {fixtureOnly: false}, {aiGenerated: true}]) {
  const broken = structuredClone(result.registry); Object.assign(broken.images[0], patch);
  assert.equal(gateFeedImages(broken, input, {now}).status, 'HELD');
 }
 assert.equal(gateFeedImages({schema: 'jayt-image-registry-v1', images: []}, input, {now}).status, 'HELD');
});
test('a changed or newly held placement replaces its previous generated record, keeping other blocks', () => {
 const original = pickFeedImages(input.products, options).registry;
 const changed = {...product, images: [imageUrl('clean-b')]};
 const updated = pickFeedImages([changed], {...options, registry: original}).registry;
 assert.equal(updated.images.length, original.images.length);
 assert.equal(updated.images.find(i => i.productId === product.id && i.block === product.block).url, imageUrl('clean-b'));
 assert.ok(updated.images.some(i => i.block === 'saved'));
 const held = pickFeedImages([{...changed, aff_link: changed.product_url}], {...options, registry: updated}).registry;
 assert.equal(held.images.length, original.images.length - 1);
 assert.ok(!held.images.some(i => i.productId === product.id && i.block === product.block));
});

test('inventory gate rejects missing placements, extra images in a slot and hidden duplicate flags', () => {
 const registry = pickFeedImages(input.products, options).registry;
 const partial = structuredClone(registry); partial.images.splice(0, 1);
 assert.ok(gateFeedImages(partial, input, {now}).failures.some(f => f.reason === 'FEED_IMAGE_RECORD_MISSING'));
 const extra = structuredClone(registry); extra.images.push({...extra.images[0], id: 'another-record'});
 assert.ok(gateFeedImages(extra, input, {now}).failures.some(f => f.reason === 'MULTIPLE_IMAGES_FOR_PLACEMENT'));
 const hidden = structuredClone(registry); hidden.images[0].quality.duplicate = false;
 assert.ok(gateFeedImages(hidden, input, {now}).failures.some(f => f.reasons?.includes('IMAGE_DUPLICATE_FLAG_MISMATCH')));
 const invented = structuredClone(registry); invented.images.find(i => i.productId === '900003').quality.duplicate = true;
 assert.equal(gateFeedImages(invented, input, {now}).status, 'HELD');
 const invalidScore = structuredClone(registry); invalidScore.images[0].quality.score = null;
 assert.equal(gateFeedImages(invalidScore, input, {now}).status, 'HELD');
});

test('inventory gate holds malformed contracts instead of throwing or passing an unrelated payload', () => {
 const registry = pickFeedImages(input.products, options).registry;
 for (const broken of [{...input, schema: 'other'}, {...input, products: [null]},
  {...input, products: [{...product, images: null}]}]) assert.equal(gateFeedImages(registry, broken, {now}).status, 'HELD');
 assert.equal(gateFeedImages({...registry, images: [null]}, input, {now}).status, 'HELD');
});
test('fixture pipeline decodes real local files and cannot call any transport', async () => {
 const result = await processImageFeed(input, {fixtureRoot: fileURLToPath(root), now, decoder: null,
  transport() { throw Error('FIXTURE_NETWORK_FORBIDDEN'); }});
 assert.equal(result.failures.length, 0); assert.equal(result.measuredImages, 7);
 assert.equal(result.mode, 'FIXTURE'); assert.equal(result.duplicates.length, 3);
 assert.equal(gateFeedImages(result.registry, input, {now}).status, 'PASS');
});
test('fixture traversal, corrupt data and one failed image retain useful alternatives and reasons', async () => {
 const copy = structuredClone(input); copy.products = [copy.products[0]];
 copy.products[0].images[0].fixtureFile = '../at-datafeed-shopee.sample.json';
 const result = await processImageFeed(copy, {fixtureRoot: fileURLToPath(root), now, decoder: null});
 assert.equal(result.failures[0].reason, 'IMAGE_FIXTURE_PATH_OUTSIDE_ROOT');
 assert.equal(result.selections[0].selected.index, 1);
 await assert.rejects(decodeImage(Buffer.from('<html>not an image</html>')), /IMAGE_FORMAT_UNSUPPORTED/);
 await assert.rejects(decodeImage(Buffer.alloc(MAX_IMAGE_BYTES + 1)), /IMAGE_BYTES_LIMIT/);
 assert.throws(() => decodePng(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])), /IMAGE_PNG_INVALID/);
});
test('host CDN restrictions reject foreign hosts, credentials, HTTP and escaping redirects', async () => {
 for (const value of ['http://cf.shopee.vn/file/a', 'https://cf.shopee.vn.evil.invalid/a', 'https://u:p@cf.shopee.vn/a', 'https://127.0.0.1/a']) assert.equal(allowedImageUrl(value, 'shopee'), false);
 assert.equal(allowedImageUrl('https://down-vn.img.susercontent.com/file/a', 'shopee'), true);
 await temp(async dir => {
  const copy = structuredClone(input); copy.fixtureOnly = false; copy.products = [{...product, images: [imageUrl('clean-a')]}]; let calls = 0;
  const result = await processImageFeed(copy, {host: true, now, cacheDir: dir, transport: async () => { calls++; return new Response(null, {status: 302, headers: {location: 'http://127.0.0.1/private'}}); }});
  assert.equal(calls, 1); assert.equal(result.failures[0].reason, 'IMAGE_HOST_NOT_ALLOWED'); assert.equal(result.selections[0].selected, null);
 });
});
test('mock host downloads the first choice, rescoring a band then fetching image two, and reuses byte-identical cache', async () => {
 await temp(async dir => {
  const copy = structuredClone(input); copy.fixtureOnly = false; copy.products = [{...product, images: product.images.slice(0, 2)}];
  const calls = [], transport = async url => {
   calls.push(url); const name = url.includes('band-a') ? 'band-a' : 'clean-a';
   return new Response(await readFile(new URL(name + '.png', root)), {headers: {'content-type': 'image/png'}});
  };
  const result = await processImageFeed(copy, {host: true, now, cacheDir: dir, transport, decoder: null});
  assert.deepEqual(calls, copy.products[0].images.map(i => i.url));
  assert.equal(result.selections[0].selected.index, 1); assert.equal(result.measuredImages, 2);
  assert.equal(result.registry.images[0].publication, 'HELD_RIGHTS_AND_REDIRECT_REVIEW');
  const replay = await processImageFeed(copy, {host: true, now, cacheDir: dir, transport() { throw Error('CACHE_MUST_PREVENT_DOWNLOAD'); }, decoder: null});
  assert.equal(replay.failures.length, 0); assert.deepEqual(replay.registry, result.registry);
  const cachedFile = join(dir, createHash('sha256').update(imageUrl('clean-a')).digest('hex') + '.image');
  assert.deepEqual(await readFile(cachedFile), await readFile(new URL('clean-a.png', root)));
 });
});
test('host failures retain reasons and try the next feed image; wrong MIME and oversized downloads never become records', async () => {
 await temp(async dir => {
  const copy = structuredClone(input); copy.fixtureOnly = false; copy.products = [{...product, images: product.images.slice(0, 2)}];
  for (const response of [() => new Response('not image', {headers: {'content-type': 'text/html'}}),
   () => new Response('x', {headers: {'content-type': 'image/png', 'content-length': String(MAX_IMAGE_BYTES + 1)}}),
   () => new Response(Buffer.alloc(MAX_IMAGE_BYTES + 1), {headers: {'content-type': 'image/png'}})]) {
   const result = await processImageFeed(copy, {host: true, now, cacheDir: dir, transport: async url => url.includes('band-a') ? response() : new Response(await readFile(new URL('clean-a.png', root)), {headers: {'content-type': 'image/png'}}), decoder: null});
   assert.equal(result.failures.length, 1); assert.equal(result.selections[0].selected.index, 1);
  }
 });
});
test('explicit fixture/host separation and live-registry protection cannot be bypassed', async () => {
 await assert.rejects(processImageFeed(input, {host: true, now}), /EXPLICIT_HOST_OR_FIXTURE_REQUIRED/);
 await assert.rejects(processImageFeed({...input, fixtureOnly: false}, {fixtureRoot: fileURLToPath(root), now}), /EXPLICIT_HOST_OR_FIXTURE_REQUIRED/);
 await assert.rejects(runImageFetch({fixtureFile: fileURLToPath(new URL('feed.json', root)), outputFile: 'IMAGE_REGISTRY.json', now}), /IMAGE_FIXTURE_CANNOT_OVERWRITE_REGISTRY/);
 await temp(async dir => {
  const outputFile = join(dir, 'selection.json');
  const result = await runImageFetch({fixtureFile: fileURLToPath(new URL('feed.json', root)), outputFile, now, decoder: null});
  assert.ok((await stat(outputFile)).size > 0); assert.equal(JSON.parse(await readFile(outputFile, 'utf8')).mode, 'FIXTURE');
  assert.equal(result.registry.feeds[0].provider, 'TIKI_ACCESSTRADE');
 });
});
