import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {extractWindow, extractEventFromPost, eventsFromPosts, plainText} from '../lib/venue-events.mjs';
import {runVenueEventsJob} from '../scripts/venue-events-job.mjs';

const now = Date.parse('2026-11-14T05:00:00Z');
const post = (title, content, date = '2026-11-13T10:00:00', link = 'https://danangfantasticity.com/bai-viet/') => ({title: {rendered: title}, content: {rendered: '<p>' + content + '</p>'}, date, link});
test('khoảng ngày trong chữ: "từ ngày 18 đến 30/11/2026" và "22-23/11"; bỏ năm kỷ niệm (2005, 1945)', () => {
 assert.deepEqual(extractWindow('chuỗi hoạt động từ ngày 18 đến 30/11/2026 tại các bảo tàng', '2026-11-13T10:00:00'), {start_date: '2026-11-18', end_date: '2026-11-30', basis: 'range'});
 assert.deepEqual(extractWindow('diễn ra ngày 22-23/11 tại Mỹ Sơn', '2026-11-13T10:00:00'), {start_date: '2026-11-22', end_date: '2026-11-23', basis: 'range'});
 assert.equal(extractWindow('kỷ niệm 21 năm (23/11/2005 – 23/11/2026) nhân dịp', '2026-11-13T10:00:00')?.start_date !== '2005-11-23', true);
 assert.equal(extractWindow('Sắc lệnh số 65 ngày 23/11/1945', '2026-11-13T10:00:00'), null);
});
test('ngày đơn "ngày 15/11" nhận; số không phải ngày (31/02, 5/13) và hạn nộp bài bị bỏ', () => {
 assert.equal(extractWindow('Lễ hội diễn ra vào ngày 15/11 tại cầu Rồng', '2026-11-13T10:00:00').start_date, '2026-11-15');
 assert.equal(extractWindow('ngày 31/02 và 5/13', '2026-11-13T10:00:00'), null);
 assert.equal(extractWindow('Giải thưởng tiếp tục nhận tác phẩm đến hết ngày 30-11-2026', '2026-11-13T10:00:00'), null);
});
test('bài đời sống không có từ sự kiện -> NO_EVENT_WORD; có sự kiện nhưng không ngày -> NO_EVENT_DATE; tiêu đề nêu năm sau -> không lấy ngày thân bài', () => {
 assert.equal(extractEventFromPost(post('Hành trình ẩm thực', 'Ăn gì ở Đà Nẵng mùa đông')).reason, 'NO_EVENT_WORD');
 assert.equal(extractEventFromPost(post('Lễ hội mới', 'Lễ hội sẽ được tổ chức sớm')).reason, 'NO_EVENT_DATE');
 assert.equal(extractEventFromPost(post('Lễ hội Bà Thu Bồn năm 2027', 'Lễ hội tổ chức theo quy mô lớn, họp ngày 14/11')).reason, 'NO_EVENT_DATE');
});
test('eventsFromPosts: sự kiện đã kết thúc bị loại, thống kê theo tuần, vị trí chỉ lấy khi ngắn và không phải câu', () => {
 const posts = [post('Lễ hội ánh sáng Đà Nẵng', 'Lễ hội diễn ra từ ngày 20 đến 22/11/2026 tại Cầu Rồng.'), post('Triển lãm cũ', 'Triển lãm từ ngày 1 đến 5/11/2026 tại bảo tàng.'), post('Hội chợ', 'Hội chợ ngày 21/11/2026 tại trung tâm tổ chức nhiều hoạt động vui chơi giải trí cho cả nhà nhé.')];
 const out = eventsFromPosts(posts, {now});
 assert.equal(out.kept, 2); assert.equal(out.dropped.ALREADY_ENDED, 1);
 assert.equal(out.events.find(e => e.title.startsWith('Lễ hội')).location, 'Cầu Rồng');
 assert.equal(out.events.find(e => e.title === 'Hội chợ').location, null);
 assert.equal(Object.values(out.per_week).reduce((a, b) => a + b, 0), 2);
 for (const e of out.events) { assert.equal(e.source_type, 'gov_portal'); assert.ok(e.usage_right); }
});
test('ngày kết thúc chỉ có ngày = hết ngày đó (23:59), plainText giải mã thực thể', () => {
 const e = eventsFromPosts([post('Lễ hội Một', 'diễn ra từ ngày 20 đến 22/11/2026')], {now}).events[0];
 assert.equal(e.ends_at, '2026-11-22T16:59:00.000Z');
 assert.equal(plainText('<b>A &#8211; B</b>&nbsp;&amp; C'), 'A – B & C');
});
test('job: đọc latest.json -> venue-events.json; thiếu inbox -> NEEDS_DATA, không bịa', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'vej-'));
 try {
  await writeFile(join(dir, 'latest.json'), JSON.stringify({file: 'p.json'}));
  await writeFile(join(dir, 'p.json'), JSON.stringify({source: 'https://danangfantasticity.com/', readAt: '2026-11-14T00:00:00Z', posts: [post('Lễ hội ánh sáng Đà Nẵng', 'diễn ra từ ngày 20 đến 22/11/2026')]}));
  const out = join(dir, 'out', 'v.json'), r = await runVenueEventsJob({inboxDir: dir, outFile: out, now});
  assert.equal(r.status, 'READY'); assert.equal(JSON.parse(await readFile(out, 'utf8')).kept, 1);
  const missing = await runVenueEventsJob({inboxDir: join(dir, 'none'), outFile: out, now});
  assert.equal(missing.status, 'NEEDS_DATA'); assert.deepEqual(missing.events, []);
 } finally { await rm(dir, {recursive: true, force: true}); }
});