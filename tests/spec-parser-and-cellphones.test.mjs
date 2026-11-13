import assert from 'node:assert/strict';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {test} from 'node:test';
import {parseSpecs} from '../lib/spec-parser.mjs';
import {parseDealRow, runDealJob} from '../scripts/deal-feed-job.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const fixture = JSON.parse(await readFile(new URL('../fixtures/spec-parser.sample.json', import.meta.url), 'utf8'));

test('30 source excerpts/boundary cases extract exact literal specs with provenance', () => {
 assert.ok(fixture.cases.length > 0);
 for (const row of fixture.cases) {
  const specs = parseSpecs(row.name, row.description);
  assert.deepEqual(specs.map(s => [s.label, s.value, s.source]), row.expected, row.name);
  for (const spec of specs) assert.ok(row[spec.source].includes(spec.value), 'Every value must occur in its cited field');
 }
 for (const value of [undefined, null, '', {}, 123]) assert.deepEqual(parseSpecs(value), []);
 // A deliberately wrong expected capability is rejected by the same oracle.
 assert.throws(() => assert.deepEqual(parseSpecs('Apple'), [{label: 'Công nghệ', value: 'MagSafe', source: 'name'}]), assert.AssertionError);
});

test('wireless charging stays positive while negation spans capability lists and versions', () => {
 for (const source of ['name', 'description']) {
  const parse = text => source === 'name' ? parseSpecs(text) : parseSpecs('', text);
  assert.deepEqual(parse('Sạc không dây 20W MagSafe'), [
   {label: 'Công suất', value: '20W', source},
   {label: 'Công nghệ', value: 'MagSafe', source}
  ]);
  for (const text of [
   'Không hỗ trợ PD, QC, MagSafe',
   'Không hỗ trợ PD 3.0, QC 4.0, MagSafe',
   'Chưa hỗ trợ PD 3.0, QC, MagSafe',
   'Without PD 3.0, QC, MagSafe',
   'Không hỗ trợ sạc nhanh qua các chuẩn kết nối được liệt kê sau: PD 3.0, QC, MagSafe',
   'Sạc không dây không hỗ trợ PD 3.0, QC, MagSafe'
  ]) assert.deepEqual(parse(text), [], text);
  for (const separator of ['. ', '; ', '! ', '? ', '\n', '\r\n']) {
   assert.deepEqual(parse('Không hỗ trợ PD 3.0, QC' + separator + 'MagSafe'), [
    {label: 'Công nghệ', value: 'MagSafe', source}
   ], separator);
  }
  assert.deepEqual(parse('20W; không hỗ trợ PD 3.0, QC, MagSafe'), [
   {label: 'Công suất', value: '20W', source}
  ]);
 }
});

test('spec keywords inside unrelated words cannot invent a capability or model', () => {
 for (const row of fixture.boundaryCases) {
  for (const source of ['name', 'description']) {
   const specs = source === 'name' ? parseSpecs(row.name) : parseSpecs('', row.name);
   assert.deepEqual(specs.map(s => [s.label, s.value, s.source]), row.expected.map(([label, value]) => [label, value, source]), row.name);
  }
 }
});

// Offline regression data: same fields/semantics as the provider shape confirmed
// in test/deal-feed.mjs. Generated IDs/prices are never a captured feed or offers.
const domain = 'cellphones.com.vn', now = Date.parse('2026-11-07T03:00:00Z');
function sampleRow(index, deal = index < 320) {
 return {domain, product_id: 'fixture-' + index, name: 'Củ sạc Anker 30W Nano 3 A2147', cate: '',
  desc: 'Cổng Type-C', merchant: 'CellphoneS', price: 500000, discount: deal ? 350000 : 500000,
  discount_rate: deal ? 0.3 : 0, status_discount: deal ? 1 : 0, update_time: '07-11-2026T09:00:00',
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/6259155740535091857?url=' + encodeURIComponent('https://cellphones.com.vn/fixture-' + index + '.html')};
}

test('CellphoneS publishes 320/1000 deals plus 680 PDP prices, with source safety intact', async () => {
 const db = new DatabaseSync(':memory:');
 db.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
 const stateDir = await mkdtemp(new URL('../.tmp-cellphones-', import.meta.url));
 let writes = 0;
 const query = async (sql, params = []) => {
  const stmt = db.prepare(sql);
  if (stmt.columns().length) return {results: stmt.all(...params)};
  writes++; return {results: [], meta: stmt.run(...params)};
 };
 const deps = {query, stateDir, now: () => now, env: {CLOUDFLARE_DATABASE_ID: 'offline-cellphones'}};
 const run = (rows, execute = true) => runDealJob({domain, execute, pagesOverride: [{rows, evidence: {observed_at: new Date(now).toISOString()}}]}, deps);
 const count = table => db.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
 try {
  const rows = Array.from({length: 1000}, (_, i) => sampleRow(i));
  const deals = rows.filter(row => row.status_discount !== 0).length, references = rows.length - deals;
  const dry = await run(rows, false);
  assert.equal(dry.status, 'DRY_RUN'); assert.equal(dry.reference_records, references); assert.equal(writes, 0);
  // Seed a larger historical selection through the real legacy trigger. Cold
  // cache publication must still avoid the obsolete selected-half threshold.
  const oldRecords = rows.map((_, i) => parseDealRow(sampleRow(i, true), domain, [], now).record);
  db.prepare("INSERT INTO deal_feed_stage (run_id, batch_no, payload) VALUES ('legacy', 0, ?)").run(JSON.stringify(oldRecords));
  db.prepare(`INSERT INTO deal_feed_runs (run_id, domain, requested_at, received_at, observed_at, published_at, total_rows, selected_rows, batches, baseline_rows, min_first_run)
   VALUES ('legacy', ?, ?, ?, ?, ?, 1000, 1000, 1, 1, 1)`).run(domain, ...Array(4).fill(new Date(now).toISOString()));
  const result = await run(rows);
  assert.equal(result.status, 'PUBLISHED', JSON.stringify(result)); assert.equal(result.records, deals); assert.equal(result.reference_records, references);
  assert.equal(count('deal_feed'), deals); assert.equal(count('catalog_items'), rows.length); assert.equal(count('price_observations'), rows.length);
  const reference = db.prepare('SELECT * FROM catalog_items WHERE id = ?').get('cellphones:fixture-999');
  assert.equal(reference.price_vnd, 500000); assert.equal(reference.listing_price_vnd, null);
  const payload = JSON.parse(reference.pdp_payload_json);
  assert.equal(payload.referenceOnly, true); assert.equal(payload.sourceUrl, reference.affiliate_url);
  assert.ok(payload.specs.some(s => s.value === 'Type-C' && s.source === 'description'));
  const before = writes;
  assert.equal((await run(rows)).status, 'PUBLISHED'); assert.equal(writes, before, 'unchanged data writes no SQL');
  const noDeals = await run(rows.map((_, i) => sampleRow(i, false)));
  assert.equal(noDeals.status, 'PUBLISHED'); assert.equal(noDeals.records, 0); assert.equal(noDeals.reference_records, rows.length);
  assert.equal(count('deal_feed'), 0, 'scanned prices no longer qualifying are removed from the deal shelf');
  assert.equal(count('catalog_items'), rows.length);
  assert.equal((await run(rows)).status, 'PUBLISHED'); assert.equal(count('deal_feed'), deals, 'deals can qualify again');
  // Below 10% structurally readable rows blocks before every SQL write.
  const broken = rows.map((row, i) => i < 99 ? row : {product_id: 'bad-' + i});
  const saved = writes;
  const held = await run(broken);
  assert.equal(held.status, 'HELD'); assert.equal(held.reason, 'DEAL_SOURCE_STRUCTURE_BELOW_TENTH'); assert.equal(writes, saved);
  for (const discount of ['', ' ', '\t']) {
   const blankPrices = rows.map((row, i) => i < 99 ? row : {...row, discount, status_discount: 0});
   const beforeBlank = writes;
   const blank = await run(blankPrices);
   assert.equal(blank.status, 'HELD', 'blank sale prices are not structurally readable');
   assert.equal(blank.reason, 'DEAL_SOURCE_STRUCTURE_BELOW_TENTH'); assert.equal(writes, beforeBlank);
  }
  assert.equal((await run(rows.map((r, i) => i < 100 ? r : {product_id: 'bad-' + i}))).status, 'PUBLISHED', 'exact 10% structural boundary passes');
  const badLinks = rows.map(row => ({...row, aff_link: row.aff_link.replace('7056405346456083290', '999999')}));
  const beforeGuard = writes;
  assert.equal((await run(badLinks)).reason, 'AFFILIATE_AND_TRUTH_GUARD'); assert.equal(writes, beforeGuard);
  assert.equal((await run(rows.map(r => ({...r, update_time: '01-01-2026'})))).status, 'HELD');
 } finally { db.close(); await rm(stateDir, {recursive: true, force: true}); }
});
