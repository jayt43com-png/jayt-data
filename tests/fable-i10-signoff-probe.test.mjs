import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
 probeI10Signoff,
 REQUIRED_WIDTHS,
 ARGON_CRITERIA_COUNT,
 ARGON_MIN_RATIO,
 MAX_AGE_HOURS
} from '../lib/fable-i10-signoff-probe.mjs';

const fixtureDir = new URL('./fixtures/fable-i10/', import.meta.url);
const loadFixture = async name => JSON.parse(await readFile(new URL(name, fixtureDir), 'utf8'));

const manifestOk = await loadFixture('manifest-d2ff4189.json');
const argonOk = await loadFixture('argon-d2ff4189.json');
const opusOk = await loadFixture('opus-live-d2ff4189.json');
const opusLechCommit = await loadFixture('opus-lech-commit.json');

const NOW_2411 = '2026-11-24T15:30:00.000Z';

test('I10 dương: ba fixture d2ff4189 cùng commit và đạt ngưỡng -> PASS', () => {
 assert.deepEqual(REQUIRED_WIDTHS, [375, 768, 1024, 1280]);
 assert.equal(ARGON_CRITERIA_COUNT, 3);
 assert.equal(ARGON_MIN_RATIO, 0.8);
 assert.equal(MAX_AGE_HOURS, 72);

 const result = probeI10Signoff({
  manifest: manifestOk,
  argon: argonOk,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(result.criterion, 'I10');
 assert.equal(result.status, 'PASS');
 assert.deepEqual(result.reasons, []);
 assert.equal(result.score_or_metric.widths_ok, true);
 assert.equal(result.score_or_metric.argon.length, ARGON_CRITERIA_COUNT);
 assert.equal(result.score_or_metric.opus_verdict, 'PASS');
 assert.equal(result.score_or_metric.commit, 'd2ff4189');
 assert.equal(result.observed_at, manifestOk.observed_at);
});

test('I10 âm: opus-lech-commit (snapshot 5012bab) -> FAIL LECH_COMMIT, manifest thiếu 768 -> FAIL THIEU_KHO_768', () => {
 const resLech = probeI10Signoff({
  manifest: manifestOk,
  argon: argonOk,
  opus: opusLechCommit,
  now: NOW_2411
 });
 assert.equal(resLech.status, 'FAIL');
 assert.ok(resLech.reasons.includes('LECH_COMMIT'));
 assert.equal(resLech.score_or_metric.commit, null);

 const no768 = structuredClone(manifestOk);
 no768.shots = no768.shots.filter(s => s.width !== 768);
 const resNo768 = probeI10Signoff({
  manifest: no768,
  argon: argonOk,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(resNo768.status, 'FAIL');
 assert.ok(resNo768.reasons.includes('THIEU_KHO_768'));
 assert.equal(resNo768.score_or_metric.widths_ok, false);
});

test('I10 biên ngưỡng: score/max đúng 0.8 -> PASS, 0.79 -> FAIL ARGON_THAP, argon 2 tiêu chí -> FAIL ARGON_SAI_SO_TIEU_CHI', () => {
 const argon80 = structuredClone(argonOk);
 argon80.criteria[0] = {id: 'hop-dong', score: 8, max: 10};
 const pass80 = probeI10Signoff({
  manifest: manifestOk,
  argon: argon80,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(pass80.status, 'PASS');
 assert.equal(pass80.score_or_metric.argon[0].ratio, 0.8);

 const argon79 = structuredClone(argonOk);
 argon79.criteria[1] = {id: 'hoi-quy', score: 7.9, max: 10};
 const fail79 = probeI10Signoff({
  manifest: manifestOk,
  argon: argon79,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(fail79.status, 'FAIL');
 assert.ok(fail79.reasons.includes('ARGON_THAP:hoi-quy'));

 const argon2 = structuredClone(argonOk);
 argon2.criteria = argon2.criteria.slice(0, 2);
 const failCount = probeI10Signoff({
  manifest: manifestOk,
  argon: argon2,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(failCount.status, 'FAIL');
 assert.ok(failCount.reasons.includes('ARGON_SAI_SO_TIEU_CHI'));
});

test('I10 biên rỗng và lỗi: opus null hoặc criteria=[] -> FAIL DAU_VAO_RONG không throw, max=0 -> FAIL không chia cho 0', () => {
 const resNullOpus = probeI10Signoff({
  manifest: manifestOk,
  argon: argonOk,
  opus: null,
  now: NOW_2411
 });
 assert.equal(resNullOpus.status, 'FAIL');
 assert.ok(resNullOpus.reasons.includes('DAU_VAO_RONG'));
 assert.ok(resNullOpus.reasons.includes('THIEU_NGUON'));

 const emptyCriteria = structuredClone(argonOk);
 emptyCriteria.criteria = [];
 const resEmptyCrit = probeI10Signoff({
  manifest: manifestOk,
  argon: emptyCriteria,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(resEmptyCrit.status, 'FAIL');
 assert.ok(resEmptyCrit.reasons.includes('DAU_VAO_RONG'));

 const zeroMax = structuredClone(argonOk);
 zeroMax.criteria[2] = {id: 'pham-vi', score: 8, max: 0};
 const resZeroMax = probeI10Signoff({
  manifest: manifestOk,
  argon: zeroMax,
  opus: opusOk,
  now: NOW_2411
 });
 assert.equal(resZeroMax.status, 'FAIL');
 assert.ok(resZeroMax.reasons.includes('ARGON_THAP:pham-vi'));
 assert.equal(resZeroMax.score_or_metric.argon[2].ratio, null);
});

test('I10 biên tải, open P1 và độ tươi: Opus RISK kèm 80 mục P2/P3 và 1 P1, quá 72h -> gom đủ OPUS_RISK, MO_P1, SO_DO_CU', () => {
 const opusRisk = structuredClone(opusOk);
 opusRisk.verdict = 'RISK';
 opusRisk.open = Array.from({length: 80}, (_, idx) => ({
  id: `OP-${idx}`,
  sev: idx === 12 ? 'P1' : 'P2'
 }));
 const oldestMs = Date.parse(manifestOk.observed_at);
 const res = probeI10Signoff({
  manifest: manifestOk,
  argon: argonOk,
  opus: opusRisk,
  now: oldestMs + MAX_AGE_HOURS * 3600000 + 1
 });
 assert.equal(res.status, 'FAIL');
 for (const code of ['OPUS_RISK', 'MO_P1:OP-12', 'SO_DO_CU']) {
  assert.ok(res.reasons.includes(code), `Thiếu mã lỗi ${code}`);
 }
});
