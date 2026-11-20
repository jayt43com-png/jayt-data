import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildBookSourceAudit, runBookSourceAudit} from '../scripts/book-source-audit.mjs';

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
