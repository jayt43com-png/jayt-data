import test from 'node:test';
import assert from 'node:assert/strict';
import {normalizeVenueEvents, parseLocal} from '../lib/venue-events.mjs';

const now = Date.parse('2026-11-14T05:00:00Z');
const row = (extra = {}) => ({title: 'Lễ hội pháo hoa quốc tế Đà Nẵng', starts_at: '15/11/2026 20:00', ends_at: '16/11/2026 22:00', location: 'Cầu Rồng', source_url: 'https://danangfantasticity.com/su-kien/le-hoi', ...extra});
test('parseLocal: ngày giờ Việt Nam; ngày không tồn tại hoặc sai định dạng -> null', () => {
 assert.equal(parseLocal('15/11/2026 20:00'), Date.parse('2026-11-15T20:00:00+07:00'));
 assert.equal(parseLocal('2026-11-15'), Date.parse('2026-11-15T00:00:00+07:00'));
 assert.equal(parseLocal('2026-11-15T13:00:00Z'), Date.parse('2026-11-15T13:00:00Z'));
 for (const bad of ['31/02/2026', 'mai', '', null, '2026-13-01']) assert.equal(parseLocal(bad), null, String(bad));
});
test('sự kiện hợp lệ -> hàng bằng chứng đủ nguồn, quyền dùng, hạn kiểm 72 giờ', () => {
 const out = normalizeVenueEvents([row()], {now});
 assert.equal(out.kept, 1); const e = out.events[0];
 assert.equal(e.status, 'verified'); assert.equal(e.source_type, 'gov_portal'); assert.ok(e.usage_right); assert.equal(e.starts_at, '2026-11-15T13:00:00.000Z');
 assert.equal(Date.parse(e.expires_at) - Date.parse(e.verified_at), 72 * 3600000);
});
test('loại và đếm: nguồn lạ, ngày sai, đã kết thúc, quá 30 ngày, tiêu đề rỗng, trùng', () => {
 const out = normalizeVenueEvents([row(), row(), row({source_url: 'https://facebook.com/x'}), row({starts_at: 'mai'}), row({ends_at: '10/11/2026', starts_at: '09/11/2026'}),
  row({starts_at: '01/01/2027', ends_at: '02/01/2027'}), row({title: 'Sự kiện'}), row({source_url: 'http://danangfantasticity.com/x'})], {now});
 assert.equal(out.kept, 1);
 assert.deepEqual(out.dropped, {DUPLICATE: 1, SOURCE_NOT_ALLOWED: 2, DATE_INVALID: 1, ALREADY_ENDED: 1, BEYOND_HORIZON: 1, TITLE_INVALID: 1});
});
test('không bịa: thiếu giờ kết thúc -> kết thúc = bắt đầu (tối thiểu 1 giờ); đầu vào không phải mảng -> ném lỗi', () => {
 const e = normalizeVenueEvents([row({ends_at: undefined})], {now}).events[0];
 assert.equal(Date.parse(e.ends_at) - Date.parse(e.starts_at), 3600000);
 assert.throws(() => normalizeVenueEvents(null, {now}), /VENUE_EVENTS_INPUT_INVALID/);
 assert.deepEqual(normalizeVenueEvents([], {now}), {events: [], dropped: {}, kept: 0, input: 0});
});