import assert from 'node:assert/strict';
import {test} from 'node:test';
import {deriveMedia} from '../lib/media-derive.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {schemaErrors, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';
import {harvestImages} from '../scripts/image-auto-harvester.mjs';
import {fixtureDiscover, fixtureTransport} from '../fixtures/image-auto-harvester.sample.mjs';

// Synthetic asset paths only; no live image or rights claim is made.
const item = (kind = 'product', image = {}) => ({kind, title: 'Đèn học', platform: 'Shopee',
 image: {aiGenerated: false, derivatives: {'1x': '/media/fixture-1.webp', '2x': '/media/fixture-2.webp'}, ...image}});

for (const [kind, ratio, width, height, fit, padding] of [
 ['product', '1:1', 480, 480, 'contain', .08],
 ['venue', '3:2', 720, 480, 'cover', 0],
 ['restaurant', '3:2', 720, 480, 'cover', 0],
 ['cafe', '3:2', 720, 480, 'cover', 0],
 ['poster', '2:3', 360, 540, 'cover', 0],
 ['cover', '2:3', 360, 540, 'cover', 0],
 ['movie', '2:3', 360, 540, 'cover', 0],
 ['book', '2:3', 360, 540, 'cover', 0],
 ['logo', '3:1', 96, 32, 'contain', 0]
]) {
 test(`layout ${kind}: image, missing image, null image, repeated calls -> fixed geometry`, () => {
  for (const input of [item(kind), {kind}, {kind, image: null}, item(kind)]) {
   const media = deriveMedia(input);
   assert.deepEqual([media.ratio, media.width, media.height, media.fit, media.padding], [ratio, width, height, fit, padding]);
  }
 });
}

test('srcset: WebP pair -> exact 1x/2x descriptors and grid sizes', () => {
 const media = deriveMedia(item());
 assert.equal(media.srcset, '/media/fixture-1.webp 1x, /media/fixture-2.webp 2x');
 assert.equal(media.src, '/media/fixture-1.webp');
 assert.equal(media.sizes, '(max-width: 639px) calc((100vw - 48px) / 2), (max-width: 1023px) calc((100vw - 64px) / 3), 240px');
 assert.equal(media.fallback.active, false);
 assert.equal(media.placeholderColor, '#FFFFFF');
 assert.equal(media.background, '#FFFFFF');
 assert.equal(deriveMedia(item('venue')).sizes, '(max-width: 639px) calc(100vw - 32px), (max-width: 1023px) calc((100vw - 48px) / 2), 360px');
});

test('srcset: missing, partial, duplicated, non-WebP derivatives -> fallback', () => {
 for (const derivatives of [undefined, null, {}, [], {'1x': '/one.webp'}, {'2x': '/two.webp'},
  {'1x': '/one.webp', '2x': '/one.webp'}, {'1x': '/one.jpg', '2x': '/two.webp'}]) {
  const media = deriveMedia(item('product', {derivatives}));
  assert.equal(media.src, null); assert.equal(media.srcset, ''); assert.equal(media.fallback.active, true);
 }
});

test('URLs: HTTPS with query -> preserve signed asset URL', () => {
 const one = 'https://images.example/one.webp?token=a%2Cb&width=480';
 assert.equal(deriveMedia(item('product', {derivatives: {'1x': one, '2x': '/two.webp'}})).src, one);
});

test('URLs: unsafe scheme, credentials, srcset delimiters, fragments -> fallback', () => {
 for (const url of ['http://images.example/a.webp', '//images.example/a.webp', 'javascript:a.webp',
  'data:image/webp,a.webp', 'https://user:secret@images.example/a.webp', '/a.webp 2x', '/a,b.webp',
  '/a.webp#fragment', '/a.webp\n', '/a.webp"', '/a\\b.webp', 'https://images.example:8443/a.webp', 0, {}, null]) {
  assert.equal(deriveMedia(item('product', {derivatives: {'1x': url, '2x': '/two.webp'}})).fallback.active, true);
 }
});

test('AI provenance: false -> image; true, absent, string -> fallback', () => {
 for (const aiGenerated of [false, true, undefined, 'false'])
  assert.equal(deriveMedia(item('product', {aiGenerated})).fallback.active, aiGenerated !== false);
});

test('fallback: missing product image -> Vietnamese initial and platform', () => {
 const media = deriveMedia({...item(), image: null});
 assert.deepEqual(media.fallback, {type: 'initial', text: 'Đ', background: '#F5F5F7', color: '#1D1D1F',
  platform: 'Shopee', excludeFromImageRow: false, active: true});
});

test('fallback: poster and cover -> full title on purple; venue -> excluded from image row', () => {
 for (const kind of ['poster', 'cover', 'movie', 'book']) {
  const media = deriveMedia({kind, title: 'Phim tháng mười'});
  assert.equal(media.fallback.type, 'text'); assert.equal(media.fallback.text, 'Phim tháng mười');
  assert.equal(media.placeholderColor, '#6E5AA6'); assert.equal(media.fallback.color, '#FFFFFF');
 }
 assert.equal(deriveMedia({kind: 'venue'}).fallback.excludeFromImageRow, true);
});

test('fallback: empty, null, array, unknown kind and decomposed Unicode -> nonempty normalized text', () => {
 for (const input of [undefined, null, [], {}, {title: '  '}, {kind: 'toString'}, {kind: '__proto__'}]) {
  const media = deriveMedia(input);
  assert.equal(media.ratio, '1:1'); assert.equal(media.fallback.text, 'J');
  assert.equal(media.fallback.active, true); assert.equal(media.src, null);
 }
 assert.equal(deriveMedia({name: 'a\u0301o'}).fallback.text, 'Á');
 assert.equal(deriveMedia({type: 'cover'}).ratio, '2:3');
});

test('logo: SVG -> 96x32; missing, raster or AI image -> platform text', () => {
 const media = deriveMedia(item('logo', {url: '/logos/shopee.svg'}));
 assert.equal(media.src, '/logos/shopee.svg'); assert.equal(media.srcset, ''); assert.equal(media.sizes, '96px');
 assert.equal(media.fallback.active, false);
 for (const image of [null, {}, {url: '/logo.webp', aiGenerated: false}, {url: '/logo.svg', aiGenerated: true}]) {
  const fallback = deriveMedia({...item('logo'), image}).fallback;
  assert.equal(fallback.type, 'text'); assert.equal(fallback.text, 'Shopee'); assert.equal(fallback.active, true);
 }
});

test('focal: normalized center, corners, invalid coordinates -> bounded fresh object', () => {
 for (const focal of [{x: 0, y: 1}, {x: 1, y: 0}, {x: .25, y: .75}, {x: .5, y: .5}])
  assert.deepEqual(deriveMedia(item('venue', {focal})).focal, focal);
 for (const focal of [null, {}, {x: -1, y: 0}, {x: 0, y: 1.01}, {x: NaN, y: 0}, {x: '0', y: 1}])
  assert.deepEqual(deriveMedia(item('venue', {focal})).focal, {x: .5, y: .5});
 assert.deepEqual(deriveMedia(item('product', {focal: {x: 0, y: 1}})).focal, {x: .5, y: .5});
});

test('placeholder: valid hex -> preserved; invalid, missing or absent image -> safe background', () => {
 assert.equal(deriveMedia(item('venue', {placeholderColor: '#Ab12Ef'})).placeholderColor, '#Ab12Ef');
 for (const placeholderColor of [null, '', 'red', '#fff', '#FFFFFF;url(x)', {}, 0])
  assert.equal(deriveMedia(item('product', {placeholderColor})).placeholderColor, '#FFFFFF');
 assert.equal(deriveMedia({kind: 'poster', image: {placeholderColor: '#000000'}}).placeholderColor, '#6E5AA6');
});

test('purity and load: 2000 mixed invalid inputs -> stable results without input or output sharing', () => {
 const input = item('venue', {focal: {x: .25, y: .75}}), before = structuredClone(input);
 const first = deriveMedia(input), second = deriveMedia(input);
 first.focal.x = 1; first.fallback.text = 'changed';
 assert.deepEqual(deriveMedia(input), second); assert.deepEqual(input, before);
 for (const layout of Object.values([first, second])) assert.equal(layout.width, 720);
 for (let index = 0; index < 2000; index++) {
  const media = deriveMedia(index % 2 ? null : {kind: 'poster', image: []});
  assert.equal(media.fallback.active, true); assert.ok(media.fallback.text.length > 0);
 }
});

test('snapshot media: all shelves and reused quick picks -> derived output survives schema and JSON', async () => {
 const input = await snapshotSample();
 // Exercise automatic quick-pick reuse as well as directly projected records.
 delete input.quickPicks;
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 for (const shelf of snapshot.shelves) for (const row of shelf.items) {
  const kind = ['danang-places', 'danang-coffee'].includes(shelf.id) ? 'venue' :
   ['books', 'danang-cinemas', 'danang-events'].includes(shelf.id) ? 'poster' : 'product';
  assert.deepEqual(row.media, deriveMedia({...row, kind, image: undefined}));
  assert.equal(row.media.fallback.active, true);
  assert.ok(row.media.fallback.text.length > 0);
 }
 assert.ok(snapshot.shelves.flatMap(s => s.items).length > 0) // quick-picks may be empty (one item, one shelf);
 const serialized = JSON.parse(JSON.stringify(snapshot));
 assert.deepEqual(schemaErrors(serialized, schema), []);
 assert.equal(validateSnapshot(serialized, schema, {now, links: input.links, allowFixtures: true}).status, 'PASS');
});

test('snapshot media: approved registry WebP pair -> published poster srcset without invented URLs', async () => {
 const input = await snapshotSample(), id = input.entertainment.events[0].id;
 const imageHarvest = {schema: 'jayt-image-harvest-v1', fixtureOnly: true, items: [{id, kind: 'event'}]};
 const result = await harvestImages(imageHarvest, {registry: {schema: 'jayt-image-registry-v1', images: []},
  now, discover: fixtureDiscover, transport: fixtureTransport, decoder: null});
 assert.equal(result.gate.status, 'PASS');
 const photo = result.registry.images[0];
 photo.derivatives = {'1x': '/media/fixture-1.webp', '2x': '/media/fixture-2.webp'};
 photo.placeholderColor = '#123456';
 const build = () => buildSnapshot({...input, imageHarvest, imageRegistry: result.registry}, {now, allowFixtures: true});
 const event = snapshot => snapshot.shelves.find(s => s.id === 'danang-events').items[0];
 const media = event(build()).media;
 assert.equal(media.srcset, '/media/fixture-1.webp 1x, /media/fixture-2.webp 2x');
 assert.equal(media.ratio, '2:3'); assert.equal(media.placeholderColor, '#123456');
 assert.equal(media.fallback.active, false);
 delete photo.derivatives['2x'];
 assert.equal(event(build()).media.fallback.active, true);
 photo.derivatives['2x'] = '/media/fixture-2.webp';
 photo.aiGenerated = true;
 const rejected = event(build());
 assert.equal(rejected.media.src, null); assert.equal(rejected.media.fallback.active, true);
 assert.equal(rejected.goPath, event(buildSnapshot(input, {now, allowFixtures: true})).goPath);
});

test('snapshot media: unregistered row derivatives and empty registry -> safe fallback', async () => {
 const input = await snapshotSample();
 input.entertainment.events[0].image = item('poster').image;
 const snapshot = buildSnapshot({...input, imageRegistry: {images: []}}, {now, allowFixtures: true});
 const media = snapshot.shelves.find(s => s.id === 'danang-events').items[0].media;
 assert.equal(media.src, null); assert.equal(media.srcset, '');
 assert.equal(media.fallback.active, true); assert.equal(media.placeholderColor, '#6E5AA6');
});

test('media schema: valid layouts, missing field, invalid bounds, empty fallback -> contract enforced', () => {
 const check = value => schemaErrors(value, schema.$defs.media, schema);
 for (const kind of ['product', 'venue', 'poster', 'logo']) {
  const valid = deriveMedia(item(kind));
  assert.deepEqual(check(valid), []);
  const missing = structuredClone(valid); delete missing.width;
  assert.ok(check(missing).some(error => error.endsWith('required:width')));
  for (const mutate of [m => {m.focal.x = -0.001;}, m => {m.focal.y = 1.001;},
   m => {m.fallback.text = '';}, m => {m.width = 0;}, m => {m.placeholderColor = 'red';}]) {
   const invalid = structuredClone(valid); mutate(invalid); assert.ok(check(invalid).length > 0);
  }
 }
});
