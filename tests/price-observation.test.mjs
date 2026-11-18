import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {test} from 'node:test';
import {collectFeed, csvRows, runFeedJob} from '../scripts/price-feed-job.mjs';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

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

for (const count of [300, 4982]) test(`synthetic ${count} source prices publish offline without an affiliate map`, async t => {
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
  // Keep fixture history isolated from shared state and parallel price jobs.
 const job = {feedFile, spidsFile, previousRows: count, lastModified: modified, execute: true, historyDir: join(directory, 'price-history')};
  const deps = {now: () => now, env: {}, fetchImpl: forbidden, query};
  const result = await runFeedJob(job, deps);
  assert.equal(result.status, 'PUBLISHED'); assert.equal(result.records, count);
  const published = database.prepare("SELECT COUNT(*) n FROM prices WHERE status = 'PUBLISHED'").get().n;
  assert.equal(published, count); assert.ok(published / count >= 0.95);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_history').get().n, count);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_feed_runs').get().n, 1);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM tiki_products').get().n, 0);
  t.diagnostic(`Mẫu tự dựng: PUBLISHED ${published}/${count} (100%); SQLite :memory:, không phải D1 thật.`);

  const before = database.prepare('SELECT total_changes() n').get().n;
  const held = await runFeedJob({...job, affiliateLinks: {[spids[0]]: rows[0][2]}}, deps);
  assert.equal(held.status, 'PUBLISHED'); assert.equal(held.records, count - 1); assert.equal(held.held, 1);
  assert.equal(held.writes, 0); assert.equal(held.guard.checked, count);
  assert.deepEqual(held.guard.held.map(row => [row.id, row.reasons]), [['800000', ['UNWRAPPED_AFF_LINK']]]);
  assert.equal(database.prepare('SELECT total_changes() n').get().n, before, 'Unchanged siblings and rejected link write zero rows');

  // A malformed last row alone is excluded; the prior snapshot is retained.
  const invalid = rows.map(row => [...row]); invalid.at(-1)[4] = '0';
  await writeFile(feedFile, encode(templates[0]) + invalid.map(encode).join(''));
  const badPrice = await runFeedJob(job, deps);
  assert.equal(badPrice.status, 'PUBLISHED'); assert.equal(badPrice.records, count - 1); assert.equal(badPrice.held, 1);
  assert.equal(database.prepare('SELECT total_changes() n').get().n, before);
  assert.equal(database.prepare("SELECT COUNT(*) n FROM prices WHERE status = 'PUBLISHED'").get().n, count);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_feed_runs').get().n, 1);
 } finally {
  database.close(); await rm(directory, {recursive: true, force: true});
 }
});

test('synthetic mixed 300: independent price jobs publish valid rows and hold exact failures', async t => {
 const count = 300, {rows} = syntheticPrices(count);
 const affiliate = (url, publisher = permissions.publisherId) =>
  `https://go.isclix.com/deep_link/${publisher}/${permissions.channels.tiki.campaignId}?url=${encodeURIComponent(url)}`;
 // This entire sample is self-built, including affiliate URLs; no live redirect is claimed.
 // Three bad prices, one inverted discount and two bad affiliate links, spread through the sample.
 const invalid = new Map([
  [44, 'FEED_PRICE_INVALID'], [95, 'FEED_PRICE_INVALID'],
  [144, 'FEED_DISCOUNT_INVALID'], [195, 'FEED_PRICE_INVALID'],
  [244, 'UNWRAPPED_AFF_LINK'], [295, 'AFFILIATE_OWNERSHIP_UNVERIFIED']
 ]);
 rows[44][4] = '0'; rows[95][3] = '-1';
 rows[144][4] = String(Number(rows[144][3]) + 1); rows[195][4] = 'invalid';
 const links = Object.fromEntries(rows.filter((_, i) => i % 2).map(row => [row[0], affiliate(row[2])]));
 links[rows[244][0]] = rows[244][2];
 links[rows[295][0]] = affiliate(rows[295][2], '1');
 const directory = await mkdtemp(join(process.cwd(), '.tmp-price-observation-'));
 const database = new DatabaseSync(':memory:');
 try {
  database.exec(await readFile(new URL('../schema.sql', import.meta.url), 'utf8'));
  const feedFile = join(directory, 'mixed.csv'), spidsFile = join(directory, 'spids.json');
  let queries = 0, published = 0, withLink = 0, withoutLink = 0;
  const reasons = {};
  const query = async (sql, params = []) => {
   queries++;
   const statement = database.prepare(sql);
   return {results: statement.columns().length ? statement.all(...params) : [], meta: statement.columns().length ? {} : statement.run(...params)};
  };
  const deps = {now: () => now, env: {}, fetchImpl: forbidden, query};
  const job = {feedFile, spidsFile, previousRows: 1, lastModified: modified, execute: true, historyDir: join(directory, 'price-history'), affiliateLinks: links};
  for (const [index, row] of rows.entries()) {
   await writeFile(feedFile, encode(templates[0]) + encode(row));
   await writeFile(spidsFile, JSON.stringify([row[0]]));
   const before = queries, result = await runFeedJob(job, deps);
   if (invalid.has(index)) {
    assert.equal(result.status, 'HELD', `synthetic row ${index}`);
    const reason = result.guard?.held[0]?.reasons[0] ?? result.reason;
    assert.equal(reason, invalid.get(index));
    assert.equal(queries, before, 'Invalid row never reaches the database');
    reasons[reason] = (reasons[reason] || 0) + 1;
   } else {
    assert.equal(result.status, 'PUBLISHED', `synthetic row ${index}`);
    assert.equal(result.records, 1); published++;
    if (links[row[0]]) withLink++; else withoutLink++;
   }
  }
  assert.equal(published, 294); assert.equal(withLink, 147); assert.equal(withoutLink, 147);
  assert.ok(published / count >= 0.95);
  assert.deepEqual(reasons, {FEED_PRICE_INVALID: 3, FEED_DISCOUNT_INVALID: 1, UNWRAPPED_AFF_LINK: 1, AFFILIATE_OWNERSHIP_UNVERIFIED: 1});
  assert.equal(database.prepare("SELECT COUNT(*) n FROM prices WHERE status = 'PUBLISHED'").get().n, published);
  assert.equal(database.prepare('SELECT COUNT(*) n FROM price_feed_runs').get().n, published);
  // Mixed replay excludes the same six bad records, preserving valid siblings.
  await writeFile(feedFile, encode(templates[0]) + rows.map(encode).join(''));
  await writeFile(spidsFile, JSON.stringify(rows.map(row => row[0])));
  const before = database.prepare('SELECT total_changes() n').get().n;
  const held = await runFeedJob({...job, previousRows: count}, deps);
  assert.equal(held.status, 'PUBLISHED'); assert.equal(held.records, 294); assert.equal(held.held, 6);
  assert.equal(database.prepare('SELECT total_changes() n').get().n, before, 'mixed replay writes zero');
  assert.equal(database.prepare("SELECT COUNT(*) n FROM prices WHERE status = 'PUBLISHED'").get().n, published);
  t.diagnostic(`Mẫu tự dựng: PUBLISHED ${published}/${count} (98%); ${withLink} có affiliate, ${withoutLink} thiếu link trong ngữ cảnh giá riêng; HELD ${JSON.stringify(reasons)}. Lô trộn giữ đúng 294 bản ghi hợp lệ, lặp lại 0 ghi; chỉ SQLite :memory:.`);
 } finally {
  database.close(); await rm(directory, {recursive: true, force: true});
 }
});
