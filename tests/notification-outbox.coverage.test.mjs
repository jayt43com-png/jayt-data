import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyPicksOutbox, createChannelAdapter} from '../lib/notification-outbox.mjs';

const now = Date.parse('2026-11-08T01:00:00Z');
const page = () => ({publication: 'READY_OFFLINE', day: '2026-11-08',
 generatedAt: new Date(now).toISOString(), validUntil: new Date(now + 1000).toISOString(),
 deal: {id: 'fixture'}, coupons: [], danang: null});
const select = value => dailyPicksOutbox({page: value, markdown: 'fixture'}, {channel: 'telegram', now});

test('outbox: trang hợp lệ -> hàng chờ giữ nội dung', () => {
 const value = page(), rows = select(value);
 assert.deepEqual(rows.map(row => row.content.page), [value]);
 assert.equal(rows[0].status, 'pending');
});

test('outbox: thiếu nội dung -> không gửi', () => {
 assert.deepEqual(select({...page(), deal: null}), []);
});

test('outbox: đúng hạn hết hiệu lực -> không gửi', () => {
 assert.deepEqual(select({...page(), validUntil: new Date(now).toISOString()}), []);
});

test('outbox: nhiều lần thử -> giữ nguyên hàng và từ chối gửi sai kênh', async () => {
 const row = select(page())[0], adapter = createChannelAdapter('telegram');
 const results = await Promise.all(Array.from({length: 25}, () => adapter.send(row, {now})));
 assert.ok(results.every(result => result.reason === 'CHANNEL_STUB' && result.sent === false));
 assert.equal(row.status, 'pending');
 await assert.rejects(adapter.send({...row, channel: 'zalo'}, {now}), /OUTBOX_DELIVERY_INVALID/);
});
