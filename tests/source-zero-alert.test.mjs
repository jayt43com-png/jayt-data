import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildSourceZeroAlert, runSourceZeroAlert} from '../scripts/source-zero-alert.mjs';

const platforms = ['shopee', 'lazada', 'tiki', 'cellphones', 'tiktokshop'];
const item = (platform, id) => ({id, platform, source: 'fixture', observed_at: '2026-11-19T00:00:00Z'});
function snapshot(deals = {}, vouchers = {}) {
 return {schema: 'site-snapshot-v1', fixtureOnly: true, shelves: [
  {id: 'deals', items: platforms.flatMap(san => Array.from({length: deals[san] ?? 0}, (_, i) => item(san, 'deal-' + i)))},
  ...platforms.map(san => ({id: 'vouchers-' + san,
   items: Array.from({length: vouchers[san] ?? 0}, (_, i) => item(san, 'voucher-' + i))}))]};
}
const row = (current, previous) => buildSourceZeroAlert(current, previous)[0];

for (const [name, truoc, nay, kieu] of [
 ['giữ nguyên', 10, 10, 'OK'], ['về không', 5, 0, 'ZERO'], ['giảm 60%', 10, 4, 'DROP'],
 ['giảm 30%', 10, 7, 'OK'], ['đúng 50%', 10, 5, 'OK'], ['tăng', 5, 9, 'OK'],
 ['mẫu dưới năm', 4, 0, 'DROP'], ['không chia cho không', 0, 0, 'OK'], ['nguồn mới', 0, 8, 'OK']]) {
 test(`ngưỡng: ${name} -> ${kieu}`, () => {
  assert.deepEqual(row(snapshot({shopee: nay}), snapshot({shopee: truoc})), {san: 'shopee', truoc, nay, kieu});
 });
}

test('bản trước: không có -> năm NO_BASELINE với số trước null', () => {
 assert.deepEqual(buildSourceZeroAlert(snapshot({shopee: 3})), platforms.map(san =>
  ({san, truoc: null, nay: san === 'shopee' ? 3 : 0, kieu: 'NO_BASELINE'})));
});

test('đếm: deal cộng mã đúng năm sàn -> giữ danh tính và bỏ bản sao trên kệ gợi ý', () => {
 const current = snapshot(Object.fromEntries(platforms.map(san => [san, 2])), Object.fromEntries(platforms.map(san => [san, 3])));
 current.shelves[0].items.push({...current.shelves[0].items[0]});
 current.shelves[1].items[1].code = current.shelves[1].items[0].code = 'CÙNG,MÃ';
 current.shelves[1].items[2].id = 'deal-0'; // Different shelf: still a distinct voucher.
 current.shelves.push({id: 'quick-picks', items: [...current.shelves[0].items]});
 const before = JSON.stringify(current);
 assert.deepEqual(buildSourceZeroAlert(current, current), platforms.map(san => ({san, truoc: 5, nay: 5, kieu: 'OK'})));
 assert.equal(JSON.stringify(current), before);
});

test('đếm: alias và cùng id trên hai sàn, dấu phẩy, tiếng Việt -> không gộp sai', () => {
 const current = snapshot();
 current.shelves[0].items = ['Shopee', 'Lazada', 'tikivn', 'CellphoneS', 'TikTok Shop'].map(san => item(san, '0,mã'));
 assert.deepEqual(buildSourceZeroAlert(current, snapshot()).map(value => value.nay), [1, 1, 1, 1, 1]);
});

test('đếm mã: chỉ có voucher, bản trước đúng năm -> ZERO trên cả năm sàn', () => {
 const previous = snapshot({}, Object.fromEntries(platforms.map(san => [san, 5])));
 assert.deepEqual(buildSourceZeroAlert(snapshot(), previous), platforms.map(san =>
  ({san, truoc: 5, nay: 0, kieu: 'ZERO'})));
});

test('đếm hỗn hợp: deal và mã giảm tổng 60% -> DROP dù từng loại dưới năm', () => {
 assert.deepEqual(row(snapshot({shopee: 1}, {shopee: 1}), snapshot({shopee: 2}, {shopee: 3})),
  {san: 'shopee', truoc: 5, nay: 2, kieu: 'DROP'});
});

test('đếm: deal ngoài năm sàn -> không tăng số của sàn được theo dõi', () => {
 const current = snapshot();
 current.shelves[0].items.push(item('partner', 'other'));
 assert.deepEqual(buildSourceZeroAlert(current, snapshot()), platforms.map(san =>
  ({san, truoc: 0, nay: 0, kieu: 'OK'})));
});

test('snapshot hỏng: thiếu kệ, sai items, id hoặc sàn -> từ chối thay vì báo ZERO', () => {
 for (const mutate of [s => { s.shelves.pop(); }, s => { s.shelves[0].items = null; },
  s => { s.shelves.push(s.shelves[0]); }, s => { s.shelves[0].items = [null]; },
  s => { s.shelves[0].items = [{platform: 'shopee'}]; },
  s => { s.shelves[0].items = [{id: 'x'}]; },
  s => { s.shelves[1].items = [item('lazada', 'x')]; }]) {
  const broken = snapshot(); mutate(broken);
  assert.throws(() => buildSourceZeroAlert(broken, snapshot()), /SNAPSHOT_INVALID/);
  assert.throws(() => buildSourceZeroAlert(snapshot(), broken), /SNAPSHOT_INVALID/);
 }
 for (const broken of [null, {}, [], {counts: {deals: 5}}]) {
  assert.throws(() => buildSourceZeroAlert(broken), /SNAPSHOT_INVALID/);
  assert.throws(() => buildSourceZeroAlert(snapshot(), broken), /SNAPSHOT_INVALID/);
 }
});

test('tải: hàng nghìn deal và mã cùng sàn -> đếm hết, không sửa đầu vào', () => {
 const current = snapshot({shopee: 3000}, {shopee: 2000});
 const before = JSON.stringify(current);
 assert.deepEqual(row(current, snapshot({shopee: 12000})), {san: 'shopee', truoc: 12000, nay: 5000, kieu: 'DROP'});
 assert.equal(JSON.stringify(current), before);
});

async function files(t) {
 const fixtures = resolve('tests/fixtures/V2-10756');
 await mkdir(fixtures, {recursive: true});
 const root = await mkdtemp(join(fixtures, 'case-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 return {root, current: join(root, 'current.json'), previous: join(root, 'previous.json'), output: join(root, 'alert.json')};
}

test('CLI độc lập: hai snapshot -> ghi năm dòng và tổng ZERO/DROP/OK, không sửa nguồn', async t => {
 const paths = await files(t);
 const current = JSON.stringify(snapshot({shopee: 0, lazada: 4, tiki: 7, cellphones: 10, tiktokshop: 10}));
 const previous = '\uFEFF' + JSON.stringify(snapshot(Object.fromEntries(platforms.map(san => [san, 10]))));
 await writeFile(paths.current, current); await writeFile(paths.previous, previous);
 const result = spawnSync(process.execPath, [resolve('scripts/source-zero-alert.mjs'), '--current', paths.current,
  '--previous', paths.previous, '--output', paths.output], {encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), {total: 5, ZERO: 1, DROP: 1, OK: 3, NO_BASELINE: 0});
 assert.deepEqual(JSON.parse(await readFile(paths.output, 'utf8')), buildSourceZeroAlert(JSON.parse(current), JSON.parse(previous.slice(1))));
 assert.equal(await readFile(paths.current, 'utf8'), current);
 assert.equal(await readFile(paths.previous, 'utf8'), previous);
 assert.deepEqual((await readdir(paths.root)).sort(), ['alert.json', 'current.json', 'previous.json']);
});

test('CLI mặc định: snapshot trong state/out -> ghi đúng đường dẫn và tổng năm sàn', async t => {
 const paths = await files(t), out = join(paths.root, 'state/out');
 await mkdir(out, {recursive: true});
 const current = JSON.stringify(snapshot({lazada: 4, tiki: 7, cellphones: 10, tiktokshop: 10}));
 const previous = JSON.stringify(snapshot(Object.fromEntries(platforms.map(san => [san, 10]))));
 await writeFile(join(out, 'site-snapshot.json'), current);
 await writeFile(join(out, 'site-snapshot.previous.json'), previous);
 const result = spawnSync(process.execPath, [resolve('scripts/source-zero-alert.mjs')],
  {cwd: paths.root, encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), {total: 5, ZERO: 1, DROP: 1, OK: 3, NO_BASELINE: 0});
 assert.deepEqual(JSON.parse(await readFile(join(out, 'source-zero-alert.json'), 'utf8')),
  buildSourceZeroAlert(JSON.parse(current), JSON.parse(previous)));
 assert.equal(await readFile(join(out, 'site-snapshot.json'), 'utf8'), current);
 assert.equal(await readFile(join(out, 'site-snapshot.previous.json'), 'utf8'), previous);
 console.log('Fixture CLI: ZERO=1 DROP=1 OK=3 / 5');
});

test('tệp trước: ENOENT -> NO_BASELINE; JSON hỏng hoặc null -> lỗi và giữ báo cáo cũ', async t => {
 const paths = await files(t);
 await writeFile(paths.current, JSON.stringify(snapshot()));
 assert.deepEqual(await runSourceZeroAlert(paths), {total: 5, ZERO: 0, DROP: 0, OK: 0, NO_BASELINE: 5});
 const old = await readFile(paths.output, 'utf8');
 for (const bad of ['{', 'null', '{}', '[]']) {
  await writeFile(paths.previous, bad);
  await assert.rejects(runSourceZeroAlert(paths), /SNAPSHOT_INVALID/);
  assert.equal(await readFile(paths.output, 'utf8'), old);
 }
 await rm(paths.previous);
 await writeFile(paths.current, '{');
 await assert.rejects(runSourceZeroAlert(paths), /SNAPSHOT_INVALID/);
 assert.equal(await readFile(paths.output, 'utf8'), old);
 await rm(paths.current);
 await assert.rejects(runSourceZeroAlert(paths), {code: 'ENOENT'});
});

test('an toàn: output trùng current hoặc previous -> từ chối ghi đè snapshot', async t => {
 const paths = await files(t), original = JSON.stringify(snapshot());
 await writeFile(paths.current, original); await writeFile(paths.previous, original);
 for (const output of [paths.current, paths.previous]) {
  await assert.rejects(runSourceZeroAlert({...paths, output}), /OUTPUT_OVERWRITES_INPUT/);
  assert.equal(await readFile(output, 'utf8'), original);
 }
});

test('CLI: thiếu giá trị, cờ lạ hoặc cờ lặp -> thoát lỗi và không tạo báo cáo', async t => {
 const paths = await files(t);
 for (const args of [['--current'], ['--unknown', 'x'], ['--output', paths.output, '--output', paths.output]]) {
  const result = spawnSync(process.execPath, ['scripts/source-zero-alert.mjs', ...args], {encoding: 'utf8'});
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ARGUMENT_INVALID/);
 }
 assert.deepEqual(await readdir(paths.root), []);
});
