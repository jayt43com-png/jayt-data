import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 probeI1Visual,
 REQUIRED_WIDTHS,
 MIN_FRAME_SCORE,
 MAX_AGE_HOURS
} from '../lib/fable-i1-visual-probe.mjs';

const fixtureDir = new URL('./fixtures/fable-i1/', import.meta.url);
const loadFixture = async name => JSON.parse(await readFile(new URL(name, fixtureDir), 'utf8'));

const manifestOk = await loadFixture('manifest-d2ff4189.json');
const frameScoresOk = await loadFixture('frame-diem-d2ff4189.json');
const manifestMissing768 = await loadFixture('manifest-thieu-768.json');

const NOW_2411 = '2026-11-24T15:30:00.000Z';

test('I1 dương: fixture d2ff4189 đủ 4 khổ, dark 375, dialog, điểm >= 8.0 -> PASS', () => {
 assert.deepEqual(REQUIRED_WIDTHS, [375, 768, 1024, 1280]);
 assert.equal(MIN_FRAME_SCORE, 8.0);
 assert.equal(MAX_AGE_HOURS, 72);

 const result = probeI1Visual({
  manifest: manifestOk,
  frameScores: frameScoresOk,
  now: NOW_2411
 });
 assert.equal(result.criterion, 'I1');
 assert.equal(result.status, 'PASS');
 assert.deepEqual(result.reasons, []);
 assert.equal(result.score_or_metric.widths_ok, true);
 assert.equal(result.score_or_metric.dark375, true);
 assert.equal(result.score_or_metric.dialog, true);
 assert.equal(result.score_or_metric.min_score, 8.2);
 assert.ok(typeof result.source === 'string' && result.source.length > 0);
 assert.equal(result.observed_at, manifestOk.observed_at);
});

test('I1 âm: manifest-thieu-768, thiếu dark375, thiếu dialog, lệch commit -> FAIL đúng mã lý do', () => {
 const resMissing768 = probeI1Visual({
  manifest: manifestMissing768,
  frameScores: frameScoresOk,
  now: NOW_2411
 });
 assert.equal(resMissing768.status, 'FAIL');
 assert.ok(resMissing768.reasons.includes('THIEU_KHO_768'));
 assert.equal(resMissing768.score_or_metric.widths_ok, false);

 const noDarkNoDialog = structuredClone(manifestOk);
 noDarkNoDialog.shots = noDarkNoDialog.shots.filter(s => s.theme !== 'dark' && s.kind !== 'dialog');
 const resNoDark = probeI1Visual({
  manifest: noDarkNoDialog,
  frameScores: frameScoresOk,
  now: NOW_2411
 });
 assert.equal(resNoDark.status, 'FAIL');
 assert.ok(resNoDark.reasons.includes('THIEU_DARK_375'));
 assert.ok(resNoDark.reasons.includes('THIEU_DIALOG'));

 const mismatchScores = structuredClone(frameScoresOk);
 mismatchScores.commit = '5012bab';
 const resMismatch = probeI1Visual({
  manifest: manifestOk,
  frameScores: mismatchScores,
  now: NOW_2411
 });
 assert.equal(resMismatch.status, 'FAIL');
 assert.ok(resMismatch.reasons.includes('LECH_COMMIT'));
});

test('I1 biên ngưỡng: frame score đúng 8.0 -> PASS, 7.99 -> FAIL DIEM_THAP, đúng 72h -> PASS, 72h+1ms -> SO_DO_CU', () => {
 const exact8 = structuredClone(frameScoresOk);
 exact8.frames[0].score = 8.0;
 const pass8 = probeI1Visual({
  manifest: manifestOk,
  frameScores: exact8,
  now: NOW_2411
 });
 assert.equal(pass8.status, 'PASS');
 assert.equal(pass8.score_or_metric.min_score, 8.0);

 const below8 = structuredClone(frameScoresOk);
 below8.frames[2].score = 7.99;
 const fail799 = probeI1Visual({
  manifest: manifestOk,
  frameScores: below8,
  now: NOW_2411
 });
 assert.equal(fail799.status, 'FAIL');
 assert.equal(fail799.score_or_metric.min_score, 7.99);
 assert.ok(fail799.reasons.includes(`DIEM_THAP:${below8.frames[2].file}`));

 const oldestMs = Date.parse(manifestOk.observed_at);
 const exact72h = probeI1Visual({
  manifest: manifestOk,
  frameScores: frameScoresOk,
  now: oldestMs + MAX_AGE_HOURS * 3600000
 });
 assert.equal(exact72h.status, 'PASS');

 const stale = probeI1Visual({
  manifest: manifestOk,
  frameScores: frameScoresOk,
  now: oldestMs + MAX_AGE_HOURS * 3600000 + 1
 });
 assert.equal(stale.status, 'FAIL');
 assert.ok(stale.reasons.includes('SO_DO_CU'));
});

test('I1 biên rỗng và lỗi: manifest {} hoặc shots=[] -> FAIL DAU_VAO_RONG không throw, thiếu observed_at -> THIEU_NGUON', () => {
 const emptyObj = probeI1Visual({manifest: {}, frameScores: frameScoresOk, now: NOW_2411});
 assert.equal(emptyObj.status, 'FAIL');
 assert.ok(emptyObj.reasons.includes('DAU_VAO_RONG'));
 assert.ok(emptyObj.reasons.includes('THIEU_NGUON'));

 const emptyShots = structuredClone(manifestOk);
 emptyShots.shots = [];
 const resEmptyShots = probeI1Visual({manifest: emptyShots, frameScores: frameScoresOk, now: NOW_2411});
 assert.equal(resEmptyShots.status, 'FAIL');
 assert.ok(resEmptyShots.reasons.includes('DAU_VAO_RONG'));

 const noArgs = probeI1Visual();
 assert.equal(noArgs.status, 'FAIL');
 assert.ok(noArgs.reasons.includes('DAU_VAO_RONG'));

 const noObserved = structuredClone(manifestOk);
 delete noObserved.observed_at;
 const resNoObs = probeI1Visual({manifest: noObserved, frameScores: frameScoresOk, now: NOW_2411});
 assert.equal(resNoObs.status, 'FAIL');
 assert.ok(resNoObs.reasons.includes('THIEU_NGUON'));
});

test('I1 biên tải: 200 ảnh chụp và 60 khung chấm trong đó 2 khung lỗi vẫn xử lý trọn vẹn không dừng sớm', () => {
 const bigManifest = structuredClone(manifestOk);
 for (let i = 0; i < 200; i++) {
  bigManifest.shots.push({
   width: REQUIRED_WIDTHS[i % REQUIRED_WIDTHS.length],
   theme: 'light',
   kind: 'page',
   file: `extra_${i}.jpg`,
   bytes: i === 10 ? 0 : 85000
  });
 }
 const bigScores = structuredClone(frameScoresOk);
 bigScores.frames = Array.from({length: 60}, (_, idx) => ({
  file: `frame_${idx}.jpg`,
  score: idx === 15 ? 7.4 : idx === 45 ? 7.8 : 8.5
 }));
 const res = probeI1Visual({manifest: bigManifest, frameScores: bigScores, now: NOW_2411});
 assert.equal(res.status, 'FAIL');
 assert.equal(res.score_or_metric.widths_ok, true);
 assert.equal(res.score_or_metric.min_score, 7.4);
 assert.ok(res.reasons.includes('DIEM_THAP:frame_15.jpg'));
 assert.ok(res.reasons.includes('DIEM_THAP:frame_45.jpg'));
});
