import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {Readable} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {argumentsFor, collectFeed, csvRows, d1Client, FEED_URL, isBook, MAX_AGE_MS, runFeedJob} from '../scripts/price-feed-job.mjs';
import permissions from '../config/campaign-permissions.json' with {type:'json'};

export async function testPriceFeed() {
 const csv = await readFile(new URL('fixtures/price-feed.csv', import.meta.url), 'utf8');
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
 const nowMs = Date.now(), now = () => nowMs, modified = new Date(nowMs - 3600000).toUTCString();
 const input = text => Readable.from([Buffer.from(text)]);
 const options = {spids:['201', '202'], previousRows:6, lastModified:modified, now};
 const feed = await collectFeed(input(csv), options);
 assert.equal(feed.total_rows, 6);
 assert.deepEqual(feed.items.map(x => x.spid), ['201', '202', '203', '206']);
 assert.equal(feed.observed_at, new Date(modified).toISOString());
 assert.equal(feed.items[2].listing_price_vnd, 100000);
 assert.equal(feed.items[2].price_vnd, 80000);
 assert.equal(JSON.parse(feed.items[0].seller).seller_identity_verified, false);
 assert.ok(!JSON.stringify(feed).includes('Bỏ mô tả'));
 assert.equal(isBook('Nhà Sách Tiki > Văn phòng phẩm'), false);
 assert.equal(isBook('123'), false);
 assert.equal(isBook('123', ['123']), true);

 // Byte-sized chunks cover UTF-8, BOM, CRLF, comma, escaped quote and multiline desc.
 const chunks = [...Buffer.from('\uFEFF' + csv.replaceAll('\n', '\r\n'))].map(byte => Buffer.from([byte]));
 assert.deepEqual(await collectFeed(Readable.from(chunks), options), feed);
 const hugeDesc = csv.replace('Bỏ mô tả, có ', 'x'.repeat(1024 * 1024));
 const parsed = [];
 for await (const row of csvRows(input(hugeDesc))) parsed.push(row);
 assert.equal(parsed[1][6], '');
 assert.equal(parsed[0][6], 'desc');
 assert.deepEqual(await collectFeed(input(hugeDesc), options), feed);

 for (const [text, override, reason] of [
  [csv.replace('"200000","180000"', '"200000"'), {}, 'FEED_CSV_INVALID'],
  [csv, {lastModified:new Date(nowMs - MAX_AGE_MS - 1).toUTCString()}, 'FEED_STALE'],
  [csv, {previousRows:13}, 'FEED_ROWS_BELOW_HALF'],
  [csv, {lastModified:null}, 'FEED_CLOCK_INVALID'],
  [csv, {lastModified:new Date(nowMs + 3600000).toUTCString()}, 'FEED_CLOCK_INVALID'],
  [csv, {spids:['201', '998', '999']}, 'FEED_JAYT_SPID_MISSING'],
  [csv.replace('"desc"', '"wrong"'), {}, 'FEED_HEADER_INVALID'],
  [csv + '"unterminated', {}, 'FEED_CSV_INVALID']
 ]) await assert.rejects(collectFeed(input(text), {...options, ...override}), new RegExp(reason));
 for (const [text, reason] of [
  [csv.replace('"100000","95000"', '"100000","0"'), 'FEED_PRICE_INVALID'],
  [csv.replace('"100000","95000"', '"0","0"'), 'FEED_PRICE_INVALID'],
  [csv.replace('"100000","95000"', '"100000","100001"'), 'FEED_DISCOUNT_INVALID'],
  [csv.replace('spid=201', 'spid=999'), 'FEED_SPID_MISMATCH']
 ]) {
  const partial = await collectFeed(input(text), options);
  assert.equal(partial.items.length, 3); assert.equal(partial.held[0].reason, reason);
  assert.ok(!partial.items.some(r => r.spid === '201'), 'bad row alone is excluded');
 }
 assert.equal((await collectFeed(input(csv), {...options, previousRows:12})).total_rows, 6, 'Exactly half allowed');

 // The cap reserves every JayT spid even when it appears after 5,000 books.
 const header = '"sku","name","url","price","discount","image","desc","category"\n';
 const bookRow = n => `"${n}","Mẫu kiểm thử","https://tiki.vn/mau-p${n}.html?spid=${n}","100","80","https://vcdn.tikicdn.com/test.png","","Sách"\n`;
 async function* manyBooks() {
  yield Buffer.from(header);
  for (let i = 1; i <= 5002; i++) yield Buffer.from(bookRow(i));
 }
 const capped = await collectFeed(manyBooks(), {...options, spids:['5002']});
 assert.equal(capped.items.length, 5000);
 assert.equal(capped.total_rows, 5002);
 assert.equal(capped.items[0].spid, '5002');
 // Rows after the output cap are still validated and individually reported.
 async function* lateBadRow() { yield* manyBooks(); yield Buffer.from(bookRow(5003).replace('"100","80"', '"100","0"')); }
 const late = await collectFeed(lateBadRow(), {...options, spids:['5002']});
 assert.equal(late.items.length, 5000); assert.equal(late.held[0].reason, 'FEED_PRICE_INVALID');

 const directory = await mkdtemp(new URL('../.tmp-price-feed-', import.meta.url));
 const feedFile = directory + '/feed.csv', spidsFile = directory + '/spids.json';
 const sqlite = new DatabaseSync(':memory:'); sqlite.exec(schema);
 const calls = [], credential = randomUUID();
 let failStage = -1, stages = 0;
 const transport = async (url, request) => {
  assert.equal(new URL(url).origin, 'https://api.cloudflare.com');
  assert.equal(request.method, 'POST'); assert.equal(request.redirect, 'manual');
  assert.equal(request.headers.Authorization, 'Bearer ' + credential);
  const {sql, params} = JSON.parse(request.body);
  calls.push(sql);
  if (sql.startsWith('INSERT INTO price_feed_stage') && stages++ === failStage) throw Error(credential);
  const statement = sqlite.prepare(sql);
  let result;
  if (statement.columns().length) result = {success:true, results:statement.all(...params)};
  else result = {success:true, results:[], meta:statement.run(...params)};
  return {status:200, async json() { return {success:true, result:[result]}; }};
 };
 const env = {CLOUDFLARE_ACCOUNT_ID:'a'.repeat(32), CLOUDFLARE_DATABASE_ID:randomUUID(), ['CLOUDFLARE_API_TOKEN_V3']:credential};
 const deps = {now, env, fetchImpl:transport};
 const job = {feedFile, spidsFile, lastModified:modified, previousRows:6};
 const count = table => sqlite.prepare(`SELECT COUNT(*) n FROM ${table}`).get().n;
 try {
  await writeFile(feedFile, csv); await writeFile(spidsFile, JSON.stringify(options.spids));
  assert.equal((await runFeedJob(job, deps)).status, 'DRY_RUN'); assert.equal(calls.length, 0);
  assert.equal((await runFeedJob({...job, execute:true}, deps)).status, 'PUBLISHED');
  assert.equal(count('prices'), 4); assert.equal(count('price_history'), 4); assert.equal(count('price_feed_runs'), 1);
  assert.equal(count('price_feed_stage'), 0);
  const stored = sqlite.prepare('SELECT * FROM prices WHERE spid = ?').get('201');
  assert.equal(stored.observed_at, feed.observed_at); assert.equal(stored.source_date, feed.observed_at);
  assert.equal(stored.source_url, FEED_URL); assert.equal(stored.price_vnd, 95000);
  assert.equal(count('tiki_products'), 0, 'Does not invent reviewed registry identities');
  assert.equal(count('current_tiki_prices'), 0);

  // Unchanged source: zero writes, including run markers and freshness clocks.
  const later = {...deps, now:() => nowMs + 60000};
  assert.equal((await runFeedJob({...job, execute:true}, later)).status, 'PUBLISHED');
  assert.equal(count('price_history'), 4); assert.equal(count('price_feed_runs'), 1);
  assert.equal(sqlite.prepare('SELECT requested_at FROM prices WHERE spid = ?').get('201').requested_at, new Date(nowMs).toISOString());
  await writeFile(feedFile, csv.replace('"100000","95000"', '"100000","94000"'));
  assert.equal((await runFeedJob({...job, execute:true}, later)).status, 'PUBLISHED');
  assert.equal(count('price_history'), 5); assert.equal(count('prices'), 4);
  // Listing-only change also matters; an unchanged sale price is not a new discount baseline.
  await writeFile(feedFile, csv.replace('"100000","95000"', '"110000","94000"'));
  assert.equal((await runFeedJob({...job, execute:true}, later)).status, 'PUBLISHED');
  assert.equal(count('price_history'), 6);
  const before = sqlite.prepare('SELECT * FROM prices ORDER BY spid').all();
  const runs = count('price_feed_runs'), history = count('price_history');
  for (const [text, override] of [
   [csv.replace('"200000","180000"', '"200000"'), {}],
   [csv, {lastModified:new Date(nowMs - MAX_AGE_MS - 1).toUTCString()}]
  ]) {
   await writeFile(feedFile, text); const callCount = calls.length;
   const held = await runFeedJob({...job, execute:true, ...override}, later);
   assert.equal(held.status, 'HELD'); assert.equal(calls.length, callCount, 'Invalid feed never contacts D1');
  }
  // Existing baseline is authoritative, even if the operator supplies a smaller number.
  sqlite.prepare('UPDATE price_feed_runs SET total_rows = 13 WHERE rowid = (SELECT MAX(rowid) FROM price_feed_runs)').run();
  await writeFile(feedFile, csv);
  const drop = await runFeedJob({...job, execute:true, previousRows:1}, later);
  assert.equal(drop.reason, 'FEED_ROWS_BELOW_HALF');
  sqlite.prepare('UPDATE price_feed_runs SET total_rows = 6').run();
  assert.equal(count('price_feed_runs'), runs); assert.equal(count('price_history'), history);
  assert.deepEqual(sqlite.prepare('SELECT * FROM prices ORDER BY spid').all(), before);

  // Final transaction failure rolls back history, current prices and run marker.
  // Fail on the changed row; unchanged rows are no longer rewritten.
  sqlite.exec("CREATE TRIGGER fail_feed_prices BEFORE UPDATE ON prices WHEN NEW.spid = '201' BEGIN SELECT RAISE(ABORT, 'TEST_ROLLBACK'); END;");
  const held = await runFeedJob({...job, execute:true}, later);
  assert.equal(held.status, 'HELD'); assert.ok(!JSON.stringify(held).includes(credential));
  assert.equal(count('price_history'), history); assert.equal(count('price_feed_runs'), runs);
  assert.deepEqual(sqlite.prepare('SELECT * FROM prices ORDER BY spid').all(), before);
  sqlite.exec('DROP TRIGGER fail_feed_prices');

  // Missing batch and concurrent count drop both abort the final publication.
  const injectFinal = async (sql, params) => {
   if (sql.startsWith('INSERT INTO price_feed_runs')) sqlite.prepare('DELETE FROM price_feed_stage WHERE run_id = ?').run(params[0]);
   return d1Client(env, transport)(sql, params);
  };
  assert.equal((await runFeedJob({...job, execute:true}, {...later, query:injectFinal})).status, 'HELD');
  const raceFinal = async (sql, params) => {
   if (sql.startsWith('INSERT INTO price_feed_runs')) sqlite.prepare('UPDATE price_feed_runs SET total_rows = 13').run();
   return d1Client(env, transport)(sql, params);
  };
  assert.equal((await runFeedJob({...job, execute:true}, {...later, query:raceFinal})).status, 'HELD');
  sqlite.prepare('UPDATE price_feed_runs SET total_rows = 6').run();

 // V2-237: self-generated mixed sample, never a captured/live feed or live link proof.
 // ASSUMPTION: the CSV/price writer contract above represents the held price job.
 // Multiple REST batches: failure after a staged batch leaves no published data.
  const largeCount = 4982, rejectedCount = 100, publishedCount = largeCount - rejectedCount;
  const affiliateLinks = {};
  let large = header;
  for (let offset = 0; offset < largeCount; offset++) {
   const id = 1000 + offset, listing = 100000 + (offset % 100) * 1000;
   const sale = offset < 25 ? 0 : offset < 50 ? listing + 1 : listing * 0.8;
   large += bookRow(id).replace('"100","80"', `"${listing}","${sale}"`);
   const destination = `https://tiki.vn/mau-p${id}.html?spid=${id}`;
   if (offset >= 50 && offset < 75) affiliateLinks[id] = destination; // Deliberately invalid test input.
   else if (offset >= 75 && offset < 100 || offset >= 100 && offset % 2 === 0) {
    const publisher = offset < 100 ? '1' : permissions.publisherId;
    affiliateLinks[id] = `https://go.isclix.com/deep_link/${publisher}/${permissions.channels.tiki.campaignId}?url=${encodeURIComponent(destination)}`;
   }
  }
  const mixedJob = {...job, execute:true, affiliateLinks};
  const mixed = await collectFeed(input(large), {...options, spids:[]});
  assert.equal(mixed.total_rows, largeCount); assert.equal(mixed.items.length, largeCount - 50);
  assert.deepEqual(mixed.held.map(row => row.reason), [...Array(25).fill('FEED_PRICE_INVALID'), ...Array(25).fill('FEED_DISCOUNT_INVALID')]);
  await writeFile(feedFile, large); await writeFile(spidsFile, '[]');
  stages = 0; failStage = 1;
  const failedBatch = await runFeedJob(mixedJob, later);
  assert.equal(failedBatch.status, 'HELD'); assert.equal(stages, 2);
  assert.equal(count('prices'), 4); assert.equal(count('price_history'), history); assert.equal(count('price_feed_runs'), runs);
  assert.ok(!JSON.stringify(failedBatch).includes(credential));
  failStage = -1;
  const published = await runFeedJob(mixedJob, later);
  assert.equal(published.status, 'PUBLISHED'); assert.equal(published.records, publishedCount);
  assert.equal(published.total_rows, largeCount); assert.equal(published.held, rejectedCount);
  assert.equal(published.guard.checked, largeCount - 50);
  assert.deepEqual(published.guard.held.map(row => row.reasons), [...Array.from({length:25}, () => ['UNWRAPPED_AFF_LINK']), ...Array.from({length:25}, () => ['AFFILIATE_OWNERSHIP_UNVERIFIED'])]);
  const storedSample = sqlite.prepare('SELECT spid, price_vnd, status FROM prices WHERE CAST(spid AS INTEGER) >= 1000 ORDER BY CAST(spid AS INTEGER)').all();
  assert.equal(storedSample.length, publishedCount);
  for (const [offset, row] of storedSample.entries()) {
   assert.equal(row.spid, String(1100 + offset)); assert.equal(row.status, 'PUBLISHED');
   assert.equal(row.price_vnd, (100000 + (offset % 100) * 1000) * 0.8);
  }
  assert.ok(storedSample.length / largeCount >= 0.95);
  assert.equal(storedSample.filter(row => affiliateLinks[row.spid]).length, 2441);
  assert.equal(storedSample.filter(row => !affiliateLinks[row.spid]).length, 2441);
  assert.equal(count('prices'), 4 + publishedCount); assert.equal(count('price_history'), history + publishedCount);
  assert.equal(count('price_feed_runs'), runs + 1);
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM price_feed_stage WHERE run_id IN (SELECT run_id FROM price_feed_runs)').get().n, 0);
  console.log(`V2-237 SYNTHETIC: PUBLISHED ${storedSample.length}/${largeCount} (${(storedSample.length / largeCount * 100).toFixed(2)}%); 2441 with affiliate, 2441 without; rejected 25 invalid price, 25 invalid discount, 25 unwrapped link, 25 wrong publisher; SQLite memory only.`);
  // An old request or old source cannot overwrite a newer stored price.
  sqlite.prepare('UPDATE price_feed_runs SET total_rows = 6').run();
  await writeFile(feedFile, csv); await writeFile(spidsFile, JSON.stringify(options.spids));
  assert.equal((await runFeedJob({...job, execute:true}, deps)).reason, 'D1_REQUEST_FAILED');
  assert.equal(count('price_history'), history + publishedCount);
  assert.deepEqual(sqlite.prepare("SELECT * FROM prices WHERE spid IN ('201', '202', '203', '206') ORDER BY spid").all(), before);

  // HTTP feed uses only its own Last-Modified; no fallback to Date or download time.
  const sourceTransport = async (url, request) => {
   assert.equal(url, FEED_URL); assert.equal(request.redirect, 'manual');
   assert.equal(request.headers.Authorization, undefined);
   return new Response(csv, {headers:{'Last-Modified':modified}});
  };
  const remote = {...job}; delete remote.feedFile; delete remote.lastModified;
  assert.equal((await runFeedJob(remote, {...deps, fetchImpl:sourceTransport})).status, 'DRY_RUN');
  assert.equal((await runFeedJob(remote, {...deps, fetchImpl:async () => new Response(csv)})).reason, 'FEED_CLOCK_INVALID');
  assert.equal((await runFeedJob(remote, {...deps, fetchImpl:async () => new Response('', {status:302})})).reason, 'FEED_HTTP_FAILED');
  const leakingTransport = async () => { throw Error(credential); };
  const query = d1Client(env, leakingTransport);
  await assert.rejects(query('SELECT 1'), /^Error: D1_REQUEST_FAILED$/);
  for (const body of [{success:false}, {success:true, result:[{success:false}]}, {success:true, result:[]}]) {
   await assert.rejects(d1Client(env, async () => ({status:200, json:async () => body}))('SELECT 1'), /D1_REQUEST_FAILED/);
  }
  assert.equal(argumentsFor(['--spids', 'x']).execute, undefined);
  assert.equal(argumentsFor(['--spids', 'x', '--execute']).execute, true);
  assert.equal(argumentsFor(['--spids', 'x', '--dry-run']).execute, false);
  for (const args of [['--spids', 'x', '--execute', '--dry-run'], ['--execute'], ['--spids', 'x', '--unknown'], ['--spids', 'x', '--feed-file', 'x'], ['--spids', 'x', '--previous-rows', '0']]) assert.throws(() => argumentsFor(args), /ARGUMENTS_INVALID/);
 } finally {
  sqlite.close(); await rm(directory, {recursive:true, force:true});
 }
 console.log('PASS: price feed streaming CSV, JayT/books/cap, full-file fuses, offline dry-run, REST batches, atomic publication/rollback, changed-only history and credential redaction; no real network.');
}
