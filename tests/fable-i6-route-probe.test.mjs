import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 probeI6Route,
 PLATFORMS,
 MIN_REACHED,
 MAX_MEDIAN_MS,
 MIN_SHELF_DEALS,
 MAX_AGE_HOURS
} from '../lib/fable-i6-route-probe.mjs';

const fixtureDir = new URL('./fixtures/fable-i6/', import.meta.url);
const loadFixture = async name => JSON.parse(await readFile(new URL(name, fixtureDir), 'utf8'));

const duongMua2411 = await loadFixture('duong-mua-20261124.json');
const khachThay2411 = await loadFixture('khach-thay-20261124.json');
const duongMuaDu5San = await loadFixture('duong-mua-du-5-san.json');

const NOW_2411 = '2026-11-24T15:30:00.000Z';

test('I6 âm (số đo thật 24/11): fixture 20261124 -> FAIL đủ 4 mã lỗi không dừng sớm', () => {
 const result = probeI6Route({runs: duongMua2411, shelf: khachThay2411, now: NOW_2411});
 assert.equal(result.criterion, 'I6');
 assert.equal(result.status, 'FAIL');
 for (const code of ['KHONG_TOI_SAN:lazada', 'KE_THIEU:shopee', 'KE_THIEU:lazada', 'KE_THIEU:tiktok']) {
  assert.ok(result.reasons.includes(code), `Phải có mã lỗi ${code}, nhận: ${result.reasons.join(', ')}`);
 }
 assert.equal(result.reasons.length, 4);
 const {per_platform: per, passed_platforms: passed, total_platforms: total} = result.score_or_metric;
 assert.equal(total, PLATFORMS.length);
 assert.equal(passed, 2);
 assert.equal(per.shopee.median_ms, 1293);
 assert.equal(per.shopee.shelf, 0);
 assert.equal(per.lazada.reached, 0);
 assert.equal(per.lazada.median_ms, null);
 assert.equal(per.tiki.status, 'PASS');
 assert.equal(per.tiki.median_ms, 2927);
 assert.equal(per.tiki.shelf, 1);
 assert.equal(per.tiktok.median_ms, 1599);
 assert.equal(per.cellphones.status, 'PASS');
 assert.equal(per.cellphones.median_ms, 4871);
 assert.ok(typeof result.source === 'string' && result.source.length > 0);
 assert.equal(result.observed_at, duongMua2411.observed_at);
});

test('I6 dương: duong-mua-du-5-san đủ 5 sàn đạt chuẩn -> PASS và đúng hằng số xuất', () => {
 assert.deepEqual(PLATFORMS, ['shopee', 'lazada', 'tiki', 'tiktok', 'cellphones']);
 assert.equal(MIN_REACHED, 1);
 assert.equal(MAX_MEDIAN_MS, 8000);
 assert.equal(MIN_SHELF_DEALS, 1);
 assert.equal(MAX_AGE_HOURS, 72);

 const result = probeI6Route({runs: duongMuaDu5San, now: NOW_2411});
 assert.equal(result.criterion, 'I6');
 assert.equal(result.status, 'PASS');
 assert.deepEqual(result.reasons, []);
 assert.equal(result.score_or_metric.passed_platforms, PLATFORMS.length);
 assert.equal(result.score_or_metric.per_platform.shopee.median_ms, 1350);
 assert.equal(result.score_or_metric.per_platform.lazada.median_ms, 2300);
 assert.equal(result.source, duongMuaDu5San.source);
 assert.equal(result.observed_at, duongMuaDu5San.observed_at);

 const withSeparateShelf = probeI6Route({runs: duongMuaDu5San, shelf: duongMuaDu5San.shelf, now: NOW_2411});
 assert.equal(withSeparateShelf.status, 'PASS');
 assert.deepEqual(withSeparateShelf.reasons, []);
});

test('I6 biên ngưỡng tốc độ: trung vị đúng 8000ms -> PASS, 8001ms -> FAIL CHAM, mẫu chẵn không đột biến mảng', () => {
 const passCase = structuredClone(duongMuaDu5San);
 const evenUnsorted = [9000, 7000];
 passCase.platforms.shopee.samples = evenUnsorted;
 passCase.platforms.tiki.samples = [8000];
 const passResult = probeI6Route({runs: passCase, now: NOW_2411});
 assert.equal(passResult.status, 'PASS');
 assert.equal(passResult.score_or_metric.per_platform.shopee.median_ms, 8000);
 assert.equal(passResult.score_or_metric.per_platform.tiki.median_ms, 8000);
 assert.deepEqual(evenUnsorted, [9000, 7000], 'Không được đột biến mảng samples đầu vào');

 const failCase = structuredClone(duongMuaDu5San);
 failCase.platforms.shopee.samples = [9000, 7002];
 failCase.platforms.cellphones.samples = [8001];
 const failResult = probeI6Route({runs: failCase, now: NOW_2411});
 assert.equal(failResult.status, 'FAIL');
 assert.equal(failResult.score_or_metric.per_platform.shopee.median_ms, 8001);
 assert.equal(failResult.score_or_metric.per_platform.cellphones.median_ms, 8001);
 assert.ok(failResult.reasons.includes('CHAM:shopee'));
 assert.ok(failResult.reasons.includes('CHAM:cellphones'));
});

test('I6 biên rỗng và lỗi: platforms={} -> DAU_VAO_RONG, thiếu 1 sàn -> THIEU_SAN, samples=[] -> KHONG_TOI_SAN không throw', () => {
 const emptyObj = probeI6Route({
  runs: {source: 'fixture:empty', observed_at: NOW_2411, platforms: {}},
  shelf: duongMuaDu5San.shelf,
  now: NOW_2411
 });
 assert.equal(emptyObj.status, 'FAIL');
 assert.ok(emptyObj.reasons.includes('DAU_VAO_RONG'));

 const nullInput = probeI6Route();
 assert.equal(nullInput.status, 'FAIL');
 assert.ok(nullInput.reasons.includes('DAU_VAO_RONG'));
 assert.ok(nullInput.reasons.includes('THIEU_NGUON'));

 const missingPlatform = structuredClone(duongMuaDu5San);
 delete missingPlatform.platforms.cellphones;
 const missingResult = probeI6Route({runs: missingPlatform, now: NOW_2411});
 assert.equal(missingResult.status, 'FAIL');
 assert.ok(missingResult.reasons.includes('THIEU_SAN:cellphones'));
 assert.equal(missingResult.score_or_metric.per_platform.cellphones.present, false);

 const emptySamples = structuredClone(duongMuaDu5San);
 emptySamples.platforms.tiki.samples = [];
 const emptySamplesResult = probeI6Route({runs: emptySamples, now: NOW_2411});
 assert.equal(emptySamplesResult.status, 'FAIL');
 assert.ok(emptySamplesResult.reasons.includes('KHONG_TOI_SAN:tiki'));
 assert.equal(emptySamplesResult.score_or_metric.per_platform.tiki.reached, 0);
 assert.equal(emptySamplesResult.score_or_metric.per_platform.tiki.median_ms, null);
});

test('I6 biên nguồn, tuyến đường và độ tươi 72h: ROUTE_LOI, THIEU_NGUON, SO_DO_CU đúng ranh giới', () => {
 const badRoute = structuredClone(duongMuaDu5San);
 badRoute.platforms.shopee.route = {ok: 2, total: 3};
 badRoute.platforms.lazada.route = {ok: 0, total: 0};
 const routeResult = probeI6Route({runs: badRoute, now: NOW_2411});
 assert.equal(routeResult.status, 'FAIL');
 assert.ok(routeResult.reasons.includes('ROUTE_LOI:shopee'));
 assert.ok(routeResult.reasons.includes('ROUTE_LOI:lazada'));

 const missingSource = structuredClone(duongMuaDu5San);
 delete missingSource.source;
 assert.ok(probeI6Route({runs: missingSource, now: NOW_2411}).reasons.includes('THIEU_NGUON'));

 const missingObserved = structuredClone(duongMuaDu5San);
 delete missingObserved.observed_at;
 assert.ok(probeI6Route({runs: missingObserved, now: NOW_2411}).reasons.includes('THIEU_NGUON'));

 const observedMs = Date.parse(duongMuaDu5San.observed_at);
 const exact72h = probeI6Route({runs: duongMuaDu5San, now: observedMs + MAX_AGE_HOURS * 3600000});
 assert.equal(exact72h.status, 'PASS');
 const over72h = probeI6Route({runs: duongMuaDu5San, now: observedMs + MAX_AGE_HOURS * 3600000 + 1});
 assert.equal(over72h.status, 'FAIL');
 assert.ok(over72h.reasons.includes('SO_DO_CU'));
});

test('I6 biên tải và dạng biên bản thô: 500 mẫu lỗi không làm hỏng sàn đạt, đọc được follow.samples + numbers.deals_by_platform', () => {
 const loaded = structuredClone(duongMuaDu5San);
 loaded.platforms.lazada.samples = Array.from({length: 500}, () => null);
 loaded.platforms.lazada.reached = 500;
 const loadResult = probeI6Route({runs: loaded, now: NOW_2411});
 assert.equal(loadResult.status, 'FAIL');
 assert.ok(loadResult.reasons.includes('KHONG_TOI_SAN:lazada'));
 assert.equal(loadResult.score_or_metric.passed_platforms, PLATFORMS.length - 1);

 const opusShapeRuns = {
  commit: 'c6f89a14',
  source: 'fixture:opus-follow-shape',
  observed_at: NOW_2411,
  platforms: {
   shopee: {route: {ok: 3, total: 3}, follow: {samples: [{reached: true, ms: 1200}]}},
   lazada: {route: {ok: 3, total: 3}, follow: {samples: [{reached: false, ms: 20000}]}},
   tiki: {route: {ok: 3, total: 3}, follow: {samples: [{reached: true, ms: 2500}]}},
   tiktok: {route: {ok: 3, total: 3}, follow: {samples: [{reached: true, ms: 1600}]}},
   cellphones: {route: {ok: 3, total: 3}, follow: {samples: [{reached: true, ms: 4800}]}}
  }
 };
 const khachThayLiveShape = {
  source: 'fixture:khach-thay-live',
  observed_at: NOW_2411,
  numbers: {deals_by_platform: {Shopee: 16, Lazada: 9, TikTok: 11, Tiki: 12, CellphoneS: 12}}
 };
 const opusRes = probeI6Route({
  runs: opusShapeRuns,
  shelf: khachThayLiveShape,
  now: NOW_2411,
  thresholds: {MAX_MEDIAN_MS: 5000}
 });
 assert.equal(opusRes.status, 'FAIL');
 assert.deepEqual(opusRes.reasons, ['KHONG_TOI_SAN:lazada']);
 assert.equal(opusRes.score_or_metric.per_platform.shopee.shelf, 16);
});
