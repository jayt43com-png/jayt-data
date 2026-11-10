import assert from 'node:assert/strict';
import {test} from 'node:test';
import {validateRegistryEntry, creditsFor} from '../lib/image-registry.mjs';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {buildSnapshot, runBuildSnapshot} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now as snapshotNow} from '../fixtures/site-snapshot.sample.mjs';

const now = Date.parse('2026-11-10T00:00:00Z');
const quality = {width: 720, height: 720, whiteRatio: .5, topBandRatio: 0, sharpness: 100,
 contentHash: 'a'.repeat(64), perceptualHash: '0123456789abcdef'};
const good = {url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Photo.jpg',
 sourceUrl: 'https://commons.wikimedia.org/wiki/File:Photo.jpg', observedAt: new Date(now).toISOString(),
 license: 'CC BY-SA 4.0', creator: 'Nguyễn Văn An', aiGenerated: false, quality, title: 'Quán cà phê Đà Nẵng'};
const validate = patch => validateRegistryEntry({...good, ...patch}, {now});
const fails = (patch, reason) => {
 const result = validate(patch);
 assert.equal(result.valid, false);
 assert.ok(result.reasons.includes(reason), JSON.stringify(result));
};

test('entry: complete, missing, malformed and large invalid batches -> exact results', () => {
 assert.deepEqual(validate({}), {valid: true, reasons: []});
 for (const entry of [undefined, null, [], 0, 'image']) assert.deepEqual(validateRegistryEntry(entry, {now}), {valid: false, reasons: ['IMAGE_ENTRY_INVALID']});
 for (const key of Object.keys(good).filter(key => key !== 'title')) assert.equal(validate({[key]: undefined}).valid, false, key);
 assert.deepEqual(creditsFor(Array.from({length: 2000}, () => null), {now}), []);
});

test('aiGenerated: false -> valid; absent, truthy and false-like -> rejected', () => {
 assert.equal(validate({aiGenerated: false}).valid, true);
 for (const aiGenerated of [undefined, true, null, 0, 'false', [], {}]) fails({aiGenerated}, 'IMAGE_AI_FORBIDDEN');
});

test('observedAt: now and exactly 30 days -> valid; older, future and missing -> rejected', () => {
 for (const offset of [0, 1, 30 * 86400000]) assert.equal(validate({observedAt: new Date(now - offset).toISOString()}).valid, true);
 for (const offset of [-1, 30 * 86400000 + 1]) fails({observedAt: new Date(now - offset).toISOString()}, 'IMAGE_OBSERVATION_INVALID');
 for (const observedAt of [undefined, null, '', now, 'invalid', '2026-11-10', '2026-11-10T00:00:00',
  '2026-10-32T00:00:00Z', '2026-11-09T24:00:00Z', '2026/11/09']) fails({observedAt}, 'IMAGE_OBSERVATION_INVALID');
 for (const clock of [NaN, Infinity, '2026-11-10']) assert.equal(validateRegistryEntry(good, {now: clock}).valid, false);
});

test('license: supported CC labels and canonical URLs -> valid; absent, stock, NC and spoof -> rejected', () => {
 for (const type of ['BY', 'BY-SA']) for (const version of ['2.0', '2.5', '3.0', '4.0']) {
  assert.equal(validate({license: `CC ${type} ${version}`}).valid, true);
  assert.equal(validate({license: `https://creativecommons.org/licenses/${type.toLowerCase()}/${version}/`}).valid, true);
 }
 for (const license of [undefined, '', 'stock', 'All rights reserved', 'CC BY-NC 4.0', 'CC BY-ND 4.0', 'CC BY 5.0', 'https://creativecommons.org/publicdomain/zero/1.0/',
  'https://creativecommons.org.evil.test/licenses/by/4.0/', 'https://creativecommons.org/licenses/by/4.0/?fake=1']) fails({license}, 'IMAGE_LICENSE_INVALID');
});

test('creator: Vietnamese and multiple names -> preserved; empty and malformed -> rejected', () => {
 for (const creator of ['Nguyễn Văn An', 'An, Bình', ' Đặng Thị Ánh ']) {
  assert.equal(validate({creator}).valid, true);
  assert.equal(creditsFor([{...good, creator}], {now})[0].creator, creator.trim());
 }
 for (const creator of [undefined, null, '', '   ', [], {}]) fails({creator}, 'IMAGE_CREATOR_REQUIRED');
});

test('host: permitted feed subdomains and Commons -> valid; stock, suffix spoof and unsafe URLs -> rejected', () => {
 for (const url of ['https://salt.tikicdn.com/a.jpg', 'https://down-vn.img.susercontent.com/a.jpg',
  'https://p16.ibyteimg.com/a.jpg', 'https://img.lazcdn.com/a.jpg', good.url, 'https://live.staticflickr.com/a.jpg']) assert.equal(validate({url}).valid, true);
 for (const url of [undefined, 'https://images.unsplash.com/a.jpg', 'https://tikicdn.com.evil.test/a.jpg',
  'https://eviltikicdn.com/a.jpg', 'http://salt.tikicdn.com/a.jpg', '//salt.tikicdn.com/a.jpg',
  'https://u:p@salt.tikicdn.com/a.jpg', 'https://salt.tikicdn.com:123/a.jpg', 'https://salt.tikicdn.com/a.jpg#x']) fails({url}, 'IMAGE_HOST_NOT_ALLOWED');
});

test('source: HTTPS evidence -> valid; absent, credentialed, local and non-HTTPS -> rejected', () => {
 assert.equal(validate({sourceUrl: good.sourceUrl}).valid, true);
 for (const sourceUrl of [undefined, null, '', 'http://commons.wikimedia.org/a', 'javascript:alert(1)',
  'https://u:p@commons.wikimedia.org/a', 'https://127.0.0.1/a']) fails({sourceUrl}, 'IMAGE_SOURCE_REQUIRED');
});

test('metadata: real Vietnamese names -> valid; AI names and descriptions including encoded tokens -> rejected', () => {
 for (const name of ['Mai ở Đà Nẵng', 'Chai nước', 'Cà phê sáng']) assert.equal(validate({name}).valid, true);
 for (const field of ['name', 'title', 'description', 'creator']) for (const value of ['AI generated', 'Midjourney',
  'DALL-E', 'stable diffusion', 'Ảnh AI', 'tạo bởi AI', 'trí tuệ nhân tạo', 'synthetic image']) fails({[field]: value}, 'IMAGE_AI_METADATA');
 fails({url: 'https://salt.tikicdn.com/%61%69-generated.jpg'}, 'IMAGE_AI_METADATA');
});

test('quality: complete boundary measurements -> valid; missing, invalid and out of range -> rejected', () => {
 assert.equal(validate({quality: {...quality, width: 480, height: 480, whiteRatio: .979999, topBandRatio: .034999}}).valid, true);
 for (const patch of [{width: 479}, {height: 0}, {whiteRatio: .98}, {topBandRatio: .035}, {sharpness: 99},
  {contentHash: ''}, {perceptualHash: null}]) assert.equal(validate({quality: {...quality, ...patch}}).valid, false);
 for (const q of [undefined, null, {}, []]) assert.equal(validate({quality: q}).valid, false);
 assert.equal(validate({kind: 'venue', quality: {...quality, width: 719}}).valid, false);
 assert.equal(validate({kind: 'poster', quality: {...quality, width: 360, height: 540}}).valid, true);
});

test('permission: recorded official feed permission -> valid; missing permission or Commons without CC -> rejected', () => {
 for (const license of ['WRITTEN_PERMISSION', 'WRITTEN_PERMISSION_23_10', 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY']) {
  assert.equal(validate({url: 'https://salt.tikicdn.com/a.jpg', license, creator: undefined}).valid, true);
  fails({license}, 'IMAGE_HOST_NOT_ALLOWED');
 }
 fails({license: undefined}, 'IMAGE_LICENSE_INVALID');
});

test('creditsFor: valid CC -> exact creator, source and license; invalid and feed entries -> omitted', () => {
 assert.deepEqual(creditsFor([good], {now}), [{url: good.url, sourceUrl: good.sourceUrl, creator: good.creator,
  license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', title: good.title, attributionDisplay: 'info-icon'}]);
 assert.deepEqual(creditsFor([null, {...good, creator: ''}, {...good, aiGenerated: true},
  {...good, observedAt: '2020-01-01T00:00:00Z'}, {...good, url: 'https://salt.tikicdn.com/a.jpg', license: 'WRITTEN_PERMISSION'}], {now}), []);
});

test('creditsFor: duplicates -> one credit; distinct creators and licenses -> retained', () => {
 assert.equal(creditsFor([good, {...good}], {now}).length, 1);
 const entries = [good, {...good, creator: 'Bình'}, {...good, license: 'CC BY 4.0'}];
 assert.deepEqual(creditsFor(entries, {now}).map(row => row.creator), [good.creator, 'Bình', good.creator]);
 assert.deepEqual(creditsFor([], {now}), []);
 for (const entries of [undefined, null, {}]) assert.deepEqual(creditsFor(entries, {now}), []);
 assert.equal(creditsFor(Array(2000).fill(good), {now}).length, 1);
});

test('creditsFor: 2001 valid CC creators -> all retained; invalid entries still omitted', () => {
 const entries = Array.from({length: 2001}, (_, index) => ({...good, creator: `Creator ${index}`}));
 assert.deepEqual(creditsFor([...entries, {...good, creator: ''}], {now}).map(credit => credit.creator),
  entries.map(entry => entry.creator));
});

test('snapshot: valid flat registry image -> retained; invalid evidence -> image removed, action retained', async () => {
 const input = await snapshotSample();
 const event = input.entertainment.events[0];
 event.image_url = good.url;
 const entry = {...good, observedAt: new Date(snapshotNow).toISOString()};
 input.imageRegistry = {schema: 'jayt-image-registry-v1', images: [entry]};
 const item = () => buildSnapshot(input, {now: snapshotNow, allowFixtures: true}).shelves
  .find(shelf => shelf.id === 'danang-events').items.find(row => row.id.endsWith(':' + event.id));
 const accepted = item();
 assert.equal(accepted.image, good.url);
 assert.ok(accepted.goPath?.startsWith('/go/'));
 for (const registry of [undefined, {images: []}, {images: [{...entry, url: 'https://upload.wikimedia.org/other.jpg'}]}]) {
  input.imageRegistry = registry;
  assert.equal(item().image, null);
  assert.equal(item().goPath, accepted.goPath);
  assert.equal(item().status, accepted.status);
 }
 input.imageRegistry = {schema: 'jayt-image-registry-v1', images: [entry]};
 for (const patch of [{aiGenerated: true}, {creator: ''}, {license: ''},
  {aiGenerated: true, permission: 'WRITTEN_PERMISSION', candidate: {}},
  {observedAt: new Date(snapshotNow - 30 * 86400000 - 1).toISOString()}]) {
  input.imageRegistry.images = [{...entry, ...patch}];
  assert.equal(item().image, null);
  assert.equal(item().goPath, accepted.goPath);
  assert.equal(item().status, accepted.status);
 }
 input.imageRegistry.images = [{...entry, observedAt: new Date(snapshotNow - 30 * 86400000).toISOString()}];
 assert.equal(item().image, good.url);
});

test('build: CC credits -> written with creator; invalid or empty registry -> no credits', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-image-registry-'));
 try {
  const input = await snapshotSample();
  const entry = {...good, observedAt: new Date(snapshotNow).toISOString()};
  for (const entries of [[entry], [{...entry, creator: ''}], [], Array(2001).fill(entry)]) {
   input.imageRegistry = {schema: 'jayt-image-registry-v1', images: entries};
   await runBuildSnapshot({root, input, now: snapshotNow, allowFixtures: true,
    outputFile: join(root, 'site-snapshot.json'), routesFile: join(root, 'routes.json')});
   const credits = JSON.parse(await readFile(join(root, 'image-credits.json'), 'utf8'));
   assert.equal(credits.fixtureOnly, true);
   assert.deepEqual(credits.images, entries.length && entries[0].creator ? creditsFor([entry], {now: snapshotNow}) : []);
  }
 } finally { await rm(root, {recursive: true, force: true}); }
});
