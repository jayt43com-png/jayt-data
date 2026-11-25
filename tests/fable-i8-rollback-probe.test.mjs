import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {probeI8Rollback, MAX_AGE_HOURS} from '../lib/fable-i8-rollback-probe.mjs';

const fixtureDir = new URL('./fixtures/fable-i8/', import.meta.url);
const loadFixture = async name => JSON.parse(await readFile(new URL(name, fixtureDir), 'utf8'));

const deployments2411 = await loadFixture('deployments-20261124.json');
const project2411 = await loadFixture('project-20261124.json');

const ANCHOR_72BC = '72bc7511-882a-445c-9de8-b8aef253a7ac';
const OLD_69A8 = '69a87cd6-6532-4ee5-9d2a-904fcaac2cd9';
const NOW_2411 = '2026-11-24T15:30:00.000Z';

test('I8 dương (số đo thật 24/11): anchorId 72bc7511 ở cả chế độ anchor và previous -> PASS, is_canonical=true', () => {
 assert.equal(MAX_AGE_HOURS, 72);

 const anchorRes = probeI8Rollback({
  deployments: deployments2411,
  project: project2411,
  anchorId: ANCHOR_72BC,
  mode: 'anchor',
  now: NOW_2411
 });
 assert.equal(anchorRes.criterion, 'I8');
 assert.equal(anchorRes.status, 'PASS');
 assert.deepEqual(anchorRes.reasons, []);
 assert.equal(anchorRes.score_or_metric.anchor_short_id, '72bc7511');
 assert.equal(anchorRes.score_or_metric.is_canonical, true);
 assert.equal(anchorRes.score_or_metric.stage, 'deploy:success');
 assert.equal(anchorRes.score_or_metric.previous_ok_id, null);

 const prevRes = probeI8Rollback({
  deployments: deployments2411,
  project: project2411,
  anchorId: ANCHOR_72BC,
  mode: 'previous',
  now: NOW_2411
 });
 assert.equal(prevRes.status, 'PASS');
 assert.equal(prevRes.score_or_metric.previous_ok_id, OLD_69A8);
});

test('I8 âm: anchorId bắt đầu 69a87cd6 -> FAIL KHONG_PHAI_CANONICAL hoặc KHONG_THAY_MOC', () => {
 const nonCanonical = probeI8Rollback({
  deployments: deployments2411,
  project: project2411,
  anchorId: OLD_69A8,
  now: NOW_2411
 });
 assert.equal(nonCanonical.status, 'FAIL');
 assert.ok(nonCanonical.reasons.includes('KHONG_PHAI_CANONICAL'));
 assert.equal(nonCanonical.score_or_metric.is_canonical, false);

 const prefixOnly = probeI8Rollback({
  deployments: deployments2411,
  project: project2411,
  anchorId: '69a87cd6',
  now: NOW_2411
 });
 assert.equal(prefixOnly.status, 'FAIL');
 assert.ok(prefixOnly.reasons.includes('KHONG_THAY_MOC'));
});

test('I8 biên ngưỡng: stage deploy/active -> FAIL STAGE_deploy_active, observed_at đúng 72h -> PASS, 72h+1s -> FAIL SO_DO_CU', () => {
 const activeDep = structuredClone(deployments2411);
 activeDep.items[0].latest_stage = {name: 'deploy', status: 'active'};
 const resStage = probeI8Rollback({
  deployments: activeDep,
  project: project2411,
  anchorId: ANCHOR_72BC,
  now: NOW_2411
 });
 assert.equal(resStage.status, 'FAIL');
 assert.ok(resStage.reasons.includes('STAGE_deploy_active'));

 const obsMs = Date.parse(deployments2411.observed_at);
 const exact72h = probeI8Rollback({
  deployments: deployments2411,
  project: project2411,
  anchorId: ANCHOR_72BC,
  now: obsMs + MAX_AGE_HOURS * 3600000
 });
 assert.equal(exact72h.status, 'PASS');

 const over72h = probeI8Rollback({
  deployments: deployments2411,
  project: project2411,
  anchorId: ANCHOR_72BC,
  now: obsMs + MAX_AGE_HOURS * 3600000 + 1000
 });
 assert.equal(over72h.status, 'FAIL');
 assert.ok(over72h.reasons.includes('SO_DO_CU'));
});

test('I8 biên rỗng và lỗi: items=[] -> FAIL DAU_VAO_RONG, mode previous chỉ có 1 bản -> FAIL KHONG_CO_BAN_LUI không throw', () => {
 const emptyDeps = structuredClone(deployments2411);
 emptyDeps.items = [];
 const resEmpty = probeI8Rollback({
  deployments: emptyDeps,
  project: project2411,
  anchorId: ANCHOR_72BC,
  now: NOW_2411
 });
 assert.equal(resEmpty.status, 'FAIL');
 assert.ok(resEmpty.reasons.includes('DAU_VAO_RONG'));

 const singleDep = structuredClone(deployments2411);
 singleDep.items = [singleDep.items[0]];
 const resNoPrev = probeI8Rollback({
  deployments: singleDep,
  project: project2411,
  anchorId: ANCHOR_72BC,
  mode: 'previous',
  now: NOW_2411
 });
 assert.equal(resNoPrev.status, 'FAIL');
 assert.ok(resNoPrev.reasons.includes('KHONG_CO_BAN_LUI'));

 const noArgs = probeI8Rollback();
 assert.equal(noArgs.status, 'FAIL');
 assert.ok(noArgs.reasons.includes('DAU_VAO_RONG'));
 assert.ok(noArgs.reasons.includes('THIEU_NGUON'));
});

test('I8 biên tải và điều kiện phụ: 150 bản preview/skipped xen kẽ và timestamp 7 chữ số thập phân Cloudflare/PS', () => {
 const noisy = structuredClone(deployments2411);
 noisy.observed_at = '2026-11-24T14:20:00.9087486Z';
 const noisyProj = structuredClone(project2411);
 noisyProj.observed_at = '2026-11-24T14:20:00.9087486Z';
 noisy.items = [
  ...Array.from({length: 150}, (_, idx) => ({
   id: `preview-${idx}`,
   short_id: `prv${idx}`,
   environment: idx % 2 === 0 ? 'preview' : 'production',
   latest_stage: {name: 'deploy', status: idx % 3 === 0 ? 'failure' : 'success'},
   is_skipped: idx % 2 === 1,
   created_on: '2026-11-10T00:00:00.1234567Z',
   url: `https://prv${idx}.jayt43-web.pages.dev`
  })),
  deployments2411.items[0],
  deployments2411.items[1]
 ];
 const okRes = probeI8Rollback({
  deployments: noisy,
  project: noisyProj,
  anchorId: ANCHOR_72BC,
  mode: 'previous',
  now: NOW_2411
 });
 assert.equal(okRes.status, 'PASS');
 assert.equal(okRes.score_or_metric.previous_ok_id, OLD_69A8);

 const brokenAnchor = structuredClone(deployments2411);
 brokenAnchor.items[0].environment = 'preview';
 brokenAnchor.items[0].is_skipped = true;
 brokenAnchor.items[0].url = 'https://wrong.jayt43-web.pages.dev';
 const failRes = probeI8Rollback({
  deployments: brokenAnchor,
  project: project2411,
  anchorId: ANCHOR_72BC,
  now: NOW_2411
 });
 assert.equal(failRes.status, 'FAIL');
 for (const code of ['KHONG_PHAI_PROD', 'BI_SKIP', 'URL_LECH']) {
  assert.ok(failRes.reasons.includes(code));
 }
});
