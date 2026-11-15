import test from 'node:test';
import assert from 'node:assert/strict';
import {summarize} from '../lib/go-link-health.mjs';

const row = (platform, key, ok, why) => ({platform, key, ok, why});
const get = (rows, platform, thresholds) => summarize(rows, thresholds).find(item => item.platform === platform);

test('sàn: bốn sàn có kết quả đúng', () => {
 const names = ['shopee', 'lazada', 'tiki', 'tiktokshop'];
 assert.deepEqual(summarize(names.map(name => row(name, name, true))).map(x => [x.platform, x.total, x.ok, x.passed]), names.map(name => [name, 1, 1, true]));
});
test('ngưỡng: dưới 0.95 không đạt', () => {
 const rows = Array.from({length: 20}, (_, i) => row('shopee', String(i), i < 18, 'broken'));
 assert.equal(get(rows, 'shopee').passed, false);
});
test('ngưỡng: đúng 0.95 đạt', () => {
 const rows = Array.from({length: 20}, (_, i) => row('shopee', String(i), i < 19, 'broken'));
 assert.equal(get(rows, 'shopee').passed, true);
});
test('lỗi: giữ lý do và không coi thiếu trạng thái là đạt', () => {
 assert.deepEqual(get([row('tiki', 'a', false, 'HTTP 500'), row('tiki', 'b')], 'tiki').dead, [{key: 'a', why: 'HTTP 500'}, {key: 'b', why: 'unknown'}]);
});
test('sàn rỗng: không đạt kể cả ngưỡng 0', () => {
 assert.deepEqual(get([], 'lazada', {lazada: 0}), {platform: 'lazada', total: 0, ok: 0, dead: [], okRate: 0, passed: false});
});
test('tỷ lệ: làm tròn ba số nhưng so ngưỡng theo số thực', () => {
 const rows = Array.from({length: 2001}, (_, i) => row('tiki', String(i), i < 1900, 'broken'));
 const result = get(rows, 'tiki');
 assert.equal(result.okRate, 0.95);
 assert.equal(result.passed, false);
});
test('ngưỡng: tùy chỉnh theo từng sàn và từ chối giá trị sai', () => {
 const rows = [row('lazada', 'a', true), row('lazada', 'b', false, 'broken')];
 assert.equal(get(rows, 'lazada', {lazada: 0.5}).passed, true);
 assert.throws(() => summarize(rows, {lazada: 2}), RangeError);
});
test('khóa lặp: tính một lần và ưu tiên lỗi bất kể thứ tự', () => {
 for (const rows of [[row('tiki', 'a', true), row('tiki', 'a', false, 'broken')], [row('tiki', 'a', false, 'broken'), row('tiki', 'a', true)]]) {
  assert.deepEqual(get(rows, 'tiki'), {platform: 'tiki', total: 1, ok: 0, dead: [{key: 'a', why: 'broken'}], okRate: 0, passed: false});
 }
});
test('đầu vào: bỏ khóa thiếu và sàn không hỗ trợ', () => {
 assert.equal(summarize([row('tiki', '', true), row('other', 'x', true)]).reduce((n, x) => n + x.total, 0), 0);
});
