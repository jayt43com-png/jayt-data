import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile, stat, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {buildSnapshotBlockTitleDup as build, runSnapshotBlockTitleDup as run} from '../scripts/snapshot-block-title-dup.mjs';

const shelf = (id, title, items = []) => ({id, title, items});
const item = fields => ({source: 'fixture', observed_at: '2026-11-19T00:00:00Z', ...fields});
const inspect = (...shelves) => build({shelves});
const script = fileURLToPath(new URL('../scripts/snapshot-block-title-dup.mjs', import.meta.url));
const cli = args => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 10000});
async function temporary(t) {
 const directory = await mkdtemp(join(tmpdir(), 'snapshot-block-title-dup-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 return {input: join(directory, 'snapshot.json'), output: join(directory, 'nested', 'output.json')};
}

test('không trùng: tiêu đề và danh tính riêng -> cả hai số đếm bằng 0', () => {
 const result = inspect(shelf('a', 'Deal', [item({sku: 'a'})]), shelf('b', 'Mã', [item({sku: 'b'})]));
 assert.equal(result.block_count, 2);
 assert.equal(result.duplicate_title_pair_count, 0);
 assert.equal(result.repeated_item_count, 0);
 assert.deepEqual(result.blocks.map(block => block.repeated_item_indexes), [[], []]);
});

test('tiêu đề: khác dấu, kể cả đ/Đ và dấu tổ hợp -> một cặp', () => {
 const result = inspect(shelf('a', 'Đồ đáng tiền'), shelf('b', 'Do dang tien'.normalize('NFD')));
 assert.equal(result.duplicate_title_pair_count, 1);
 assert.equal(result.duplicate_title_block_count, 2);
 assert.deepEqual(result.title_duplicates, [{normalized_title: 'do dang tien', block_indexes: [0, 1], pairs: 1}]);
 assert.deepEqual(inspect(shelf('a', 'Đồ'), shelf('b', 'Đồ')).blocks[0].duplicate_title_with, [1]);
});

test('tiêu đề: khác hoa thường -> báo đúng kệ đối ứng', () => {
 const result = inspect(shelf('a', 'DEAL ĐÁNG TIỀN'), shelf('b', 'deal đáng tiền'));
 assert.equal(result.duplicate_title_pair_count, 1);
 assert.deepEqual(result.blocks.map(block => block.duplicate_title_with), [[1], [0]]);
});

test('tiêu đề: khoảng trắng thừa và ba khối -> ba cặp, không phải hai', () => {
 const result = inspect(shelf('a', '  Chọn\t nhanh\n'), shelf('b', 'chon nhanh'), shelf('c', 'CHỌN\u00a0NHANH'));
 assert.equal(result.duplicate_title_pair_count, 3);
 assert.equal(result.duplicate_title_block_count, 3);
 assert.deepEqual(result.blocks[1].duplicate_title_with, [0, 2]);
});

test('item hai kệ: cùng SKU dù item_id khác -> chỉ một món lặp', () => {
 const result = inspect(shelf('a', 'A', [item({SKU: 's1', item_id: 'i1'})]),
  shelf('b', 'B', [item({sku: 's1', item_id: 'i2'})]));
 assert.equal(result.repeated_item_count, 1);
 assert.deepEqual(result.repeated_items, [{skus: ['s1'], item_ids: ['i1', 'i2'], block_indexes: [0, 1]}]);
 assert.deepEqual(result.blocks.map(block => block.repeated_item_indexes), [[0], [0]]);
});

test('item hai kệ: cùng item_id dù SKU khác -> một món lặp', () => {
 const result = inspect(shelf('a', 'A', [item({sku: 's1', item_id: 'i'})]),
  shelf('b', 'B', [item({sku: 's2', item_id: 'i'})]));
 assert.equal(result.repeated_item_count, 1);
 assert.deepEqual(result.repeated_items[0], {skus: ['s1', 's2'], item_ids: ['i'], block_indexes: [0, 1]});
});

test('item một kệ: nhiều bản ghi cùng danh tính -> không tính lặp liên kệ', () => {
 const result = inspect(shelf('a', 'A', [item({sku: 's'}), item({sku: 's'}), item({item_id: 'i'})]), shelf('b', 'B'));
 assert.equal(result.repeated_item_count, 0);
 assert.deepEqual(result.repeated_items, []);
});

test('khối rỗng: không có items hoặc phần tử null -> giữ khối, đếm 0', () => {
 const result = inspect({}, null, shelf('a', 'A'));
 assert.equal(result.block_count, 3);
 assert.equal(result.duplicate_title_pair_count, 0);
 assert.equal(result.repeated_item_count, 0);
 assert.deepEqual(result.blocks.map(block => block.index), [0, 1, 2]);
});

test('thiếu tiêu đề: rỗng, trắng và sai kiểu -> không ghép thành cặp', () => {
 const result = inspect({}, {title: null}, {title: ''}, {title: ' \t '}, {title: 123});
 assert.equal(result.duplicate_title_pair_count, 0);
 assert.equal(result.duplicate_title_block_count, 0);
 assert.deepEqual(result.blocks.map(block => block.normalized_title), ['', '', '', '', '']);
});

test('snapshot rỗng: không có kệ -> đầu ra rỗng ổn định', () => {
 const expected = {block_count: 0, duplicate_title_pair_count: 0, duplicate_title_block_count: 0,
  repeated_item_count: 0, title_duplicates: [], repeated_items: [], blocks: []};
 for (const snapshot of [{shelves: []}, {}, null]) assert.deepEqual(build(snapshot), expected);
});

test('item v1: id được chiếu từ item_id -> phát hiện trên snapshot hiện hành', () => {
 const result = inspect(shelf('a', 'A', [item({id: 'i'})]), shelf('b', 'B', [item({item_id: 'i'})]));
 assert.equal(result.repeated_item_count, 1);
 assert.deepEqual(result.repeated_items[0].item_ids, ['i']);
});

test('thiếu danh tính: cùng tên, khóa rỗng hoặc sai kiểu -> không suy ra cùng món', () => {
 const invalid = [null, {}, item({sku: ' ', item_id: ''}), item({sku: {}, item_id: []}), item({title: 'Cùng tên'})];
 const result = inspect(shelf('a', 'A', invalid), shelf('b', 'B', invalid));
 assert.equal(result.repeated_item_count, 0);
 assert.equal(inspect(shelf('a', 'A', [item({sku: 'x'})]), shelf('b', 'B', [item({item_id: 'x'})])).repeated_item_count, 0);
});

test('danh tính: số 0, khoảng trắng, phân biệt hoa thường -> so khóa chính xác', () => {
 const result = inspect(shelf('a', 'A', [item({sku: 0}), item({sku: ' x '}), item({sku: 'UP'})]),
  shelf('b', 'B', [item({sku: '0'}), item({sku: 'x'}), item({sku: 'up'})]));
 assert.equal(result.repeated_item_count, 2);
 assert.deepEqual(result.repeated_items.map(group => group.skus), [['0'], ['x']]);
});

test('liên kết danh tính: SKU và id nối bắc cầu -> đếm một nhóm, tách đúng từng khối', () => {
 const result = inspect(shelf('a', 'A', [item({sku: 's'})]), shelf('b', 'B', [item({item_id: 'i'})]),
  shelf('c', 'C', [item({sku: 's', item_id: 'i'}), item({sku: 's', item_id: 'i'})]), shelf('d', 'D'));
 assert.equal(result.repeated_item_count, 1);
 assert.deepEqual(result.repeated_items[0].block_indexes, [0, 1, 2]);
 assert.deepEqual(result.blocks.map(block => block.repeated_item_indexes), [[0], [0], [0], []]);
});

test('biên tải: 2000 kệ cùng món -> một nhóm, không đếm theo số lần xuất hiện', () => {
 const shelves = Array.from({length: 2000}, (_, i) => shelf(String(i), `Kệ ${i}`, [item({sku: 's', item_id: String(i)})]));
 const before = JSON.stringify(shelves), result = build({shelves});
 assert.equal(result.repeated_item_count, 1);
 assert.deepEqual(result.repeated_items[0].block_indexes, shelves.map((_, i) => i));
 assert.equal(JSON.stringify(shelves), before);
});

test('đầu vào sai cấu trúc: shelves/items không phải mảng -> báo lỗi rõ', () => {
 assert.throws(() => build({shelves: {}}), /SNAPSHOT_SHELVES_INVALID/);
 assert.throws(() => inspect({items: 'bad'}), /SNAPSHOT_ITEMS_INVALID/);
});

test('chạy hai lần: cùng snapshot -> giữ nguyên nội dung và thời điểm sửa tệp', async t => {
 const {input, output} = await temporary(t);
 const snapshot = {shelves: [shelf('a', 'Đồ', [item({sku: 's'})]), shelf('b', 'do', [item({sku: 's'})])]};
 await writeFile(input, '\uFEFF' + JSON.stringify(snapshot));
 const first = await run({snapshotFile: input, outputFile: output});
 const bytes = await readFile(output), modified = (await stat(output, {bigint: true})).mtimeNs;
 assert.deepEqual(await run({snapshotFile: input, outputFile: output}), first);
 assert.deepEqual(await readFile(output), bytes);
 assert.equal((await stat(output, {bigint: true})).mtimeNs, modified);
 assert.deepEqual(JSON.parse(bytes), build(snapshot));
 await assert.rejects(run({snapshotFile: input, outputFile: input}), /OVERWRITES_SOURCE/);
 assert.ok((await readFile(input, 'utf8')).startsWith('\uFEFF'));
});

test('lệnh độc lập: ghi đúng đích, in tổng và từ chối đối số sai -> mã thoát đúng', async t => {
 const {input, output} = await temporary(t);
 await writeFile(input, JSON.stringify({shelves: [shelf('a', 'A'), shelf('b', 'a')]}));
 const result = cli(['--snapshot', input, '--output', output]);
 assert.equal(result.status, 0, result.stderr);
 assert.deepEqual(JSON.parse(result.stdout), {block_count: 2, duplicate_title_pair_count: 1, duplicate_title_block_count: 2, repeated_item_count: 0});
 assert.equal(JSON.parse(await readFile(output, 'utf8')).duplicate_title_pair_count, 1);
 for (const args of [['--bad', input], ['--snapshot'], ['--snapshot', input, '--snapshot', input]]) {
  const bad = cli(args);
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /SNAPSHOT_ARGUMENT_INVALID/);
 }
});

test('đầu vào hỏng: JSON lỗi hoặc tệp thiếu -> giữ đầu ra cũ', async t => {
 const {input, output} = await temporary(t);
 await writeFile(input, JSON.stringify({shelves: []}));
 await run({snapshotFile: input, outputFile: output});
 const before = await readFile(output);
 await writeFile(input, '{broken');
 await assert.rejects(run({snapshotFile: input, outputFile: output}), SyntaxError);
 await assert.rejects(run({snapshotFile: input + '.missing', outputFile: output}), {code: 'ENOENT'});
 assert.deepEqual(await readFile(output), before);
});
