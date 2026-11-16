import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {interleavePlatforms} from '../lib/platform-interleave.mjs';

const make = platforms => platforms.map((platform, id) => ({id, platform}));
const ids = result => result.items.map(item => item.id);

test('xen kẽ: hai sàn -> ưu tiên món xếp hạng cao nhất có thể', () => {
  const input = make(['a', 'a', 'a', 'b', 'b', 'a']);
  const result = interleavePlatforms(input);
  assert.deepEqual(ids(result), [0, 1, 3, 2, 4, 5]);
  assert.deepEqual(result.moves, [{from: 3, to: 2}, {from: 2, to: 3}]);
  assert.deepEqual(input.map(item => item.id), [0, 1, 2, 3, 4, 5]);
});
test('xen kẽ: một sàn -> giữ nguyên khi không có sàn khác', () => {
  const input = make(['a', 'a', 'a', 'a']);
  assert.deepEqual(interleavePlatforms(input), {items: input, moves: []});
});
test('xen kẽ: ba sàn -> giữ thứ tự tương đối của từng sàn', () => {
  const input = make(['a', 'a', 'a', 'b', 'b', 'b', 'c', 'a']);
  assert.deepEqual(ids(interleavePlatforms(input)), [0, 1, 3, 2, 4, 5, 6, 7]);
});
test('xen kẽ: rỗng -> rỗng', () => {
  assert.deepEqual(interleavePlatforms([]), {items: [], moves: []});
});
test('cửa sổ: thẻ thứ chín khác sàn -> không đưa lên', () => {
  const input = make(['a', 'a', 'a', 'a', 'a', 'a', 'a', 'a', 'b']);
  assert.deepEqual(interleavePlatforms(input).items, input);
});
test('cửa sổ: ít hơn tám thẻ -> chỉ dùng thẻ hiện có', () => {
  assert.deepEqual(ids(interleavePlatforms(make(['a', 'a', 'a', 'b']))), [0, 1, 3, 2]);
});
test('tham số: maxRun bằng một và cửa sổ tùy chọn -> xen kẽ trong giới hạn', () => {
  assert.deepEqual(ids(interleavePlatforms(make(['a', 'a', 'b', 'b', 'c']), {window: 4, maxRun: 1})), [0, 2, 1, 3, 4]);
});
test('tham số: cửa sổ không -> giữ nguyên', () => {
  const input = make(['a', 'a', 'b']);
  assert.deepEqual(interleavePlatforms(input, {window: 0}), {items: input, moves: []});
});
test('tham số: giới hạn không hợp lệ -> báo lỗi', () => {
  assert.throws(() => interleavePlatforms([], {maxRun: 0}), RangeError);
  assert.throws(() => interleavePlatforms([], {window: -1}), RangeError);
});
test('dữ liệu: thiếu sàn -> giữ thẻ và thứ tự trong nhóm thiếu', () => {
  const input = [{id: 0}, {id: 1}, {id: 2}, {id: 3, platform: 'a'}];
  assert.deepEqual(ids(interleavePlatforms(input)), [0, 1, 3, 2]);
});

test('xen kẽ: đã đủ đa dạng -> không đổi thứ tự hay ghi dịch chuyển', () => {
  const input = make(['shopee', 'shopee', 'lazada', 'tiki', 'tiki', 'tiktokshop']);
  assert.deepEqual(interleavePlatforms(input), {items: input, moves: []});
});

test('xen kẽ: hết thẻ sàn khác -> giữ mọi thẻ còn lại dù vượt giới hạn', () => {
  const input = make(['a', 'a', 'a', 'a', 'a', 'a', 'a', 'b']);
  assert.deepEqual(ids(interleavePlatforms(input)), [0, 1, 7, 2, 3, 4, 5, 6]);
});

test('cửa sổ: cả đầu và đuôi có nhiều sàn -> chỉ sắp lại tám thẻ đầu', () => {
  const input = make(['a', 'a', 'a', 'b', 'b', 'b', 'c', 'a', 'd', 'b', 'a']);
  const result = interleavePlatforms(input);
  assert.deepEqual(ids(result), [0, 1, 3, 2, 4, 5, 6, 7, 8, 9, 10]);
  result.items.slice(8).forEach((item, i) => assert.equal(item, input[i + 8]));
  assert.ok(result.moves.every(({from, to}) => from < 8 && to < 8));
});

test('tham số: cửa sổ một, vượt số thẻ và maxRun lớn -> giữ đúng giới hạn', () => {
  const input = make(['a', 'a', 'a', 'b']);
  assert.deepEqual(interleavePlatforms(input, {window: 1}), {items: input, moves: []});
  assert.deepEqual(ids(interleavePlatforms(input, {window: 100})), [0, 1, 3, 2]);
  assert.deepEqual(interleavePlatforms(input, {maxRun: 100}), {items: input, moves: []});
});

test('tham số: số lẻ, vô hạn, chuỗi và null -> không chấp nhận giới hạn sai', () => {
  for (const value of [-1, 0.5, NaN, Infinity, '8', null]) {
    assert.throws(() => interleavePlatforms([], {window: value}), RangeError);
    assert.throws(() => interleavePlatforms([], {maxRun: value}), RangeError);
  }
});

test('dữ liệu: đầu vào đóng băng và trùng id -> giữ nguyên từng tham chiếu', () => {
  const input = Object.freeze(make(['a', 'a', 'a', 'b']).map(item => Object.freeze({...item, id: 'same'})));
  const result = interleavePlatforms(input);
  [0, 1, 3, 2].forEach((from, to) => assert.equal(result.items[to], input[from]));
  assert.deepEqual(result.moves, [{from: 3, to: 2}, {from: 2, to: 3}]);
});

test('bảo toàn: mọi chuỗi tối đa tám thẻ, ba sàn -> đủ thẻ, đúng thứ tự và nhật ký', () => {
  for (let length = 0; length <= 8; length++) {
    for (let code = 0; code < 3 ** length; code++) {
      const input = make(Array.from({length}, (_, i) => ['a', 'b', 'c'][Math.floor(code / 3 ** i) % 3]));
      for (const maxRun of [1, 2]) {
        const result = interleavePlatforms(input, {maxRun});
        assert.deepEqual([...ids(result)].sort((a, b) => a - b), input.map(item => item.id));
        for (const platform of ['a', 'b', 'c']) {
          assert.deepEqual(result.items.filter(item => item.platform === platform), input.filter(item => item.platform === platform));
        }
        assert.deepEqual(result.moves, result.items.flatMap((item, to) => item.id === to ? [] : [{from: item.id, to}]));
        let run = 0;
        result.items.forEach((item, to) => {
          run = to && item.platform === result.items[to - 1].platform ? run + 1 : 1;
          if (run > maxRun) assert.ok(result.items.slice(to + 1).every(next => next.platform === item.platform));
          // Skipped higher-ranked items must be blocked by the preceding run.
          for (const next of result.items.slice(to + 1).filter(next => next.id < item.id)) {
            assert.ok(to >= maxRun);
            assert.ok(result.items.slice(to - maxRun, to).every(previous => previous.platform === next.platform));
          }
        });
      }
    }
  }
});

test('biên tải: mười nghìn thẻ -> đuôi bất biến, không mất thẻ', () => {
  const input = make(Array.from({length: 10000}, (_, i) => i < 7 ? 'a' : 'b'));
  const result = interleavePlatforms(input);
  assert.deepEqual(ids(result).slice(0, 8), [0, 1, 7, 2, 3, 4, 5, 6]);
  assert.deepEqual(result.items.slice(8), input.slice(8));
  assert.equal(result.items.length, input.length);
});

test('kiểm lỗi: đổi ranh giới maxRun -> phép so đầu ra bắt được lỗi', async () => {
  const source = readFileSync(new URL('../lib/platform-interleave.mjs', import.meta.url), 'utf8');
  const broken = source.replace('run >= maxRun', 'run > maxRun');
  assert.notEqual(broken, source);
  const {interleavePlatforms: mutant} = await import('data:text/javascript,' + encodeURIComponent(broken));
  const input = make(['a', 'a', 'a', 'b']);
  const expected = [0, 1, 3, 2];
  assert.deepEqual(ids(interleavePlatforms(input)), expected);
  assert.throws(() => assert.deepEqual(ids(mutant(input)), expected), assert.AssertionError);
});
