import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import * as picker from '../lib/image-picker.mjs';
import {analyzeRaster, scoreImage, rankImages, hashDistance, duplicateImages, pickFeedImages, pickCinemaPoster} from '../lib/image-picker.mjs';

const url = 'https://example.com/image.jpg';
const image = (extra = {}) => ({url, width: 480, height: 480, ...extra});

test('xếp ảnh: dữ liệu hợp lệ -> chọn điểm cao nhất và giữ thứ tự khi bằng điểm', () => {
 const result = rankImages([image(), image({url: url + '?2', width: 800, height: 800}), image({url: url + '?3', width: 800, height: 800})]);
 assert.equal(result.selected.url, url + '?2');
 assert.deepEqual(result.candidates.map(c => c.index), [1, 2, 0]);
});
test('xếp ảnh: rỗng và toàn URL sai -> không chọn ảnh', () => {
 assert.equal(rankImages([]).selected, null);
 const result = rankImages(['http://example.com/a', 'https://user@example.com/a', 'https://example.com/a#x']);
 assert.equal(result.selected, null);
 assert.ok(result.candidates.every(c => !c.eligible && c.reasons.includes('IMAGE_URL_INVALID')));
});
test('xếp ảnh: sai kiểu và vượt giới hạn -> từ chối; đúng giới hạn -> xử lý', () => {
 for (const input of [null, {}, Array(21).fill(url)]) assert.throws(() => rankImages(input), /IMAGE_ARRAY_INVALID/);
 assert.equal(rankImages(Array(20).fill(url)).candidates.length, 20);
 assert.throws(() => pickFeedImages(Array(201).fill({})), /IMAGE_INPUT_INVALID/);
 assert.throws(() => pickFeedImages([], {registry: {schema: 'wrong'}}), /IMAGE_INPUT_INVALID/);
 assert.deepEqual(pickFeedImages([]).selections, []);
});
test('điểm ảnh: ngưỡng kích thước và dải trên -> điểm và lý do chính xác', () => {
 assert.equal(scoreImage(image()).score, 72);
 assert.equal(scoreImage(image({width: 319, height: 319})).score, 17);
 assert.ok(scoreImage(image({width: 319, height: 319})).reasons.includes('LOW_RESOLUTION'));
 assert.equal(scoreImage(image({topBandRatio: .034})).score, 72);
 assert.equal(scoreImage(image({topBandRatio: .035})).score, -3);
 assert.ok(scoreImage(image({topBandRatio: .035})).reasons.includes('TOP_BAND_SUSPECT'));
 assert.deepEqual(scoreImage({url}).reasons, ['DIMENSIONS_UNKNOWN']);
});
test('điểm ảnh: ngưỡng độ phân giải và tỉ lệ -> điểm đúng ở hai phía', () => {
 assert.equal(scoreImage(image({width: 320, height: 320})).score, 62);
 assert.equal(scoreImage(image({width: 799, height: 799})).score, 72);
 assert.equal(scoreImage(image({width: 800, height: 800})).score, 77);
 assert.equal(scoreImage(image({width: 480, height: 960})).score, 60);
 const extreme = scoreImage(image({width: 480, height: 961}));
 assert.equal(extreme.score, 35);
 assert.ok(extreme.reasons.includes('EXTREME_ASPECT_RATIO'));
});
test('điểm ảnh: lỗi nguồn và giá trị đo hỏng -> không chọn hoặc bỏ qua số không hợp lệ', () => {
 const failed = scoreImage(image({error: 'FETCH_FAILED'}));
 assert.equal(failed.eligible, false);
 assert.equal(failed.score, null);
 assert.ok(failed.reasons.includes('FETCH_FAILED'));
 const invalid = scoreImage(image({width: Infinity, height: 0, whiteRatio: -1, topBandRatio: 2, byteLength: 0}));
 assert.equal(invalid.score, 40);
 assert.deepEqual(invalid.reasons, ['DIMENSIONS_UNKNOWN']);
 assert.equal(invalid.whiteRatio, null);
 assert.equal(invalid.topBandRatio, null);
 assert.equal(invalid.byteLength, null);
});
test('đo raster: ảnh trắng và raster hỏng -> kết quả hoặc lỗi đúng', () => {
 const raster = {width: 1, height: 1, data: Uint8Array.of(255, 255, 255, 255)};
 const result = analyzeRaster(raster);
 assert.equal(result.whiteRatio, 1);
 assert.equal(result.perceptualHash, null);
 for (const invalid of [{...raster, width: 0}, {...raster, data: []}, {...raster, width: 16000001}]) assert.throws(() => analyzeRaster(invalid), /IMAGE_RASTER_INVALID/);
});
test('ảnh trùng: khoảng cách hash và thứ tự ưu tiên -> phân loại đúng', () => {
 const zero = '0000000000000000', six = '000000000000003f', seven = '000000000000007f';
 assert.equal(hashDistance(zero, six), 6);
 assert.equal(hashDistance(zero, 'INVALID'), Infinity);
 assert.equal(duplicateImages({url: 'a', perceptualHash: zero}, {url: 'b', perceptualHash: six}), 'PERCEPTUAL_HASH');
 assert.equal(duplicateImages({url: 'a', perceptualHash: zero}, {url: 'b', perceptualHash: seven}), null);
 assert.equal(duplicateImages({url: 'a', contentHash: 'x'}, {url: 'b', contentHash: 'x'}), 'SAME_BYTES');
});

test('đo cục bộ: giá trị bằng không -> thay thế dữ liệu feed', () => {
 const measured = {width: 480, height: 480, whiteRatio: 0, topBandRatio: 0, measurement: 'LOCAL_PIXELS', contentHash: 'fixture'};
 const result = scoreImage(image({topBandRatio: .2, whiteRatio: 1}), measured);
 assert.equal(result.score, 72);
 assert.equal(result.topBandRatio, 0);
 assert.equal(result.whiteRatio, 0);
 assert.equal(result.contentHash, 'fixture');
 assert.equal(scoreImage(image({topBandRatio: .2})).contentHash, null);
});
test('ảnh trùng: ngưỡng tùy chọn và hash hỏng -> phân loại theo khoảng cách', () => {
 const a = {url: 'a', perceptualHash: '0000000000000000'};
 const b = {url: 'b', perceptualHash: '0000000000000003'};
 assert.equal(duplicateImages(a, b, {threshold: 2}), 'PERCEPTUAL_HASH');
 assert.equal(duplicateImages(a, b, {threshold: 1}), null);
 assert.equal(duplicateImages(a, {...b, perceptualHash: 'bad'}), null);
 assert.equal(duplicateImages(a, {...b, url: 'a'}), 'SAME_URL');
});

test('đột biến: đổi ngưỡng dải trên và giới hạn số ảnh -> test phát hiện cả hai', async () => {
 let source = await readFile(new URL('../lib/image-picker.mjs', import.meta.url), 'utf8');
 for (const path of ['../config/campaign-permissions.json', './truth-and-affiliate-guard.mjs', './data-window.mjs']) {
  source = source.replace(path, new URL(path, new URL('../lib/image-picker.mjs', import.meta.url)).href);
 }
 const mutants = [
  [source.replace('m.topBandRatio >= .035', 'm.topBandRatio > .035'), m => assert.equal(m.scoreImage(image({topBandRatio: .035})).score, -3)],
  [source.replace('images.length > 20', 'images.length >= 20'), m => assert.equal(m.rankImages(Array(20).fill(url)).candidates.length, 20)]
 ];
 for (const [code, check] of mutants) {
  assert.notEqual(code, source);
  const mutant = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  assert.throws(() => check(mutant));
 }
});

const posterNow = Date.parse('2026-11-08T01:00:00Z');
const poster = (extra = {}) => ({
 id: 'poster-1', kind: 'movie-poster', subjectId: 'phim-1', aiGenerated: false,
 permission: 'WRITTEN_PERMISSION', publication: 'READY', url, sourceUrl: 'https://example.com/source',
 observedAt: '2026-11-07T01:00:00Z', width: 480, height: 720,
 rights: {evidenceUrl: 'https://example.com/rights', status: 'APPROVED', subjectId: 'phim-1',
  reviewedBy: 'reviewer', reviewedAt: '2026-11-07T01:00:00Z', expiresAt: '2026-11-09T01:00:00Z'}, ...extra
});
const registry = images => ({schema: 'jayt-image-registry-v1', images});
const selectPoster = images => pickCinemaPoster('phim-1', registry(images), {now: posterNow});

test('poster: quyen hop le -> chon dung phim', () => {
 const valid = poster();
 assert.equal(selectPoster([poster({id: 'other', subjectId: 'khac'}), valid]), valid);
});
test('poster: thieu quyen hoac sai danh tinh -> khong chon', () => {
 const valid = poster();
 for (const bad of [poster({rights: {...valid.rights, reviewedBy: ''}}), poster({aiGenerated: true}),
  poster({sourceUrl: 'http://example.com/source'}), poster({fixtureOnly: true})]) assert.equal(selectPoster([bad]), null);
 assert.equal(pickCinemaPoster('', registry([valid]), {now: posterNow}), null);
 assert.equal(pickCinemaPoster('phim-1', {schema: 'wrong', images: [valid]}, {now: posterNow}), null);
});
test('poster: han va quan sat dung ranh gioi -> chi nhan du lieu con hieu luc', () => {
 const valid = poster();
 assert.equal(selectPoster([poster({rights: {...valid.rights, expiresAt: new Date(posterNow).toISOString()}})]), null);
 assert.equal(selectPoster([poster({rights: {...valid.rights, expiresAt: new Date(posterNow + 1).toISOString()}})])?.id, valid.id);
 assert.equal(selectPoster([poster({observedAt: new Date(posterNow - 30 * 86400000).toISOString()})]), null);
 assert.equal(selectPoster([poster({observedAt: new Date(posterNow - 30 * 86400000 + 1).toISOString()})])?.id, valid.id);
});
test('poster: danh sach lon va ma trung -> xu ly du lo va loai ma trung', () => {
 const entries = Array.from({length: 21}, (_, i) => poster({id: 'poster-' + i, width: i === 20 ? 800 : 480, height: i === 20 ? 1200 : 720}));
 assert.equal(selectPoster(entries)?.id, 'poster-20');
 assert.equal(selectPoster([poster(), poster()]), null);
 assert.equal(selectPoster([]), null);
});

{

// Synthetic pixels and reserved .invalid hosts only; no transport or database.
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse('2026-11-12T00:00:00Z');
const url = 'https://images.invalid/fixture.png';
const provenance = {source: 'fixture', observed_at: '2026-11-12T00:00:00Z'};
const image = (patch = {}) => ({...provenance, url, width: 480, height: 480, ...patch});
function raster(width = 32, height = 32, pixel = (x, y) => [x * 8, y * 8, 64, 255]) {
 const data = new Uint8Array(width * height * 4);
 for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
 return {...provenance, width, height, data};
}

test('hashDistance: equal, high bit, six bits and opposite hashes -> exact symmetric distances', () => {
 for (const [a, b, expected] of [
  ['0123456789abcdef', '0123456789abcdef', 0],
  ['0000000000000000', '8000000000000000', 1],
  ['0000000000000000', '000000000000003f', 6],
  ['0000000000000000', 'ffffffffffffffff', 64]
 ]) {
  assert.equal(picker.hashDistance(a, b), expected);
  assert.equal(picker.hashDistance(b, a), expected);
 }
});

test('hashDistance: missing, nonhex, wrong length and huge strings -> Infinity', () => {
 for (const bad of [null, undefined, '', '0'.repeat(15), '0'.repeat(17), 'F'.repeat(16), 'g'.repeat(16), '0'.repeat(100000)]) {
  assert.equal(picker.hashDistance(bad, '0000000000000000'), Infinity);
  assert.equal(picker.hashDistance('0000000000000000', bad), Infinity);
 }
});

function duplicateBoundary(api) {
 const a = {url, perceptualHash: '0000000000000000'};
 const b = {url: 'https://images.invalid/other.png', perceptualHash: '000000000000003f'};
 assert.equal(api.duplicateImages(a, b), 'PERCEPTUAL_HASH');
 assert.equal(api.duplicateImages(a, {...b, perceptualHash: '000000000000007f'}), null);
 assert.equal(api.duplicateImages(a, b, {threshold: 5}), null);
 assert.equal(api.duplicateImages(a, {...b, perceptualHash: a.perceptualHash}, {threshold: 0}), 'PERCEPTUAL_HASH');
}

test('duplicateImages: distance at threshold, above and zero -> inclusive match boundary', () => duplicateBoundary(picker));

test('duplicateImages: URL and byte matches -> precedence; absent evidence -> no match', () => {
 assert.equal(picker.duplicateImages({url, contentHash: 'bytes'}, {url, contentHash: 'bytes'}), 'SAME_URL');
 assert.equal(picker.duplicateImages({url, contentHash: 'bytes'}, {url: url + '?b', contentHash: 'bytes'}), 'SAME_BYTES');
 assert.equal(picker.duplicateImages({url}, {url: url + '?b'}), null);
 assert.equal(picker.duplicateImages({url, contentHash: ''}, {url: url + '?b', contentHash: ''}), null);
});

for (const [label, pixel, whiteRatio] of [
 ['white', () => [255, 255, 255, 255], 1],
 ['transparent black', () => [0, 0, 0, 0], 1],
 ['opaque black', () => [0, 0, 0, 255], 0],
 ['white cutoff below', () => [239, 240, 240, 255], 0],
 ['white cutoff exact', () => [240, 240, 240, 255], 1]
]) test(`analyzeRaster: ${label} -> exact white ratio and no blank hash`, () => {
 const result = picker.analyzeRaster(raster(32, 32, pixel));
 assert.equal(result.whiteRatio, whiteRatio);
 assert.equal(result.topBandRatio, 0);
 assert.equal(result.perceptualHash, null);
 assert.equal(result.measurement, 'LOCAL_PIXELS');
});

test('analyzeRaster: one pixel and original dimensions -> exact measurement metadata', () => {
 const result = picker.analyzeRaster({...raster(1, 1), originalWidth: 800, originalHeight: 600}, {byteLength: 4096, contentHash: 'fixture-bytes'});
 assert.deepEqual(result, {width: 800, height: 600, byteLength: 4096, contentHash: 'fixture-bytes',
  whiteRatio: 0, topBandRatio: 0, perceptualHash: null, measurement: 'LOCAL_PIXELS'});
});

test('analyzeRaster: malformed, empty and oversized raster -> explicit rejection', () => {
 for (const patch of [
  {width: 0}, {height: 0}, {width: -1}, {height: .5}, {width: '32'}, {width: NaN},
  {height: Infinity}, {data: undefined}, {data: new Uint8Array()}, {data: new Uint8Array(4095)},
  {width: 4001, height: 4000, data: {length: 4001 * 4000 * 4}},
  {width: Number.MAX_SAFE_INTEGER, height: Number.MAX_SAFE_INTEGER}
 ]) assert.throws(() => picker.analyzeRaster({...raster(), ...patch}), /IMAGE_RASTER_INVALID/);
});

test('analyzeRaster: sixteen million pixels -> accepted at exact load limit', () => {
 const result = picker.analyzeRaster({...provenance, width: 4000, height: 4000, data: new Uint8Array(16000000 * 4)});
 assert.equal(result.width, 4000);
 assert.equal(result.height, 4000);
 assert.equal(result.whiteRatio, 1);
 assert.equal(result.perceptualHash, null);
});

test('perceptualHash: structured pixels and nearest-neighbor resize -> identical 64-bit hash without mutation', () => {
 const original = raster(), before = original.data.slice();
 const hash = picker.perceptualHash(original);
 assert.match(hash, /^[0-7][a-f0-9]{15}$/);
 const enlarged = raster(64, 64, (x, y) => [Math.floor(x / 2) * 8, Math.floor(y / 2) * 8, 64, 255]);
 assert.equal(picker.perceptualHash(enlarged), hash);
 assert.equal(picker.analyzeRaster(original).perceptualHash, hash);
 assert.deepEqual(original.data, before);
});

test('perceptualHash: flat or low-variance pixels -> null; textured pixels -> hash', () => {
 assert.equal(picker.perceptualHash(raster(1, 1)), null);
 assert.equal(picker.perceptualHash(raster(32, 32, x => [x % 2, x % 2, x % 2, 255])), null);
 assert.equal(picker.perceptualHash(raster(32, 32, () => [200, 100, 50, 0])), null);
 assert.match(picker.perceptualHash(raster()), /^[a-f0-9]{16}$/);
});

for (const [side, expected, reasons] of [
 [319, 17, ['LOW_RESOLUTION']], [320, 62, []], [479, 62, []],
 [480, 72, []], [799, 72, []], [800, 77, []]
]) test(`scoreImage: short side ${side} -> score ${expected}`, () => {
 const result = picker.scoreImage(image({width: side, height: side}));
 assert.equal(result.score, expected);
 assert.deepEqual(result.reasons, reasons);
 assert.equal(result.eligible, true);
});

test('scoreImage: aspect ratio boundaries -> exact bonuses and extreme reasons', () => {
 for (const [width, height, expected, extreme] of [
  [500, 1000, 60, false], [499, 1000, 35, true], [750, 1000, 72, false],
  [749, 1000, 60, false], [1340, 1000, 77, false], [1341, 1000, 65, false],
  [2000, 1000, 65, false], [2001, 1000, 40, true]
 ]) {
  const result = picker.scoreImage(image({width, height}));
  assert.equal(result.score, expected, `${width}/${height}`);
  assert.equal(result.reasons.includes('EXTREME_ASPECT_RATIO'), extreme);
 }
});

test('scoreImage: file-size boundaries -> exact score and missing evidence remains null', () => {
 for (const [byteLength, expected] of [[1, 64], [4095, 64], [4096, 75], [3000000, 75], [3000001, 66], [50000000, 66]]) {
  const result = picker.scoreImage(image({byteLength}));
  assert.equal(result.score, expected);
  assert.equal(result.byteLength, byteLength);
  assert.equal(result.reasons.includes('VERY_SMALL_FILE'), byteLength < 4096);
 }
 for (const byteLength of [undefined, null, 0, -1, '4096', NaN, Infinity, 50000001]) {
  const result = picker.scoreImage(image({byteLength}));
  assert.equal(result.score, 72);
  assert.equal(result.byteLength, null);
 }
});

test('scoreImage: white and top-band thresholds -> exact bonuses and penalties', () => {
 for (const [whiteRatio, expected] of [[0, 72], [.249999, 72], [.25, 80], [.92, 80], [.920001, 72], [.979999, 72], [.98, 42], [1, 42]]) {
  assert.equal(picker.scoreImage(image({whiteRatio})).score, expected);
 }
 for (const [topBandRatio, expected, reasons] of [[0, 72, []], [.034999, 72, []], [.035, -3, ['TOP_BAND_SUSPECT']], [1, -3, ['TOP_BAND_SUSPECT']]]) {
  const result = picker.scoreImage(image({topBandRatio}));
  assert.equal(result.score, expected);
  assert.deepEqual(result.reasons, reasons);
 }
 for (const value of [undefined, null, -.1, 1.1, NaN, Infinity, '.5']) {
  const result = picker.scoreImage(image({whiteRatio: value, topBandRatio: value}));
  assert.equal(result.whiteRatio, null);
  assert.equal(result.topBandRatio, null);
  assert.equal(result.score, 72);
 }
});

test('scoreImage: missing, nonnumeric and excessive dimensions -> unknown rather than invented size', () => {
 for (const width of [undefined, null, 0, -1, '480', NaN, Infinity, 100001]) {
  const result = picker.scoreImage(image({width}));
  assert.equal(result.width, null);
  assert.equal(result.score, 40);
  assert.deepEqual(result.reasons, ['DIMENSIONS_UNKNOWN']);
 }
 assert.equal(picker.scoreImage(image({width: 100000, height: 100000})).score, 77);
});

test('scoreImage: malformed URLs and recorded errors -> ineligible with explicit reason', () => {
 for (const bad of [undefined, null, '', 'broken', 'http://images.invalid/a', 'javascript:alert(1)',
  'https://user@images.invalid/a', 'https://u:p@images.invalid/a', 'https://images.invalid:444/a', 'https://images.invalid/a#b', 'x'.repeat(100000)]) {
  const result = picker.scoreImage(image({url: bad}));
  assert.equal(result.eligible, false);
  assert.equal(result.score, null);
  assert.deepEqual(result.reasons, ['IMAGE_URL_INVALID']);
 }
 const result = picker.scoreImage(image({error: 'FIXTURE_DECODE_FAILED'}));
 assert.equal(result.eligible, false);
 assert.equal(result.score, null);
 assert.deepEqual(result.reasons, ['FIXTURE_DECODE_FAILED']);
});

test('scoreImage: local zero measurements -> override feed hints and preserve measured hashes only', () => {
 const entry = image({whiteRatio: .99, topBandRatio: .2, contentHash: 'untrusted', perceptualHash: '0000000000000000'});
 const local = {width: 800, height: 800, whiteRatio: 0, topBandRatio: 0, byteLength: 4096,
  contentHash: 'local-bytes', perceptualHash: '0123456789abcdef', measurement: 'LOCAL_PIXELS'};
 const before = structuredClone({entry, local});
 const result = picker.scoreImage(entry, local);
 assert.equal(result.score, 80);
 assert.equal(result.measurement, 'LOCAL_PIXELS');
 assert.equal(result.whiteRatio, 0);
 assert.equal(result.topBandRatio, 0);
 assert.equal(result.contentHash, 'local-bytes');
 assert.equal(result.perceptualHash, local.perceptualHash);
 assert.equal(picker.scoreImage(entry).contentHash, null);
 assert.equal(picker.scoreImage(entry).perceptualHash, null);
 assert.deepEqual({entry, local}, before);
});

function arrayBoundary(api) {
 const entries = Array.from({length: 20}, (_, i) => image({url: `${url}?i=${i}`}));
 const result = api.rankImages(entries);
 assert.equal(result.selected.index, 0);
 assert.deepEqual(result.candidates.map(c => c.index), entries.map((_, i) => i));
 assert.throws(() => api.rankImages([...entries, image()]), /IMAGE_ARRAY_INVALID/);
}

test('rankImages: twenty tied candidates and overflow -> stable order and bounded load', () => arrayBoundary(picker));

test('rankImages: empty, malformed, huge and all invalid -> null selection or explicit rejection', () => {
 assert.deepEqual(picker.rankImages([]), {selected: null, candidates: []});
 for (const bad of [null, undefined, {}, '', Array(100000).fill(url)]) assert.throws(() => picker.rankImages(bad), /IMAGE_ARRAY_INVALID/);
 const result = picker.rankImages([null, {}, 'http://images.invalid/a']);
 assert.equal(result.selected, null);
 assert.ok(result.candidates.every(c => !c.eligible && c.score === null && c.reasons.includes('IMAGE_URL_INVALID')));
});

test('rankImages: zero score and invalid candidates -> zero ranks above negative and ineligible', () => {
 const entries = [image({url: 'http://images.invalid/a'}), image({topBandRatio: .035}), image({byteLength: 4096, topBandRatio: .035})];
 const before = structuredClone(entries);
 const result = picker.rankImages(entries);
 assert.equal(result.selected.index, 2);
 assert.equal(result.selected.score, 0);
 assert.deepEqual(result.candidates.map(c => c.index), [2, 1, 0]);
 assert.deepEqual(entries, before);
});

test('pickFeedImages: empty, wrong schema and excessive batch -> empty output or rejection offline', () => {
 const registry = {schema: 'jayt-image-registry-v1', images: [{id: 'existing', permission: 'WRITTEN_PERMISSION'}]};
 const result = picker.pickFeedImages([], {registry, now, fixtureOnly: true});
 assert.deepEqual(result.selections, []);
 assert.deepEqual(result.duplicates, []);
 assert.deepEqual(result.registry, registry);
 assert.equal(result.fixtureOnly, true);
 for (const products of [null, undefined, {}, Array(201).fill({}), Array(100000).fill({})]) {
  assert.throws(() => picker.pickFeedImages(products), /IMAGE_INPUT_INVALID/);
 }
 assert.throws(() => picker.pickFeedImages([], {registry: {schema: 'wrong'}}), /IMAGE_INPUT_INVALID/);
});

test('pickFeedImages: two hundred held products -> every policy evaluated, prior slots preserved', () => {
 const products = Array.from({length: 200}, (_, i) => ({...provenance, id: `fixture-${i}`, platform: 'unknown', images: []}));
 const result = picker.pickFeedImages(products, {now, fixtureOnly: true});
 assert.deepEqual(result.selections.map(s => s.id), products.map(p => p.id));
 assert.ok(result.selections.every(s => s.selected === null && s.policy.status === 'HELD' && s.policy.reasons.includes('IMAGE_PERMISSION_UNVERIFIED')));
 assert.deepEqual(result.registry.images, []);
});

const poster = (patch = {}) => ({...image({width: 600, height: 900}), id: 'poster-fixture', kind: 'movie-poster', subjectId: 'film-fixture',
 aiGenerated: false, permission: 'WRITTEN_PERMISSION', publication: 'HELD_FIXTURE', fixtureOnly: true,
 sourceUrl: 'https://rights.invalid/source', observedAt: provenance.observed_at,
 rights: {status: 'APPROVED', subjectId: 'film-fixture', reviewedBy: 'Fixture reviewer',
  evidenceUrl: 'https://rights.invalid/permission', reviewedAt: provenance.observed_at, expiresAt: '2026-11-13T00:00:00Z'}, ...patch});
const pickPoster = (images, options = {}) => picker.pickCinemaPoster('film-fixture', {schema: 'jayt-image-registry-v1', images}, {now, fixtureOnly: true, ...options});

test('pickCinemaPoster: current permission and fixture mode -> exact entry, production excludes fixture', () => {
 const entry = poster();
 assert.equal(pickPoster([entry]), entry);
 assert.equal(pickPoster([entry], {fixtureOnly: false}), null);
 assert.equal(pickPoster([poster({publication: 'READY'})], {fixtureOnly: false}), null);
 const ready = poster({publication: 'READY', fixtureOnly: false});
 assert.equal(pickPoster([ready], {fixtureOnly: false}), ready);
});

test('pickCinemaPoster: exact expiry and thirty-day age -> excluded; one millisecond inside -> selected', () => {
 for (const age of [30 * 86400000 - 1, 30 * 86400000, -1]) {
  const entry = poster({observedAt: new Date(now - age).toISOString()});
  assert.equal(pickPoster([entry]), age >= 0 && age < 30 * 86400000 ? entry : null);
 }
 for (const delta of [-1, 0, 1]) {
  const entry = poster();
  entry.rights.expiresAt = new Date(now + delta).toISOString();
  assert.equal(pickPoster([entry]), delta > 0 ? entry : null);
 }
});

test('pickCinemaPoster: missing rights, identity, dimensions and duplicate IDs -> no poster', () => {
 for (const patch of [{rights: undefined}, {aiGenerated: true}, {permission: undefined}, {subjectId: 'other'},
  {observedAt: 'broken'}, {width: undefined}, {id: ''}, {url: 'http://images.invalid/poster'}]) {
  assert.equal(pickPoster([poster(patch)]), null);
 }
 const entry = poster();
 assert.equal(pickPoster([entry, {...entry}]), null);
 assert.equal(pickPoster([]), null);
 assert.equal(picker.pickCinemaPoster('film-fixture', null), null);
});

test('pickCinemaPoster: best candidate beyond first batch -> selected without overflow or tie drift', () => {
 const entries = Array.from({length: 41}, (_, i) => poster({id: `poster-fixture-${i}`}));
 entries[40] = poster({id: 'poster-fixture-best', width: 900, height: 900});
 assert.equal(pickPoster(entries), entries[40]);
 assert.equal(pickPoster(entries.slice(0, 40)), entries[0]);
});

// Load altered modules in memory: imports stay local and production files stay untouched.
async function mutant(from, to) {
 const moduleUrl = new URL('../lib/image-picker.mjs', import.meta.url);
 const source = await readFile(moduleUrl, 'utf8');
 assert.equal(source.split(from).length, 2, 'mutation anchor must occur exactly once');
 const changed = source.replace(from, to).replace(/from '([.][^']+)'/g,
  (_, relative) => `from ${JSON.stringify(new URL(relative, moduleUrl).href)}`);
 return import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
}

test('mutation duplicateImages: <= threshold becomes < -> boundary contract fails', async () => {
 duplicateBoundary(picker);
 const altered = await mutant('<= threshold', '< threshold');
 assert.throws(() => duplicateBoundary(altered), {name: 'AssertionError', actual: null, expected: 'PERCEPTUAL_HASH'});
});

test('mutation rankImages: > 20 becomes > 21 -> overflow contract fails', async () => {
 arrayBoundary(picker);
 const altered = await mutant('images.length > 20', 'images.length > 21');
 assert.throws(() => arrayBoundary(altered), {name: 'AssertionError', code: 'ERR_ASSERTION', operator: 'throws'});
});
}
