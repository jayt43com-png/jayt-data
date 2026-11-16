import test from 'node:test';
import assert from 'node:assert/strict';
import { sizeReport } from '../lib/snapshot-size-guard.mjs';

const payload = (bytes) => `{"a":"${'x'.repeat(bytes - 8)}"}`;

test('ngưỡng: 5,4 MB -> ok', () => {
  assert.equal(sizeReport(payload(5_400_000)).level, 'ok');
});
test('ngưỡng: 5,6 MB -> warn', () => {
  assert.equal(sizeReport(payload(5_600_000)).level, 'warn');
});
test('ngưỡng: 7,1 MB -> fail', () => {
  assert.equal(sizeReport(payload(7_100_000)).level, 'fail');
});
test('ngưỡng: đúng ranh giới -> nâng mức', () => {
  assert.equal(sizeReport(payload(5_500_000)).level, 'warn');
  assert.equal(sizeReport(payload(7_000_000)).level, 'fail');
  assert.equal(sizeReport(payload(5_499_999)).level, 'ok');
  assert.equal(sizeReport(payload(6_999_999)).level, 'warn');
});
test('khối nặng: bốn khóa -> ba khóa theo byte giảm dần', () => {
  assert.deepEqual(sizeReport('{"small":1,"large":"12345","medium":[1,2],"tiny":0}').top,
    [{ key: 'large', bytes: 7 }, { key: 'medium', bytes: 5 }, { key: 'small', bytes: 1 }]);
});
test('byte: tiếng Việt -> tính UTF-8 thay vì ký tự', () => {
  const text = '{"t":"đà"}';
  const report = sizeReport(text);
  assert.equal(report.bytes, 12);
  assert.equal(report.mb, 12 / 1_000_000);
  assert.deepEqual(report.top, [{ key: 't', bytes: 6 }]);
});
test('đầu vào: JSON hỏng -> lỗi rõ ràng', () => {
  assert.throws(() => sizeReport('{'), /Invalid snapshot JSON/);
  assert.throws(() => sizeReport('null'), /must be an object/);
  assert.throws(() => sizeReport('[]'), /must be an object/);
});
test('tùy chọn: ngưỡng riêng và object rỗng -> kết quả tương ứng', () => {
  assert.equal(sizeReport('{}', { warnMB: 0.000002, failMB: 1 }).level, 'warn');
  assert.deepEqual(sizeReport('{}').top, []);
});
