import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditBookSources, buildBookSourceAudit, runBookSourceAudit} from '../scripts/book-source-audit.mjs';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

{
const observed = '2026-11-19T09:20:24.886Z';
function fixture(count = 1) {
 const records = Array.from({length: count}, (_, i) => ({id: `fixture-${i}`, merchant: 'tiki',
  title: `Sách mẫu ${i}`, price_vnd: 100000, image_url: `https://images.example/${i}.jpg`,
  source_url: `https://tiki.vn/fixture-${i}`, source: 'fixture', observed_at: observed, book: {}}));
 return {input: {books: {records}}, snapshot: {generatedAt: observed, shelves: [{id: 'books', items: records.map(row => ({
  id: `tiki:${row.id}`, platform: 'tiki', title: row.title, priceVnd: row.price_vnd, image: row.image_url
 }))}]}};
}
const audit = ({snapshot, input}) => auditBookSources(snapshot, input);
function otherSource(data, i = 1) {
 const row = data.input.books.records[i], item = data.snapshot.shelves[0].items[i];
 row.merchant = item.platform = 'shopee'; row.source_url = `https://shopee.vn/fixture-${i}`;
 item.id = `shopee:${row.id}`;
}

test('nguồn sách: đủ dữ liệu -> đếm đúng từng sàn, giữ nguyên đầu vào', () => {
 const data = fixture(2); otherSource(data);
 data.snapshot.shelves.push({id: 'deals', items: [{id: 'ignored'}]});
 const before = structuredClone(data), report = audit(data);
 assert.equal(report.total, 2); assert.equal(report.eligible, 2);
 assert.equal(report.by_platform.tiki.total, 1); assert.equal(report.by_platform.shopee.eligible, 1);
 assert.equal(report.by_platform.lazada.total, 0); assert.equal(report.by_platform.tiktokshop.eligible, 0);
 assert.deepEqual(report.failures, []); assert.deepEqual(data, before);
});

for (const [name, change] of [
 ['thiếu giá bán', row => { delete row.price_vnd; row.listing_price_vnd = 100000; }],
 ['giá bằng không', row => { row.price_vnd = 0; }],
 ['giá âm', row => { row.price_vnd = -1; }],
 ['giá chuỗi', row => { row.price_vnd = '100000'; }],
 ['giá vô hạn', row => { row.price_vnd = Infinity; }],
 ['giá không khớp snapshot', row => { row.price_vnd = 99999; }],
 ['thiếu giờ kiểm', row => { delete row.observed_at; }],
 ['giờ kiểm sai', row => { row.observed_at = 'invalid'; }]
]) test(`giá nguồn: ${name} -> thiếu giá, không lấy giá hiển thị thay thế`, () => {
 const data = fixture(); change(data.input.books.records[0]); const report = audit(data);
 assert.equal(report.missing_price, 1); assert.equal(report.eligible, 0);
});

test('giá nguồn: một đồng có nguồn -> đủ điều kiện', () => {
 const data = fixture(); data.input.books.records[0].price_vnd = data.snapshot.shelves[0].items[0].priceVnd = 1;
 assert.equal(audit(data).eligible, 1);
});

for (const [name, change] of [
 ['thiếu ảnh hiển thị', (row, item) => { item.image = null; }],
 ['thiếu ảnh nguồn', row => { delete row.image_url; }],
 ['ảnh không khớp nguồn', (row, item) => { item.image = 'https://images.example/other.jpg'; }],
 ['ảnh data', (row, item) => { item.image = row.image_url = 'data:image/png;base64,abc'; }],
 ['ảnh không có nguồn và giờ kiểm', row => { delete row.source; delete row.source_url; delete row.observed_at; }]
]) test(`ảnh nguồn: ${name} -> đếm thiếu ảnh`, () => {
 const data = fixture(); change(data.input.books.records[0], data.snapshot.shelves[0].items[0]);
 assert.equal(audit(data).missing_image, 1); assert.equal(audit(data).eligible, 0);
});

test('ảnh nguồn: ảnh registry có nguồn và giờ kiểm -> đủ điều kiện', () => {
 const data = fixture(), item = data.snapshot.shelves[0].items[0];
 item.image = 'https://images.example/registered.jpg';
 data.input.imageRegistry = {images: [{url: item.image, sourceUrl: 'https://images.example/source', observedAt: observed}]};
 assert.equal(audit(data).eligible, 1);
 delete data.input.imageRegistry.images[0].sourceUrl;
 assert.equal(audit(data).missing_image, 1);
});

for (const link of [undefined, '', 'javascript:alert(1)', 'http://tiki.vn/book', '/go/snapshot-fixture',
 'https://user:pass@tiki.vn/book', 'https://tiki.vn/a b']) {
 test(`link gốc: ${String(link)} -> đếm thiếu link`, () => {
  const data = fixture(); data.input.books.records[0].source_url = link; const report = audit(data);
  assert.equal(report.missing_link, 1); assert.equal(report.eligible, 0);
  assert.equal(report.missing_price, 0); assert.equal(report.missing_image, 0);
 });
}

test('ISBN: hai sách cùng mã dù cùng nguồn -> cả hai bị đánh dấu', () => {
 const data = fixture(2); data.input.books.records.forEach(row => { row.book.isbn = '9786041234567'; });
 const report = audit(data); assert.equal(report.duplicate_isbn, 2); assert.equal(report.eligible, 0);
});
test('ISBN: khác nguồn và khác dấu nối, khoảng trắng -> cùng mã', () => {
 const data = fixture(2); otherSource(data);
 data.input.books.records[0].book.isbn = '978-604-1234567';
 data.input.books.records[1].book.isbn = ' 9786041234567 ';
 const report = audit(data); assert.equal(report.duplicate_isbn, 2);
 assert.equal(report.by_platform.tiki.duplicate_isbn, 1); assert.equal(report.by_platform.shopee.duplicate_isbn, 1);
});
test('ISBN: không có ISBN hoặc mã khác nhau -> không coi là trùng', () => {
 const data = fixture(4); data.input.books.records[0].book.isbn = null;
 data.input.books.records[2].book.isbn = '9786041234567'; data.input.books.records[3].book.isbn = '9786041234568';
 assert.equal(audit(data).duplicate_isbn, 0); assert.equal(audit(data).eligible, 4);
});
test('ISBN: hàng nghìn mã giống nhau -> không bỏ sót phần tử cuối', () => {
 const data = fixture(2000); data.input.books.records.forEach(row => { row.book.isbn = '9786041234567'; });
 const report = audit(data); assert.equal(report.duplicate_isbn, report.total); assert.equal(report.eligible, 0);
});

test('tên sách: Đ, dấu, chữ hoa, khoảng trắng khác nguồn -> trùng tên', () => {
 const data = fixture(2); otherSource(data);
 data.snapshot.shelves[0].items[0].title = '  Đắc   Nhân Tâm ';
 data.snapshot.shelves[0].items[1].title = 'dac nhan tam'.normalize('NFD');
 const report = audit(data); assert.equal(report.duplicate_title, 2); assert.equal(report.eligible, 0);
 assert.equal(report.duplicate_isbn, 0);
});
test('tên sách: cùng tên trong cùng nguồn -> không tính trùng chéo nguồn', () => {
 const data = fixture(2); data.snapshot.shelves[0].items[1].title = data.snapshot.shelves[0].items[0].title;
 assert.equal(audit(data).duplicate_title, 0); assert.equal(audit(data).eligible, 2);
});
test('tên sách: tên khác nhau giữa hai nguồn -> đủ điều kiện', () => {
 const data = fixture(2); otherSource(data); assert.equal(audit(data).eligible, 2);
});
test('tên sách: nhiều nguồn Unicode tổ hợp -> đánh dấu mọi thành viên nhóm', () => {
 const data = fixture(1000); otherSource(data, 999);
 data.snapshot.shelves[0].items.forEach(item => { item.title = 'Đường về'.normalize('NFD'); });
 const report = audit(data); assert.equal(report.duplicate_title, report.total); assert.equal(report.eligible, 0);
});

test('đối chiếu: thiếu nguồn hoặc trùng mã nguồn -> không tự chọn bản ghi', () => {
 for (const mode of ['missing', 'duplicate', 'platform']) {
  const data = fixture();
  if (mode === 'missing') data.input.books.records = [];
  if (mode === 'duplicate') data.input.books.records.push(structuredClone(data.input.books.records[0]));
  if (mode === 'platform') data.snapshot.shelves[0].items[0].platform = 'lazada';
  const report = audit(data); assert.equal(report.eligible, 0); assert.equal(report.missing_price, 1); assert.equal(report.missing_link, 1);
 }
});
test('đầu vào: kệ rỗng -> số không; snapshot sai hoặc thiếu kệ -> lỗi', () => {
 assert.equal(audit(fixture(0)).total, 0);
 for (const snapshot of [{}, {shelves: []}, {shelves: [{id: 'books'}]}, {shelves: [{id: 'books', items: []}, {id: 'books', items: []}]}])
  assert.throws(() => auditBookSources(snapshot), /BOOK_AUDIT_/);
});
test('tải lỗi: mọi sách đều thiếu giá, ảnh, link -> tổng loại bằng tổng thiếu, không sửa kho', () => {
 const data = fixture(2000); data.input.books.records.forEach(row => { row.price_vnd = 0; row.image_url = null; row.source_url = ''; });
 const before = structuredClone(data), report = audit(data);
 assert.equal(report.missing_price, report.total); assert.equal(report.total - report.eligible, report.missing_price);
 assert.equal(report.missing_image, report.total); assert.equal(report.missing_link, report.total);
 assert.deepEqual(data, before);
});
test('dạng kho: candidates và feeds sách -> đối chiếu đúng, bỏ feed ngoài sách', () => {
 const data = fixture(2), [first, second] = data.input.books.records;
 data.input = {books: {candidates: [first]}, feeds: {records: [{...second, bucket: 'books'}, {...first, bucket: 'other'}]}};
 assert.equal(audit(data).eligible, 2);
});
test('snapshot thật từ builder: mất ảnh đã bị cổng loại -> audit đếm thiếu ảnh', async () => {
 const input = await snapshotSample(), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const report = auditBookSources(snapshot, input);
 assert.equal(report.total, snapshot.shelves.find(shelf => shelf.id === 'books').items.length);
 assert.equal(report.missing_price, 0); assert.equal(report.missing_link, 0); assert.equal(report.missing_image, report.total);
});

test('ghi audit: CLI đọc fixture và ghi đúng JSON, không sửa đầu vào', async () => {
 const root = await mkdtemp(join(tmpdir(), 'book-source-audit-'));
 try {
  const data = fixture(), snapshotFile = join(root, 'snapshot.json'), inputFile = join(root, 'input.json');
  const outputFile = join(root, 'out', 'book-source-audit.json');
  await writeFile(snapshotFile, JSON.stringify(data.snapshot)); await writeFile(inputFile, JSON.stringify(data.input));
  const cli = spawnSync(process.execPath, ['scripts/book-source-audit.mjs', '--snapshot', snapshotFile, '--input', inputFile, '--output', outputFile], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  const report = JSON.parse(await readFile(outputFile, 'utf8'));
  assert.deepEqual(report, buildBookSourceAudit(data.snapshot, data.input));
  const {books, ...summary} = report; assert.deepEqual(JSON.parse(cli.stdout), summary);
  assert.deepEqual(JSON.parse(await readFile(snapshotFile, 'utf8')), data.snapshot);
  assert.deepEqual(JSON.parse(await readFile(inputFile, 'utf8')), data.input);
  assert.deepEqual(await readdir(join(root, 'out')), ['book-source-audit.json']);
  for (const file of [snapshotFile, inputFile]) await assert.rejects(runBookSourceAudit({snapshotFile, inputFile, outputFile: file}), /OVERWRITES_SOURCE/);
  await assert.rejects(runBookSourceAudit({snapshotFile, inputFile: outputFile + '.tmp', outputFile}), /OVERWRITES_SOURCE/);
  await writeFile(inputFile, 'invalid');
  await assert.rejects(runBookSourceAudit({snapshotFile, inputFile, outputFile}), SyntaxError);
  assert.deepEqual(JSON.parse(await readFile(outputFile, 'utf8')), report);
 } finally { await rm(root, {recursive: true, force: true}); }
});
test('CLI defaults: reads the real builder snapshot and source inputs', async () => {
 const root = await mkdtemp(join(tmpdir(), 'book-source-defaults-'));
 try {
  const snapshotFile = new URL('../src/site-snapshot.json', import.meta.url);
  const before = await readFile(snapshotFile, 'utf8');
  const snapshot = JSON.parse(before.replace(/^\uFEFF/, ''));
  const expected = buildBookSourceAudit(snapshot, await snapshotInputs());
  const {books: expectedBooks, ...expectedSummary} = expected;
  const outputFile = join(root, 'out', 'book-source-audit.json');
  const cli = spawnSync(process.execPath, ['scripts/book-source-audit.mjs', '--output', outputFile], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), expectedSummary);
  assert.deepEqual(JSON.parse(await readFile(outputFile, 'utf8')), expected);
  assert.equal(await readFile(snapshotFile, 'utf8'), before);
  assert.deepEqual(await readdir(join(root, 'out')), ['book-source-audit.json']);

  const {books} = await snapshotInputs();
  const row = (books.records ?? books.candidates).find(row => row.price_vnd > 0 && row.image_url && row.source_url && row.observed_at);
  assert.ok(row, 'real builder input must contain a sourced book');
  const item = {id: `${row.platform ?? row.merchant ?? row.partner}:${row.id}`,
   platform: row.platform ?? row.merchant ?? row.partner, title: row.title, priceVnd: row.price_vnd, image: row.image_url};
  const sourceSnapshot = {...snapshot, shelves: [{id: 'books', items: [item]}]};
  await mkdir(join(root, 'src')); await mkdir(join(root, 'state'));
  await writeFile(join(root, 'src', 'site-snapshot.json'), JSON.stringify(sourceSnapshot));
  await writeFile(join(root, 'state', 'books.status.json'), JSON.stringify(books));
  const defaults = spawnSync(process.execPath, [join(process.cwd(), 'scripts', 'book-source-audit.mjs')], {cwd: root, encoding: 'utf8'});
  assert.equal(defaults.status, 0, defaults.stderr);
  const sourcedReport = buildBookSourceAudit(sourceSnapshot, {books});
  const {books: sourcedBooks, ...sourcedSummary} = sourcedReport;
  assert.equal(sourcedReport.total.eligible, 1);
  assert.deepEqual(JSON.parse(defaults.stdout), sourcedSummary);
  assert.deepEqual(JSON.parse(await readFile(join(root, 'state', 'out', 'book-source-audit.json'), 'utf8')), sourcedReport);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('CLI: cờ lạ, lặp hoặc thiếu giá trị -> lỗi trước khi ghi', () => {
 for (const args of [['--bad', 'x'], ['--snapshot'], ['--snapshot', '--input'], ['--input', 'a', '--input', 'b']]) {
  const cli = spawnSync(process.execPath, ['scripts/book-source-audit.mjs', ...args], {encoding: 'utf8'});
  assert.equal(cli.status, 1); assert.match(cli.stderr, /BOOK_AUDIT_ARGUMENT_INVALID/);
 }
});
test('hợp đồng giá: cố ý chấp nhận giá không đồng -> phép kiểm bắt được lỗi', async () => {
 const url = new URL('../scripts/book-source-audit.mjs', import.meta.url);
 const code = await readFile(url, 'utf8');
 const changed = code.replace('value > 0', 'value >= 0'); assert.notEqual(changed, code);
 const module = changed.replace(/from (['"])(\.[^'"]+)\1/g,
  (_, quote, path) => 'from ' + quote + new URL(path, url).href + quote);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
 const data = fixture(); data.input.books.records[0].price_vnd = data.snapshot.shelves[0].items[0].priceVnd = 0;
 assert.equal(audit(data).eligible, 0);
 assert.throws(() => assert.equal(mutant.auditBookSources(data.snapshot, data.input).eligible, 0), assert.AssertionError);
});
}

{
const observed_at = '2026-11-20T00:00:00Z';
function fixture(count = 1) {
 const records = Array.from({length: count}, (_, index) => ({id: String(index), platform: 'tiki',
  title: `Sách fixture ${index}`, source: 'fixture', observed_at, price_vnd: 50000,
  source_url: `https://tiki.vn/fixture-${index}.html`, image_url: `https://salt.tikicdn.com/fixture-${index}.jpg`,
  book: {isbn: null}}));
 const items = records.map(row => ({id: `${row.platform}:${row.id}`, platform: row.platform, title: row.title,
  image: row.image_url, priceVnd: row.price_vnd, source: {label: 'tiki.vn', checkedAt: observed_at, goPath: '/go/snapshot-fixture'}}));
 return {snapshot: {generatedAt: observed_at, shelves: [{id: 'books', items}]}, input: {books: {records}}};
}
const audit = ({snapshot, input}) => buildBookSourceAudit(snapshot, input);
const item = f => f.snapshot.shelves[0].items[0];
const row = f => f.input.books.records[0];
const invalid = (report, reason, count = 1) => {
 assert.equal(report.total[reason], count);
 assert.equal(report.total.eligible, report.total.total - count);
 assert.equal(report.books.filter(book => book.reasons.includes(reason)).length, count);
};

test('nguồn: đủ giá bán, ảnh, link gốc -> đếm đúng và không sửa kho', () => {
 const f = fixture(2), before = structuredClone(f), report = audit(f);
 assert.deepEqual(report.total, {total: 2, eligible: 2, missing_price: 0, missing_image: 0,
  missing_link: 0, duplicate_isbn: 0, duplicate_title: 0});
 assert.deepEqual(report.by_platform.tiki, report.total);
 assert.deepEqual(f, before);
});

test('nguồn API sách: provider, API và giờ kiểm khớp -> đủ điều kiện không cần source dạng chuỗi', () => {
 const f = fixture(); delete row(f).source;
 row(f).price_source = {provider: 'fixture', api: 'https://tiki.vn/api/fixture', observed_at};
 f.input.books = {candidates: f.input.books.records};
 assert.equal(audit(f).total.eligible, 1);
 for (const field of ['provider', 'api', 'observed_at']) {
  const broken = structuredClone(f); delete broken.input.books.candidates[0].price_source[field];
  invalid(audit(broken), 'missing_price');
 }
 const stale = structuredClone(f); stale.input.books.candidates[0].price_source.observed_at = '2026-11-19T00:00:00Z';
 invalid(audit(stale), 'missing_price');
});

for (const [name, change] of [
 ['thiếu trường giá bán', f => { delete row(f).price_vnd; row(f).listing_price_vnd = 50000; }],
 ['giá bằng không', f => { row(f).price_vnd = 0; item(f).priceVnd = 0; }],
 ['giá âm', f => { row(f).price_vnd = -1; item(f).priceVnd = -1; }],
 ['giá là chuỗi', f => { row(f).price_vnd = '50000'; }],
 ['giá khác snapshot', f => { row(f).price_vnd = 49000; }],
 ['thiếu nguồn', f => { delete row(f).source; }],
 ['thiếu giờ kiểm', f => { delete row(f).observed_at; }],
 ['giờ kiểm lỗi', f => { row(f).observed_at = 'bad'; }]
]) test(`giá bán: ${name} -> thiếu giá có nguồn`, () => {
 const f = fixture(); change(f); invalid(audit(f), 'missing_price');
});

for (const [name, change] of [
 ['thiếu ảnh snapshot', f => { item(f).image = null; }],
 ['thiếu ảnh đầu vào', f => { delete row(f).image_url; }],
 ['ảnh khác nguồn', f => { row(f).image_url += '-other'; }],
 ['ảnh HTTP', f => { row(f).image_url = item(f).image = 'http://salt.tikicdn.com/a.jpg'; }],
 ['ảnh có tài khoản', f => { row(f).image_url = item(f).image = 'https://user@salt.tikicdn.com/a.jpg'; }],
 ['ảnh tương đối', f => { row(f).image_url = item(f).image = '/img/fixture.jpg'; }],
 ['ảnh có khoảng trắng', f => { row(f).image_url = item(f).image = 'https://salt.tikicdn.com/a b.jpg'; }]
]) test(`ảnh: ${name} -> thiếu ảnh hợp lệ có nguồn`, () => {
 const f = fixture(); change(f); invalid(audit(f), 'missing_image');
});

function registeredFixture() {
 const f = fixture();
 row(f).image_url = 'https://salt.tikicdn.com/old-fixture.jpg';
 f.input.imageRegistry = {images: [{url: item(f).image, sourceUrl: 'https://fixture.invalid/image-evidence',
  observedAt: observed_at, aiGenerated: false, license: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY',
  quality: {width: 480, height: 480, whiteRatio: 0.2, topBandRatio: 0, sharpness: 200,
   contentHash: '1'.repeat(64), perceptualHash: '1'.repeat(16)}}]};
 return f;
}
test('ảnh registry: ảnh thay thế có nguồn và qua cổng hiện có -> đủ điều kiện', () => {
 assert.equal(audit(registeredFixture()).total.eligible, 1);
});
for (const [name, change] of [
 ['thiếu URL nguồn', entry => { delete entry.sourceUrl; }],
 ['thiếu quyền ảnh', entry => { delete entry.license; }],
 ['ảnh AI', entry => { entry.aiGenerated = true; }],
 ['ảnh quá cũ', entry => { entry.observedAt = '2026-10-01T00:00:00Z'; }],
 ['ảnh tương lai', entry => { entry.observedAt = '2026-11-21T00:00:00Z'; }]
]) test(`ảnh registry: ${name} -> thiếu ảnh hợp lệ`, () => {
 const f = registeredFixture(); change(f.input.imageRegistry.images[0]); invalid(audit(f), 'missing_image');
});

for (const value of [undefined, '', '/go/snapshot-fixture', 'javascript:alert(1)',
 'http://tiki.vn/a', 'https://user:pass@tiki.vn/a', 'https://tiki.vn/a b']) {
 test(`link gốc: ${String(value)} -> thiếu link, không dùng goPath thay thế`, () => {
  const f = fixture(); row(f).source_url = value; invalid(audit(f), 'missing_link');
 });
}

test('ISBN: thiếu ISBN ở hai cuốn -> không coi thiếu là trùng', () => {
 assert.equal(audit(fixture(2)).total.duplicate_isbn, 0);
});
test('ISBN: hai ISBN khác nhau -> đủ điều kiện', () => {
 const f = fixture(2);
 f.input.books.records[0].book.isbn = '9780306406157';
 f.input.books.records[1].book.isbn = '9780140449136';
 assert.equal(audit(f).total.eligible, 2);
});
for (const value of ['9780306406157', '978-0-306-40615-7', '0-306-40615-2']) {
 test(`ISBN: ${value} cùng ISBN-13 -> đếm cả hai cuốn trùng`, () => {
  const f = fixture(2);
  f.input.books.records[0].book.isbn = '9780306406157';
  f.input.books.records[1].book.isbn = value;
  invalid(audit(f), 'duplicate_isbn', 2);
 });
}

function sameTitle(f, otherSource = true) {
 const [a, b] = f.snapshot.shelves[0].items;
 a.title = 'ĐẮC   NHÂN TÂM'; b.title = ' dac nhan tam ';
 if (otherSource) f.input.books.records[1].source_url = 'https://shopee.vn/fixture';
}
test('tên: khác dấu, hoa thường, khoảng trắng giữa hai nguồn -> đếm cả hai', () => {
 const f = fixture(2); sameTitle(f); invalid(audit(f), 'duplicate_title', 2);
});
test('tên: cùng tên trong một nguồn -> không tính trùng chéo nguồn', () => {
 const f = fixture(2); sameTitle(f, false); assert.equal(audit(f).total.duplicate_title, 0);
});
test('tên: www và tên miền gốc -> cùng một nguồn', () => {
 const f = fixture(2); sameTitle(f, false); f.input.books.records[1].source_url = 'https://www.tiki.vn/fixture';
 assert.equal(audit(f).total.duplicate_title, 0);
});
test('tên: thiếu link một nguồn -> không bịa nguồn thứ hai', () => {
 const f = fixture(2); sameTitle(f); delete f.input.books.records[1].source_url;
 const report = audit(f); assert.equal(report.total.duplicate_title, 0); assert.equal(report.total.missing_link, 1);
});
test('tên: Unicode tổ hợp và ba nguồn -> mỗi cuốn bị tính một lần', () => {
 const f = fixture(3); sameTitle(f);
 f.snapshot.shelves[0].items[2].title = 'Đắc Nhân Tâm'.normalize('NFD');
 f.input.books.records[2].source_url = 'https://lazada.vn/fixture';
 invalid(audit(f), 'duplicate_title', 3);
});

test('kệ: rỗng -> báo cáo không có sách', () => {
 const report = audit(fixture(0)); assert.equal(report.total.total, 0); assert.deepEqual(report.by_platform, {});
});
test('kệ: thiếu hoặc sai kiểu -> từ chối, không báo thành không có sách', () => {
 for (const snapshot of [{}, {shelves: []}, {shelves: [{id: 'books', items: null}]}])
  assert.throws(() => buildBookSourceAudit(snapshot), /INVALID/);
});
test('kệ: sách ngoài kệ Sách -> không được đếm', () => {
 const f = fixture(); f.snapshot.shelves.push({id: 'deals', items: [structuredClone(item(f))]});
 assert.equal(audit(f).total.total, 1);
});
test('đối chiếu: thiếu bản ghi hoặc trùng khóa nguồn -> không mượn dữ liệu cuốn khác', () => {
 for (const duplicate of [false, true]) {
  const f = fixture(); f.input.books.records = duplicate ? [row(f), structuredClone(row(f))] : [];
  const report = audit(f);
  for (const reason of ['missing_price', 'missing_image', 'missing_link']) invalid(report, reason);
 }
});
test('sàn: cùng mã sách khác sàn -> đối chiếu riêng và cộng đúng từng sàn', () => {
 const f = fixture(2), second = f.input.books.records[1];
 second.id = '0'; second.platform = 'shopee'; second.source_url = 'https://shopee.vn/fixture';
 Object.assign(f.snapshot.shelves[0].items[1], {id: 'shopee:0', platform: 'shopee'});
 const report = audit(f);
 assert.equal(report.by_platform.shopee.eligible, 1); assert.equal(report.by_platform.tiki.eligible, 1);
 assert.equal(report.total.eligible, 2);
});
test('sàn: tên khóa đặc biệt -> không dùng thuộc tính kế thừa làm bộ đếm', () => {
 const f = fixture(); item(f).platform = '__proto__';
 assert.equal(audit(f).by_platform.__proto__.eligible, 1);
 assert.equal({}.eligible, undefined);
});
test('tải: 2000 sách hợp lệ hoặc tất cả thiếu nguồn -> xử lý hết và đếm theo quan hệ', () => {
 for (const broken of [false, true]) {
  const f = fixture(2000);
  if (broken) for (const record of f.input.books.records) { delete record.price_vnd; delete record.image_url; delete record.source_url; }
  const report = audit(f);
  assert.equal(report.total.total, f.input.books.records.length);
  assert.equal(report.total.eligible, broken ? 0 : report.total.total);
  for (const reason of ['missing_price', 'missing_image', 'missing_link'])
   assert.equal(report.total[reason], broken ? report.total.total : 0);
 }
});

test('báo cáo: chạy CLI -> ghi JSON, giữ nguyên snapshot và kho, dry-run không ghi', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'V2-10781-'));
 try {
  const f = fixture(), snapshotFile = join(dir, 'snapshot.json'), inputFile = join(dir, 'input.json'), outputFile = join(dir, 'audit.json');
  const snapshotText = JSON.stringify(f.snapshot), inputText = JSON.stringify(f.input);
  await writeFile(snapshotFile, '\uFEFF' + snapshotText); await writeFile(inputFile, inputText);
  const cli = spawnSync(process.execPath, ['scripts/book-source-audit.mjs', '--snapshot', snapshotFile, '--input', inputFile,
   '--output', outputFile], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(JSON.parse(cli.stdout).total.eligible, 1);
  assert.deepEqual(JSON.parse(await readFile(outputFile, 'utf8')), audit(f));
  assert.equal(await readFile(snapshotFile, 'utf8'), '\uFEFF' + snapshotText);
  assert.equal(await readFile(inputFile, 'utf8'), inputText);
  await writeFile(outputFile, 'preserve');
  const report = await runBookSourceAudit({snapshotFile, inputFile, outputFile, dryRun: true});
  assert.equal(report.total.eligible, 1); assert.equal(await readFile(outputFile, 'utf8'), 'preserve');
  await assert.rejects(runBookSourceAudit({snapshotFile, inputFile, outputFile: inputFile}), /OVERWRITES_SOURCE/);
  await assert.rejects(runBookSourceAudit({snapshotFile, inputFile, outputFile: snapshotFile}), /OVERWRITES_SOURCE/);
  await writeFile(inputFile, 'broken');
  await assert.rejects(runBookSourceAudit({snapshotFile, inputFile, outputFile}), SyntaxError);
  assert.equal(await readFile(outputFile, 'utf8'), 'preserve');
 } finally { await rm(dir, {recursive: true, force: true}); }
});
test('CLI: đối số lạ, thiếu hoặc lặp -> từ chối trước khi ghi', () => {
 for (const args of [['--bad'], ['--snapshot'], ['--dry-run', '--dry-run'], ['--input', 'a', '--input', 'b']]) {
  const cli = spawnSync(process.execPath, ['scripts/book-source-audit.mjs', ...args], {encoding: 'utf8'});
  assert.equal(cli.status, 1); assert.match(cli.stderr, /BOOK_AUDIT_ARGUMENT_INVALID/);
 }
});
test('hồi quy: bỏ điều kiện giá dương -> bộ kiểm bắt được lỗi', async () => {
 const url = new URL('../scripts/book-source-audit.mjs', import.meta.url), original = await readFile(url, 'utf8');
 const changed = original.replace('row.price_vnd > 0', 'row.price_vnd >= 0');
 assert.notEqual(changed, original);
 const module = changed.replace(/from (['"])(\.[^'"]+)\1/g,
  (_, quote, path) => 'from ' + quote + new URL(path, url).href + quote);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(module).toString('base64'));
 const f = fixture(); row(f).price_vnd = item(f).priceVnd = 0;
 invalid(audit(f), 'missing_price');
 assert.throws(() => invalid(mutant.buildBookSourceAudit(f.snapshot, f.input), 'missing_price'), assert.AssertionError);
});
}
