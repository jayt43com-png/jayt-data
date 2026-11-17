import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {appendHistoryCandidates} from '../scripts/cloud-feed-jobs.mjs';
import {selectorInput} from '../scripts/deal-selector.mjs';
import {runSourceHealthReport} from '../scripts/source-health-report.mjs';

const now = Date.parse('2026-11-17T05:00:00Z');
const ttl = 72 * 3600000;
const platforms = ['shopee', 'tiktok'];
const candidate = (platform, age = 3600000, extra = {}) => ({
 id: `${platform}:123`, platform, title: 'Món thử nghiệm', price_vnd: 80000,
 source: 'fixture', observed_at: new Date(now - age).toISOString(), ...extra
});
const makeCatalog = () => selectorInput({records: [candidate('tiki')],
 priceObservations: [{source: 'fixture', observed_at: new Date(now).toISOString(), price_vnd: 100000}]});

async function workspace(t) {
 const directory = await mkdtemp(new URL('./fixtures/V2-10601-', import.meta.url));
 t.after(() => rm(directory, {recursive: true, force: true}));
 return directory;
}
const save = (directory, platform, value) => writeFile(join(directory, `${platform}-history-candidates.json`), JSON.stringify(value) + '\n');

test('history audit: scheduled feed reports diagnostics before catalog intake', async () => {
 const code = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 const health = code.indexOf('await runSourceHealthReport(');
 assert.ok(health > 0 && health < code.indexOf('await appendHistoryCandidates(catalog, {now})'));
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /cron:/);
 assert.match(workflow, /node scripts\/cloud-feed-jobs.mjs --live/);
 assert.match(workflow, /state\/cloud\//);
});

test('history audit: current and daily source health retain counts, codes and refreshed results', async t => {
 const directory = await workspace(t), root = join(directory, 'cloud');
 const row = platform => candidate(platform, 0, {image: 'https://example.com/product.jpg',
  source_url: platform === 'shopee' ? 'https://shopee.vn/product/1/123' : 'https://www.tiktok.com/view/product/123'});
 await save(directory, 'shopee', {records: [row('shopee'), {...row('shopee'), price_vnd: 0}]});
 await save(directory, 'tiktok', {records: [row('tiktok')]});
 const files = platforms.map(platform => join(directory, `${platform}-history-candidates.json`));
 const before = await Promise.all(files.map(file => readFile(file, 'utf8')));
 const run = () => runSourceHealthReport({directory, root, now, query: async () => ({results: []})});
 const report = await run(), audit = report.history_candidate_audit;
 assert.equal(audit.total, 3);
 assert.equal(audit.valid, 2);
 assert.equal(audit.invalid, 1);
 assert.equal(audit.valid + audit.invalid, audit.total);
 assert.equal(audit.errorCounts.DUP_SKU, 1);
 assert.equal(audit.errorCounts.PRICE_NON_POSITIVE, 1);
 assert.deepEqual(audit.platforms.shopee.errors[0].codes, ['DUP_SKU', 'PRICE_NON_POSITIVE']);
 assert.deepEqual(audit.fileErrors, []);
 assert.deepEqual(await Promise.all(files.map(file => readFile(file, 'utf8'))), before);
 for (const file of ['source-health-report.json', join('source-health-report', report.day + '.json')])
  assert.deepEqual(JSON.parse(await readFile(join(root, file), 'utf8')).history_candidate_audit, audit);
 await save(directory, 'shopee', {records: [row('shopee')]});
 const refreshed = (await run()).history_candidate_audit;
 assert.equal(refreshed.total, 2);
 assert.equal(refreshed.valid, 2);
 assert.equal(refreshed.invalid, 0);
 assert.ok(Object.values(refreshed.errorCounts).every(count => count === 0));
});

test('history audit: malformed and missing input still reach source health artifacts', async t => {
 const directory = await workspace(t), root = join(directory, 'cloud');
 await writeFile(join(directory, 'shopee-history-candidates.json'), '{');
 const report = await runSourceHealthReport({directory, root, now, query: async () => ({results: []})});
 const audit = report.history_candidate_audit;
 assert.equal(audit.total, 0);
 assert.equal(audit.valid + audit.invalid, audit.total);
 assert.deepEqual(audit.fileErrors.map(({platform, code}) => ({platform, code})), [
  {platform: 'shopee', code: 'INVALID_JSON'}, {platform: 'tiktok', code: 'MISSING_FILE'}
 ]);
 for (const file of ['source-health-report.json', join('source-health-report', report.day + '.json')])
  assert.deepEqual(JSON.parse(await readFile(join(root, file), 'utf8')).history_candidate_audit, audit);
});

for (const platform of platforms) {
 test(`history ${platform}: fresh unseen id -> appended without changing existing data`, async t => {
  const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
  const row = candidate(platform);
  await save(directory, platform, {records: [row]});
  await appendHistoryCandidates(catalog, {directory, now});
  assert.deepEqual(catalog, {...before, records: [...before.records, row]});
 });

 for (const [label, age, accepted] of [
  ['one millisecond below 72h', ttl - 1, true],
  ['exactly 72h', ttl, false],
  ['one millisecond above 72h', ttl + 1, false]
 ]) test(`history ${platform}: ${label} -> ${accepted ? 'appended' : 'excluded'}`, async t => {
  const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
  const row = candidate(platform, age);
  await save(directory, platform, {records: [row]});
  await appendHistoryCandidates(catalog, {directory, now});
  assert.deepEqual(catalog, {...before, records: accepted ? [...before.records, row] : before.records});
 });

 test(`history ${platform}: existing id even on another platform -> original retained`, async t => {
  const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
  await save(directory, platform, {records: [candidate(platform, 0, {id: catalog.records[0].id, price_vnd: 50000})]});
  await appendHistoryCandidates(catalog, {directory, now});
  assert.deepEqual(catalog, before);
 });

 test(`history ${platform}: missing id or missing/invalid observed_at -> excluded`, async t => {
  const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
  const noId = candidate(platform), noTime = candidate(platform);
  delete noId.id;
  delete noTime.observed_at;
  await save(directory, platform, {records: [null, noId, noTime, candidate(platform, 0, {observed_at: 'invalid'})]});
  await appendHistoryCandidates(catalog, {directory, now});
  assert.deepEqual(catalog, before);
 });
}

test('history files: both absent -> catalog unchanged without error', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 const records = catalog.records;
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, before);
 assert.equal(catalog.records, records);
});

test('history files: empty records or absent records -> catalog unchanged', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 await save(directory, 'shopee', {records: []});
 await save(directory, 'tiktok', {});
 const records = catalog.records;
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, before);
 assert.equal(catalog.records, records);
});

test('history files: mixed valid, old and duplicate rows in both feeds -> only eligible rows appended in feed order', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 const rows = platforms.map(platform => candidate(platform));
 for (const [index, platform] of platforms.entries()) await save(directory, platform, {records: [
  candidate(platform, ttl + 1, {id: `${platform}:old`}),
  candidate(platform, 0, {id: catalog.records[0].id}), rows[index]
 ]});
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, {...before, records: [...before.records, ...rows]});
});

test('history files: large entirely stale batch -> retained catalog unchanged', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 await save(directory, 'shopee', {records: Array.from({length: 1000}, (_, i) =>
  candidate('shopee', ttl + 1, {id: `shopee:stale-${i}`}))});
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, before);
});

test('history files: empty catalog and both fresh feeds -> both records appended', async t => {
 const directory = await workspace(t), catalog = selectorInput({records: []});
 const before = structuredClone(catalog), rows = platforms.map(platform => candidate(platform, 0));
 for (const [index, platform] of platforms.entries()) await save(directory, platform, {records: [rows[index]]});
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, {...before, records: rows});
});

test('history files: same files loaded twice -> no additional copies of accepted ids', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 const rows = platforms.map(platform => candidate(platform));
 for (const [index, platform] of platforms.entries()) await save(directory, platform, {records: [rows[index]]});
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, {...before, records: [...before.records, ...rows]});
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, {...before, records: [...before.records, ...rows]});
});

test('history files: valid row after a large rejected batch -> later feed still appended', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 await save(directory, 'shopee', {records: Array.from({length: 1000}, (_, i) =>
  candidate('shopee', ttl + 1, {id: `shopee:stale-${i}`}))});
 const row = candidate('tiktok', ttl - 1);
 await save(directory, 'tiktok', {records: [row]});
 await appendHistoryCandidates(catalog, {directory, now});
 assert.deepEqual(catalog, {...before, records: [...before.records, row]});
});

test('history files: second file malformed after valid first file -> failure leaves catalog unchanged', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 await save(directory, 'shopee', {records: [candidate('shopee')]});
 await writeFile(join(directory, 'tiktok-history-candidates.json'), '{');
 await assert.rejects(appendHistoryCandidates(catalog, {directory, now}), /^Error: CLOUD_STATE_INVALID$/);
 assert.deepEqual(catalog, before);
});

test('history files: malformed JSON -> existing CLOUD_STATE_INVALID failure preserved', async t => {
 const directory = await workspace(t), catalog = makeCatalog(), before = structuredClone(catalog);
 await writeFile(join(directory, 'shopee-history-candidates.json'), '{');
 await assert.rejects(appendHistoryCandidates(catalog, {directory, now}), /^Error: CLOUD_STATE_INVALID$/);
 assert.deepEqual(catalog, before);
});
