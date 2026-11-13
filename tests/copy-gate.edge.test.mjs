import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {copyDeadline, rewriteGate, copyGate, lengthGate, viGate, toneGate} from '../lib/copy-gate.mjs';
import {renderCopy} from '../lib/copy-bank.mjs';

const values = {block: 'món'};
const entry = {template: 'lead:neutral', variant: 4, values, text: renderCopy('lead:neutral', 4, values)};
const hour = 3600000;

test('copyDeadline: thời điểm biên và mẫu sai -> theo hợp đồng', () => {
 for (const time of [0, -1, 1e12]) assert.equal(copyDeadline('lead:neutral', time), time + 3 * hour);
 assert.equal(copyDeadline('', 0), 3 * hour);
 assert.ok(Number.isNaN(copyDeadline('', 1e20)));
 assert.throws(() => copyDeadline(null, 0), TypeError);
 assert.throws(() => copyDeadline(0, 0), TypeError);
});
test('rewriteGate: mẫu đúng và đầu vào sai -> giữ đúng chữ', () => {
 assert.equal(rewriteGate(entry), true);
 for (const text of ['', 'sai', 0, -1, null, 'x'.repeat(1000)]) assert.equal(rewriteGate({...entry, text}), false);
 assert.equal(rewriteGate({...entry, variant: -1}), false);
 assert.throws(() => rewriteGate(null), TypeError);
});
test('copyGate: giới hạn và đầu vào sai -> chặn', () => {
 for (const value of ['', null, 0, -1, {}, 'x'.repeat(651)]) assert.equal(copyGate(value), false);
 assert.equal(copyGate('x'.repeat(650)), true);
 assert.equal(copyGate('https://example.com'), false);
});
test('lengthGate: số từ biên và loại sai -> chặn', () => {
 for (const value of ['', null, 0, -1, {}, '...']) assert.equal(lengthGate(value, 'button'), false);
 assert.equal(lengthGate('a b c', 'button'), true);
 assert.equal(lengthGate('a b c d', 'button'), false);
 assert.equal(lengthGate('x '.repeat(1000), 'button'), false);
 assert.equal(lengthGate('món', 'missing'), false);
});
test('viGate: dấu tiếng Việt và đầu vào sai -> phân biệt', () => {
 for (const value of ['', null, 0, -1, {}, 'a'.repeat(1000)]) assert.equal(viGate(value), false);
 assert.equal(viGate('đ'), true);
 assert.equal(viGate('a\u0301'), true);
});
test('toneGate: giọng và giới hạn biên -> phân biệt', () => {
 for (const value of ['', null, 0, -1, {}, 'x '.repeat(1000)]) assert.equal(toneGate(value, {tone: 'first'}), false);
 assert.equal(toneGate('x '.repeat(12).trim(), {tone: 'first'}), true);
 assert.equal(toneGate('x '.repeat(13).trim(), {tone: 'first'}), false);
 assert.equal(toneGate('món!', {}), false);
 assert.equal(toneGate('món', {tone: 'missing'}), false);
});

test('đột biến: từng hàm bị đổi một điều kiện -> kiểm tra phát hiện', async () => {
 const url = new URL('../lib/copy-gate.mjs', import.meta.url);
 const source = (await readFile(url, 'utf8')).replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL(path, url).href}'`);
 const cases = [
  ['copyDeadline', "generated + 3 * 3600000", "generated + 2 * 3600000", fn => assert.equal(fn('lead:neutral', 0), 3 * hour)],
  ['rewriteGate', "if (!copyGate(entry.text, copyLinkOptions(entry, snapshot))", "if (copyGate(entry.text, copyLinkOptions(entry, snapshot))", fn => assert.equal(fn(entry), true)],
  ['copyGate', 'value.length > 650', 'value.length >= 650', fn => assert.equal(fn('x'.repeat(650)), true)],
  ['lengthGate', 'words.length <= limits[kind]', 'words.length < limits[kind]', fn => assert.equal(fn('a b c', 'button'), true)],
  ['viGate', "typeof value === 'string' &&", "typeof value === 'string' ||", fn => assert.equal(fn('abc'), false)],
  ['toneGate', 'length > rule.maxWords', 'length >= rule.maxWords', fn => assert.equal(fn('x '.repeat(12).trim(), {tone: 'first'}), true)]
 ];
 for (const [name, original, replacement, check] of cases) {
  assert.ok(source.includes(original), name);
  const mutant = source.replace(original, replacement);
  const module = await import('data:text/javascript;base64,' + Buffer.from(mutant).toString('base64'));
  assert.throws(() => check(module[name]), assert.AssertionError, name);
 }
});
