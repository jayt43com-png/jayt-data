import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {dedupeHistoryCandidates} from '../lib/history-candidate-dedupe.mjs';
import {appendHistoryCandidates} from '../scripts/cloud-feed-jobs.mjs';

const row = (extra = {}) => ({platform: 'shopee', item_id: '123', shop_id: '456',
 id: 'fixture:old', price_vnd: 80000, source: 'fixture', observed_at: '2026-11-17T05:00:00Z', ...extra});
const newer = (extra = {}) => row({id: 'fixture:new', price_vnd: 90000,
 observed_at: '2026-11-17T06:00:00Z', ...extra});

for (const platform of ['shopee', 'tiktok', 'tiktokshop']) {
 test(`same key ${platform}: newer valid price in either order -> latest whole row`, () => {
  const old = row({platform}), latest = newer({platform});
  for (const input of [[old, latest], [latest, old]])
   assert.deepEqual(dedupeHistoryCandidates(input), [{...latest, merged_from: 2}]);
 });
}

for (const price_vnd of [undefined, null, '', ' ', 0, -1, NaN, Infinity, 'bad', true, [], {}]) {
 test(`valid price: newer ${String(price_vnd)} -> older positive price retained`, () => {
  const old = row(), invalid = newer({price_vnd});
  for (const input of [[old, invalid], [invalid, old]])
   assert.deepEqual(dedupeHistoryCandidates(input), [{...old, merged_from: 2}]);
 });
}

test('valid price: positive numeric string and smallest positive number -> accepted without conversion', () => {
 for (const price_vnd of ['120000', Number.MIN_VALUE]) {
  const latest = newer({price_vnd});
  assert.deepEqual(dedupeHistoryCandidates([row(), latest]), [{...latest, merged_from: 2}]);
 }
});

test('valid price: every price invalid -> latest row kept for downstream gates without inventing price', () => {
 const latest = newer({price_vnd: null});
 assert.deepEqual(dedupeHistoryCandidates([row({price_vnd: 0}), latest]), [{...latest, merged_from: 2}]);
});

for (const field of ['platform', 'item_id', 'shop_id']) {
 test(`complete key: missing or malformed ${field} -> rows preserved without inferred key`, () => {
  for (const value of [undefined, null, '', ' ', false, [], {}, NaN, Infinity]) {
   const input = [row({[field]: value}), newer({[field]: value})];
   const output = dedupeHistoryCandidates(input);
   assert.deepEqual(output, input);
   assert.equal(output[0], input[0]);
   assert.equal(output[1], input[1]);
   assert.ok(output.every(record => !Object.hasOwn(record, 'merged_from')));
  }
 });
}

test('complete key: numeric and string ids -> same key including zero without guessing from id', () => {
 const latest = newer({item_id: '0', shop_id: '456'});
 assert.deepEqual(dedupeHistoryCandidates([row({item_id: 0, shop_id: 456}), latest]), [{...latest, merged_from: 2}]);
});

test('complete key: different platform, item or shop -> separate groups in original order', () => {
 const input = [row(), row({platform: 'tiktok'}), row({item_id: '124'}), row({shop_id: '457'})];
 assert.deepEqual(dedupeHistoryCandidates(input), input.map(record => ({...record, merged_from: 1})));
});

test('complete key: comma-separated and Vietnamese identifiers -> no concatenation collisions', () => {
 const input = [row({item_id: 'món,1', shop_id: 'shop'}), row({item_id: 'món', shop_id: '1,shop'})];
 assert.deepEqual(dedupeHistoryCandidates(input), input.map(record => ({...record, merged_from: 1})));
});

test('observation: invalid or missing timestamp -> valid observation wins without fabricated time', () => {
 for (const observed_at of [undefined, null, '', 'invalid']) {
  const valid = row(), invalid = newer({observed_at});
  for (const input of [[invalid, valid], [valid, invalid]])
   assert.deepEqual(dedupeHistoryCandidates(input), [{...valid, merged_from: 2}]);
 }
});

test('observation: equivalent timezone timestamps -> first row wins the tie', () => {
 const first = row({observed_at: '2026-11-17T12:00:00+07:00'});
 assert.deepEqual(dedupeHistoryCandidates([first, row()]), [{...first, merged_from: 2}]);
});

test('merged count: all duplicates including invalid prices -> exact count with complete winning evidence', () => {
 const latest = newer({affiliate_url: 'fixture:affiliate', image: 'fixture:image', title: 'Món mới'});
 const input = [row(), latest, newer({price_vnd: 0}), row({price_vnd: 100000})];
 assert.deepEqual(dedupeHistoryCandidates(input), [{...latest, merged_from: input.length}]);
});

test('pure function: frozen rows and array -> original input and nested evidence unchanged', () => {
 const input = [row({evidence: Object.freeze({source: 'fixture'})}), newer()];
 const before = structuredClone(input);
 input.forEach(Object.freeze);
 Object.freeze(input);
 assert.deepEqual(dedupeHistoryCandidates(input), [{...input[1], merged_from: 2}]);
 assert.deepEqual(input, before);
});

test('empty input: no rows -> empty new array', () => {
 const input = [];
 const output = dedupeHistoryCandidates(input);
 assert.deepEqual(output, []);
 assert.notEqual(output, input);
});

test('mixed input: null and missing keys between duplicate groups -> original positions retained', () => {
 const incomplete = row({shop_id: undefined}), other = row({item_id: 'other'});
 assert.deepEqual(dedupeHistoryCandidates([row(), null, incomplete, other, newer()]),
  [{...newer(), merged_from: 2}, null, incomplete, {...other, merged_from: 1}]);
});

test('load boundary: large invalid duplicate batch -> exact merged count and later valid group survives', () => {
 const invalid = Array.from({length: 10000}, () => row({price_vnd: 0}));
 const latest = newer(), other = row({platform: 'tiktok'});
 assert.deepEqual(dedupeHistoryCandidates([...invalid, latest, other]),
  [{...latest, merged_from: invalid.length + 1}, {...other, merged_from: 1}]);
});

test('load boundary: large entirely incomplete batch -> every input row preserved', () => {
 const input = Array.from({length: 10000}, (_, index) => row({id: `fixture:${index}`, shop_id: undefined}));
 assert.deepEqual(dedupeHistoryCandidates(input), input);
});

async function intake(t, records, catalog = {records: []}) {
 const directory = await mkdtemp(new URL('./fixtures/V2-10687-', import.meta.url));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const file = join(directory, 'shopee-history-candidates.json');
 const content = JSON.stringify({records}) + '\n';
 await writeFile(file, content);
 const options = {directory, now: Date.parse('2026-11-17T07:00:00Z')};
 await appendHistoryCandidates(catalog, options);
 assert.equal(await readFile(file, 'utf8'), content);
 return {catalog, options};
}

for (const platform of ['shopee', 'tiktokshop']) {
 test(`catalog intake ${platform}: duplicate keys and newer invalid price -> latest valid whole row loaded once`, async t => {
  const latest = newer({platform, affiliate_url: 'fixture:affiliate'});
  const input = [row({platform}), latest, newer({platform, id: 'fixture:invalid', price_vnd: 0,
   observed_at: '2026-11-17T06:30:00Z'})];
  const {catalog, options} = await intake(t, input);
  assert.deepEqual(catalog.records, [{...latest, merged_from: input.length}]);
  await appendHistoryCandidates(catalog, options);
  assert.deepEqual(catalog.records, [{...latest, merged_from: input.length}]);
 });
}

test('catalog intake: missing item or shop key -> incomplete rows retained without guessed groups', async t => {
 const input = [row({item_id: undefined}), newer({item_id: undefined}),
  row({id: 'fixture:missing-shop-1', shop_id: undefined}), newer({id: 'fixture:missing-shop-2', shop_id: undefined})];
 const {catalog} = await intake(t, input);
 assert.deepEqual(catalog.records, JSON.parse(JSON.stringify(input)));
 assert.ok(catalog.records.every(record => !Object.hasOwn(record, 'merged_from')));
});

test('catalog intake: large duplicate batch and existing catalog id -> retained catalog plus one valid candidate', async t => {
 const existing = row({id: 'fixture:existing', item_id: 'existing'}), latest = newer();
 const input = [row({id: existing.id, item_id: existing.item_id}),
  ...Array.from({length: 10000}, () => row({price_vnd: 0})), latest];
 const {catalog} = await intake(t, input, {records: [existing]});
 const expected = [existing, {...latest, merged_from: input.length - 1}];
 assert.equal(catalog.records.length, expected.length);
 assert.deepEqual(catalog.records, expected);
 assert.equal(catalog.records[0], existing);
});
