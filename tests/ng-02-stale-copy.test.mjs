import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {copyGate} from '../lib/copy-gate.mjs';
import {neutralCopyFilterGate} from '../lib/neutral-copy-filter-gate.mjs';
import {sentenceBank, lineBank} from '../scripts/copy-engine.mjs';
import {lintSource} from '../scripts/ui-string-lint.mjs';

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
