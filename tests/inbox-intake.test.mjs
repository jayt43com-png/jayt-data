import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile, writeFile, mkdir, readdir, mkdtemp, rm, copyFile} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {parseInboxCsv, csvNumber, decodeCsv} from '../lib/importers/inbox-csv.mjs';
import {runInboxIntake, reminderSlot, argumentsFor} from '../scripts/inbox-intake.mjs';
import {runShopeeProductJob} from '../scripts/shopee-product-job.mjs';
import {runLazadaFeedJob} from '../scripts/lazada-feed-job.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {snapshotRatingFields} from '../lib/product-ratings.mjs';
import {createChannelAdapter} from '../lib/notification-outbox.mjs';

// Invented structural fixtures only; no real portal CSV or redirect is claimed.
globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse('2026-11-08T04:00:00Z');
const fixtures = new URL('../fixtures/inbox/', import.meta.url);
const bytes = name => readFile(new URL(name, fixtures));
const parse = async (name, platform = 'shopee', clock = now) => parseInboxCsv(await bytes(name), {platform, source: name, now: clock});
async function workspace(t) {
 const root = await mkdtemp(join(process.cwd(), '.tmp-inbox-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 await mkdir(join(root, 'shopee-affiliate'));
 await mkdir(join(root, 'lazaffiliate'));
 return root;
}
async function put(root, name, folder = 'shopee-affiliate', destination = name) {
 await copyFile(new URL(name, fixtures), join(root, folder, destination));
}

test('nine CSV fixtures: aliases, UTF-8/BOM, UTF-16 LE/BE, delimiters and sourced metrics', async () => {
 for (const [name, platform, price, encoding, hasRating] of [
  ['shopee-en.csv', 'shopee', 120000, 'utf-8', false],
  ['shopee-vi.csv', 'shopee', 1234.5, 'utf-8', true],
  ['lazada-en.csv', 'lazada', 1234.5, 'utf-8', true],
  ['shopee-bom.csv', 'shopee', 120000, 'utf-8', false],
  ['lazada-utf16le.csv', 'lazada', 1234.5, 'utf-16le', true],
  ['lazada-utf16be.csv', 'lazada', 1234.5, 'utf-16be', true]
 ]) {
  const result = await parse(name, platform);
  assert.equal(result.records.length, 1, name + ': ' + JSON.stringify(result.held));
  assert.equal(result.records[0].observedPrice, price);
  assert.equal(result.encoding, encoding);
  const record = result.records[0];
  assert.equal(Boolean(record.marketplaceEvidence?.rating), hasRating);
  assert.equal(record.source.file, name);
  assert.equal(record.source.exportedAt, record.observedAt);
  assert.equal(record.publicLinks.source, record.aff_link);
  assert.equal(record.publication, 'HELD_FIXTURE');
  assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
  assert.equal(guardRecord({...record, aff_link: record.product_url}, {now}).status, 'HELD');
  if (hasRating) {
   assert.equal(record.marketplaceEvidence.productSold, 1234);
   assert.equal(record.fieldEvidence['marketplaceEvidence.rating'].file, name);
   assert.equal(guardRecord({...record, fieldEvidence: {}}, {now}).status, 'HELD');
  }
 }
 const duplicate = await parse('duplicate.csv');
 assert.equal(duplicate.records.length, 1);
 assert.equal(duplicate.held[0].reason, 'DUPLICATE_PRODUCT');
 const bare = await parse('bare-link.csv');
 assert.equal(bare.records.length, 0);
 assert.equal(bare.held[0].status, 'HELD');
 assert.match(bare.held[0].reason, /AFFILIATE_OWNERSHIP_UNVERIFIED/);
 await assert.rejects(parse('missing-column.csv'), /CSV_HEADER_INVALID:image/);
});

test('missing or invalid CSV stars hide only the rating and preserve sourced review counts', async () => {
 const lines = (await bytes('shopee-en.csv')).toString('utf8').trim().split('\n');
 for (const value of ['0', '', '6', 'n/a']) {
  const csv = lines[0] + ',rating,review_count\n' + lines[1] + ',' + value + ',42\n';
  const result = parseInboxCsv(Buffer.from(csv), {platform: 'shopee', source: 'ratings.csv', now});
  assert.equal(result.records.length, 1, value + ': ' + JSON.stringify(result.held));
  assert.deepEqual(result.held, []);
  const record = result.records[0];
  for (const key of ['rating', 'rating_avg']) {
   assert.ok(!(key in record));
   assert.ok(!(key in record.marketplaceEvidence));
   assert.ok(!(key in record.fieldEvidence));
   assert.ok(!('marketplaceEvidence.' + key in record.fieldEvidence));
  }
  assert.equal(record.review_count, 42);
  assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
  assert.equal(snapshotRatingFields(record, '/go/fixture', {now}).review_count, 42);
 }
});

test('number, encoding, header and row failures never manufacture missing values', async () => {
 for (const value of ['1.234,5', '1,234.5']) assert.equal(csvNumber(value), 1234.5);
 for (const value of ['', '-1', '1k', '1,23,4', '1.234.56', '1,23.4']) assert.ok(Number.isNaN(csvNumber(value)), value);
 assert.equal(csvNumber('0'), 0);
 assert.throws(() => decodeCsv(Buffer.from([0xc3, 0x28])), /ENCODING_INVALID/);
 assert.throws(() => decodeCsv(Buffer.from([0xff, 0xfe, 0x41])), /ENCODING_INVALID/);
 const original = (await bytes('shopee-en.csv')).toString('utf8');
 const run = text => parseInboxCsv(Buffer.from(text), {platform: 'shopee', source: 'test.csv', now});
 for (const [text, reason] of [
  [original.replace('tritran7', 'another-account'), 'AFFILIATE_OWNERSHIP_UNVERIFIED'],
  [original.replace(',120000,', ',n/a,'), 'PRICE_INVALID'],
  [original.replace('2026-11-07T02:30:00Z', '2026-11-09T02:30:00Z'), 'EXPORT_TIME_INVALID'],
  [original.replace('2026-11-07T02:30:00Z', '2026-02-30T02:30:00Z'), 'EXPORT_TIME_INVALID'],
  [original.replace('https://example.com/fixture.jpg', ''), 'IMAGE_REQUIRED'],
  [original.replace(',Phụ kiện,true', ',Phụ kiện,true,extra'), 'CSV_COLUMN_COUNT']
 ]) assert.equal(run(text).held[0].reason, reason);
 assert.throws(() => run(original.replace('item_id,', 'Item ID,item_id,')), /CSV_HEADER_INVALID/);
 assert.throws(() => run(original + '"unclosed'), /CSV_QUOTING_OR_EMPTY|CSV_HEADER_INVALID/);
 const tab = original.replaceAll(',', '\t').replace('"Mẫu CSV\t không xuất bản"', 'Mẫu CSV');
 assert.equal(run(tab).delimiter, '\t');
 // UTF-16 without a BOM is recognizable from the ASCII header byte order.
 assert.equal(decodeCsv(Buffer.from(original, 'utf16le')).encoding, 'utf-16le');
});

test('dry-run, archive, rejected JSONL, repeated content and both jobs form an offline chain', async t => {
 const root = await workspace(t);
 for (const name of ['shopee-en.csv', 'shopee-vi.csv', 'shopee-bom.csv', 'missing-column.csv', 'duplicate.csv', 'bare-link.csv']) await put(root, name);
 for (const name of ['lazada-en.csv', 'lazada-utf16le.csv', 'lazada-utf16be.csv']) await put(root, name, 'lazaffiliate');
 const before = await readdir(root, {recursive: true});
 const preview = await runInboxIntake({root, now, dryRun: true});
 assert.equal(preview.newRecords, 7);
 assert.deepEqual(await readdir(root, {recursive: true}), before);
 const result = await runInboxIntake({root, now});
 assert.equal(result.newRecords, 7);
 assert.deepEqual(result.state.flags, []);
 assert.equal((await readdir(join(root, 'done'))).length, 9);
 assert.equal((await readdir(join(root, 'shopee-affiliate'))).length, 0);
 const logs = await readdir(join(root, 'rejected'));
 const rejected = (await Promise.all(logs.map(log => readFile(join(root, 'rejected', log), 'utf8')))).join('');
 for (const reason of ['DUPLICATE_PRODUCT', 'CSV_HEADER_INVALID:image', 'AFFILIATE_OWNERSHIP_UNVERIFIED']) assert.ok(rejected.includes(reason));
 await put(root, 'shopee-en.csv', 'shopee-affiliate', 'renamed.csv');
 const again = await runInboxIntake({root, now});
 assert.equal(again.newRecords, 0);
 assert.equal(again.duplicateFiles, 1);
 assert.equal(again.state.records.length, 7);
 const inboxState = join(root, 'status.json');
 const shopee = await runShopeeProductJob({inboxState, now});
 const lazada = await runLazadaFeedJob({inboxState, now});
 assert.equal(shopee.records.length, 4);
 assert.equal(lazada.records.length, 3);
 assert.equal(lazada.writes, 0);
 for (const record of [...shopee.records, ...lazada.records]) assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
 assert.equal(shopee.publication, 'HELD_FIXTURE');
 assert.equal(lazada.publication, 'HELD_FIXTURE');
 const staleNow = now + 4 * 86400000;
 const expired = await runShopeeProductJob({inboxState, now: staleNow});
 assert.equal(expired.records.length, 0);
 assert.ok(expired.held.every(row => row.reason === 'SOURCE_TIME_STALE'));
 const expiredLaz = await runLazadaFeedJob({inboxState, now: staleNow});
 assert.equal(expiredLaz.records.length, 0);
});

test('INBOX_STALE threshold is strictly over four days, with missing feeds distinct per platform', async t => {
 const root = await workspace(t);
 await put(root, 'shopee-en.csv');
 await put(root, 'lazada-en.csv', 'lazaffiliate');
 await runInboxIntake({root, now});
 const exact = Date.parse('2026-11-07T02:30:00Z') + 4 * 86400000;
 const at = await runInboxIntake({root, now: exact});
 assert.deepEqual(at.state.channels.shopee.flags, []);
 const after = await runInboxIntake({root, now: exact + 1});
 assert.deepEqual(after.state.channels.shopee.flags, ['INBOX_STALE']);
 assert.deepEqual(after.state.channels.lazada.flags, []);
 // The same threshold also applies when the first CSV encountered is already old.
 const oldRoot = await workspace(t);
 await put(oldRoot, 'shopee-en.csv');
 const first = await runInboxIntake({root: oldRoot, now: exact});
 assert.deepEqual(first.state.channels.shopee.flags, []);
 assert.deepEqual(first.state.channels.lazada.flags, ['INBOX_STALE']);
 assert.equal(first.newRecords, 0); // 3-day product freshness guard remains stricter.
});

test('twice-weekly pending reminder uses V2-241 stub, retries and channels share one slot', async t => {
 const root = await workspace(t), monday = Date.parse('2026-11-09T01:00:00Z');
 assert.equal(reminderSlot(monday), monday);
 assert.equal(reminderSlot(monday - 1), Date.parse('2026-11-05T01:00:00Z'));
 assert.equal(reminderSlot(Date.parse('2026-11-12T00:59:59Z')), monday);
 assert.equal(reminderSlot(Date.parse('2026-11-12T01:00:00Z')), Date.parse('2026-11-12T01:00:00Z'));
 const first = await runInboxIntake({root, now: monday});
 assert.equal(first.state.outbox.length, 1);
 const row = first.state.outbox[0];
 assert.equal(row.status, 'pending');
 assert.deepEqual(row.content.platforms, ['shopee', 'lazada']);
 const delivery = await createChannelAdapter(row.channel).send(row, {now: monday});
 assert.equal(delivery.sent, false);
 assert.equal(delivery.status, 'pending');
 const repeat = await runInboxIntake({root, now: monday + 86400000, channel: 'zalo'});
 assert.equal(repeat.state.outbox.length, 1);
 const thursday = await runInboxIntake({root, now: monday + 3 * 86400000});
 assert.equal(thursday.state.outbox.length, 2);
});

test('newer export replaces older by item/shop; old snapshots and bad files cannot remove valid actions', async t => {
 const root = await workspace(t);
 await put(root, 'shopee-en.csv');
 const first = await runInboxIntake({root, now});
 const source = await readFile(new URL('shopee-en.csv', fixtures), 'utf8');
 const newer = source.replace('2026-11-07T02:30:00Z', '2026-11-08T02:30:00Z').replace(',120000,', ',110000,');
 await writeFile(join(root, 'shopee-affiliate', 'newer.csv'), newer);
 const second = await runInboxIntake({root, now});
 assert.equal(second.state.records.length, 1);
 assert.equal(second.state.records[0].observedPrice, 110000);
 assert.equal(second.state.records[0].aff_link, first.state.records[0].aff_link);
 await writeFile(join(root, 'shopee-affiliate', 'older.csv'), source.replace('Mẫu CSV', 'Tên khác'));
 const third = await runInboxIntake({root, now});
 assert.equal(third.newRecords, 0);
 assert.equal(third.state.records[0].observedPrice, 110000);
 await writeFile(join(root, '.intake.lock'), '');
 await assert.rejects(runInboxIntake({root, now}), {code: 'EEXIST'});
});

test('CSV enrichment preserves AccessTrade actions, prices and existing rejection reasons', async t => {
 const root = await workspace(t);
 const source = await readFile(new URL('shopee-en.csv', fixtures), 'utf8');
 const lines = source.trim().split('\n');
 const withMetrics = lines[0] + ',rating,sold_count,review_count\n' + lines[1] + ',4.8,125,42\n';
 await writeFile(join(root, 'shopee-affiliate', 'metrics.csv'), withMetrics);
 await runInboxIntake({root, now});
 const feedFile = new URL('../fixtures/at-datafeed-shopee.sample.json', import.meta.url);
 const baseline = await runShopeeProductJob({feedFile, csvFiles: [], inboxState: join(root, 'status.json'), now});
 assert.equal(baseline.records.length, 2);
 const record = baseline.records.find(row => row.product_id === '900001');
 assert.equal(record.marketplaceEvidence.rating, 4.8);
 assert.equal(record.marketplaceEvidence.productSold, 125);
 assert.equal(record.rating_avg, 4.8);
 assert.equal(record.review_count, 42);
 assert.equal(record.fieldEvidence.rating_avg.value, 4.8);
 assert.equal(record.fieldEvidence.review_count.value, 42);
 const visible = snapshotRatingFields(record, '/go/fixture', {now});
 assert.equal(visible.rating_avg, 4.8);
 assert.equal(visible.review_count, 42);
 assert.equal(record.observedPrice, 120000);
 assert.equal(new URL(record.aff_link).hostname, 'go.isclix.com');
 assert.equal(record.publicLinks.source, record.aff_link);
 assert.equal(record.inboxSource.file, 'metrics.csv');
 assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
 assert.ok(baseline.held.some(row => row.reason === 'NOT_A_JAYT_VERTICAL'));
});

test('CLI rejects execution/network flags and dry-run creates no state', async t => {
 const root = await workspace(t);
 await put(root, 'shopee-en.csv');
 for (const args of [['--execute'], ['-Execute'], ['--channel', 'email'], ['--now', 'nonsense']]) {
  const child = spawnSync(process.execPath, ['scripts/inbox-intake.mjs', '--root', root, ...args], {encoding: 'utf8'});
  assert.equal(child.status, 1);
 }
 assert.throws(() => argumentsFor(['--root', 'x', '--root', 'y']), /ARGUMENT_INVALID/);
 const child = spawnSync(process.execPath, ['scripts/inbox-intake.mjs', '--root', root, '--now', new Date(now).toISOString(), '--dry-run'], {encoding: 'utf8'});
 assert.equal(child.status, 0, child.stderr);
 assert.equal(JSON.parse(child.stdout).newRecords, 1);
 await assert.rejects(readFile(join(root, 'status.json')), {code: 'ENOENT'});
 await assert.rejects(runInboxIntake({root: '..', now}), /OUTSIDE_WORKSPACE/);
});
