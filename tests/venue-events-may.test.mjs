// 13/12 M5 (TĐH): sự kiện Đà Nẵng đọc trên mây. Ca có ngày, thiếu ngày, bài tổng hợp, đã qua ngày, ảnh nổi bật, lật hết trang, 429 dừng.
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, stat, utimes, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {eventsFromPosts, extractEventFromPost} from '../lib/venue-events.mjs';
import {runEventPhotoJob} from '../scripts/danang-landmark-photo-job.mjs';
import {readPortalPosts, runVenueEventsFetch, postsUrl} from '../scripts/venue-events-fetch.mjs';

const NOW = Date.parse('2026-12-13T10:00:00+07:00');
const IMG = 'https://danangfantasticity.com/wp-content/uploads/2026/12/tuan-phim-duc-kinofest-nam-2026.jpg';
const post = (o) => ({id: 1, date: '2026-12-07T10:00:00', link: 'https://danangfantasticity.com/kinofest-tuan-phim-duc-tai-da-nang/', title: {rendered: 'KinoFest – Tuần phim Đức tại Đà Nẵng'},
 content: {rendered: '<p>Lễ Khai mạc KINOFEST sẽ diễn ra vào lúc 18:00 ngày 16/12/2026 tại Rạp Lê Độ, chiếu phim miễn phí.</p>'}, jetpack_featured_media_url: IMG, ...o});

describe('sự kiện có ngày, thiếu ngày, tổng hợp, đã qua', () => {
 it('có ngày thật: giữ, ngày 16/12, ảnh nổi bật đứng đầu', () => {
  const r = eventsFromPosts([post({})], {now: NOW});
  assert.equal(r.kept, 1);
  assert.equal(r.events[0].starts_at.slice(0, 10), '2026-12-15'); // 16/12 00:00 giờ VN = 15/12 17:00Z
  assert.equal(r.events[0].photo_candidates[0].url, IMG);
  assert.equal(r.events[0].source_url, post({}).link);
 });
 it('thiếu ngày thật: loại, không đoán', () => {
  const r = eventsFromPosts([post({content: {rendered: '<p>Chương trình triển lãm sẽ diễn ra tại sân bay, mời du khách ghé thăm.</p>'}})], {now: NOW});
  assert.equal(r.kept, 0); assert.equal(r.dropped.NO_EVENT_DATE, 1);
 });
 it('bài tổng hợp: loại', () => {
  for (const t of ['Hội An cuối năm 2026 – Trải nghiệm di sản từ bảo tàng đến phố cổ', 'Lễ hội, sự kiện dịp Tết Dương lịch tại Đà Nẵng', 'Những sự kiện nổi bật tháng 12 ở Đà Nẵng']) {
   const out = extractEventFromPost(post({title: {rendered: t}, content: {rendered: '<p>Lễ hội diễn ra từ ngày 20/12/2026 đến ngày 23/12/2026.</p>'}}));
   assert.equal(out.reason, 'ROUNDUP_POST', t);
  }
 });
 it('một sự kiện thật có chữ "lễ hội" trong tên không bị coi là tổng hợp', () => {
  assert.ok(extractEventFromPost(post({title: {rendered: 'Lễ hội Chào năm mới Đà Nẵng'}, content: {rendered: '<p>Lễ hội diễn ra từ ngày 20/12/2026 đến ngày 23/12/2026.</p>'}})).row);
 });
 it('đã qua ngày: tự rơi', () => {
  const r = eventsFromPosts([post({content: {rendered: '<p>Chương trình diễn ra ngày 01/12/2026 tại Công viên.</p>'}})], {now: NOW});
  assert.equal(r.kept, 0); assert.equal(r.dropped.ALREADY_ENDED, 1);
 });
 it('Điều 0: quảng cáo thương hiệu ở khu cách ly sân bay bị loại', () => {
  const out = extractEventFromPost(post({title: {rendered: 'Không Gian Trưng Bày CHANEL – Chào Đón Mùa Lễ Hội Đầy Sắc Màu Tại Lotte Duty Free – Cửa Hàng Sân Bay Quốc Tế Đà Nẵng'}, content: {rendered: '<p>Sự kiện diễn ra từ ngày 04/11/2026 đến ngày 30/12/2026.</p>'}}));
  assert.equal(out.reason, 'NOT_FOR_LOCALS');
 });
 it('triển lãm, trưng bày ở bảo tàng không bị coi là quảng cáo (M2 13/12)', () => {
  for (const t of ['Không gian trưng bày gốm Chăm tại Bảo tàng Đà Nẵng', 'Trưng bày bộ sưu tập tranh Đông Hồ tại Bảo tàng Mỹ thuật Đà Nẵng']) {
   assert.ok(extractEventFromPost(post({title: {rendered: t}, content: {rendered: '<p>Triển lãm diễn ra từ ngày 20/12/2026 đến ngày 23/12/2026.</p>'}})).row, t);
  }
 });
 it('thiếu ảnh nổi bật thì lấy og:image của chính bài', () => {
  const og = 'https://danangfantasticity.com/wp-content/uploads/2026/12/kinofest-tuan-phim-duc-tai-da-nang-01.jpg';
  const r = eventsFromPosts([post({jetpack_featured_media_url: '', yoast_head_json: {og_image: [{url: og}]}})], {now: NOW});
  assert.equal(r.events[0].photo_candidates[0].url, og);
 });
 it('không có ảnh nào thì không bịa ảnh', () => {
  const r = eventsFromPosts([post({jetpack_featured_media_url: ''})], {now: NOW});
  assert.equal(r.events[0].photo_candidates, undefined);
 });
 it('ảnh nổi bật ngoài nguồn cho phép thì không nhận', () => {
  const r = eventsFromPosts([post({jetpack_featured_media_url: 'https://evil.example/x.jpg'})], {now: NOW});
  assert.equal(r.events[0].photo_candidates, undefined);
 });
});

const fakeFetch = (pages, status = 200) => { const calls = []; const fn = async url => { calls.push(url); const p = +new URL(url).searchParams.get('page');
 return {status: typeof status === 'function' ? status(p) : status, headers: {get: n => n === 'x-wp-totalpages' ? String(pages.length) : null}, json: async () => pages[p - 1] ?? []}; }; fn.calls = calls; return fn; };

describe('đọc nguồn trên mây', () => {
 it('lật hết trang theo X-WP-TotalPages, danh mục 167, cửa sổ 45 ngày', async () => {
  const f = fakeFetch([[post({id: 1})], [post({id: 2})], [post({id: 3})]]);
  const r = await readPortalPosts({now: NOW, fetchFn: f, delayMs: 0});
  assert.equal(r.posts.length, 3); assert.equal(r.requests, 3);
  const u = new URL(f.calls[0]); assert.equal(u.searchParams.get('categories'), '167'); assert.equal(u.searchParams.get('after'), '2026-10-29T03:00:00');
  assert.match(postsUrl({page: 1, after: 'x'}), /jetpack_featured_media_url/);
 });
 it('429 thì dừng, không ghi hộp thư, giữ bản cũ', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ev-'));
  await writeFile(join(dir, 'latest.json'), '{"file":"su-kien-2026-12-09.json"}');
  await assert.rejects(runVenueEventsFetch({inboxDir: dir, now: NOW, fetchFn: fakeFetch([[post({})]], 429), delayMs: 0}), /SOURCE_BLOCKED_429/);
  assert.equal(JSON.parse(await readFile(join(dir, 'latest.json'), 'utf8')).file, 'su-kien-2026-12-09.json');
 });
 it('0 bài là LỖI, không ghi đè', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ev-'));
  await assert.rejects(runVenueEventsFetch({inboxDir: dir, now: NOW, fetchFn: fakeFetch([[]]), delayMs: 0}), /SOURCE_ZERO_POSTS/);
  assert.deepEqual(await readdir(dir), []);
 });
 it('ghi đúng khuôn job đọc, gỡ tệp cũ', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ev-'));
  await writeFile(join(dir, 'su-kien-2026-12-09.json'), '{}');
  const r = await runVenueEventsFetch({inboxDir: dir, now: NOW, fetchFn: fakeFetch([[post({})]]), delayMs: 0});
  assert.equal(r.file, 'su-kien-2026-12-13.json');
  assert.deepEqual((await readdir(dir)).sort(), ['latest.json', 'su-kien-2026-12-13.json']);
  const raw = JSON.parse(await readFile(join(dir, r.file), 'utf8'));
  assert.equal(raw.schema, 'danang-portal-posts-raw-v1'); assert.equal(raw.posts.length, 1);
 });
});

describe('ảnh sự kiện dựng mỗi vòng mây', () => {
 it('ảnh đã có từ đúng bài thì dùng lại, không gọi nguồn, giữ giờ của sổ ảnh', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ev-'));
  const [ev] = eventsFromPosts([post({})], {now: NOW}).events, file = 'state/cloud/images/danang/0123456789.webp';
  await mkdir(join(root, 'state/cloud/images/danang'), {recursive: true}); await mkdir(join(root, 'state/out'), {recursive: true});
  await writeFile(join(root, file), 'RIFF0000WEBP'); await writeFile(join(root, 'state/out/venue-events.json'), JSON.stringify({events: [ev]}));
  const so = join(root, 'state/cloud/images/danang-landmark-ledger.json'), cu = new Date(NOW - 3 * 86400000);
  await writeFile(so, JSON.stringify({records: [{id: 'cau-rong'}], venues: [], brands: [], misses: [], events: [{event_id: ev.id, source_url: ev.source_url, source_image_url: IMG, file, width: 480, height: 320, source_width: 1920, source_height: 1280, status: 'ACTIVE', aiGenerated: false}]}));
  await utimes(so, cu, cu);
  let goi = 0;
  const r = await runEventPhotoJob({root, now: NOW, fetchImpl: async () => { goi++; throw Error('khong duoc goi'); }});
  assert.equal(r.event_photos, 1); assert.equal(goi, 0);
  assert.equal(JSON.parse(await readFile(so, 'utf8')).records.length, 1);
  assert.ok(Math.abs((await stat(so)).mtimeMs - cu.getTime()) < 2000);
 });
 it('bài khác của cùng sự kiện có ảnh to hơn thì mượn, ghi đúng bài có ảnh; sự kiện khác thì không', () => {
  const to = 'https://danangfantasticity.com/wp-content/uploads/2026/12/kinofest-tuan-phim-duc-tai-da-nang-01.jpg', khac = 'https://danangfantasticity.com/wp-content/uploads/2026/12/khac.jpg';
  const ngay = post({title: {rendered: 'Tuần phim Đức – KINOFEST 2026: Điểm hẹn điện ảnh tháng 12 tại Đà Nẵng'}, link: 'https://danangfantasticity.com/tuan-phim-duc-kinofest-2026/'});
  const anh = post({content: {rendered: '<p>Khán giả xem phim miễn phí.</p>'}, jetpack_featured_media_url: to});
  const la = post({title: {rendered: 'Tuần phim Hàn Quốc tại Đà Nẵng'}, link: 'https://danangfantasticity.com/tuan-phim-han/', content: {rendered: '<p>Khán giả xem phim miễn phí.</p>'}, jetpack_featured_media_url: khac});
  const c = eventsFromPosts([la, anh, ngay], {now: NOW}).events[0].photo_candidates;
  assert.deepEqual(c.map(x => x.url), [IMG, to]);
  assert.equal(c[1].page_url, anh.link); assert.equal(c[0].page_url, undefined);
 });
});

it('13/12 thẻ sự kiện: tên bỏ lời dẫn của bài báo, giờ, vé, địa điểm đọc từ bài gốc; bài không ghi thì không có mục đó', async () => {
 const {extractEventFacts, normalizeVenueEvents} = await import('../lib/venue-events.mjs');
 assert.deepEqual(extractEventFacts('<p>diễn ra trong khung giờ 14:00 – 21:00.</p><li>Địa điểm: Khách sạn Courtyard, Lối vào khách sạn</li><li>Miễn phí vào cửa</li>'), {address: 'Khách sạn Courtyard', hours: '14:00–21:00', ticket: 'Miễn phí vào cửa'});
 assert.deepEqual(extractEventFacts('<li>Đại nhạc hội: 19h30–22h00, thứ Bảy, ngày 19/12/2026.</li><li>Địa điểm: Công viên Biển Đông, phường An Hải, thành phố Đà Nẵng.</li><p>Chương trình mở cửa tự do, ngoại trừ các khu vực Zone 1 và VIP.</p><li>Tổng đài: 198 (miễn phí)</li>'), {address: 'Công viên Biển Đông, phường An Hải', hours: '19:30–22:00 ngày 19/12', ticket: 'Vào tự do, Zone và VIP cần vé'});
 assert.deepEqual(extractEventFacts('<p>Có 8 suất, không thu vé. Địa điểm tổ chức là Rạp Lê Độ, số 46 Trần Phú, phường Hải Châu, thành phố Đà Nẵng.</p><p>Các suất chiếu buổi tối đều dự kiến bắt đầu lúc 19h00.</p>'), {address: 'Rạp Lê Độ, số 46 Trần Phú, phường Hải Châu', hours: 'Suất tối 19:00', ticket: 'Miễn phí vào cửa'});
 assert.deepEqual(extractEventFacts('<p>Giá vé: từ 200.000 đồng.</p>'), {ticket: 'Vé từ 200.000 đồng'});
 assert.deepEqual(extractEventFacts('<p>Lễ hội vui. Tổng đài 198 (miễn phí). Địa điểm: Đà Nẵng, Việt Nam</p>'), {});
 const now = Date.parse('2026-12-13T10:00:00Z'), goc = {starts_at: '2026-12-18', ends_at: '2026-12-19', source_url: 'https://danangfantasticity.com/y-fest/'};
 const [a] = normalizeVenueEvents([{...goc, title: 'Tất tần tật về Viettel Y-Fest Đà Nẵng 2026', address: 'Công viên Biển Đông', hours: '19:30–22:00', ticket: 'Vào tự do'}], {now}).events;
 assert.equal(a.title, 'Viettel Y-Fest Đà Nẵng 2026'); assert.equal(a.address, 'Công viên Biển Đông'); assert.equal(a.selection_reason, '19:30–22:00 · Vào tự do');
 const [b] = normalizeVenueEvents([{...goc, title: 'Lễ hội Đà Nẵng'}], {now}).events;
 assert.equal('address' in b, false); assert.equal(b.selection_reason, 'Giờ và vé xem ở bài gốc');
});
