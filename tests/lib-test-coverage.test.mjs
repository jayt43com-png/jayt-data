import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {libTestCoverage, formatLibTestCoverage} from '../scripts/lib-test-coverage.mjs';

async function fixture(t, entries = {}) {
 const parent = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'V2-10777');
 await mkdir(parent, {recursive: true});
 const root = await mkdtemp(join(parent, 'scan-'));
 t.after(async () => {
  await rm(root, {recursive: true, force: true});
  // Remove only this fixture directory, and only when empty.
  try { await rmdir(parent); } catch (error) {
   if (!['ENOTEMPTY', 'ENOENT', 'EEXIST'].includes(error.code)) throw error;
  }
 });
 for (const [file, content] of Object.entries(entries)) {
  await mkdir(dirname(join(root, file)), {recursive: true});
  await writeFile(join(root, file), content);
 }
 return root;
}

test('tham chiếu: import thư viện -> một tệp test và tỷ lệ đúng', async t => {
 const root = await fixture(t, {'lib/deal.mjs': '',
  'tests/deal.test.mjs': "import '../lib/deal.mjs';"});
 const report = await libTestCoverage(root);
 assert.equal(report.total, 1);
 assert.equal(report.covered, 1);
 assert.equal(report.percentage, 100);
 assert.deepEqual(report.files, [{file: 'deal.mjs', testCount: 1, tests: ['deal.test.mjs']}]);
});

test('tham chiếu: chỉ nhắc tên trong chuỗi -> vẫn tính có test', async t => {
 const root = await fixture(t, {'lib/voucher.mjs': '',
  'tests/string.test.mjs': 'const filename = "voucher.mjs";'});
 assert.equal((await libTestCoverage(root)).files[0].testCount, 1);
});

test('tham chiếu: không có thư mục test -> liệt kê thiếu theo tên', async t => {
 const root = await fixture(t, {'lib/z.mjs': '', 'lib/a.mjs': ''});
 const report = await libTestCoverage(root);
 assert.equal(report.covered, 0);
 assert.equal(report.percentage, 0);
 assert.deepEqual(report.uncovered, ['a.mjs', 'z.mjs']);
 assert.equal(report.sort, 'name');
 assert.ok(report.files.every(({testCount}) => testCount === 0));
});

test('tham chiếu: một test nhắc nhiều lib và lặp lại -> mỗi lib chỉ đếm một lần', async t => {
 const root = await fixture(t, {'lib/a.mjs': '', 'lib/b.mjs': '',
  'tests/many.test.mjs': "import '../lib/a.mjs'; import '../lib/b.mjs'; // a.mjs a.mjs"});
 const report = await libTestCoverage(root);
 assert.deepEqual(report.files.map(({testCount}) => testCount), [1, 1]);
 assert.equal(report.covered, report.total);
});

test('thư mục: lib và tests rỗng -> số đếm và tỷ lệ bằng không', async t => {
 const root = await fixture(t);
 await mkdir(join(root, 'lib'));
 await mkdir(join(root, 'tests'));
 assert.deepEqual(await libTestCoverage(root),
  {total: 0, covered: 0, uncovered: [], percentage: 0, sort: 'name', files: []});
});

test('tham chiếu: test .cjs require thư viện -> tính có test', async t => {
 const root = await fixture(t, {'lib/a.mjs': '',
  'tests/a.test.cjs': "const name = require.resolve('../lib/a.mjs');"});
 const report = await libTestCoverage(root);
 assert.equal(report.files[0].testCount, 1);
 assert.deepEqual(report.files[0].tests, ['a.test.cjs']);
});

test('tham chiếu: nhiều tệp test -> đếm tệp thay vì số lần nhắc', async t => {
 const root = await fixture(t, {'lib/a.mjs': '', 'lib/b.mjs': '', 'lib/c.mjs': '',
  'tests/one.test.mjs': "'a.mjs'; 'a.mjs'", 'tests/two.test.cjs': "'a.mjs'"});
 const report = await libTestCoverage(root);
 assert.equal(report.files[0].testCount, 2);
 assert.equal(report.covered, 1);
 assert.equal(report.uncovered.length, report.total - report.covered);
 assert.ok(Math.abs(report.percentage - 100 / 3) < 1e-10);
});

test('tham chiếu: tên gần giống và ký tự regex -> không đếm nhầm', async t => {
 const root = await fixture(t, {'lib/a.mjs': '', 'lib/a+b.mjs': '',
  'tests/near.test.mjs': "'extra.mjs'; 'a.mjs.bak'; 'aXmjs'; 'a.mjsx'; 'a.mjs-old'; 'đa.mjs'",
  'tests/exact.test.mjs': "'../lib/a+b.mjs'"});
 const report = await libTestCoverage(root);
 assert.equal(report.files.find(({file}) => file === 'a.mjs').testCount, 0);
 assert.equal(report.files.find(({file}) => file === 'a+b.mjs').testCount, 1);
});

test('phạm vi: sai đuôi, thư mục và tệp lồng nhau -> bỏ qua', async t => {
 const root = await fixture(t, {'lib/a.mjs': '', 'lib/ignored.cjs': '',
  'lib/sub/ignored.mjs': '', 'lib/folder.mjs/child': '',
  'tests/a.test.js': "'a.mjs'", 'tests/a.spec.mjs': "'a.mjs'",
  'tests/nested/a.test.mjs': "'a.mjs'", 'tests/folder.test.mjs/child': "'a.mjs'"});
 const report = await libTestCoverage(root);
 assert.deepEqual(report.files, [{file: 'a.mjs', testCount: 0, tests: []}]);
});

test('thư mục: không có lib -> kết quả rỗng; đường dẫn sai kiểu -> báo lỗi', async t => {
 const root = await fixture(t, {'tests/a.test.mjs': "'a.mjs'", 'lib': 'not a directory'});
 await assert.rejects(libTestCoverage(root), {code: 'ENOTDIR'});
 await rm(join(root, 'lib'));
 assert.equal((await libTestCoverage(root)).total, 0);
});

test('báo cáo: có và thiếu test -> đủ tổng, tỷ lệ và danh sách thiếu', async t => {
 const root = await fixture(t, {'lib/a.mjs': '', 'lib/b.mjs': '',
  'tests/a.test.mjs': "'a.mjs'"});
 assert.equal(formatLibTestCoverage(await libTestCoverage(root)),
  'Tổng tệp lib: 2\nCó test: 1\nKhông có test: 1\nTỷ lệ: 50.00%\n' +
  'Tệp chưa có test (sắp theo tên; không đọc lịch sử git):\nlib/b.mjs');
});

test('chạy độc lập: nhiều tệp có mã ném lỗi -> chỉ đọc, không thực thi hay ghi', async t => {
 const entries = Object.fromEntries(Array.from({length: 40}, (_, i) =>
  [`lib/rule-${i}.mjs`, 'throw new Error("must not execute lib");']));
 entries['tests/all.test.cjs'] = 'throw new Error("must not execute test");\n' +
  Object.keys(entries).map(file => `// ${file}`).join('\n');
 const root = await fixture(t, entries);
 const report = await libTestCoverage(root);
 assert.equal(report.covered, Object.keys(entries).length - 1);
 assert.ok(report.files.every(({testCount}) => testCount === 1));
 const script = fileURLToPath(new URL('../scripts/lib-test-coverage.mjs', import.meta.url));
 const output = execFileSync(process.execPath, [script, root], {encoding: 'utf8'});
 assert.equal(output.trim(), formatLibTestCoverage(report));
 assert.deepEqual((await readdir(root)).sort(), ['lib', 'tests']);
 for (const [file, source] of Object.entries(entries))
  assert.equal(await readFile(join(root, file), 'utf8'), source);
});

test('đột biến: bỏ hỗ trợ .cjs -> phép kiểm hợp đồng bắt được lỗi', async t => {
 const root = await fixture(t, {'lib/a.mjs': '', 'tests/a.test.cjs': "'a.mjs'"});
 const source = await readFile(new URL('../scripts/lib-test-coverage.mjs', import.meta.url), 'utf8');
 const changed = source.replace('(?:mjs|cjs)', 'mjs');
 assert.notEqual(changed, source);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
 assert.equal((await libTestCoverage(root)).files[0].testCount, 1);
 const broken = await mutant.libTestCoverage(root);
 assert.throws(() => assert.equal(broken.files[0].testCount, 1), {code: 'ERR_ASSERTION'});
});
