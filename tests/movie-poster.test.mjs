import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parseMetizShowtimes} from '../lib/metiz-showtimes.mjs';
import {movieShowtimesBlock} from '../lib/movie-showtimes-block.mjs';
import {posterHost, toPoster, fold, runMoviePosterJob, posterByTitle, dropUnservedPosters} from '../scripts/movie-poster-job.mjs';

const html = poster => `<div>${poster ? `<a href="#"><img src="${poster}" alt=""></a>` : ''}</div><h4 class="mb-10">PHIM MỘT (P)</h4>
<button onclick="x?f=2D" class="ticket-btn showtime-slot"><div class="t">20:00</div><div class="r">Phòng 1</div></button>`;
const NOW = Date.parse('2026-11-23T03:00:00Z');

test('metiz: lấy poster ngay trước tiêu đề phim; không có thì không có trường', () => {
 const a = parseMetizShowtimes(html('https://admin.metiz.vn/Fileuploads/images/poster/a.jpg'), '2026-11-23');
 assert.equal(a[0].poster_url, 'https://admin.metiz.vn/Fileuploads/images/poster/a.jpg');
 assert.equal('poster_url' in parseMetizShowtimes(html(null), '2026-11-23')[0], false);
});
test('chỉ tải từ hai máy chủ của rạp, https, không cổng, không tài khoản', () => {
 assert.ok(posterHost('https://admin.metiz.vn/a.jpg')); assert.ok(posterHost('https://media.lottecinemavn.com/a.jpg'));
 for (const bad of ['http://admin.metiz.vn/a.jpg', 'https://evil.example/a.jpg', 'https://admin.metiz.vn:8443/a.jpg', 'https://u:p@admin.metiz.vn/a.jpg', 'javascript:1', 'x']) assert.equal(posterHost(bad), null, bad);
});
test('toPoster: dừng ở chất lượng đầu tiên vừa 20KB; quá lớn ở mọi mức thì báo lỗi', async () => {
 const webp = n => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(n)]);
 assert.equal((await toPoster(Buffer.from('x'), async args => webp(args.includes('62') ? 1000 : 70000))).length, 1004);
 await assert.rejects(toPoster(Buffer.from('x'), async () => webp(70000)), /POSTER_TOO_LARGE/);
});
test('job: tải một lần, ghi sổ có nguồn, gắn poster vào phim, phim không có nguồn thì không có poster', async () => {
 const root = await mkdtemp(join(tmpdir(), 'poster-')); await mkdir(join(root, 'state/out'), {recursive: true});
 const movie = (title, poster_url) => ({title, rating: null, slots: [{time: '20:00', room: null, format: null}], ...(poster_url ? {poster_url} : {})});
 await writeFile(join(root, 'state/out/movie-showtimes.json'), JSON.stringify({observed_at: new Date(NOW).toISOString(), cinemas: [{cinema_id: 'metiz-danang', name: 'Metiz', source_url: 'https://metiz.vn/x', booking_url: 'https://metiz.vn/y',
  days: [{date: '2026-11-23', movies: [movie('A', 'https://admin.metiz.vn/a.jpg'), movie('Phim Lotte'), movie('Không nguồn')]}]}]}));
 let calls = 0;
 const fetchImpl = async () => { calls++; return {status: 200, headers: {get: () => 'image/jpeg'}, arrayBuffer: async () => new ArrayBuffer(8)}; };
 const run = async () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(100)]);
 const lotte = new Map([[fold('Phim Lotte'), 'https://media.lottecinemavn.com/p.jpg']]);
 const stats = await runMoviePosterJob({root, now: NOW, fetchImpl, run, lotte});
 assert.deepEqual([stats.movies, stats.with_poster, stats.downloaded, stats.no_source, calls], [3, 2, 2, 1, 2]);
 const file = JSON.parse(await readFile(join(root, 'state/out/movie-showtimes.json'), 'utf8')), movies = file.cinemas[0].days[0].movies;
 assert.match(movies[0].poster.src, /^\/img\/[a-f0-9]{10}\.webp$/); assert.equal(movies[0].poster.credit, 'Metiz Cinemas'); assert.equal(movies[1].poster.credit, 'Lotte Cinema Việt Nam'); assert.equal('poster' in movies[2], false);
 const ledger = JSON.parse(await readFile(join(root, 'state/cloud/images/movie-poster-ledger.json'), 'utf8'));
 assert.equal(ledger.records.length, 2); assert.ok(ledger.records.every(r => r.aiGenerated === false && r.bytes <= 20480 && r.license && r.source_url.startsWith('https://')));
 await runMoviePosterJob({root, now: NOW, fetchImpl, run, lotte}); assert.equal(calls, 2, 'chạy lại không tải lại');
});
test('khối snapshot: giữ poster hợp lệ, bỏ poster sai đường dẫn hoặc thiếu nguồn', () => {
 const day = poster => ({observed_at: new Date(NOW).toISOString(), cinemas: [{cinema_id: 'c', name: 'C', source_url: 'https://c.vn/', booking_url: 'https://c.vn/b', days: [{date: '2026-11-23', movies: [{title: 'T', rating: null, poster, slots: [{time: '23:00', room: null, format: null}]}]}]}]});
 const good = {src: '/img/2222222222.webp', width: 400, height: 600, credit: 'Metiz Cinemas'};
 assert.deepEqual(movieShowtimesBlock(day(good), NOW)[0].days[0].movies[0].poster, good);
 for (const bad of [{...good, src: 'https://x.vn/p.webp'}, {...good, src: '/img/../a.webp'}, {...good, credit: ''}, null]) assert.equal('poster' in movieShowtimesBlock(day(bad), NOW)[0].days[0].movies[0], false);
});

test('rạp không đăng ảnh dùng ảnh cùng phim của rạp khác; tên mơ hồ thì không gán', () => {
 const map = new Map([['me min', 'u1'], ['phi vu bong tuyet vang', 'u2'], ['con mat thu ba', 'u3']]);
 assert.equal(posterByTitle(map, 'MẸ MÌN: GIAO KÈO VỚI QUỶ'), 'u1'); assert.equal(posterByTitle(map, 'CON MẮT THỨ BA (PD)'), 'u3');
 assert.equal(posterByTitle(map, 'ĐƠN HÀNG MA ÁM (LT)'), undefined);
 assert.equal(posterByTitle(new Map([['avatar lua', 'a'], ['avatar nuoc', 'b']]), 'AVATAR'), undefined);
});
test('ảnh trang thật chưa trả được thì bỏ trường poster, mỗi ảnh hỏi một lần', async () => {
 const data = {cinemas: [{days: [{movies: [{poster: {src: '/img/aaaaaaaaaa.webp'}}, {poster: {src: '/img/bbbbbbbbbb.webp'}}, {poster: {src: '/img/aaaaaaaaaa.webp'}}, {}]}]}]};
 let calls = 0; const fetchImpl = async url => { calls++; const ok = /aaaa/.test(url); return {status: ok ? 200 : 404, headers: {get: () => ok ? 'image/webp' : 'text/html'}}; };
 assert.deepEqual(await dropUnservedPosters(data, {fetchImpl}), {served: 1, dropped: 1}); assert.equal(calls, 2);
 assert.deepEqual(data.cinemas[0].days[0].movies.map(m => !!m.poster), [true, false, true, false]);
});
test('dropUnservedPosters mặc định hỏi nhánh anh-phim, không hỏi jayt43.com (trang chặn máy GitHub)', async () => {
 const hoi = [], data = {cinemas: [{days: [{movies: [{title: 'A', poster: {src: '/img/0123456789.webp'}}]}]}]};
 await dropUnservedPosters(data, {fetchImpl: async u => { hoi.push(String(u)); return new Response('x', {status: 200, headers: {'content-type': 'image/webp'}}); }});
 assert.deepEqual(hoi, ['https://raw.githubusercontent.com/jayt43com-png/jayt-data/anh-phim/img/0123456789.webp']); assert.ok(data.cinemas[0].days[0].movies[0].poster);
});
