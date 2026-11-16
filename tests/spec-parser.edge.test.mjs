import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { parseSpecs } from '../lib/spec-parser.mjs';

test('parseSpecs: văn bản hợp lệ -> giữ giá trị và nguồn', () => {
 const result = parseSpecs('65W', 'USB-C');
 assert.deepEqual(result.map(({ value, source }) => ({ value, source })), [
  { value: '65W', source: 'name' }, { value: 'USB-C', source: 'description' }
 ]);
});

test('parseSpecs: rỗng và đầu vào sai -> bỏ qua không lỗi', () => {
 for (const input of ['', null, undefined, 0, -1, Number.MAX_VALUE, {}, []]) {
  assert.deepEqual(parseSpecs(input, input), []);
 }
 assert.deepEqual(parseSpecs(null, '65W').map(x => x.value), ['65W']);
});

test('parseSpecs: số biên trong chuỗi -> trích đúng chữ gốc', () => {
 for (const value of ['0W', '999999999999999999999W']) {
  assert.equal(parseSpecs(value)[0].value, value);
 }
 assert.equal(parseSpecs('-1W')[0].value, '1W');
 assert.deepEqual(parseSpecs('abcW', '12 watts'), []);
});

test('parseSpecs: phủ định và không dây -> chỉ giữ khả năng có thật', () => {
 for (const prefix of ['không', 'chưa', 'no', 'without']) {
  assert.deepEqual(parseSpecs(`${prefix} USB-C`), []);
 }
 assert.equal(parseSpecs('không dây USB-C')[0].value, 'USB-C');
 assert.equal(parseSpecs('không USB-C. 65W')[0].value, '65W');
});

test('parseSpecs: HTML và bản trùng -> bỏ nội dung ẩn và giữ nguồn đầu', () => {
 const result = parseSpecs('<script>65W</script><style>30W</style><b>USB-C</b>', 'USB-C');
 assert.deepEqual(result.map(x => [x.value, x.source]), [['USB-C', 'name']]);
});

test('parseSpecs: đột biến bỏ lọc phủ định -> kiểm tra phát hiện lỗi', async () => {
 const original = await readFile(new URL('../lib/spec-parser.mjs', import.meta.url), 'utf8');
 const broken = original.replace('if (/(?<![\\p{L}\\p{N}])(?:không', 'if (false && /(?<![\\p{L}\\p{N}])(?:không');
 assert.notEqual(broken, original);
 const { parseSpecs: mutant } = await import(`data:text/javascript;base64,${Buffer.from(broken).toString('base64')}`);
 const check = fn => assert.deepEqual(fn('không USB-C'), []);
 check(parseSpecs);
 assert.throws(() => check(mutant), assert.AssertionError);
});
