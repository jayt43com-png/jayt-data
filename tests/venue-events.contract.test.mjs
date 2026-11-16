import test from 'node:test';
import assert from 'node:assert/strict';
import {parseLocal, normalizeVenueEvents, plainText, extractWindow, extractEventFromPost, eventsFromPosts} from '../lib/venue-events.mjs';

const now = Date.parse('2026-11-14T05:00:00Z');
const row = {title: 'Lễ hội Đà Nẵng', starts_at: '2026-11-15', source_url: 'https://danangfantasticity.com/event'};
const post = {title: 'Lễ hội Đà Nẵng', content: 'Diễn ra ngày 15/11/2026 tại Cầu Rồng.', date: '2026-11-13T10:00:00Z', link: row.source_url};

test('parseLocal: ngày Việt Nam hợp lệ -> thời điểm UTC', () => {
 assert.equal(parseLocal('15/11/2026 12:00'), Date.parse('2026-11-15T05:00:00Z'));
});
test('parseLocal: ngày không tồn tại và thiếu -> null', () => {
 assert.equal(parseLocal('29/02/2026'), null);
 assert.equal(parseLocal(null), null);
});
test('normalizeVenueEvents: nguồn hợp lệ -> bằng chứng đúng', () => {
 const out = normalizeVenueEvents([row], {now});
 assert.equal(out.events[0].starts_at, '2026-11-14T17:00:00.000Z');
 assert.equal(out.events[0].source_url, row.source_url);
});
test('normalizeVenueEvents: thiếu nguồn và lô rỗng -> không giữ', () => {
 assert.equal(normalizeVenueEvents([{...row, source_url: null}], {now}).dropped.SOURCE_NOT_ALLOWED, 1);
 assert.deepEqual(normalizeVenueEvents([], {now}).events, []);
});
test('plainText: thẻ và thực thể -> chữ đã giải mã', () => {
 assert.equal(plainText('<b>Đà Nẵng</b> &amp; Hội An'), 'Đà Nẵng & Hội An');
});
test('plainText: đầu vào thiếu và thực thể lạ -> chữ rỗng', () => {
 assert.equal(plainText(null), '');
 assert.equal(plainText('&unknown;'), '');
});
test('extractWindow: khoảng qua năm -> hai ngày đúng', () => {
 assert.deepEqual(extractWindow('từ ngày 31/12/2026 đến 02/01/2027', post.date), {start_date: '2026-12-31', end_date: '2027-01-02', basis: 'range'});
});
test('extractWindow: thiếu ngày đăng và hạn nộp -> null', () => {
 assert.equal(extractWindow('ngày 15/11/2026', ''), null);
 assert.equal(extractWindow('hạn nộp bài đến ngày 15/11/2026', post.date), null);
});
test('extractEventFromPost: bài sự kiện -> hàng có ngày và vị trí', () => {
 const {row: event} = extractEventFromPost(post);
 assert.equal(event.starts_at, '2026-11-15');
 assert.equal(event.location, 'Cầu Rồng');
});
test('extractEventFromPost: thiếu nội dung hoặc ngày -> lý do riêng', () => {
 assert.equal(extractEventFromPost({...post, content: ''}).reason, 'EMPTY_POST');
 assert.equal(extractEventFromPost({...post, date: ''}).reason, 'NO_EVENT_DATE');
});
test('eventsFromPosts: bài hợp lệ -> sự kiện và tuần tương ứng', () => {
 const out = eventsFromPosts([post], {now});
 assert.equal(out.events[0].title, post.title);
 assert.deepEqual(out.per_week, {'2026-W46': 1});
});
test('eventsFromPosts: nhiều bài lỗi và bài hợp lệ cuối -> tiếp tục xử lý', () => {
 const bad = Array.from({length: 100}, () => ({...post, link: null}));
 const out = eventsFromPosts([...bad, post], {now});
 assert.equal(out.dropped.SOURCE_NOT_ALLOWED, bad.length);
 assert.equal(out.kept, 1);
 assert.equal(eventsFromPosts([], {now}).kept, 0);
});
