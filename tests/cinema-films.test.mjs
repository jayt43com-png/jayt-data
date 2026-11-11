import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {showtimes, ledger, registry, now} from './fixtures/v2-318/cinema.sample.mjs';
import {buildEntertainmentInventory} from '../lib/entertainment-inventory.mjs';
import {cinemaFields, orderCinemaFilms, AGE_ORDER} from '../lib/cinema-films.mjs';
import {pickCinemaPoster} from '../lib/image-picker.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const clone = value => structuredClone(value);
const inventory = (rows = showtimes, at = now) => buildEntertainmentInventory({showtimes: rows, ledger, fixtureOnly: true}, {now: at});
const build = (options = {}, at = now) => buildSnapshot({entertainment: inventory(showtimes, at), imageRegistry: registry, ...options}, {now: at, allowFixtures: true});
const films = snapshot => snapshot.shelves.find(shelf => shelf.id === 'danang-cinemas').items;
const field = (row, options = {}) => cinemaFields(row, {now, fixtureOnly: true, imageRegistry: registry, ledger, ...options});

test('C7: fixture 5 rạp đủ mức tuổi -> giữ mọi phim, tuổi thấp và suất sớm trước', () => {
 const result = inventory();
 assert.deepEqual(new Set(result.films.map(row => row.cinema_id)), new Set(showtimes.map(row => row.cinema_id)));
 assert.deepEqual(new Set(result.films.map(row => row.movie_id)), new Set(showtimes.map(row => row.movie_id)));
 const sorted = result.films.map(row => AGE_ORDER.indexOf(row.rating_age));
 assert.deepEqual(sorted, [...sorted].sort((a, b) => a - b));
 const snapshot = build();
 assert.deepEqual(new Set(films(snapshot).map(row => row.title)), new Set(showtimes.map(row => row.movie)));
 assert.ok(films(snapshot).filter(row => ['T18', 'C'].includes(row.rating_age)).every(row => row.spotlight === false));
 assert.ok(films(snapshot).filter(row => ['P', 'K', 'T13', 'T16'].includes(row.rating_age)).every(row => row.spotlight === true));
 const pair = [{rating_age: 'P', next_showtime: '2026-12-30T15:00:00Z', id: 'late'},
  {rating_age: 'P', next_showtime: '2026-12-30T11:00:00Z', id: 'early'}];
 assert.deepEqual(orderCinemaFilms(pair).map(row => row.id), ['early', 'late']);
});

test('suất gần nhất: đúng bây giờ -> giữ; quá giờ và ngày Việt Nam khác -> không chọn', () => {
 const at = Date.parse('2026-12-30T11:00:00Z');
 const row = inventory(showtimes, at).films.find(row => row.age_rating === 'T18');
 assert.equal(field(row, {now: at}).next_showtime, '2026-12-30T11:00:00.000Z');
 assert.equal(field(row, {now: at + 1}).next_showtime, '2026-12-30T15:00:00.000Z');
 assert.equal(field(row, {now: Date.parse('2026-12-30T15:00:00Z') + 1}).next_showtime, undefined);
 const mixed = {...row, showtimes: ['invalid', '2026-12-30T23:00:00+07:00', '2026-12-31T00:00:00+07:00']};
 assert.deepEqual(field(mixed).nextShowtimes, ['2026-12-30T23:00:00+07:00']);
});

test('C7: tất cả phim hết suất -> giữ danh sách đầy đủ, tắt tiêu điểm', () => {
 const at = Date.parse('2026-12-30T15:00:00Z') + 1;
 const result = build({}, at);
 assert.deepEqual(new Set(films(result).map(row => row.title)), new Set(showtimes.map(row => row.movie)));
 assert.ok(films(result).every(row => !row.spotlight && !Object.hasOwn(row, 'next_showtime') && !row.nextShowtimes.length));
 // The serving path re-evaluates time without another feed run.
 const snapshot = build(); snapshot.fixtureOnly = false;
 const current = currentSnapshot(snapshot, {now: at});
 assert.deepEqual(new Set(films(current).map(row => row.id)), new Set(films(snapshot).map(row => row.id)));
 assert.ok(films(current).every(row => !row.spotlight && !Object.hasOwn(row, 'next_showtime')));
});

test('C7: thiếu mức tuổi, trùng và mảng rỗng -> không tự bịa, không loại khi sắp', () => {
 assert.equal(field({showtimes: []}).rating_age, undefined);
 assert.equal(field({showtimes: []}).spotlight, false);
 const rows = [{id: 'a'}, {id: 'a'}, {id: 'b', rating_age: 'C'}];
 assert.deepEqual(orderCinemaFilms(rows).map(row => row.id), ['b', 'a', 'a']);
 assert.deepEqual(orderCinemaFilms([]), []);
 assert.deepEqual(films(build({entertainment: {fixtureOnly: true, films: []}})), []);
});

test('poster: sổ có quyền đúng phim -> chọn ảnh và nguồn, schema chấp nhận', () => {
 const result = build(), sample = films(result)[0];
 assert.equal(sample.poster, registry.images.find(row => row.subjectId === 'cgv-P').url);
 assert.equal(sample.image, sample.poster);
 assert.equal(sample.posterSource.registryId, registry.images.find(row => row.subjectId === 'cgv-P').id);
 assert.equal(validateSnapshot(result, schema, {now, allowFixtures: true}).status, 'PASS');
});

test('poster: thiếu sổ hoặc quyền/nguồn -> không xuất trường poster hay ảnh tự khai', () => {
 for (const imageRegistry of [undefined, {schema: registry.schema, images: []}]) {
  const input = inventory(); input.films.forEach(row => { row.poster = row.image_url = 'https://unlicensed.example.invalid/a.jpg'; });
  assert.ok(films(build({entertainment: input, imageRegistry})).every(row => !Object.hasOwn(row, 'poster') && row.image === null));
 }
 for (const patch of [{permission: ''}, {sourceUrl: ''}, {aiGenerated: true}, {subjectId: 'wrong'}, {rights: {}}, {observedAt: ''}]) {
  const changed = clone(registry); Object.assign(changed.images[0], patch);
  assert.equal(pickCinemaPoster(showtimes[0].movie_id, changed, {now, fixtureOnly: true}), null);
 }
});

test('poster: quyền hết đúng hạn, trùng khóa, fixture vào thật -> giữ trống', () => {
 const at = Date.parse(registry.images[0].rights.expiresAt);
 assert.equal(pickCinemaPoster(showtimes[0].movie_id, registry, {now: at, fixtureOnly: true}), null);
 assert.equal(pickCinemaPoster(showtimes[0].movie_id, registry, {now}), null);
 const changed = clone(registry); changed.images.push(clone(changed.images[0]));
 assert.equal(pickCinemaPoster(showtimes[0].movie_id, changed, {now, fixtureOnly: true}), null);
 const snapshot = build(); snapshot.fixtureOnly = false;
 films(snapshot)[0].posterSource.expiresAt = new Date(now).toISOString();
 const visible = films(currentSnapshot(snapshot, {now}))[0];
 assert.equal(visible.poster, undefined); assert.equal(visible.image, null);
});

test('poster: hàng loạt ảnh lỗi -> không chặn phim khác hoặc cả snapshot', () => {
 const changed = clone(registry); changed.images.forEach(row => { row.permission = ''; });
 assert.ok(films(build({imageRegistry: changed})).every(row => !Object.hasOwn(row, 'poster')));
 assert.deepEqual(new Set(films(build({imageRegistry: changed})).map(row => row.title)), new Set(showtimes.map(row => row.movie)));
 const many = {schema: registry.schema, images: Array.from({length: 41}, (_, index) => ({...clone(registry.images[0]), id: `batch-${index}`}))};
 assert.equal(pickCinemaPoster(showtimes[0].movie_id, many, {now, fixtureOnly: true}).id, 'batch-0');
});

test('giá vé: sổ V2-259 duy nhất còn hạn -> giá và bằng chứng đúng giá trị', () => {
 const sample = films(build())[0];
 assert.equal(sample.ticket_price, 65000); assert.equal(sample.priceVnd, 65000);
 assert.equal(sample.ticketPriceSource.ticketField, 'ticket:2d');
 assert.equal(sample.ticketPriceSource.checkedAt, ledger.records[0].verified_at);
});

test('giá vé: thiếu nguồn, số 0, hết hạn -> bỏ giá, giữ phim', () => {
 const row = inventory().films[0];
 for (const patch of [{value: 0}, {source_url: ''}, {verified_at: ''}, {expires_at: new Date(now).toISOString()}, {unit: 'VND/person'}]) {
  const changed = clone(ledger); changed.records.forEach(price => Object.assign(price, patch));
  assert.equal(field(row, {ledger: changed}).ticket_price, undefined);
 }
 assert.equal(field(row, {ledger: undefined}).ticket_price, undefined);
});

test('giá vé: nhiều loại vé -> không tự chọn; khớp chính xác loại vé -> lấy đúng', () => {
 const row = inventory().films[0], changed = clone(ledger);
 changed.records.push({...changed.records.find(price => price.venue_id === row.cinema_id), field: 'ticket:3d', value: 95000});
 assert.equal(field(row, {ledger: changed}).ticket_price, undefined);
 assert.equal(field({...row, ticket_field: 'ticket:3d'}, {ledger: changed}).ticket_price, 95000);
 changed.records.push(clone(changed.records.at(-1)));
 assert.equal(field({...row, ticket_field: 'ticket:3d'}, {ledger: changed}).ticket_price, undefined);
});

test('giá vé: mọi giá sai và hết hạn khi phục vụ -> bỏ giá, giữ đầy đủ danh sách', () => {
 const input = clone(inventory()); input.ledger.records.forEach(price => { price.value = -1; });
 assert.ok(films(build({entertainment: input})).every(row => !Object.hasOwn(row, 'ticket_price')));
 const snapshot = build(); snapshot.fixtureOnly = false;
 films(snapshot).forEach(row => { row.ticketPriceSource.expiresAt = new Date(now).toISOString(); });
 const result = films(currentSnapshot(snapshot, {now}));
 assert.ok(result.every(row => !Object.hasOwn(row, 'ticket_price') && row.priceVnd === null));
 assert.deepEqual(new Set(result.map(row => row.id)), new Set(films(snapshot).map(row => row.id)));
});

test('schema: sửa sai tuổi, suất, tiêu điểm, poster hoặc giá -> cổng bắt lỗi', () => {
 const snapshot = build();
 for (const patch of [{rating_age: 'T12'}, {next_showtime: 'bad'}, {spotlight: 'yes'}, {poster: 'http://wrong.invalid/a'},
  {posterSource: undefined}, {ticket_price: 0}, {ticketPriceSource: undefined}, {spotlight: false}]) {
  const changed = clone(snapshot); Object.assign(films(changed)[0], patch);
  assert.equal(validateSnapshot(changed, schema, {now, allowFixtures: true}).status, 'FAIL', JSON.stringify(patch));
 }
});

// Verify emitted C7 defaults instead of a mutable operational note absent from clean checkouts.
test('xác nhận T18: mặc định C7 giữ đủ mức tuổi và không làm tiêu điểm T18/C', () => {
 assert.deepEqual(AGE_ORDER, ['P', 'K', 'T13', 'T16', 'T18', 'C']);
 const rows = films(build());
 assert.deepEqual(new Set(rows.map(row => row.rating_age)), new Set(AGE_ORDER));
 for (const rating of ['T18', 'C']) {
  const matching = rows.filter(row => row.rating_age === rating);
  assert.ok(matching.length > 0);
  assert.ok(matching.every(row => row.spotlight === false));
 }
});

for (const [label, at] of [['before', now], ['last show', Date.parse('2026-12-30T15:00:00Z')],
 ['after last show', Date.parse('2026-12-30T15:00:00Z') + 1], ['end of day', Date.parse('2026-12-30T16:59:59Z')]]) {
 test('C7 missing age: ' + label + ' -> retain all films and refresh showtimes', () => {
  const input = inventory(); input.films.forEach(row => { delete row.age_rating; delete row.rating_age; });
  const snapshot = build({entertainment: input}); snapshot.fixtureOnly = false;
  assert.deepEqual(new Set(films(snapshot).map(row => row.title)), new Set(showtimes.map(row => row.movie)));
  const result = films(currentSnapshot(snapshot, {now: at}));
  assert.deepEqual(result.map(row => row.id).sort(), films(snapshot).map(row => row.id).sort());
  for (const row of result) {
   assert.equal(row.rating_age, undefined);
   assert.equal(row.spotlight, false);
   const expected = films(snapshot).find(old => old.id === row.id).nextShowtimes.filter(time => Date.parse(time) >= at);
   assert.deepEqual(row.nextShowtimes, expected);
   assert.equal(row.next_showtime, expected[0]);
  }
 });
}

const cloudBuild = (fresh, previous = {}) => buildSnapshot(mergeSnapshotFeeds(
 {fixtureOnly: true, entertainment: inventory(), ...fresh}, previous, {}, {}, {now}), {now, allowFixtures: true});
for (const [label, value, expected] of [
 ['fresh', registry, true], ['missing', undefined, true], ['malformed', {schema: registry.schema, images: {}}, true],
 ['empty', {schema: registry.schema, images: []}, false], ['held', {...registry, status: 'HELD'}, true],
 ['unlicensed', {...registry, images: registry.images.map(row => ({...row, permission: ''}))}, false]
]) {
 test('cloud poster: ' + label + ' registry -> refresh or retain source and gate rights', () => {
  const old = clone(registry); old.images.forEach(row => { row.url += '?previous'; });
  const result = films(cloudBuild({imageRegistry: value}, {imageRegistry: old}));
  for (const row of result) {
   const image = (label === 'fresh' ? registry : old).images.find(image => image.subjectId === showtimes.find(film => film.movie === row.title).movie_id);
   assert.equal(row.poster, expected ? image.url : undefined);
   assert.equal(row.image, expected ? image.url : null);
  }
 });
}
for (const [label, value, expected] of [
 ['fresh', ledger, 65000], ['missing', undefined, 75000], ['malformed', {records: {}}, 75000],
 ['empty', {records: []}, undefined], ['held', {...ledger, status: 'HELD'}, 75000],
 ['invalid', {...ledger, records: ledger.records.map(row => ({...row, value: 0}))}, undefined]
]) {
 test('cloud ticket price: ' + label + ' ledger -> refresh or retain and gate evidence', () => {
  const old = clone(ledger); old.records.forEach(row => { row.value = 75000; });
  const result = films(cloudBuild({entertainment: {...inventory(), ledger: value}}, {entertainment: {ledger: old}}));
  for (const row of result) {
   assert.equal(row.ticket_price, expected);
   assert.equal(row.priceVnd, expected ?? null);
   assert.equal(row.ticketPriceSource?.checkedAt, expected ? ledger.records[0].verified_at : undefined);
  }
 });
}
