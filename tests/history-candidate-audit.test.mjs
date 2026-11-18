import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditCandidates, runHistoryCandidateAudit, ERROR_CODES} from '../scripts/history-candidate-audit.mjs';

const now = Date.parse('2026-11-18T05:00:00Z'), ttl = 72 * 3600000;
const candidate = (extra = {}) => ({id: 'shopee:123', platform: 'shopee', price_vnd: 80000,
 source: 'fixture', observed_at: new Date(now).toISOString(), image: 'https://cf.shopee.vn/file/fixture',
 source_url: 'https://shopee.vn/product/1/123', ...extra});
const audit = rows => auditCandidates(rows, {platform: 'shopee', now});
const has = (rows, code, count) => {
 const result = audit(rows);
 assert.equal(result.errorCounts[code], count);
 assert.equal(result.errors.filter(row => row.codes.includes(code)).length, count);
 assert.equal(result.valid + result.invalid, result.total);
 return result;
};

test('clean: complete sourced candidate -> one valid and zero errors without mutation', () => {
 const rows = [candidate()], before = structuredClone(rows), result = audit(rows);
 assert.equal(result.valid, 1);
 assert.equal(result.invalid, 0);
 assert.deepEqual(result.errorCounts, Object.fromEntries(ERROR_CODES.map(code => [code, 0])));
 assert.deepEqual(rows, before);
});

for (const [label, rows, count] of [
 ['same id', [candidate(), candidate()], 1],
 ['different ids', [candidate(), candidate({id: 'shopee:124'})], 0],
 ['explicit SKU and prefixed id', [candidate({sku: '123'}), candidate()], 1],
 ['empty input', [], 0]
]) test(`DUP_SKU: ${label} -> ${count} duplicates`, () => has(rows, 'DUP_SKU', count));

for (const [label, value, missing, nonPositive] of [
 ['missing', undefined, 1, 0], ['null', null, 1, 0], ['empty', '', 1, 0],
 ['whitespace', ' ', 1, 0], ['invalid text', '80,000', 1, 0], ['boolean', false, 1, 0],
 ['infinite', Infinity, 1, 0], ['zero', 0, 0, 1], ['negative', -1, 0, 1],
 ['negative numeric text', '-1', 0, 1], ['smallest positive integer', 1, 0, 0],
 ['positive numeric text', '80000', 0, 0]
]) test(`price: ${label} -> missing ${missing}, non-positive ${nonPositive}`, () => {
 const result = has([candidate({price_vnd: value})], 'MISSING_PRICE', missing);
 assert.equal(result.errorCounts.PRICE_NON_POSITIVE, nonPositive);
 assert.equal(result.invalid, missing + nonPositive);
});

for (const [label, value, count] of [
 ['fresh', new Date(now).toISOString(), 0],
 ['below 72h', new Date(now - ttl + 1).toISOString(), 0],
 ['exactly 72h', new Date(now - ttl).toISOString(), 0],
 ['over 72h', new Date(now - ttl - 1).toISOString(), 1],
 ['missing', undefined, 1], ['invalid', 'bad', 1],
 ['future', new Date(now + 1).toISOString(), 1]
]) test(`STALE_OVER_72H: ${label} -> ${count}`, () => has([candidate({observed_at: value})], 'STALE_OVER_72H', count));

for (const [label, extra, count] of [
 ['present', {}, 0], ['missing', {image: undefined}, 1], ['blank', {image: '  '}, 1],
 ['image_url fallback', {image: undefined, image_url: 'https://cf.shopee.vn/file/fixture'}, 0]
]) test(`MISSING_IMAGE: ${label} -> ${count}`, () => has([candidate(extra)], 'MISSING_IMAGE', count));

for (const [label, extra, count] of [
 ['exact marketplace host', {}, 0],
 ['marketplace subdomain', {source_url: 'https://www.shopee.vn/product/1/123'}, 0],
 ['missing URL', {source_url: undefined}, 1],
 ['wrong marketplace', {source_url: 'https://shop.tiktok.com/view/product/123'}, 1],
 ['suffix attack', {source_url: 'https://shopee.vn.evil.example/product/1/123'}, 1],
 ['prefix attack', {source_url: 'https://evilshopee.vn/product/1/123'}, 1],
 ['credentials', {source_url: 'https://shopee.vn@evil.example/'}, 1],
 ['wrong platform field', {platform: 'tiktok'}, 1],
 ['insecure protocol', {source_url: 'http://shopee.vn/product/1/123'}, 1],
 ['historical source', {source_url: undefined, discountEvidence: {source_url: 'https://shopee.vn/product/1/123'}}, 0],
 ['affiliate destination', {source_url: undefined, affiliate_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F1%2F123'}, 0],
 ['affiliate wrong destination', {source_url: undefined, affiliate_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fevil.example%2F'}, 1]
]) test(`BAD_URL_HOST: ${label} -> ${count}`, () => has([candidate(extra)], 'BAD_URL_HOST', count));

for (const [label, value, count] of [
 ['above current', 80001, 1], ['equal current', 80000, 0], ['below current', 79999, 0],
 ['unknown', undefined, 0]
]) test(`MIN_30D_ABOVE_PRICE: ${label} -> ${count}`, () => has([candidate({price_min_30d: value})], 'MIN_30D_ABOVE_PRICE', count));

test('load: all invalid then valid candidate -> multiple codes preserve candidate accounting', () => {
 const rows = Array.from({length: 1000}, (_, i) => candidate({id: `shopee:${i}`, price_vnd: 0, image: null}));
 const result = audit([...rows, candidate({id: 'shopee:last'})]);
 assert.equal(result.valid, 1);
 assert.equal(result.invalid, rows.length);
 assert.equal(result.errorCounts.PRICE_NON_POSITIVE, rows.length);
 assert.equal(result.errorCounts.MISSING_IMAGE, rows.length);
 assert.equal(result.valid + result.invalid, result.total);
 assert.deepEqual(result.errors[0], {index: 0, sku: '0', codes: ['PRICE_NON_POSITIVE', 'MISSING_IMAGE']});
});

async function workspace(t) {
 const directory = await mkdtemp(new URL('./fixtures/V2-10657-', import.meta.url));
 t.after(() => rm(directory, {recursive: true, force: true}));
 return directory;
}
const save = (directory, platform, rows) => writeFile(join(directory, platform + '-history-candidates.json'), JSON.stringify({records: rows}) + '\n');

test('files: both platforms -> distinct SKU namespaces, totals and original bytes retained', async t => {
 const directory = await workspace(t);
 await save(directory, 'shopee', [candidate(), candidate({price_vnd: 0})]);
 await save(directory, 'tiktok', [candidate({id: 'tiktok:123', platform: 'tiktok', source_url: 'https://shop.tiktok.com/view/product/123'})]);
 const files = ['shopee', 'tiktok'].map(platform => join(directory, platform + '-history-candidates.json'));
 const before = await Promise.all(files.map(file => readFile(file, 'utf8')));
 const result = await runHistoryCandidateAudit({directory, now});
 assert.equal(result.total, 3);
 assert.equal(result.valid, 2);
 assert.equal(result.invalid, 1);
 assert.equal(result.errorCounts.DUP_SKU, 1);
 assert.equal(result.errorCounts.PRICE_NON_POSITIVE, 1);
 assert.equal(result.platforms.tiktok.valid, 1);
 assert.equal(result.valid + result.invalid, result.total);
 assert.deepEqual(await Promise.all(files.map(file => readFile(file, 'utf8'))), before);
});

for (const [label, content, code] of [
 ['missing file', undefined, 'MISSING_FILE'], ['broken JSON', '{', 'INVALID_JSON'],
 ['missing records', '{}', 'INVALID_RECORDS'], ['wrong records type', '{"records":{}}', 'INVALID_RECORDS']
]) test(`files: ${label} -> explicit file error and other platform still audited`, async t => {
 const directory = await workspace(t);
 if (content !== undefined) await writeFile(join(directory, 'shopee-history-candidates.json'), content);
 await save(directory, 'tiktok', []);
 const result = await runHistoryCandidateAudit({directory, now});
 assert.equal(result.fileErrors.length, 1);
 assert.equal(result.fileErrors[0].code, code);
 assert.equal(result.fileErrors[0].platform, 'shopee');
 assert.equal(result.platforms.tiktok.total, 0);
 assert.equal(result.total, result.valid + result.invalid);
});

test('files: both empty -> zero totals and all codes present', async t => {
 const directory = await workspace(t);
 for (const platform of ['shopee', 'tiktok']) await save(directory, platform, []);
 const result = await runHistoryCandidateAudit({directory, now});
 assert.equal(result.total, 0);
 assert.equal(result.fileErrors.length, 0);
 assert.deepEqual(Object.values(result.errorCounts), ERROR_CODES.map(() => 0));
});

test('CLI: empty, invalid and missing feeds -> JSON stdout and exit status without writes', async t => {
 const directory = await workspace(t);
 for (const platform of ['shopee', 'tiktok']) await save(directory, platform, []);
 const run = () => spawnSync(process.execPath, ['scripts/history-candidate-audit.mjs', directory], {encoding: 'utf8'});
 let result = run();
 assert.equal(result.status, 0, result.stderr);
 assert.equal(JSON.parse(result.stdout).total, 0);
 await save(directory, 'shopee', [candidate({price_vnd: 0})]);
 result = run();
 assert.equal(result.status, 1);
 assert.equal(JSON.parse(result.stdout).invalid, 1);
 await rm(join(directory, 'shopee-history-candidates.json'));
 result = run();
 assert.equal(result.status, 1);
 assert.equal(JSON.parse(result.stdout).fileErrors[0].code, 'MISSING_FILE');
});

test('mutation: breaking 72h comparison -> boundary assertion detects fault', async () => {
 const source = await readFile(new URL('../scripts/history-candidate-audit.mjs', import.meta.url), 'utf8');
 const broken = source.replace('now - at > TTL', 'now - at >= TTL');
 assert.notEqual(broken, source);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(broken).toString('base64'));
 const result = mutant.auditCandidates([candidate({observed_at: new Date(now - ttl).toISOString()})], {platform: 'shopee', now});
 assert.throws(() => assert.equal(result.valid, 1), assert.AssertionError);
});
