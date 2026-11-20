import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {auditBookSources, runBookSourceAudit} from '../scripts/book-source-audit.mjs';
import {buildSnapshot, snapshotInputs} from '../scripts/build-snapshot.mjs';
import {snapshotSample, now} from '../fixtures/site-snapshot.sample.mjs';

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
  assert.deepEqual(report, audit(data)); assert.deepEqual(JSON.parse(cli.stdout), report);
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
  const expected = auditBookSources(snapshot, await snapshotInputs());
  const outputFile = join(root, 'out', 'book-source-audit.json');
  const cli = spawnSync(process.execPath, ['scripts/book-source-audit.mjs', '--output', outputFile], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  assert.deepEqual(JSON.parse(cli.stdout), expected);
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
  const sourcedReport = auditBookSources(sourceSnapshot, {books});
  assert.equal(sourcedReport.eligible, 1);
  assert.deepEqual(JSON.parse(defaults.stdout), sourcedReport);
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
 const code = await readFile(new URL('../scripts/book-source-audit.mjs', import.meta.url), 'utf8');
 const changed = code.replace('value > 0', 'value >= 0'); assert.notEqual(changed, code);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const data = fixture(); data.input.books.records[0].price_vnd = data.snapshot.shelves[0].items[0].priceVnd = 0;
 assert.equal(audit(data).eligible, 0);
 assert.throws(() => assert.equal(mutant.auditBookSources(data.snapshot, data.input).eligible, 0), assert.AssertionError);
});
