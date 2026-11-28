import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {copyGate} from '../lib/copy-gate.mjs';
import {neutralCopyFilterGate} from '../lib/neutral-copy-filter-gate.mjs';
import {sentenceBank, lineBank} from '../scripts/copy-engine.mjs';
import {lintSource} from '../scripts/ui-string-lint.mjs';
import {currentSnapshot, SHELVES} from '../lib/site-snapshot.mjs';
import {snapshotFetch} from '../src/snapshot.js';

const warning = 'Giá ở kệ này đã cũ';
const observed_at = '2026-11-29T01:00:00Z';
const snapshot = emptyReason => ({source: 'fixture', observed_at, generatedAt: observed_at,
 shelves: [{id: 'deals', title: 'Món đáng chọn', status: 'EMPTY', emptyReason, items: []}]});

test('NG-02: thông báo giá cũ -> chặn ở copyGate và cổng snapshot', () => {
 assert.equal(copyGate(warning), false);
 const input = snapshot(warning), before = structuredClone(input);
 const result = neutralCopyFilterGate(input);
 assert.equal(result.status, 'FAIL');
 assert.deepEqual(result.violations, [{rule_id: 'NG-02', path: '$.shelves[0].emptyReason', reason: 'FORBIDDEN_COPY'}]);
 assert.deepEqual(input, before);
 assert.equal(result.snapshot.shelves[0].emptyReason, warning);
});

test('NG-02: thiếu lý do hoặc lý do riêng hợp lệ -> giữ nguyên trạng thái rỗng', () => {
 for (const reason of [undefined, null, '', 'Món hôm nay đã hết hạn.', 'Bạn đã xem hết món.']) {
  const result = neutralCopyFilterGate(snapshot(reason));
  assert.equal(result.status, 'PASS', String(reason));
  assert.equal(result.snapshot.shelves[0].emptyReason, reason);
  assert.equal(result.snapshot.shelves[0].status, 'EMPTY');
 }
 for (const value of [undefined, null, '', 0]) assert.equal(copyGate(value), false);
});

test('NG-02: chữ hoa, dấu ghép, khoảng trắng và ranh giới từ -> chặn đúng câu', () => {
 for (const text of [warning.toUpperCase(), warning.normalize('NFD'), warning.replaceAll(' ', '\u00a0  '), 'Gia o ke nay da cu.']) {
  assert.equal(copyGate(text), false, text);
  assert.equal(neutralCopyFilterGate(snapshot(text)).counts['NG-02'], 1, text);
 }
 for (const text of ['Giá kiểm lúc 08:00.', 'Sách cũ giá 60.000đ.', 'x' + warning, warning + 'z'])
  assert.equal(copyGate(text), true, text);
});

test('NG-02: ngân hàng câu chứa cảnh báo -> loại câu lỗi, giữ câu và điều kiện đúng', () => {
 const good = {id: 'good', text: 'Xem món {title}.', fields: ['title'], requires: ['title']};
 const bad = {...good, id: 'bad', text: warning};
 assert.deepEqual(sentenceBank({deals: [bad, good]}, ['title']),
  {deals: [{id: 'good', text: good.text, fields: ['title']}]});
 assert.deepEqual(lineBank({fields: ['title'], groups: {deals: {lines: [bad, good]}}}), {deals: [good]});
 assert.deepEqual(sentenceBank({deals: [bad]}, ['title']), {});
});

test('NG-02: chuỗi cứng HTML, JS và escape Unicode -> lint chỉ đúng vị trí', () => {
 for (const [file, source] of [
  ['index.html', '<p>' + warning + '</p>'],
  ['index.html', '<p>Giá ở kệ này đã c&#361;</p>'],
  ['d4-app.js', 'const text = ' + JSON.stringify(warning) + ';'],
  ['d4-app.js', String.raw`const text = 'Gi\u00e1 ở kệ này đã cũ';`]
 ]) {
  const result = lintSource(source, file);
  assert.equal(result.length, 1, source);
  assert.equal(result[0].file, file);
  assert.equal(result[0].line, 1);
  assert.equal(result[0].text, warning);
 }
 assert.deepEqual(lintSource('// ' + warning + '\nconst text = "Xem món";', 'd4-app.js'), []);
});

test('NG-02: tất cả 1000 lý do lỗi -> báo đủ và không sửa dữ liệu', () => {
 const input = snapshot(warning);
 input.shelves = Array.from({length: 1000}, (_, i) => ({...input.shelves[0], id: String(i)}));
 const result = neutralCopyFilterGate(input);
 assert.equal(result.counts['NG-02'], input.shelves.length);
 assert.deepEqual(result.snapshot, input);
});

test('NG-02: bỏ điều kiện cấm giá cũ -> phép kiểm bắt được đột biến', async () => {
 const url = new URL('../lib/copy-gate.mjs', import.meta.url);
 const source = (await readFile(url, 'utf8')).replace(/from '(\.\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 assert.ok(source.includes('|gia o ke nay da cu'));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace('|gia o ke nay da cu', '')).toString('base64'));
 assert.throws(() => assert.equal(mutant.copyGate(warning), false), assert.AssertionError);
});

const now = Date.parse(observed_at);
const browse = 'Xem lựa chọn ở kệ khác.';
const current = reason => currentSnapshot(snapshot(reason), {now});

test('NG-02 đường đọc: cảnh báo trong bản đã lưu -> API trả câu qua cổng', async () => {
 const data = {schema: 'site-snapshot-v1', generatedAt: observed_at, fixtureOnly: false,
  shelves: Object.entries(SHELVES).map(([id, title]) => ({id, title, status: 'EMPTY', emptyReason: warning, items: []}))};
 const before = structuredClone(data);
 const response = await snapshotFetch(new Request('https://jayt43.com/studio-api/snapshot'), {now, data, routes: []});
 assert.equal(response.status, 200);
 const output = await response.json();
 for (const shelf of output.shelves) {
  assert.equal(shelf.emptyReason, browse);
  assert.equal(copyGate(shelf.emptyReason), true);
 }
 assert.equal(neutralCopyFilterGate(output).counts['NG-02'], 0);
 assert.deepEqual(data, before);
});

test('NG-02 đường đọc: thiếu cảnh báo hoặc lý do riêng -> giữ thông báo và hành động', () => {
 for (const reason of ['', 'Món hôm nay đã hết hạn.', 'Bạn đã xem hết món.', 'x' + warning, warning + 'z'])
  assert.equal(current(reason).shelves[0].emptyReason, reason);
 for (const reason of [undefined, null])
  assert.equal(current(reason).shelves[0].emptyReason, 'Dữ liệu đã hết hạn; đang chờ nguồn mới');
 const action = ' Xem điều kiện.';
 assert.equal(current(warning + '.' + action).shelves[0].emptyReason, browse + action);
});

test('NG-02 đường đọc: chữ hoa, dấu ghép và khoảng trắng -> cùng câu trung lập', () => {
 for (const reason of [warning, warning + '.', warning.toUpperCase(), warning.normalize('NFD'),
  warning.replaceAll(' ', '\u00a0  '), 'Gia o ke nay da cu.'])
  assert.equal(current(reason).shelves[0].emptyReason, browse, reason);
});

test('NG-02 đường đọc: đúng hạn cuối -> bỏ món cũ, giữ món còn hạn và nguồn gốc', () => {
 for (const remaining of [0, 1]) {
  const input = snapshot(warning);
  input.shelves[0].items = [{id: 'fixture-item', priceVnd: 60000, source: {label: 'fixture', checkedAt: observed_at},
   observed_at, expiresAt: new Date(now + remaining).toISOString()}];
  const before = structuredClone(input), output = currentSnapshot(input, {now});
  assert.equal(output.shelves[0].items.length, remaining);
  assert.equal(output.shelves[0].status, remaining ? 'READY' : 'EMPTY');
  assert.equal(output.shelves[0].emptyReason, remaining ? null : browse);
  if (remaining) assert.equal(output.shelves[0].items[0].priceVnd, 60000);
  assert.deepEqual(input, before);
 }
});

test('NG-02 đường đọc: 1000 kệ lỗi -> sửa đủ câu, không sửa bản lưu', () => {
 const input = snapshot(warning);
 input.shelves = Array.from({length: 1000}, (_, i) => ({...input.shelves[0], id: String(i)}));
 const before = structuredClone(input), output = currentSnapshot(input, {now});
 assert.equal(output.shelves.filter(shelf => shelf.emptyReason === browse).length, input.shelves.length);
 assert.equal(neutralCopyFilterGate(output).counts['NG-02'], 0);
 assert.deepEqual(input, before);
});

test('NG-02 đường đọc: bỏ thay câu trong bản sao -> test bắt được lỗi tái xuất', async () => {
 const url = new URL('../lib/site-snapshot.mjs', import.meta.url);
 const source = (await readFile(url, 'utf8')).replace(/from '(\.\.?\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`);
 const condition = '.replace(retiredWarning, SHELF_STATES.browse)';
 assert.ok(source.includes(condition));
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(source.replace(condition, '')).toString('base64'));
 assert.throws(() => assert.equal(mutant.currentSnapshot(snapshot(warning), {now}).shelves[0].emptyReason, browse), assert.AssertionError);
});
