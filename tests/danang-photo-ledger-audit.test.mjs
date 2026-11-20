import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, rmdir, writeFile} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {auditDanangPhotoLedger, MAX_IMAGE_BYTES} from '../scripts/danang-photo-ledger-audit.mjs';

const ledger = 'state/cloud/images/danang-photo-ledger.json';
const directory = 'state/cloud/images/danang';
const script = resolve('scripts/danang-photo-ledger-audit.mjs');
const observed_at = '2026-11-20T03:00:00.000Z';
const active = (extra = {}) => ({venue_id: 'osm-node-1', status: 'ACTIVE', file: `${directory}/osm-node-1.webp`,
 source: 'fixture', observed_at, source_url: 'https://venue.example/photo.webp',
 page_url: 'https://venue.example/', fetched_at: observed_at, ...extra});

async function fixture(t, records = [], images = {}) {
 const base = resolve('tests/fixtures/V2-10776');
 await mkdir(base, {recursive: true});
 const root = await mkdtemp(join(base, 'audit-'));
 t.after(async () => {
  await rm(root, {recursive: true, force: true});
  // Other tests can share the parent; only remove it when empty.
  await rmdir(base).catch(error => { if (!['ENOTEMPTY', 'ENOENT'].includes(error.code)) throw error; });
 });
 await mkdir(join(root, directory), {recursive: true});
 await writeFile(join(root, ledger), JSON.stringify({schema: 'jayt-danang-photo-ledger-v1', records}));
 for (const [name, size] of Object.entries(images)) {
  const file = join(root, directory, name);
  await mkdir(dirname(file), {recursive: true});
  await writeFile(file, Buffer.alloc(size, 1));
 }
 return root;
}

test('ảnh hợp lệ: đủ nguồn, 1 byte và đúng 150 KB -> PASS', async t => {
 const records = [active(), active({venue_id: 'osm-node-2', file: `${directory}/osm-node-2.webp`})];
 const root = await fixture(t, records, {'osm-node-1.webp': 1, 'osm-node-2.webp': 150 * 1024});
 const report = await auditDanangPhotoLedger({root});
 assert.equal(MAX_IMAGE_BYTES, 153600);
 assert.equal(report.status, 'PASS');
 assert.deepEqual(report.counts, {ACTIVE: 2, REMOVED: 0, MISSING: 0});
 assert.deepEqual(report.findings, []);
});

test('ảnh thiếu: ACTIVE không có tệp hoặc file null -> đếm hai tệp thiếu', async t => {
 const root = await fixture(t, [active(), active({venue_id: 'osm-node-2', file: null})]);
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.missing_files, 2);
 assert.equal(report.status, 'FAIL');
});

test('dung lượng: 0 byte và 150 KB + 1 byte -> hai lỗi kích thước', async t => {
 const root = await fixture(t, [active(), active({file: `${directory}/large.webp`})], {'osm-node-1.webp': 0, 'large.webp': 153601});
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.invalid_size_files, 2);
 assert.equal(report.missing_files, 0);
 assert.equal(report.status, 'FAIL');
});

for (const key of ['source_url', 'page_url', 'fetched_at']) {
 test(`nguồn ${key}: thiếu, rỗng, khoảng trắng, sai kiểu -> đếm dòng thiếu nguồn`, async t => {
  const records = [undefined, '', '  ', 123].map(value => active({[key]: value}));
  const root = await fixture(t, records, {'osm-node-1.webp': 1});
  const report = await auditDanangPhotoLedger({root});
  assert.equal(report.missing_source_rows, records.length);
  assert.equal(report.status, 'FAIL');
 });
}

test('nguồn: một dòng thiếu cả ba trường -> chỉ đếm dòng một lần', async t => {
 const root = await fixture(t, [active({source_url: null, page_url: '', fetched_at: null})], {'osm-node-1.webp': 1});
 assert.equal((await auditDanangPhotoLedger({root})).missing_source_rows, 1);
});

test('REMOVED: tệp đã xóa, file null và MISSING -> PASS với số đếm riêng', async t => {
 const root = await fixture(t, [active({status: 'REMOVED', file: null}), {status: 'MISSING', venue_id: 'osm-node-2', file: null}]);
 const report = await auditDanangPhotoLedger({root});
 assert.deepEqual(report.counts, {ACTIVE: 0, REMOVED: 1, MISSING: 1});
 assert.equal(report.missing_files, 0);
 assert.equal(report.missing_source_rows, 0);
 assert.equal(report.status, 'PASS');
});

test('REMOVED: còn file khai báo hoặc file null còn ảnh chuẩn -> phát hiện cả hai', async t => {
 const root = await fixture(t, [active({status: 'REMOVED'}), active({venue_id: 'osm-way-2', status: 'REMOVED', file: null})],
  {'osm-node-1.webp': 1, 'osm-way-2.webp': 1});
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.removed_files_present, 2);
 assert.equal(report.orphan_files, 0);
 assert.equal(report.status, 'FAIL');
});

test('tệp mồ côi: ảnh trực tiếp và thư mục con không có dòng sổ -> đếm đủ', async t => {
 const root = await fixture(t, [active()], {'osm-node-1.webp': 1, 'orphan.webp': 1, 'nested/orphan.webp': 1});
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.orphan_files, 2);
 assert.equal(report.status, 'FAIL');
});

test('sổ cái rỗng: records rỗng và thư mục rỗng -> các số bằng 0', async t => {
 const root = await fixture(t);
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.status, 'PASS');
 assert.deepEqual(report.counts, {ACTIVE: 0, REMOVED: 0, MISSING: 0});
 for (const key of ['missing_files', 'orphan_files', 'missing_source_rows', 'invalid_size_files', 'removed_files_present']) assert.equal(report[key], 0);
});

test('sổ cái: thiếu, JSON lỗi, records sai kiểu -> FAIL khác sổ rỗng', async t => {
 const root = await fixture(t, [], {'orphan.webp': 1});
 for (const [contents, reason] of [[null, 'LEDGER_MISSING'], ['', 'LEDGER_JSON_INVALID'], ['{}', 'LEDGER_RECORDS_INVALID']]) {
  if (contents === null) await rm(join(root, ledger));
  else await writeFile(join(root, ledger), contents);
  const report = await auditDanangPhotoLedger({root});
  assert.equal(report.status, 'FAIL');
  assert.equal(report.findings[0].reason, reason);
  assert.equal(report.orphan_files, 1);
 }
});

test('sổ cái: dòng null và trạng thái không hợp lệ -> báo lỗi và tiếp tục dòng hợp lệ', async t => {
 const root = await fixture(t, [null, {status: 'OTHER'}, active()], {'osm-node-1.webp': 1});
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.counts.ACTIVE, 1);
 assert.equal(report.findings.filter(f => f.reason === 'LEDGER_STATUS_INVALID').length, 2);
});

test('đường dẫn: ra ngoài thư mục ảnh -> FAIL, không nhận nhầm ảnh mồ côi', async t => {
 const root = await fixture(t, [active({file: `${directory}/../outside.webp`})], {'osm-node-1.webp': 1});
 const report = await auditDanangPhotoLedger({root});
 assert.equal(report.findings[0].reason, 'LEDGER_FILE_OUTSIDE_DIRECTORY');
 assert.equal(report.orphan_files, 1);
});

test('CLI chỉ đọc: PASS/FAIL đúng mã thoát, không sửa sổ hoặc xóa ảnh REMOVED', async t => {
 const root = await fixture(t, [active()], {'osm-node-1.webp': 1});
 const run = () => spawnSync(process.execPath, [script, '--root', root], {encoding: 'utf8', windowsHide: true});
 assert.equal(run().status, 0);
 await writeFile(join(root, ledger), JSON.stringify({records: [active({status: 'REMOVED', file: null})]}));
 const before = await readFile(join(root, ledger));
 const result = run();
 assert.equal(result.status, 1);
 const report = JSON.parse(result.stdout);
 assert.equal(report.removed_files_present, 1);
 assert.deepEqual(await readFile(join(root, ledger)), before);
 assert.deepEqual(await readFile(join(root, directory, 'osm-node-1.webp')), Buffer.from([1]));
});

test('hợp đồng dung lượng: cố ý cho phép ảnh 0 byte -> phép thử bắt được lỗi', async t => {
 const root = await fixture(t, [active()], {'osm-node-1.webp': 0});
 const original = await readFile(script, 'utf8'), needle = 'info.size <= 0';
 assert.ok(original.includes(needle));
 const mutant = join(root, 'mutant.mjs');
 await writeFile(mutant, original.replace(needle, 'info.size < 0'));
 const broken = await import(pathToFileURL(mutant).href);
 const report = await broken.auditDanangPhotoLedger({root});
 assert.equal(report.invalid_size_files, 0);
 assert.throws(() => assert.equal(report.invalid_size_files, 1), assert.AssertionError);
});
