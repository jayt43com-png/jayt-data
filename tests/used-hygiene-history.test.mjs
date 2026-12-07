// 07/12 TĐH: hàng cũ CellphoneS bị gỡ giá gốc nhưng còn cờ "giá niêm yết cao hơn đỉnh lịch sử"
// -> snapshot-gate HISTORY_SAVING_INVALID, chặn mọi lần lên web (cellphones:3049_96042).
import test from 'node:test';
import assert from 'node:assert/strict';
import {applyUsedConditionHygiene} from '../lib/deal-title-hygiene.mjs';
import {guardHistorySaving} from '../lib/history-saving.mjs';

const usedWithHistoryFlag = () => ({
 id: 'cellphones:cellphones.com.vn:3049_96042',
 title: 'iPhone 15 128GB',
 sourceUrl: 'https://cellphones.com.vn/iphone-15-128gb-cu.html',
 priceVnd: 11690000,
 price_original: 16990000,
 saving_vnd: null,
 list_over_history: true,
 history_peak_vnd: 13790000,
 history_drop_vnd: 2100000
});

test('hàng cũ: gỡ giá gốc thì gỡ luôn cờ và số đỉnh lịch sử', () => {
 const item = usedWithHistoryFlag();
 assert.equal(applyUsedConditionHygiene(item), true);
 assert.equal(item.price_original, undefined);
 assert.equal(item.list_over_history, undefined);
 assert.equal(item.history_peak_vnd, undefined);
 assert.equal(item.history_drop_vnd, undefined);
});

test('hàng cũ: qua guardHistorySaving không dựng lại cờ khi không còn giá gốc', () => {
 const item = usedWithHistoryFlag();
 applyUsedConditionHygiene(item);
 guardHistorySaving(item);
 assert.notEqual(item.list_over_history, true);
});

test('hàng mới: không đụng cờ đỉnh lịch sử', () => {
 const item = {...usedWithHistoryFlag(), title: 'iPhone 15 128GB', sourceUrl: 'https://cellphones.com.vn/iphone-15-128gb.html'};
 assert.equal(applyUsedConditionHygiene(item), false);
 assert.equal(item.list_over_history, true);
 assert.equal(item.history_peak_vnd, 13790000);
 assert.equal(item.price_original, 16990000);
});
