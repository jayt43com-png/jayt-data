import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 probeI7Readiness,
 REQUIRED_STEPS,
 RATE_PATH,
 MAX_AGE_HOURS,
 REQUIRE_PROD_POST
} from '../lib/fable-i7-readiness-probe.mjs';

const fixtureDir = new URL('./fixtures/fable-i7/', import.meta.url);
const loadFixture = async name => JSON.parse(await readFile(new URL(name, fixtureDir), 'utf8'));

const prelive2411 = await loadFixture('prelive-20261124.json');
const cfSec2411 = await loadFixture('cf-security-20261124.json');
const reviewTdh03 = await loadFixture('review-tdh03.json');
const duDieuKien = await loadFixture('du-dieu-kien.json');

const NOW_2411 = '2026-11-24T15:30:00.000Z';

test('I7 âm (số đo thật 24/11): fixture 20261124 -> FAIL đủ B3_THIEU_RATE, BUOC_SKIP:golive-blocks, REVIEW_RISK, MO_P1, CHUA_POST', () => {
 const result = probeI7Readiness({
  prelive: prelive2411,
  cfSecurity: cfSec2411,
  review: reviewTdh03,
  now: NOW_2411
 });
 assert.equal(result.criterion, 'I7');
 assert.equal(result.status, 'FAIL');
 for (const expected of [
  'BUOC_SKIP:golive-blocks',
  'CHUA_POST',
  'B3_THIEU_RATE',
  'REVIEW_RISK',
  'MO_P1:V2-11320'
 ]) {
  assert.ok(result.reasons.includes(expected), `Thiếu mã lỗi ${expected} trong ${result.reasons.join(', ')}`);
 }
 assert.equal(result.score_or_metric.steps_pass, 2);
 assert.equal(result.score_or_metric.b1, 'block');
 assert.equal(result.score_or_metric.b2, true);
 assert.equal(result.score_or_metric.b3, false);
 assert.equal(result.score_or_metric.review_verdict, 'RISK');
 assert.equal(result.score_or_metric.open_p0p1, 1);
 assert.equal(result.score_or_metric.post_run, false);
});

test('I7 dương: du-dieu-kien đủ mọi cổng -> PASS và hỗ trợ REQUIRE_PROD_POST=false ở giai đoạn trước chữ "lên"', () => {
 assert.deepEqual(REQUIRED_STEPS, ['golive-integ', 'diem-q10', 'golive-blocks']);
 assert.equal(RATE_PATH, '/studio-api/');
 assert.equal(MAX_AGE_HOURS, 72);
 assert.equal(REQUIRE_PROD_POST, true);

 const result = probeI7Readiness({
  prelive: duDieuKien.prelive,
  cfSecurity: duDieuKien.cfSecurity,
  review: duDieuKien.review,
  now: NOW_2411
 });
 assert.equal(result.status, 'PASS');
 assert.deepEqual(result.reasons, []);
 assert.equal(result.score_or_metric.steps_pass, REQUIRED_STEPS.length);
 assert.equal(result.score_or_metric.b3, true);
 assert.equal(result.score_or_metric.post_run, true);

 const previewPostPrelive = structuredClone(duDieuKien.prelive);
 previewPostPrelive.post_run = false;
 previewPostPrelive.preview_post_run = true;
 const workerRateCf = structuredClone(duDieuKien.cfSecurity);
 workerRateCf.b3_rate_rules = [];
 workerRateCf.worker_rate_limiter = {enabled: true, path_prefix: '/studio-api/'};

 const strictRes = probeI7Readiness({
  prelive: previewPostPrelive,
  cfSecurity: workerRateCf,
  review: duDieuKien.review,
  now: NOW_2411
 });
 assert.equal(strictRes.status, 'FAIL');
 assert.ok(strictRes.reasons.includes('CHUA_POST'));
 assert.ok(strictRes.reasons.includes('B3_THIEU_RATE'));

 const preCutoverRes = probeI7Readiness({
  prelive: previewPostPrelive,
  cfSecurity: workerRateCf,
  review: duDieuKien.review,
  now: NOW_2411,
  thresholds: {REQUIRE_PROD_POST: false}
 });
 assert.equal(preCutoverRes.status, 'PASS');
 assert.deepEqual(preCutoverRes.reasons, []);
});

test('I7 biên ngưỡng: exit 0 nhưng bước bắt buộc SKIP -> FAIL, path_prefix thiếu dấu "/" -> FAIL B3_THIEU_RATE, open chỉ có P2 với verdict PASS -> PASS', () => {
 const skipStep = structuredClone(duDieuKien.prelive);
 skipStep.steps[2].status = 'SKIP';
 const resSkip = probeI7Readiness({
  prelive: skipStep,
  cfSecurity: duDieuKien.cfSecurity,
  review: duDieuKien.review,
  now: NOW_2411
 });
 assert.equal(resSkip.status, 'FAIL');
 assert.ok(resSkip.reasons.includes('BUOC_SKIP:golive-blocks'));

 const noSlashCf = structuredClone(duDieuKien.cfSecurity);
 noSlashCf.b3_rate_rules = [{path_prefix: '/studio-api'}];
 const resNoSlash = probeI7Readiness({
  prelive: duDieuKien.prelive,
  cfSecurity: noSlashCf,
  review: duDieuKien.review,
  now: NOW_2411
 });
 assert.equal(resNoSlash.status, 'FAIL');
 assert.ok(resNoSlash.reasons.includes('B3_THIEU_RATE'));

 const reviewWithP2Only = structuredClone(duDieuKien.review);
 reviewWithP2Only.open.push({id: 'V2-11367', sev: 'P2'});
 const resP2Pass = probeI7Readiness({
  prelive: duDieuKien.prelive,
  cfSecurity: duDieuKien.cfSecurity,
  review: reviewWithP2Only,
  now: NOW_2411
 });
 assert.equal(resP2Pass.status, 'PASS');
 assert.equal(resP2Pass.score_or_metric.open_p0p1, 0);
});

test('I7 biên rỗng và lỗi: steps=[] -> FAIL BUOC_SKIP cho cả 3 bước, cfSecurity null -> FAIL DAU_VAO_RONG không throw', () => {
 const emptySteps = structuredClone(duDieuKien.prelive);
 emptySteps.steps = [];
 const resEmptySteps = probeI7Readiness({
  prelive: emptySteps,
  cfSecurity: duDieuKien.cfSecurity,
  review: duDieuKien.review,
  now: NOW_2411
 });
 assert.equal(resEmptySteps.status, 'FAIL');
 for (const stepName of REQUIRED_STEPS) {
  assert.ok(resEmptySteps.reasons.includes(`BUOC_SKIP:${stepName}`));
 }

 const resNullCf = probeI7Readiness({
  prelive: duDieuKien.prelive,
  cfSecurity: null,
  review: duDieuKien.review,
  now: NOW_2411
 });
 assert.equal(resNullCf.status, 'FAIL');
 assert.ok(resNullCf.reasons.includes('DAU_VAO_RONG'));
 assert.ok(resNullCf.reasons.includes('THIEU_NGUON'));

 const noArgs = probeI7Readiness();
 assert.equal(noArgs.status, 'FAIL');
 assert.ok(noArgs.reasons.includes('DAU_VAO_RONG'));
});

test('I7 biên tải và độ tươi: 100 mục tồn P2/P3 kèm 2 P1, exit khác 0, B1/B2 sai, quá 72h -> gom đủ mã lỗi', () => {
 const badPrelive = structuredClone(duDieuKien.prelive);
 badPrelive.exit_code = 1;
 badPrelive.steps[0].status = 'FAIL';
 const badCf = structuredClone(duDieuKien.cfSecurity);
 badCf.b1_ai_scrapers = 'allow';
 badCf.b2_bot_fight = false;
 const heavyReview = structuredClone(duDieuKien.review);
 heavyReview.open = Array.from({length: 100}, (_, idx) => ({
  id: `ISS-${idx}`,
  sev: idx === 5 ? 'P0' : idx === 55 ? 'P1' : 'P3'
 }));
 const obsMs = Date.parse(duDieuKien.prelive.observed_at);
 const res = probeI7Readiness({
  prelive: badPrelive,
  cfSecurity: badCf,
  review: heavyReview,
  now: obsMs + MAX_AGE_HOURS * 3600000 + 1
 });
 assert.equal(res.status, 'FAIL');
 assert.equal(res.score_or_metric.open_p0p1, 2);
 for (const code of ['EXIT_KHAC_0', 'BUOC_FAIL:golive-integ', 'B1_SAI', 'B2_TAT', 'MO_P0:ISS-5', 'MO_P1:ISS-55', 'SO_DO_CU']) {
  assert.ok(res.reasons.includes(code), `Thiếu mã ${code}`);
 }
});
