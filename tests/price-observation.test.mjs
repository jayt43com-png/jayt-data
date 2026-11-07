import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {collectFeed, csvRows, runFeedJob} from '../scripts/price-feed-job.mjs';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const forbidden = () => { throw Error('REAL_D1_FORBIDDEN'); };
const now = Date.parse('2026-11-07T12:30:00Z');
const modified = new Date(now - 3600000).toUTCString();
const input = text => Readable.from([Buffer.from(text)]);
const csv = await readFile(new URL('../test/fixtures/price-feed.csv', import.meta.url), 'utf8');
const templates = [];
for await (const row of csvRows(input(csv))) templates.push(row);
const encode = row => row.map(value => '"' + value.replaceAll('"', '""') + '"').join(',') + '\n';

// V2-237: explicitly synthetic CSV rows, not recovered production observations.
// Reuse fixture prices and the price-job CSV schema; only test identities vary.
function syntheticPrices(count) {
 const rows = Array.from({length: count}, (_, index) => {
  const row = [...templates[1 + index % (templates.length - 1)]];
  row[0] = String(900000 + index);
  row[1] = 'Mẫu tự dựng V2-237, không phải dữ liệu thật';
  row[2] = `https://tiki.vn/mau-p${800000 + index}.html?spid=${row[0]}`;
  return row;
 });
 return {rows, text: encode(templates[0]) + rows.map(encode).join('')};
}

for (const count of [200, 4982]) test(`synthetic ${count} source prices publish offline without an affiliate map`, async t => {
 const {rows, text} = syntheticPrices(count), spids = rows.map(row => row[0]);
 const feed = await collectFeed(input(text), {spids, previousRows: count, lastModified: modified, now: () => now});
 const records = feed.items.map(row => ({...row, merchant: 'tiki', product_url: JSON.parse(row.seller).product_url}));
 const publicGate = guardFeed(records, {now});
 assert.equal(publicGate.held.length, count);
 assert.ok(publicGate.held.every(row => row.reasons.length === 1 && row.reasons[0] === 'MISSING_AFF_LINK'));
 assert.deepEqual(guardFeed(records, {now, purpose: 'price-observation'}), {status: 'AVAILABLE', checked: count, held: []});

 const directory = await mkdtemp(join(process.cwd(), '.tmp-price-observation-'));
 const database = new DatabaseSync(':memory:');
 try {
  database.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
  const feedFile = join(directory, 'feed.csv'), spidsFile = join(directory, 'spids.json');
  await writeFile(feedFile, text); await writeFile(spidsFile, JSON.stringify(spids));
  let queries = 0;
  const query = async (sql, params = []) => {
   queries++;
   const statement = database.prepare(sql);
   return {results: statement.columns().length ? statement.all(...params) : [], meta: statement.columns().length ? {} : statement.run(...params)};
  };
  const job = {feedFile, spidsFile, previousRows: count, lastModified: modified, execute: true};
  const deps = {now: () => now, env: {}, fetchImpl: forbidden, query};
  const result = await runFeedJob(job, deps);
  assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, count);
  const published = database.prepare("SELECT COUNT(*) n FROM prices WHERE status = 'PUBLISHED'").get().n;
  assert.equal(published, count); assert.ok(published / count >= 0.95);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_history').get().n, count);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_feed_runs').get().n, 1);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM tiki_products').get().n, 0);
  t.diagnostic(`Mẫu tự dựng: PUBLISHED ${published}/${count} (100%); SQLite :memory:, không phải D1 thật.`);

  const before = queries;
  const held = await runFeedJob({...job, affiliateLinks: {[spids[0]]: rows[0][2]}}, deps);
  assert.equal(held.status, 'HELD'); assert.equal(held.reason, 'AFFILIATE_AND_TRUTH_GUARD');
  assert.equal(held.writes, 0); assert.equal(held.guard.checked, count);
  assert.deepEqual(held.guard.held.map(row => [row.id, row.reasons]), [['800000', ['UNWRAPPED_AFF_LINK']]]);
  assert.equal(queries, before, 'Invalid supplied links stop before any database access');

  // The last malformed row must still hold the entire batch and retain the snapshot.
  const invalid = rows.map(row => [...row]); invalid.at(-1)[4] = '0';
  await writeFile(feedFile, encode(templates[0]) + invalid.map(encode).join(''));
  const badPrice = await runFeedJob(job, deps);
  assert.equal(badPrice.status, 'HELD'); assert.equal(badPrice.reason, 'FEED_PRICE_INVALID');
  assert.equal(queries, before);
  assert.equal(database.prepare("SELECT COUNT(*) n FROM prices WHERE status = 'PUBLISHED'").get().n, count);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_feed_runs').get().n, 1);
 } finally {
  database.close(); await rm(directory, {recursive: true, force: true});
 }
});
