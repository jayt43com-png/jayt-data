import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { diagnose } from '../lib/safe-diagnostic.mjs';

test('diagnose: error đầy đủ -> chỉ giữ thông tin an toàn', () => {
 const result = diagnose({ name: 'Type-Error!', message: 'FEED_FAILED token=secret', stack: 'Error\n at fn (/app/scripts/feed.mjs:12:34)\n at /app/lib/other.js:9:2', detail: { host: 'shop.example', count: 0, ok: false, empty: '', missing: null, token: 'secret value', nested: {}, 'bad-key': 'x' }, cause: { name: 'Network-Error' } });
 assert.deepEqual(result, { error_class: 'TypeError', error_code: 'FEED_FAILED', error_at: 'scripts/feed.mjs:12', error_detail: { host: 'shop.example', count: 0, ok: false, empty: '', missing: null }, error_cause_class: 'NetworkError' });
 assert.equal(JSON.stringify(result).includes('secret'), false);
});

test('diagnose: thiếu hoặc hỏng -> giá trị rỗng an toàn', () => {
 for (const input of [undefined, null, {}, 'broken']) assert.deepEqual(diagnose(input), { error_class: 'Error', error_code: null, error_at: null, error_detail: null, error_cause_class: null });
 assert.deepEqual(diagnose({ name: '!!!', message: 'bad SECRET_CODE', stack: 'at /elsewhere/file.js:1:2', detail: [] }), { error_class: 'Error', error_code: null, error_at: null, error_detail: null, error_cause_class: null });
});

test('diagnose: ranh giới mã, tên và chi tiết -> giữ đúng giới hạn', () => {
 assert.equal(diagnose({ message: 'ABC' }).error_code, null);
 assert.equal(diagnose({ message: 'ABCD extra' }).error_code, 'ABCD');
 assert.equal(diagnose({ message: 'A'.repeat(70) }).error_code, 'A'.repeat(60));
 assert.equal(diagnose({ name: 'A'.repeat(100) }).error_class, 'A'.repeat(40));
 const result = diagnose({ detail: { a: 1, ab: 'x'.repeat(80), abc: 'x'.repeat(81), abcdefghijklmnopqrstuvwxyzabcde: 2 } });
 assert.deepEqual(result.error_detail, { ab: 'x'.repeat(80) });
});

test('diagnose: tải lớn và frame ngoài repo -> giới hạn và chọn frame hợp lệ đầu tiên', () => {
 const details = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => [`key_${String.fromCharCode(97 + Math.floor(i / 26) % 26)}${String.fromCharCode(97 + i % 26)}`, i]));
 const result = diagnose({ stack: 'at /external/a.js:1:2\n at C:/work/src/main.js:7:8\n at /work/lib/later.mjs:9:10', detail: details });
 assert.equal(result.error_at, 'src/main.js:7');
 assert.equal(Object.keys(result.error_detail).length, 10);
 assert.equal(result.error_detail.key_aa, details.key_aa);
 assert.deepEqual(diagnose({ detail: {} }).error_detail, {});
});

test('diagnose: mã không ở đầu hoặc sai chữ hoa -> không lộ mã', () => {
 for (const message of [' token SECRET_CODE', 'lower_CODE', '1BAD_CODE', 'ABC']) {
  assert.equal(diagnose({ message }).error_code, null);
 }
 assert.equal(diagnose({ message: 'A_12: secret' }).error_code, 'A_12');
});

test('diagnose: frame và nguyên nhân -> chỉ giữ dữ liệu hợp lệ', () => {
 assert.equal(diagnose({ stack: 'at file:///work/lib/job.mjs:42:9', cause: { name: 'Network-Error!' } }).error_at, 'lib/job.mjs:42');
 assert.equal(diagnose({ stack: 'at /work/tests/job.mjs:42:9', cause: null }).error_at, null);
 assert.equal(diagnose({ cause: { name: 'Network-Error!' } }).error_cause_class, 'NetworkError');
 assert.equal(diagnose({ cause: { name: 'X'.repeat(100) } }).error_cause_class, 'X'.repeat(40));
});

test('diagnose: chi tiết không hợp lệ -> loại từng trường và giữ thứ tự hợp lệ', () => {
 const detail = { valid: 3, 'Bad': 4, nested: { value: 1 }, list: [], text: 'có dấu', empty: '', nil: null, flag: true };
 assert.deepEqual(diagnose({ detail }).error_detail, { valid: 3, empty: '', nil: null, flag: true });
 assert.equal(diagnose({ detail: [] }).error_detail, null);
 assert.deepEqual(diagnose({ detail: { 'a': 1, 'ab': 2, ['x'.repeat(30)]: 3, ['y'.repeat(31)]: 4 } }).error_detail, { ab: 2, ['x'.repeat(30)]: 3 });
});

test('đột biến: bỏ giới hạn chi tiết hoặc cho mã ngắn -> test phát hiện', async () => {
 const source = await readFile(new URL('../lib/safe-diagnostic.mjs', import.meta.url), 'utf8');
 for (const [original, replacement, probe] of [
  ['.slice(0, 10)', '.slice(0, 100)', fn => assert.equal(Object.keys(fn({ detail: Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`key_${String.fromCharCode(97 + i)}`, i])) }).error_detail).length, 10)],
  ['{3,59}', '{2,59}', fn => assert.equal(fn({ message: 'ABC' }).error_code, null)]
 ]) {
  assert.ok(source.includes(original));
  const mutated = source.replace(original, replacement);
  const module = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  assert.throws(() => probe(module.diagnose), assert.AssertionError);
 }
});

test('diagnose: lọc chi tiết trước giới hạn -> giữ mười trường hợp lệ đầu tiên', () => {
 const entries = [['Invalid-Key', 'secret value'], ...Array.from({ length: 11 }, (_, i) => [`field_${String.fromCharCode(97 + i)}`, i])];
 const result = diagnose({ detail: Object.fromEntries(entries) });
 assert.deepEqual(result.error_detail, Object.fromEntries(entries.slice(1, 11)));
 assert.equal('field_k' in result.error_detail, false);
});

test('diagnose: giá trị chi tiết ở ranh giới -> chỉ giữ kiểu và ký tự được phép', () => {
 const result = diagnose({ detail: { punctuation: 'A-z_09.:-', blank: '', zero: 0, no: false, nil: null, space: 'a b', slash: 'a/b', array: [1], object: { a: 1 } } });
 assert.deepEqual(result.error_detail, { punctuation: 'A-z_09.:-', blank: '', zero: 0, no: false, nil: null });
 for (const detail of [null, undefined, 0, 'text', []]) assert.equal(diagnose({ detail }).error_detail, null);
});

test('diagnose: stack thiếu tọa độ hoặc sai thư mục -> bỏ qua trước frame hợp lệ', () => {
 assert.equal(diagnose({ stack: 'at /work/scripts/a.js:4\n at /work/test/a.js:4:2\n at /work/lib/right.mjs:0:1' }).error_at, 'lib/right.mjs:0');
 assert.equal(diagnose({ stack: '' }).error_at, null);
});

test('mutation: removing prefix anchor -> contract detects leaked code', async () => {
 const source = await readFile(new URL('../lib/safe-diagnostic.mjs', import.meta.url), 'utf8');
 const changed = source.replace('/^[A-Z][A-Z0-9_]{3,59}/', '/[A-Z][A-Z0-9_]{3,59}/');
 assert.notEqual(changed, source);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assert.equal(mutant.diagnose({ message: 'secret FEED_FAIL' }).error_code, null), assert.AssertionError);
});

test('mutation: allowing long detail values -> contract detects leak', async () => {
 const source = await readFile(new URL('../lib/safe-diagnostic.mjs', import.meta.url), 'utf8');
 const changed = source.replace('{0,80}', '{0,81}');
 assert.notEqual(changed, source);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 assert.throws(() => assert.deepEqual(mutant.diagnose({ detail: { long: 'x'.repeat(81) } }).error_detail, {}), assert.AssertionError);
});
