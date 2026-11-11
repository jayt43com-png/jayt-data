import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {lintDirectory, lintSource} from '../scripts/ui-string-lint.mjs';

const fixture = name => fileURLToPath(new URL(`./fixtures/V2-350/${name}/`, import.meta.url));
const config = {studioDirectory: 'reference/studio', allow: []};
test('chuỗi cấm: HTML và JS -> FAIL đúng tệp:dòng', async () => {
 const result = await lintDirectory(fixture('bad'), config);
 assert.deepEqual(result.map(({file, line}) => [file, line]), [['index.html', 3], ['index.html', 4], ['d4-app.js', 2], ['d4-app.js', 3]]);
});
test('chuỗi sạch: fixture -> PASS; đổi một điều kiện -> bắt được lỗi', async () => {
 assert.deepEqual(await lintDirectory(fixture('clean'), config), []);
 const source = await readFile(new URL('./fixtures/V2-350/clean/d4-app.js', import.meta.url), 'utf8');
 assert.equal(lintSource(source.replace('Món ngon hôm nay', 'Món affiliate hôm nay'), 'd4-app.js').length, 1);
});
test('ngoại lệ: đúng tệp và chuỗi có lý do -> bỏ qua đúng một chuỗi', async () => {
 const allow = [{file: 'd4-app.js', text: 'Ưu đãi affiliate', reason: 'Fixture kiểm hợp đồng miễn đúng chuỗi.'}];
 const result = await lintDirectory(fixture('bad'), {...config, allow});
 assert.equal(result.some(item => item.text === allow[0].text), false);
 assert.equal(result.some(item => item.file === 'index.html'), true);
 assert.equal(lintSource("'Ưu đãi affiliate khác'", 'd4-app.js', allow).length, 1);
 assert.equal(lintSource("'Ưu đãi affiliate'", 'index.html', allow).length, 1);
});
test('ngoại lệ: thiếu lý do, sai file, thiếu danh sách -> lỗi cấu hình', async () => {
 for (const invalid of [{...config, allow: [{file: 'd4-app.js', text: 'affiliate'}]}, {...config, allow: [{file: '*', text: 'affiliate', reason: 'test'}]}, {studioDirectory: 'x'}])
  await assert.rejects(lintDirectory(fixture('clean'), invalid), /CONFIG_INVALID/);
});
test('đầu vào: thiếu studio -> FAIL thay vì PASS rỗng', async () => {
 await assert.rejects(lintDirectory(fixture('missing'), config), /ENOENT/);
});
test('cấu hình: không truyền đường dẫn -> dùng studioDirectory trong config', async () => {
 assert.deepEqual(await lintDirectory(undefined, {...config, studioDirectory: 'tests/fixtures/V2-350/clean'}), []);
});
test('copyGate và v2: dấu, chữ hoa, escape, template, chuỗi dài -> FAIL', () => {
 for (const text of ['HOA HỒNG', 'affiliate', 'chưa có món trong lần cập nhật', 'tiếp thị', 'dữ liệu', '100%', 'đảm bảo', 'không thể', 'sốc', 'snapshot'])
  assert.equal(lintSource(JSON.stringify(text), 'd4-app.js').length, 1, text);
 for (const source of [String.raw`'hoa h\u1ed3ng'`, '`Nhận ${ok ? "affiliate" : "mã"} hôm nay`', "'" + 'Món '.repeat(400) + "hoa hồng'"])
  assert.equal(lintSource(source, 'd4-app.js').length, 1);
});
test('HTML: thuộc tính, entity, inline script và template HTML -> FAIL; mã kỹ thuật -> PASS', () => {
 assert.deepEqual(lintSource('<!-- affiliate --><style>.affiliate{}</style><a href="/go/affiliate/x" class="affiliate">Mở món</a>', 'index.html'), []);
 assert.deepEqual(lintSource('// affiliate\n/* hoa hồng */ const url="https://example.test/affiliate";', 'd4-app.js'), []);
 assert.equal(lintSource(String.raw`const re=/["'\x60]affiliate/; const ratio=10/2; const text='hoa hồng';`, 'd4-app.js').length, 1);
 assert.equal(lintSource('<p>hoa h&#7891;ng</p><script>const x="affiliate";</script>', 'index.html').length, 2);
 assert.equal(lintSource('const x=`<a href="/go/affiliate/x">affiliate</a>`;', 'd4-app.js').length, 1);
});
test('biên tải: tất cả chuỗi lỗi vẫn được báo, cắt 80 ký tự Unicode', () => {
 const result = lintSource(Array.from({length: 2000}, () => JSON.stringify('affiliate ' + 'đ'.repeat(90))).join(';\n'), 'd4-app.js');
 assert.equal(result.length, 2000);
 assert.equal(result.at(-1).line, 2000);
 assert.equal([...result[0].text].length, 80);
 assert.deepEqual(lintSource('', 'd4-app.js'), []);
});
test('CLI: sạch PASS, cấm FAIL có tệp:dòng và lỗi đường dẫn FAIL', () => {
 for (const [name, status] of [['clean', 0], ['bad', 1], ['missing', 1]]) {
  const run = spawnSync(process.execPath, ['scripts/ui-string-lint.mjs', fixture(name)], {encoding: 'utf8'});
  assert.equal(run.status, status, run.stderr);
  if (name === 'bad') assert.match(run.stderr, /index\.html:3: Nhận hoa hồng/);
 }
});
test('nối dây: feed và CI chạy test, checkout chỉ đọc rồi chặn khi chat thiết kế bật', async () => {
 for (const file of ['feed-jobs.yml', 'ci-v2-272.yml']) {
  const workflow = await readFile(new URL(`../.github/workflows/${file}`, import.meta.url), 'utf8');
  assert.match(workflow, /run: node --test tests\/ui-string-lint\.test\.mjs/);
  assert.match(workflow, /if: vars\.JAYT_DESIGN_CHAT_ENABLED == 'true'[\s\S]*repository: \$\{\{ vars\.JAYT_STUDIO_REPOSITORY \}\}[\s\S]*path: reference\/studio[\s\S]*persist-credentials: false/);
  assert.match(workflow, /if: vars\.JAYT_DESIGN_CHAT_ENABLED == 'true'\s+run: node scripts\/ui-string-lint\.mjs/);
 }
});
