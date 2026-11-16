import test from 'node:test';
import assert from 'node:assert/strict';
import {selectedRowsOk, SELECTED_FLOOR} from '../scripts/deal-feed-job.mjs';

test('xoay trang: mật độ khác nhau giữa các cửa sổ vẫn PASS (35 so với trung vị 150, 100, 160)', () => {
 assert.equal(selectedRowsOk(35, [150, 100, 160]), false); // 35*2=70 < median 150
 assert.equal(selectedRowsOk(75, [150, 100, 160]), true);
 assert.equal(selectedRowsOk(60, [150, 40, 35, 45, 30, 400, 38]), true); // trung vị 40: một cửa sổ dày không kéo cao ngưỡng
 assert.equal(selectedRowsOk(35, [150, 40, 45]), true); // trung vị 45
});
test('dưới 3 lượt lịch sử: đạt sàn tuyệt đối thì PASS, feed nhỏ giữ luật cũ (một nửa lượt tốt nhất); không lịch sử -> chỉ cần > 0', () => {
 assert.equal(selectedRowsOk(35, []), true); assert.equal(selectedRowsOk(4, []), true);
 assert.equal(selectedRowsOk(35, [150]), true); assert.equal(selectedRowsOk(9, [150]), false); assert.equal(selectedRowsOk(75, [150, 100]), true); assert.equal(selectedRowsOk(2, [4]), true); assert.equal(selectedRowsOk(1, [4]), false);
});test('sập thật luôn FAIL: 0 món, giá trị hỏng; có đủ lịch sử thì dưới sàn tuyệt đối cũng FAIL', () => {
 for (const history of [[], [150], [150, 100, 160], [20, 20, 20]]) { assert.equal(selectedRowsOk(0, history), false); assert.equal(selectedRowsOk(NaN, history), false); assert.equal(selectedRowsOk(undefined, history), false); }
 assert.equal(selectedRowsOk(SELECTED_FLOOR - 1, [20, 20, 20]), false);
 assert.equal(selectedRowsOk(SELECTED_FLOOR, [20, 20, 20]), true);
});
test('cửa sổ xoay (startPage > 1): chỉ áp sàn tuyệt đối, không so với các cửa sổ khác; 0 hoặc dưới sàn vẫn FAIL', () => {
 assert.equal(selectedRowsOk(35, [393, 138, 138, 157, 157, 157, 157], {rotating: true}), true);
 assert.equal(selectedRowsOk(35, [393, 138, 138, 157, 157, 157, 157]), false);
 assert.equal(selectedRowsOk(SELECTED_FLOOR - 1, [150], {rotating: true}), false); assert.equal(selectedRowsOk(0, [], {rotating: true}), false);
});
