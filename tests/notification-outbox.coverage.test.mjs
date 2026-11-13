import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyPicksOutbox, createChannelAdapter, recipientDayKey, dailyPicksInsert, reminderOutbox, outboxInsert} from '../lib/notification-outbox.mjs';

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

test('outbox: bản tạo trong tương lai hoặc sai ngày -> không gửi', () => {
 assert.deepEqual(select({...page(), generatedAt: new Date(now + 1).toISOString()}), []);
 assert.deepEqual(select({...page(), day: '2026-11-07'}), []);
});

test('outbox: chỉ có mã hoặc Đà Nẵng -> vẫn gửi', () => {
 for (const content of [{coupons: [{id: 'fixture'}]}, {danang: {id: 'fixture'}}]) {
  assert.equal(select({...page(), deal: null, ...content})[0].content.page.day, '2026-11-08');
 }
});

test('outbox: nhiều lần thử -> giữ nguyên hàng và từ chối gửi sai kênh', async () => {
 const row = select(page())[0], adapter = createChannelAdapter('telegram');
 const results = await Promise.all(Array.from({length: 25}, () => adapter.send(row, {now})));
 assert.ok(results.every(result => result.reason === 'CHANNEL_STUB' && result.sent === false));
 assert.equal(row.status, 'pending');
 await assert.rejects(adapter.send({...row, channel: 'zalo'}, {now}), /OUTBOX_DELIVERY_INVALID/);
});

test('khóa ngày: cùng đầu vào -> cùng mã ẩn danh', () => {
 const key = 'a'.repeat(64);
 assert.equal(recipientDayKey(key, '2026-11-08'), recipientDayKey(key, '2026-11-08'));
 assert.notEqual(recipientDayKey(key, '2026-11-08'), recipientDayKey(key, '2026-11-09'));
});

test('khóa ngày: khóa hoặc ngày sai định dạng -> từ chối', () => {
 assert.throws(() => recipientDayKey('a'.repeat(63), '2026-11-08'), /ANONYMOUS_KEY_INVALID/);
 assert.throws(() => recipientDayKey('a'.repeat(64), '2026-11-8'), /ANONYMOUS_KEY_INVALID/);
});

test('lưu bản chọn: trang sẵn sàng -> tham số giữ đúng nội dung', () => {
 const value = page(), plan = dailyPicksInsert({page: value, markdown: 'fixture'});
 assert.deepEqual(plan.params, [value.day, JSON.stringify(value), 'fixture', value.generatedAt, value.validUntil]);
 assert.match(plan.sql, /ON CONFLICT\(day\)/);
});

test('lưu bản chọn: trang bị giữ -> từ chối', () => {
 assert.throws(() => dailyPicksInsert({page: {...page(), publication: 'HELD'}}), /DAILY_PUBLICATION_HELD/);
});

test('nhắc món lưu: danh sách rỗng hoặc không đồng ý -> không tạo hàng', () => {
 const options = {channel: 'telegram', now};
 assert.deepEqual(reminderOutbox({}, [], options), []);
 assert.deepEqual(reminderOutbox({}, [{remind: false, event: 'expiring'}], options), []);
});

test('nhắc món lưu: đầu vào sai -> từ chối', () => {
 assert.throws(() => reminderOutbox({}, null, {channel: 'telegram', now}), /REMINDER_INPUT_INVALID/);
 assert.throws(() => reminderOutbox({}, [], {channel: 'unknown', now}), /REMINDER_INPUT_INVALID/);
});

test('lưu hàng chờ: hàng hợp lệ -> tham số giữ đúng nội dung', () => {
 const row = select(page())[0], plan = outboxInsert(row);
 assert.deepEqual(plan.params, [row.id, row.type, JSON.stringify(row.content), row.channel, row.status,
  row.day, row.recipient_day_key, row.created_at, row.expires_at]);
 assert.match(plan.sql, /ON CONFLICT DO NOTHING/);
});

test('lưu hàng chờ: trạng thái hoặc kênh sai -> từ chối', () => {
 const row = select(page())[0];
 assert.throws(() => outboxInsert({...row, status: 'sent'}), /OUTBOX_ROW_INVALID/);
 assert.throws(() => outboxInsert({...row, channel: 'unknown'}), /OUTBOX_ROW_INVALID/);
});

test('lưu hàng chờ: thiếu hàng hoặc sai loại -> từ chối', () => {
 assert.throws(() => outboxInsert(null), /OUTBOX_ROW_INVALID/);
 assert.throws(() => outboxInsert({...select(page())[0], type: 'unknown'}), /OUTBOX_ROW_INVALID/);
});

test('kênh gửi: đúng ranh giới hết hạn -> không gửi', async () => {
 const row = select(page())[0], adapter = createChannelAdapter('telegram');
 assert.deepEqual(await adapter.send(row, {now: now + 1000}),
  {id: row.id, status: 'pending', sent: false, reason: 'EXPIRED'});
 assert.throws(() => createChannelAdapter('unknown'), /CHANNEL_NOT_CONFIGURED/);
});
