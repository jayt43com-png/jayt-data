import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { diagnose } from '../lib/safe-diagnostic.mjs';

test('diagnose: valid error -> only safe facts', () => {
 const result = diagnose({ name: 'TypeError', message: 'FEED_FAIL secret token', stack: 'Error\n    at run (file:///app/scripts/feed.mjs:12:4)', detail: { host: 'api.example.com', count: 0, ok: false, empty: null }, cause: { name: 'RangeError' } });
 assert.deepEqual(result, { error_class: 'TypeError', error_code: 'FEED_FAIL', error_at: 'scripts/feed.mjs:12', error_detail: { host: 'api.example.com', count: 0, ok: false, empty: null }, error_cause_class: 'RangeError' });
 assert.equal(JSON.stringify(result).includes('secret token'), false);
});

test('diagnose: missing and malformed input -> safe defaults', () => {
 for (const input of [undefined, null, '', 0, {}, { message: 'secret FEED_FAIL', stack: 'outside.js:1:2', detail: [] }]) {
  assert.deepEqual(diagnose(input), { error_class: 'Error', error_code: null, error_at: null, error_detail: null, error_cause_class: null });
 }
});

test('diagnose: code prefix boundaries -> bounded uppercase code', () => {
 assert.equal(diagnose({ message: 'ABC' }).error_code, null);
 assert.equal(diagnose({ message: 'ABCD: hidden' }).error_code, 'ABCD');
 assert.equal(diagnose({ message: 'aBCDE' }).error_code, null);
 assert.equal(diagnose({ message: 'A'.repeat(100000) }).error_code, 'A'.repeat(60));
});

test('diagnose: stack frames -> first repository frame only', () => {
 assert.equal(diagnose({ stack: 'at x (/vendor/a.js:1:2)\nat y (C:/work/lib/foo.js:20:3)\nat z (/work/src/bar.mjs:30:4)' }).error_at, 'lib/foo.js:20');
 assert.equal(diagnose({ stack: 'at x (/work/lib/foo.js:20)' }).error_at, null);
 assert.equal(diagnose({ stack: '' }).error_at, null);
 assert.equal(diagnose({ stack: 'x\n'.repeat(10000) + 'at (/work/src/end.mjs:9:1)' }).error_at, 'src/end.mjs:9');
});

test('diagnose: detail fields -> filter keys and values before limiting', () => {
 const input = { a: 'short key', good: 'ok', badKey: 'x', nested: {}, array: [], secret: 'token with spaces', unicode: 'Đà Nẵng', long: 'x'.repeat(81), boundary: 'x'.repeat(80), num: 42, flag: true, nil: null };
 assert.deepEqual(diagnose({ detail: input }).error_detail, { good: 'ok', boundary: 'x'.repeat(80), num: 42, flag: true, nil: null });
 assert.deepEqual(diagnose({ detail: {} }).error_detail, {});
 assert.equal(diagnose({ detail: 'bad' }).error_detail, null);
 const many = Object.fromEntries(Array.from({ length: 1000 }, (_, i) => ['key_' + String.fromCharCode(97 + Math.floor(i / 26)) + String.fromCharCode(97 + i % 26), i]));
 assert.equal(Object.keys(diagnose({ detail: many }).error_detail).length, 10);
});

test('diagnose: class names -> strip unsafe characters and bound length', () => {
 assert.equal(diagnose({ name: 'Bad name!秘密', cause: { name: 'Bad cause!' } }).error_class, 'Badname');
 assert.equal(diagnose({ name: '!!!' }).error_class, 'Error');
 assert.equal(diagnose({ name: 'X'.repeat(10000), cause: { name: 'Y'.repeat(10000) } }).error_cause_class, 'Y'.repeat(40));
 assert.equal(diagnose({ name: 'X'.repeat(10000) }).error_class, 'X'.repeat(40));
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
