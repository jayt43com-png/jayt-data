import test from 'node:test';
import assert from 'node:assert/strict';
import {parseMetizPosters, imageSize, posterEntry, METIZ_SCHEDULE} from '../scripts/cinema-poster-registry.mjs';
import {pickCinemaPoster} from '../lib/image-picker.mjs';

const html = `<a href="#"><img src="https://admin.metiz.vn/Fileuploads/images/poster/a.jpg" alt=""></a></div></div>
 <div class="x"><h4 class="mb-10">  B&#205; K&#205;P LUY&#7878;N C&#431;&#7898;P (T18) </h4>
 <a href="#"><img src="https://evil.example/x.jpg"></a><h4>NO</h4>
 <a href="#"><img src="https://admin.metiz.vn/Fileuploads/images/poster/b.png" alt=""></a><h4>DEAF (T13)</h4>`;

test('parses film title (entities decoded) and the poster from the cinema own host only', () => {
 assert.deepEqual(parseMetizPosters(html).map(f => f.title), ['BÍ KÍP LUYỆN CƯỚP (T18)', 'DEAF (T13)']);
 assert.ok(parseMetizPosters(html).every(f => f.poster_url.startsWith('https://admin.metiz.vn/')));
});
test('reads PNG and JPEG sizes and returns null for unknown bytes', () => {
 const png = Buffer.alloc(32); png.writeUInt32BE(0x89504e47, 0); png.writeUInt32BE(350, 16); png.writeUInt32BE(495, 20);
 assert.deepEqual(imageSize(png), {width: 350, height: 495});
 const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0xef, 0x01, 0x5e, 0x03, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
 assert.deepEqual(imageSize(jpg), {width: 350, height: 495});
 assert.equal(imageSize(Buffer.from('hello world, not an image')), null);
});
test('entry carries the approval trail and passes pickCinemaPoster; small or landscape images are skipped', () => {
 const now = Date.parse('2026-11-21T04:00:00Z'), film = {title: 'DEAF (T13)', poster_url: 'https://admin.metiz.vn/Fileuploads/images/poster/b.png'};
 const e = posterEntry(film, {width: 700, height: 1000}, 250000, {now});
 assert.equal(e.rights.status, 'APPROVED'); assert.match(e.rights.reviewedBy, /Tổng Điều Hành/u); assert.equal(e.aiGenerated, false); assert.equal(e.sourceUrl, METIZ_SCHEDULE);
 const picked = pickCinemaPoster('DEAF (T13)', {schema: 'jayt-image-registry-v1', images: [e]}, {now});
 assert.equal(picked.url, film.poster_url);
 assert.equal(pickCinemaPoster('OTHER FILM', {schema: 'jayt-image-registry-v1', images: [e]}, {now}), null);
 assert.equal(posterEntry(film, {width: 200, height: 300}, 9000, {now}), null);
 assert.equal(posterEntry(film, {width: 1280, height: 720}, 90000, {now}), null);
 assert.equal(posterEntry(film, null, 100, {now}), null);
});
test('stale entry (> 30 days) is not picked', () => {
 const now = Date.parse('2026-11-21T04:00:00Z'), e = posterEntry({title: 'A', poster_url: 'https://admin.metiz.vn/p.jpg'}, {width: 700, height: 1000}, 250000, {now});
 assert.equal(pickCinemaPoster('A', {schema: 'jayt-image-registry-v1', images: [e]}, {now: now + 31 * 86400000}), null);
});
