import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeVenueEvents, eventsFromPosts} from '../lib/venue-events.mjs';

const now = Date.parse('2026-11-14T05:00:00Z');
const row = (extra = {}) => ({title: 'Lễ hội Đà Nẵng', starts_at: '2026-11-15T05:00:00Z', ends_at: '2026-11-15T06:00:00Z', source_url: 'https://danangfantasticity.com/event', ...extra});
const run = rows => normalizeVenueEvents(rows, {now, observedAt: '2026-11-14T05:00:00Z'});

test('nguồn: HTTPS được phép và thiếu hoặc giả mạo -> chỉ giữ nguồn hợp lệ', () => {
 const out = run([row(), row({source_url: undefined}), row({source_url: 'https://danangfantasticity.com.evil.test/x'}), row({source_url: 'https://user@danangfantasticity.com/x'})]);
 assert.equal(out.kept, 1);
 assert.equal(out.events[0].source_url, 'https://danangfantasticity.com/event');
 assert.equal(out.dropped.SOURCE_NOT_ALLOWED, 3);
});
test('thời gian: đúng ranh giới kết thúc và chân trời -> giữ, lệch một mili giây -> loại', () => {
 const horizon = now + 30 * 86400000;
 const out = run([row({title: 'Sự kiện ranh giới kết thúc', starts_at: new Date(now - 3600000).toISOString(), ends_at: new Date(now).toISOString()}),
  row({title: 'Sự kiện đã kết thúc', starts_at: new Date(now - 3600000).toISOString(), ends_at: new Date(now - 1).toISOString()}),
  row({title: 'Sự kiện ranh giới chân trời', starts_at: new Date(horizon).toISOString(), ends_at: new Date(horizon + 3600000).toISOString()}),
  row({title: 'Sự kiện quá chân trời', starts_at: new Date(horizon + 1).toISOString(), ends_at: new Date(horizon + 3600000).toISOString()})]);
 assert.equal(out.kept, 2);
 assert.equal(out.dropped.ALREADY_ENDED, 1);
 assert.equal(out.dropped.BEYOND_HORIZON, 1);
 assert.deepEqual(out.events.map(e => e.title), ['Sự kiện ranh giới kết thúc', 'Sự kiện ranh giới chân trời']);
});
test('ngày kết thúc: ngày đơn tính hết ngày, ngày sai hoặc trước bắt đầu -> loại', () => {
 const out = run([row({ends_at: '2026-11-15'}), row({title: 'Ngày sai định dạng', ends_at: '2026-02-30'}), row({title: 'Ngày kết thúc trước', ends_at: '2026-11-14T06:00:00Z'})]);
 assert.equal(out.events[0].ends_at, '2026-11-15T16:59:00.000Z');
 assert.equal(out.dropped.DATE_INVALID, 2);
});
test('trùng khóa: cùng tên khác chữ hoa và cùng giờ -> loại; giờ khác -> giữ', () => {
 const out = run([row(), row({title: 'LỄ HỘI ĐÀ NẴNG'}), row({starts_at: '2026-11-15T06:00:00Z'})]);
 assert.equal(out.kept, 2);
 assert.equal(out.dropped.DUPLICATE, 1);
 assert.notEqual(out.events[0].starts_at, out.events[1].starts_at);
});
test('lô đầu vào: rỗng và nhiều hàng lỗi -> không tạo sự kiện; hàng hợp lệ cuối vẫn được xử lý', () => {
 assert.deepEqual(run([]), {events: [], dropped: {}, kept: 0, input: 0});
 const bad = Array.from({length: 200}, () => row({source_url: null}));
 const empty = run(bad);
 assert.equal(empty.kept, 0);
 assert.equal(empty.dropped.SOURCE_NOT_ALLOWED, bad.length);
 const mixed = run([...bad, row()]);
 assert.equal(mixed.kept, 1);
 assert.equal(mixed.dropped.SOURCE_NOT_ALLOWED, bad.length);
 assert.equal(mixed.input, mixed.kept + mixed.dropped.SOURCE_NOT_ALLOWED);
 assert.equal(mixed.events[0].title, row().title);
 assert.deepEqual(eventsFromPosts(null, {now}), {events: [], dropped: {}, kept: 0, input: 0, per_week: {}});
});
