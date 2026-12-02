import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {showtimes, ledger, registry, now} from './fixtures/v2-318/cinema.sample.mjs';
import {buildEntertainmentInventory} from '../lib/entertainment-inventory.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {auditRealImageCoverage} from '../scripts/image-block-audit.mjs';
import {validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const {auditSnapshot} = createRequire(import.meta.url)('../qa/img-audit.cjs');
const clone = value => structuredClone(value);
const films = snapshot => snapshot.shelves.find(shelf => shelf.id === 'danang-cinemas').items;
const input = imageRegistry => ({fixtureOnly: true, imageRegistry,
 entertainment: buildEntertainmentInventory({showtimes, ledger, fixtureOnly: true}, {now})});
const build = imageRegistry => buildSnapshot(input(imageRegistry), {now, allowFixtures: true});
const assertFallback = snapshot => {
 for (const film of films(snapshot)) {
  assert.equal(film.media.src, null);
  assert.equal(film.media.srcset, '');
  assert.equal(film.media.fallback.active, true);
  assert.ok(film.photo_reason);
 }
};

test('poster media: quyền và nguồn còn hạn, không có WebP -> URL thật tới media và cổng độ phủ', () => {
 const data = input(clone(registry)), before = clone(data);
 const snapshot = buildSnapshot(data, {now, allowFixtures: true});
 for (const film of films(snapshot)) {
  assert.equal(film.media.src, film.poster);
  assert.equal(film.image, film.poster);
  assert.equal(film.media.srcset, '');
  assert.equal(film.media.fallback.active, false);
  assert.equal(film.media.ratio, '2:3');
  assert.equal(film.media.width, 360);
  assert.equal(film.media.height, 540);
  assert.equal(film.photo_reason, undefined);
 }
 const coverage = auditRealImageCoverage(snapshot, {source: 'fixture', now}).theo_khoi.find(row => row.khoi === 'phim');
 assert.equal(coverage.co_anh_that, films(snapshot).length);
 assert.equal(coverage.ti_le_anh_that_pct, 100);
 assert.equal(coverage.vi_pham, 0);
 assert.deepEqual(auditSnapshot(snapshot), []);
 assert.equal(validateSnapshot(snapshot, schema, {now, allowFixtures: true}).status, 'PASS');
 assert.deepEqual(data, before);
});

test('poster media: thiếu registry -> fallback có lý do, giữ phim và trạng thái hành động', () => {
 const before = build(registry), missing = build(undefined);
 assertFallback(missing);
 const actions = snapshot => films(snapshot).map(({id, goPath, status, statusReason}) => ({id, goPath, status, statusReason}));
 assert.deepEqual(actions(missing), actions(before));
});

test('poster media: thiếu nguồn, thiếu quyền, ảnh AI hoặc thiếu duyệt -> không đưa ảnh tự khai vào media', () => {
 for (const patch of [{sourceUrl: ''}, {permission: ''}, {aiGenerated: true}, {rights: {}}]) {
  const changed = clone(registry);
  changed.images.forEach(image => Object.assign(image, patch));
  const data = input(changed);
  data.entertainment.films.forEach(film => { film.image_url = registry.images[0].url; });
  const snapshot = buildSnapshot(data, {now, allowFixtures: true});
  assertFallback(snapshot);
  assert.ok(films(snapshot).every(film => film.image === null && film.poster === undefined));
 }
});

test('poster media: quyền còn 1 mili giây và hết đúng hạn -> hiển thị rồi fallback', () => {
 for (const remaining of [1, 0]) {
  const changed = clone(registry);
  changed.images.forEach(image => { image.rights.expiresAt = new Date(now + remaining).toISOString(); });
  const snapshot = build(changed);
  if (remaining === 0) assertFallback(snapshot);
  else for (const film of films(snapshot)) assert.equal(film.media.src, film.poster);
 }
});

test('poster media: tuổi ảnh sát 30 ngày và đúng 30 ngày -> giữ rồi loại theo cổng cũ', () => {
 for (const age of [30 * 86400000 - 1, 30 * 86400000]) {
  const changed = clone(registry);
  changed.images.forEach(image => { image.observedAt = new Date(now - age).toISOString(); });
  const snapshot = build(changed);
  if (age === 30 * 86400000) assertFallback(snapshot);
  else for (const film of films(snapshot)) assert.equal(film.media.src, film.poster);
 }
});

test('poster media: có cặp WebP đã duyệt -> ưu tiên phái sinh, giữ nguyên URL gốc', () => {
 const changed = clone(registry);
 changed.images.forEach(image => { image.derivatives = {'1x': `/media/${image.id}-1.webp`, '2x': `/media/${image.id}-2.webp`}; });
 for (const film of films(build(changed))) {
  const image = changed.images.find(image => image.id === film.posterSource.registryId);
  assert.equal(film.media.src, image.derivatives['1x']);
  assert.equal(film.media.srcset, `${image.derivatives['1x']} 1x, ${image.derivatives['2x']} 2x`);
  assert.equal(film.image, image.url);
 }
});

test('poster media: hơn 40 ảnh lỗi rồi ảnh đúng -> ảnh đúng vẫn tới media, không mất phim khác', () => {
 const good = clone(registry.images[0]);
 const bad = Array.from({length: 41}, (_, index) => ({...clone(good), id: `invalid-${index}`,
  url: `https://images.example.invalid/invalid-${index}.jpg`, permission: ''}));
 const snapshot = build({...registry, images: [...bad, good]});
 const accepted = films(snapshot).filter(film => film.media.src !== null);
 assert.equal(accepted.length, 1);
 assert.equal(accepted[0].media.src, good.url);
 assert.deepEqual(films(snapshot).map(film => film.id), films(build(registry)).map(film => film.id));
});

test('poster media: duplicate URL uses derivatives from the selected approved registry ID', () => {
 const approved = clone(registry.images[0]);
 approved.derivatives = {'1x': '/media/approved-1.webp', '2x': '/media/approved-2.webp'};
 const unapproved = {...clone(approved), id: 'unapproved-poster', rights: {},
  derivatives: {'1x': '/media/unapproved-1.webp', '2x': '/media/unapproved-2.webp'}};
 const snapshot = build({...registry, images: [unapproved, approved]});
 const film = films(snapshot).find(film => film.posterSource?.registryId === approved.id);
 assert.ok(film);
 assert.equal(film.image, approved.url);
 assert.equal(film.media.src, approved.derivatives['1x']);
 assert.equal(film.media.srcset, `${approved.derivatives['1x']} 1x, ${approved.derivatives['2x']} 2x`);
});

test('poster media: URL nguồn có dấu hiệu AI dù cờ false -> cổng từ chối snapshot', () => {
 const changed = clone(registry);
 changed.images.forEach(image => { image.url = image.url.replace('poster-', 'ai-generated-poster-'); });
 assert.throws(() => build(changed), /SNAPSHOT_GATE_FAILED:POSTER_SOURCE_INVALID/);
});
