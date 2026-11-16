import assert from 'node:assert/strict';
import {test} from 'node:test';
import {checkImages} from '../lib/deal-image-alive.mjs';

const deal = (id, image = `https://example.test/${id}.jpg`) => ({id, image});
test('HEAD: ảnh sống -> đếm đúng và không tải ảnh', async () => {
 const r = await checkImages([deal('a')], async (url, options) => { assert.equal(url, 'https://example.test/a.jpg'); assert.equal(options.method, 'HEAD'); return {status: 200}; });
 assert.deepEqual(r, {total: 1, alive: 1, dead: [], deadRate: 0});
});
test('HEAD: 404 -> ghi ảnh hỏng', async () => {
 assert.deepEqual((await checkImages([deal('a')], async () => ({status: 404}))).dead, [{id: 'a', url: 'https://example.test/a.jpg', status: 404}]);
});
test('HEAD: quá thời gian -> hủy và ghi timeout', async () => {
 let signal;
 const r = await checkImages([deal('a')], (_url, options) => { signal = options.signal; return new Promise(() => {}); }, {timeoutMs: 10});
 assert.equal(r.dead[0].status, 'timeout'); assert.equal(signal.aborted, true);
});
test('HEAD: chuyển hướng tới ảnh -> theo chuyển hướng và nhận kết quả cuối', async () => {
 const r = await checkImages([deal('a')], async (_url, options) => { assert.equal(options.redirect, 'follow'); return {status: 200, redirected: true}; });
 assert.equal(r.alive, 1);
});
test('ảnh thiếu: không gọi HEAD -> bỏ qua kể cả danh sách rỗng', async () => {
 const r = await checkImages([{id: 'a'}, {id: 'b', image: ''}], () => assert.fail('unexpected HEAD'));
 assert.deepEqual(r, {total: 0, alive: 0, dead: [], deadRate: 0});
});
test('đồng thời: hơn sáu ảnh -> tối đa sáu HEAD cùng lúc', async () => {
 let active = 0, peak = 0;
 const r = await checkImages(Array.from({length: 20}, (_, i) => deal(i)), async () => { active++; peak = Math.max(peak, active); await new Promise(resolve => setTimeout(resolve, 5)); active--; return {status: 200}; });
 assert.equal(peak, 6); assert.equal(r.alive, 20);
});
test('tỷ lệ hỏng: hai trong ba ảnh -> hai phần ba', async () => {
 const r = await checkImages([deal('a'), deal('b'), deal('c'), {id: 'missing'}], async url => ({status: url.endsWith('/a.jpg') ? 200 : 404}));
 assert.equal(r.total, 3); assert.equal(r.alive, 1); assert.equal(r.deadRate, 2 / 3);
});
test('lỗi mạng: tất cả ảnh lỗi -> tiếp tục hết hàng đợi và giữ thứ tự', async () => {
 const deals = Array.from({length: 20}, (_, i) => deal(i));
 const r = await checkImages(deals, async () => { throw new Error('network'); });
 assert.equal(r.deadRate, 1); assert.deepEqual(r.dead.map(row => row.id), deals.map(row => row.id)); assert.ok(r.dead.every(row => row.status === 'error'));
});
test('trường ảnh: các dạng deal hiện có -> đều được kiểm', async () => {
 const r = await checkImages([{item_id: 'a', image_url: 'a'}, {itemId: 'b', imageUrl: 'b'}, {id: 'c', media: {src: 'c'}}], async () => ({status: 204}));
 assert.equal(r.total, 3); assert.equal(r.alive, 3);
});
test('giới hạn: giá trị không hợp lệ -> báo lỗi', async () => {
 await assert.rejects(checkImages([], () => {}, {concurrency: 0}), RangeError);
 await assert.rejects(checkImages([], () => {}, {timeoutMs: 0}), RangeError);
});
