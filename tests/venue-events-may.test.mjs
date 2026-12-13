// 13/12 M5 (TĐH): sự kiện Đà Nẵng đọc trên mây. Ca có ngày, thiếu ngày, bài tổng hợp, đã qua ngày, ảnh nổi bật, lật hết trang, 429 dừng.
import {describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, readdir, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {eventsFromPosts, extractEventFromPost} from '../lib/venue-events.mjs';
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
