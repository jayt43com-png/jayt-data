import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {runSourceHealthReport, updateCrossMarketHealth} from '../scripts/source-health-report.mjs';
import {snapshotInputs} from '../scripts/build-snapshot.mjs';

const now = Date.parse('2026-11-17T05:00:00Z');
const records = ['tiki', 'cellphones', 'shopee'].map(platform => ({platform, id: platform + ':15',
 name: 'Apple iPhone 15 128GB', price_vnd: 15000000, source: 'fixture',
 observed_at: new Date(now - 1000).toISOString()}));
async function workspace(t) {
 const root = await mkdtemp(new URL('../.tmp-cross-market-wiring-', import.meta.url));
 t.after(() => rm(root, {recursive: true, force: true}));
 const report = await runSourceHealthReport({root, now, query: async () => ({results: []})});
 return {root, report};
}
const load = async file => JSON.parse(await readFile(file, 'utf8'));

test('automatic feed matches the catalog after history intake and before snapshot publication', async () => {
 const code = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 const intake = code.indexOf('await appendHistoryCandidates(catalog, {now})');
 const match = code.indexOf('await updateCrossMarketHealth(catalog.records, {root, now})');
 const publish = code.indexOf('const publishedSnapshot = await runBuildSnapshot(');
 assert.ok(intake > 0 && match > intake && publish > match);
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /cron:/);
 assert.match(workflow, /node scripts\/cloud-feed-jobs.mjs --live/);
 assert.match(workflow, /state\/cloud\//);
});

test('current and daily source health consume written groups and refresh both thresholds', async t => {
 const {root, report} = await workspace(t);
 for (const [count, two, three] of [[3, 1, 1], [2, 1, 0], [1, 0, 0]]) {
  const result = await updateCrossMarketHealth(records.slice(0, count), {root, now});
  assert.deepEqual(result, {generated_at: new Date(now).toISOString(), status: 'WRITTEN',
   groups_total: 1, groups_2_plus: two, groups_3_plus: three});
  const artifact = await load(join(root, 'cross-market-groups.json'));
  assert.equal(artifact.groups[0].members.length, count);
  assert.equal(artifact.groups_3_plus, three);
  assert.equal(artifact.groups_2_plus, two);
  for (const file of ['source-health-report.json', join('source-health-report', report.day + '.json')]) {
   const saved = await load(join(root, file));
   assert.deepEqual(saved.cross_market_groups, result);
   delete saved.cross_market_groups;
   assert.deepEqual(saved, report);
  }
 }
});

test('held empty input preserves the group artifact and marks current counts as held', async t => {
 const {root} = await workspace(t);
 await updateCrossMarketHealth(records, {root, now});
 const file = join(root, 'cross-market-groups.json'), before = await readFile(file, 'utf8');
 const result = await updateCrossMarketHealth([], {root, now: now + 1000});
 assert.equal(result.status, 'HELD');
 assert.equal(result.groups_3_plus, 0);
 assert.equal(await readFile(file, 'utf8'), before);
 assert.deepEqual((await load(join(root, 'source-health-report.json'))).cross_market_groups, result);
});

test('local snapshot catalog reaches source health without inventing model or price fields', async t => {
 const {root} = await workspace(t);
 const input = await snapshotInputs({tolerateSourceErrors: true, now});
 const rows = input.catalog?.records ?? [];
 const result = await updateCrossMarketHealth(rows, {root, now});
 const report = await load(join(root, 'source-health-report.json'));
 assert.deepEqual(report.cross_market_groups, result);
 assert.ok(Number.isSafeInteger(result.groups_2_plus));
 assert.ok(result.groups_2_plus >= result.groups_3_plus);
});
