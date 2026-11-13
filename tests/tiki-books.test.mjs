import assert from 'node:assert/strict';
import {test} from 'node:test';
import {Readable} from 'node:stream';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join, resolve, relative} from 'node:path';
import {importTikiCsvStream, tikiCsvRows, TIKI_COLUMNS, normalizeIsbn} from '../lib/importers/tiki-csv-stream.mjs';
import {bookEditorial, inventoryRecords, inventoryStatus, BOOK_TTL, BOOK_NEEDS} from '../lib/books-inventory.mjs';
import {refreshBooks, runBooksPriceRefresh, BOOK_REFRESH_LIMIT} from '../scripts/books-price-refresh.mjs';
import {fixtureHttp} from '../lib/fixture-http.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {collectDiscovery, publishDiscovery} from '../scripts/book-deals-sync.mjs';
import {tikiBooksCsv, tikiBooksBundle, fixtureBookRow, fixtureSku, fixtureNow, csvRecord} from '../fixtures/tiki-books.sample.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const now = Date.parse(fixtureNow);
const imported = () => importTikiCsvStream(Readable.from(tikiBooksCsv()), {fixtureOnly: true});
async function refreshed(options = {}) {
 const bundle = tikiBooksBundle();
 return refreshBooks({inventory: await imported(), http: fixtureHttp(bundle.responses), ...bundle, now, ...options});
}

test('2,000 feed records: exact counts, 20% boundary, invalid ISBN rejection and bounded selection', async () => {
 const result = await imported();
 const rows = [...tikiBooksCsv()].length - 1;
 assert.equal(result.stats.total_rows, rows);
 assert.equal(result.stats.books, Object.keys(tikiBooksBundle().responses).length);
 assert.equal(result.stats.discounted_20, result.stats.books - result.stats.invalid_isbn);
 assert.equal(result.candidates.length, result.stats.discounted_20 - result.stats.invalid_isbn);
 assert.deepEqual([result.stats.malformed, result.stats.invalid, result.stats.duplicates, result.stats.over_limit], [0, 0, 0, 0]);
 assert.ok(result.candidates.every(row => row.book.author && row.book.publisher && row.book.pageCount === 120 && row.book.coverType && row.image_url && row.book.isbn));
 assert.equal(result.candidates[0].book.isbn, '9780306406157');
 const limit = Math.floor(result.candidates.length / 2);
 const limited = await importTikiCsvStream(Readable.from(tikiBooksCsv()), {limit});
 assert.equal(limited.stats.total_rows, rows);
 assert.equal(limited.candidates.length, limit);
 assert.equal(limited.stats.over_limit, result.candidates.length - limit);
});

test('streaming UTF-8/BOM/CRLF, escaped quotes and multiline descriptions survive one-byte chunks', async () => {
 const csv = '\uFEFF' + csvRecord(TIKI_COLUMNS) + '\r\n' + csvRecord(fixtureBookRow(5)) + '\r\n';
 const bytes = Buffer.from(csv);
 const stream = Readable.from((function* () { for (const byte of bytes) yield Buffer.from([byte]); })());
 const result = await importTikiCsvStream(stream);
 assert.equal(result.stats.total_rows, 1);
 assert.equal(result.candidates[0].title, 'Sách mẫu kiểm thử 5, "có dấu" và xuống dòng');
});

test('malformed rows, unclosed quotes, oversized records and duplicate SKU do not kill later records', async () => {
 const stream = Readable.from([csvRecord(TIKI_COLUMNS) + '\n', 'bad,row\n', '123,"unterminated\n', csvRecord(fixtureBookRow(8)) + '\n',
  'x'.repeat(256 * 1024 + 1) + '\n', '12,ab"cd,broken\n', csvRecord(fixtureBookRow(9)) + '\n', csvRecord(fixtureBookRow(9))]);
 const result = await importTikiCsvStream(stream);
 assert.equal(result.stats.malformed, 4);
 assert.equal(result.stats.duplicates, 1);
 assert.equal(result.candidates.length, 2);
 await assert.rejects(importTikiCsvStream(Readable.from(['unknown,header\n'])), /HEADER_INVALID/);
 let nextReads = 0;
 const source = (async function* () { yield csvRecord(TIKI_COLUMNS) + '\n'; nextReads++; yield csvRecord(fixtureBookRow(8)); })();
 const rows = tikiCsvRows(source);
 assert.deepEqual((await rows.next()).value.cells, TIKI_COLUMNS);
 assert.equal(nextReads, 0, 'header must be yielded before reading the remaining CSV');
 await rows.return();
});

test('ISBN-10 with X and ISBN-13 validate check digits, prefixes and separators', () => {
 assert.equal(normalizeIsbn('0-306-40615-2'), '9780306406157');
 assert.equal(normalizeIsbn('080442957X'), '9780804429573');
 for (const value of ['9780000000000', '0804429570', '1234567890128', 'ISBN 9780306406157', '', null]) assert.equal(normalizeIsbn(value), null);
});

test('API fixtures: max 50 requests, 45 complete/fresh books, five groups and only approved blurbs', async () => {
 const result = await refreshed();
 assert.equal(result.requests, BOOK_REFRESH_LIMIT);
 assert.equal(result.status.fresh_count, inventoryRecords(result, {now}).length);
 assert.deepEqual(result.status.by_need, Object.fromEntries(BOOK_NEEDS.map(need => [need, 9])));
 assert.equal(result.status.truthGuard.status, 'PASS');
 assert.equal(result.status.affiliateGate.status, 'PASS');
 assert.equal(result.status.affiliateGate.redirectVerification, 'NOT_CHECKED_OFFLINE');
 assert.equal(result.status.publication, 'HELD_FIXTURE');
 assert.equal(result.status.homepage_count, 0);
 const records = inventoryRecords(result, {now, blurbs: tikiBooksBundle().blurbs});
 assert.equal(records.filter(row => row.editorial.blurb).length, 1);
 assert.ok(!JSON.stringify(records).includes('CHƯA DUYỆT'));
 assert.ok(!JSON.stringify(records).includes('CỜ KHÔNG HỢP LỆ'));
 for (const row of records) {
  assert.match(row.go_path, /^\/go\/discovery\?id=book-tiki-/);
  assert.ok(row.book.isbn && row.book.author && row.book.publisher && row.book.pageCount && row.book.coverType);
  assert.equal(guardRecord({merchant: row.merchant, product_id: row.product_id, spid: row.spid, source_url: row.source_url,
   aff_link: row.affiliate_url, publicLinks: {source: row.affiliate_url}}, {now}).status, 'AVAILABLE');
 }
 assert.deepEqual(result.candidates.slice(0, 5).map(row => row.hold_reason),
  ['PRICE_OR_STOCK_INVALID', 'DISCOUNT_BELOW_20', 'SELLER_MISMATCH', 'ISBN_INVALID', 'SOURCE_HTTP_INVALID']);
});

test('next cycle advances to unattempted SKUs and missing API metadata remains held', async () => {
 const first = await refreshed(), bundle = tikiBooksBundle();
 const second = await refreshBooks({inventory: first, ...bundle, http: fixtureHttp(bundle.responses), now: now + 1000});
 assert.equal(second.requests, BOOK_REFRESH_LIMIT);
 assert.equal(second.status.fresh_count, inventoryRecords(second, {now: now + 1000}).length);
 assert.ok(second.status.fresh_count > first.status.fresh_count);
 assert.equal(second.candidates.filter(row => row.hold_reason === 'BOOK_METADATA_REQUIRED').length, 10);
 await assert.rejects(refreshed({limit: 51}), /ARGUMENT_INVALID/);
 await assert.rejects(refreshed({http: {fixtureOnly: false, get() { assert.fail('HOST_NOT_ALLOWED'); }}}), /FIXTURE_HOST_FORBIDDEN/);
});

test('category-sorted CSV candidates still share the 50 checks across five needs', async () => {
 const inventory = await imported(), bundle = tikiBooksBundle();
 inventory.candidates.sort((a, b) => a.category.localeCompare(b.category));
 const result = await refreshBooks({inventory, ...bundle, http: fixtureHttp(bundle.responses), now});
 assert.equal(result.requests, BOOK_REFRESH_LIMIT);
 assert.deepEqual(result.status.by_need, Object.fromEntries(BOOK_NEEDS.map(need => [need, 9])));
});

test('72-hour cutoff, future captures and failed stock checks cannot renew freshness', async () => {
 const result = await refreshed(), bundle = tikiBooksBundle();
 const checked = Date.parse(result.candidates[5].confirmed_at);
 assert.equal(inventoryRecords(result, {now: checked + BOOK_TTL - 1}).length, result.status.fresh_count);
 assert.equal(inventoryRecords(result, {now: checked + BOOK_TTL}).length, 0);
 assert.equal(inventoryRecords(result, {now: checked - 1}).length, 0);
 for (const response of Object.values(bundle.responses)) response.observed_at = new Date(now + 1).toISOString();
 assert.equal((await refreshed({http: fixtureHttp(bundle.responses)})).status.fresh_count, 0);
 const failed = await refreshBooks({inventory: result, http: fixtureHttp({}), affiliates: bundle.affiliates, now: now + 1000});
 assert.ok(failed.candidates.slice(0, 30).every(row => row.status === 'HELD'));
 assert.ok(failed.candidates[5].confirmed_at, 'historical confirmation is retained but cannot authorize display');
 assert.ok(!inventoryRecords(failed, {now: now + 1000}).some(row => row.id === result.candidates[5].id));
});

test('API price updates are used; HTTP/type/product/ISBN/image tampering is rejected', async () => {
 for (const mutate of [
  response => { response.body.id = 1; },
  response => { response.body.specifications[0].attributes[0].value = '9780000000019'; },
  response => { response.body.images = [{base_url: 'https://example.invalid/not-tiki.jpg'}]; },
  response => { response.headers['content-type'] = 'text/html'; },
  response => { response.body.current_seller.price = 1; }
 ]) {
  const bundle = tikiBooksBundle();
  mutate(bundle.responses['https://tiki.vn/api/v2/products/900005?spid=900005']);
  const result = await refreshed({http: fixtureHttp(bundle.responses)});
  assert.equal(result.status.fresh_count, (await refreshed()).status.fresh_count - 1);
 }
 const bundle = tikiBooksBundle(), response = bundle.responses['https://tiki.vn/api/v2/products/900005?spid=900005'];
 response.body.price = 70000; response.body.current_seller.price = 70000;
 assert.equal((await refreshed({http: fixtureHttp(bundle.responses)})).candidates[5].price_vnd, 70000);
});

test('manual category overrides are bounded to five needs; approval removal removes prior copy', async () => {
 const result = await refreshed(), record = result.candidates[5], key = record.book.isbn;
 assert.equal(bookEditorial(record, {[key]: {need: 'Sách cho bé'}}).need, 'Sách cho bé');
 assert.equal(bookEditorial({...record, category: 'Sách khác'}, {[key]: {need: 'Nhóm tự bịa'}}), null);
 assert.equal(bookEditorial({...record, category: 'Nhà Sách > Sách thiếu nhi > NXB Kim Đồng'}).need, 'Sách cho bé');
 record.editorial = {blurb: 'Đọc khi bạn… CÂU CŨ'};
 assert.ok(!JSON.stringify(inventoryRecords(result, {now, blurbs: {}})).includes('CÂU CŨ'));
 const unlinked = await refreshed({affiliates: {}});
 assert.equal(unlinked.requests, 0);
 assert.equal(unlinked.status.fresh_count, 0);
 const unsafe = tikiBooksBundle(); unsafe.affiliates[fixtureSku(5)] = fixtureBookRow(5)[2];
 const held = await refreshed({affiliates: unsafe.affiliates});
 assert.equal(held.candidates[5].hold_reason, 'AFFILIATE_INVALID');
});

test('discovery consumes V2-254 inventory and still blocks fixture publication', async () => {
 const inventory = await refreshed();
 const result = await collectDiscovery({booksInventory: inventory, booksBlurbs: tikiBooksBundle().blurbs}, {now});
 assert.equal(result.records.length, inventoryRecords(inventory, {now}).length);
 assert.equal(result.buckets[0].candidate_count, result.records.length);
 assert.equal(result.fixtureOnly, true);
 await assert.rejects(publishDiscovery(result, {}), /PUBLICATION_HELD/);
 const altered = structuredClone(inventory); altered.fixtureOnly = false;
 assert.equal(inventoryStatus(altered, {now}).homepage_count, 0);
});

test('discovery bounds 501 and 5,000 fresh books, reserves other groups and balances sorted needs', async () => {
 const template = inventoryRecords(await refreshed(), {now})[0];
 const makeRecord = index => {
  const spid = String(1000000 + index), source_url = 'https://tiki.vn/mau-p' + spid + '.html?spid=' + spid;
  const affiliate = new URL(template.affiliate_url);
  affiliate.searchParams.set('url', source_url);
  return {...template, id: 'book-tiki-' + spid, product_id: spid, spid, source_url, affiliate_url: affiliate.href,
   go_path: '/go/discovery?id=book-tiki-' + spid};
 };
 const crossProduct = i => ({...makeRecord(9000 + i), id: 'other-' + i, title: 'Sạc dự phòng mẫu kiểm thử',
  category: 'Phụ kiện điện thoại', source_updated_at: template.confirmed_at,
  priceSource: {provider: 'TIKI_API_V2', observed_at: template.confirmed_at, source_updated_at: template.confirmed_at}});
 const products = Array.from({length: 13}, (_, i) => crossProduct(i));
 let capacity;
 for (const size of [501, 5000]) {
  const candidates = Array.from({length: size}, (_, i) => makeRecord(i));
  const booksCurated = Object.fromEntries(candidates.map((row, i) => [row.spid, {need: BOOK_NEEDS[Math.floor(i * 5 / size)]}]));
  const result = await collectDiscovery({booksInventory: {fixtureOnly: true, candidates}, booksCurated, products}, {now});
  const books = result.records.filter(row => row.bucket === 'books');
  assert.ok(result.records.length < size);
  if (capacity === undefined) capacity = result.records.length;
  else assert.equal(result.records.length, capacity);
  assert.equal(books.length, capacity - products.length);
  const counts = BOOK_NEEDS.map(need => books.filter(row => row.editorial.need === need).length);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), books.length);
  assert.deepEqual(result.records.filter(row => row.bucket !== 'books').map(row => row.id), products.map(row => row.id));
  assert.equal(result.held.filter(row => row.reason === 'BOOK_DISCOVERY_LIMIT').length, size - books.length);
  assert.equal(new Set(result.records.map(row => row.id)).size, result.records.length);
  assert.equal(result.honestyGate.status, 'PASS');
  assert.equal(result.affiliateGate.status, 'PASS');
  assert.equal(result.publication, 'HELD_FIXTURE');
  await assert.rejects(publishDiscovery(result, {}), /PUBLICATION_HELD/);
  const repeated = await collectDiscovery({booksInventory: {fixtureOnly: true, candidates}, booksCurated, products}, {now});
  assert.deepEqual(repeated.records.map(row => row.id), result.records.map(row => row.id));
 }
 const candidates = Array.from({length: 501}, (_, i) => makeRecord(i));
 // A small group keeps its one title; empty groups lend their unused places.
 const booksCurated = Object.fromEntries(candidates.map((row, i) => [row.spid, {need: BOOK_NEEDS[i === 0 ? 0 : 4]}]));
 const invalid = {...makeRecord(8000), confirmed_at: new Date(now - BOOK_TTL).toISOString()};
 const result = await collectDiscovery({booksInventory: {fixtureOnly: true, candidates: [invalid, candidates[0], ...candidates]}, booksCurated}, {now});
 assert.equal(result.records.length, capacity);
 assert.deepEqual(BOOK_NEEDS.map(need => result.records.filter(row => row.editorial.need === need).length), [1, 0, 0, 0, result.records.length - 1]);
 assert.ok(!result.records.some(row => row.id === invalid.id));
 assert.ok(result.held.some(row => row.reason === 'DUPLICATE_RECORD'));
 const full = Array.from({length: 500}, (_, i) => crossProduct(i));
 const otherOnly = await collectDiscovery({booksInventory: {fixtureOnly: true, candidates}, products: full}, {now});
 assert.equal(otherOnly.records.length, full.length);
 assert.ok(otherOnly.records.every(row => row.bucket === 'cross_sell'));
 assert.equal(otherOnly.held.filter(row => row.reason === 'BOOK_DISCOVERY_LIMIT').length, candidates.length);
});

test('CLI job reads a real 2,000-record file and persists state without network or D1', async () => {
 const dir = await mkdtemp(resolve('.tmp-books-'));
 try {
  const bundle = tikiBooksBundle(), fixtureFile = join(dir, 'fixture.json'), stateFile = join(dir, 'books.json');
  await writeFile(join(dir, bundle.csvFile), [...tikiBooksCsv()].join(''));
  await writeFile(fixtureFile, JSON.stringify(bundle));
  const result = await runBooksPriceRefresh({fixtureFile, stateFile});
  assert.equal(result.status.fresh_count, inventoryRecords(result, {now}).length);
  const saved = JSON.parse(await readFile(stateFile, 'utf8'));
  assert.equal(saved.stats.total_rows, [...tikiBooksCsv()].length - 1);
  assert.equal(saved.status.writes, 0);
  assert.equal(saved.status.publication, 'HELD_FIXTURE');
  await runBooksPriceRefresh({fixtureFile});
  assert.equal(JSON.parse(await readFile(join(dir, 'books.status.json'), 'utf8')).status.homepage_count, 0);
  await assert.rejects(runBooksPriceRefresh({host: true, stateFile}), /FIXTURE_HOST_FORBIDDEN/);
  await assert.rejects(runBooksPriceRefresh({stateFile}), /CHOOSE_FIXTURE_OR_HOST/);
 } finally {
  assert.ok(!relative(process.cwd(), dir).startsWith('..') && dir.startsWith(resolve('.tmp-books-')));
  await rm(dir, {recursive: true, force: true});
 }
});
