import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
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
