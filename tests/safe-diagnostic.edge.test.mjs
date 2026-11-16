import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { diagnose } from '../lib/safe-diagnostic.mjs';

const empty = { error_class: 'Error', error_code: null, error_at: null, error_detail: null, error_cause_class: null };

test('diagnose: null and undefined -> safe defaults', () => {
  for (const input of [null, undefined]) assert.deepEqual(diagnose(input), empty);
});

test('diagnose: non-object and empty object -> safe defaults', () => {
  for (const input of [0, -1, Number.MAX_VALUE, '', {}]) assert.deepEqual(diagnose(input), empty);
});

test('diagnose: valid fields -> only safe facts', () => {
  assert.deepEqual(diagnose({ name: 'TypeError', message: 'FEED_FAIL secret', stack: 'at fn (file:///work/lib/feed.mjs:12:3)', detail: { count: 0, delta: -1, large: Number.MAX_VALUE, ok: true, note: null }, cause: { name: 'RangeError' } }), {
    error_class: 'TypeError', error_code: 'FEED_FAIL', error_at: 'lib/feed.mjs:12',
    error_detail: { count: 0, delta: -1, large: Number.MAX_VALUE, ok: true, note: null }, error_cause_class: 'RangeError'
  });
});

test('diagnose: invalid code and external stack -> no code or location', () => {
  for (const message of ['bad secret', 'ABC', '']) {
    const result = diagnose({ message, stack: 'at fn (/work/node_modules/pkg/index.js:2:3)' });
    assert.equal(result.error_code, null);
    assert.equal(result.error_at, null);
  }
});

test('diagnose: class boundaries -> sanitized and bounded', () => {
  assert.equal(diagnose({ name: '!!!' }).error_class, 'Error');
  assert.equal(diagnose({ name: 'A'.repeat(100) }).error_class, 'A'.repeat(40));
  assert.equal(diagnose({ cause: { name: 'Bad-Name!' } }).error_cause_class, 'BadName');
});

test('diagnose: code boundary -> minimum accepted prefix', () => {
  assert.equal(diagnose({ message: 'ABCD private' }).error_code, 'ABCD');
  assert.equal(diagnose({ message: 'ABC private' }).error_code, null);
});

test('diagnose: detail boundaries -> filter unsafe fields', () => {
  assert.deepEqual(diagnose({ detail: { aa: '', bb: 'x'.repeat(80), cc: 'x'.repeat(81), BAD: 'safe', nested: {}, list: [], token: 'has spaces' } }).error_detail, { aa: '', bb: 'x'.repeat(80) });
  for (const detail of [null, [], 'bad', 0]) assert.equal(diagnose({ detail }).error_detail, null);
});

test('diagnose: detail over limit -> only first allowed entries', () => {
  const detail = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`key${String.fromCharCode(97 + i)}`, i]));
  const result = diagnose({ detail }).error_detail;
  assert.deepEqual(Object.keys(result), Object.keys(detail).slice(0, 10));
});

test('diagnose: missing message and stack -> preserve valid detail', () => {
  assert.deepEqual(diagnose({ detail: {} }), { ...empty, error_detail: {} });
});

test('diagnose: mutated code threshold -> contract detects defect', async () => {
  const source = await readFile(new URL('../lib/safe-diagnostic.mjs', import.meta.url), 'utf8');
  const mutated = source.replace('{3,59}', '{4,59}');
  assert.notEqual(mutated, source);
  const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  const contract = fn => assert.equal(fn({ message: 'ABCD private' }).error_code, 'ABCD');
  contract(diagnose);
  assert.throws(() => contract(copy.diagnose), assert.AssertionError);
});
