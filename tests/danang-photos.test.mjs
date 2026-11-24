import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {danangLandmarksBlock, venueImages, photoImage} from '../lib/danang-photo-block.mjs';
import {pickCommons, toLandscape, runLandmarkPhotoJob} from '../scripts/danang-landmark-photo-job.mjs';

const record = extra => ({id: 'cau-rong', name: 'Cầu Rồng', file: 'state/cloud/images/danang/aaaaaaaaaa.webp', width: 480, height: 320, credit: 'Tác giả A', license: 'CC BY-SA 4.0', source_url: 'https://commons.wikimedia.org/wiki/File:A.jpg', aiGenerated: false, status: 'ACTIVE', ...extra});

test('khối ảnh địa danh: bản ghi đủ nguồn, tác giả, giấy phép được giữ; thiếu hoặc do AI thì bị bỏ', () => {
 const out = danangLandmarksBlock({records: [record(), record({id: 'a', aiGenerated: true}), record({id: 'b', credit: ''}), record({id: 'c', license: undefined}),
  record({id: 'd', source_url: 'http://x.vn/a'}), record({id: 'e', file: '../x.webp'}), record({id: 'f', status: 'MISSING'}), record({id: 'g', name: '<b>x</b>'})]});
 assert.equal(out.length, 1); assert.deepEqual(out[0].image, {src: '/img/aaaaaaaaaa.webp', width: 480, height: 320, credit: 'Tác giả A', license: 'CC BY-SA 4.0', source_url: 'https://commons.wikimedia.org/wiki/File:A.jpg'});
 assert.deepEqual(danangLandmarksBlock(undefined), []);
});
test('ảnh quán chính thức gắn theo mã dòng thực đơn; tên tệp phải là 10 ký tự hex băm nội dung', () => {
 const ledger = {venues: [{...record({file: 'state/cloud/images/danang/bbbbbbbbbb.webp'}), menu_id: 'menu:a'}, {...record({file: 'state/cloud/images/danang/venue-x.webp'}), menu_id: 'menu:b'}]};
 const map = venueImages(ledger); assert.ok(map.get('menu:a')); assert.equal(map.has('menu:b'), false); assert.equal(photoImage(null, 'venue'), null);
});
const page = (title, license, extra = {}) => ({title, imageinfo: [{width: 3000, height: 2000, thumburl: 'https://thumb.wikimedia.org/x.jpg', url: 'https://upload.wikimedia.org/x.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/' + title,
 extmetadata: {LicenseShortName: {value: license}, Artist: {value: '<a>Tác giả</a>'}}, ...extra}]});
test('chọn Commons: đúng từ khóa tên tệp, giấy phép tự do, ngang, có tác giả', () => {
 assert.equal(pickCommons([page('File:Cầu Rồng.jpg', 'CC BY-SA 4.0')], ['cau rong']).author, 'Tác giả');
 assert.equal(pickCommons([page('File:Ice Speedway.jpg', 'CC BY-SA 4.0')], ['cau rong']), null, 'sai chủ đề');
 assert.equal(pickCommons([page('File:Cầu Rồng.jpg', 'All rights reserved')], ['cau rong']), null, 'giấy phép không tự do');
 assert.equal(pickCommons([page('File:Cầu Rồng.jpg', 'CC0', {width: 800, height: 2000})], ['cau rong']), null, 'ảnh dọc/nhỏ');
 assert.equal(pickCommons([page('File:Cầu Rồng.jpg', 'CC0')], []), null, 'không có từ khóa thì không chọn bừa');
});
test('toLandscape: vừa 60KB thì dừng, quá lớn thì lỗi', async () => {
 const webp = n => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(n)]);
 assert.ok((await toLandscape(Buffer.from('x'), async () => webp(100))).length <= 61440);
 await assert.rejects(toLandscape(Buffer.from('x'), async () => webp(70000)), /PHOTO_TOO_LARGE/);
});
test('job: ghi sổ có tác giả/giấy phép, địa danh không có kết quả vào misses, ảnh quán khác máy chủ trang bị từ chối', async () => {
 const root = await mkdtemp(join(tmpdir(), 'lm-')); await mkdir(join(root, 'data/danang'), {recursive: true});
 await writeFile(join(root, 'data/danang/landmark-photos.json'), JSON.stringify({landmarks: [{id: 'cau-rong', name: 'Cầu Rồng', query: 'q', title_keywords: ['cau rong']}, {id: 'none', name: 'Không', query: 'z', title_keywords: ['zzz']}],
  official_venues: [{menu_id: 'menu:x', slug: 'x', image_url: 'https://cdn.evil.vn/a.png', page_url: 'https://x.vn/', credit: 'X', license: 'L'}]}));
 const fetchImpl = async url => String(url).includes('w/api.php') ? {status: 200, json: async () => ({query: {pages: {1: page('File:Cầu Rồng.jpg', 'CC BY-SA 4.0')}}})}
  : {status: 200, headers: {get: () => 'image/jpeg'}, arrayBuffer: async () => new ArrayBuffer(4)};
 const out = await runLandmarkPhotoJob({root, fetchImpl, run: async () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(50)]), pause: async () => {}});
 assert.equal(out.photos, 1); assert.equal(out.venue_photos, 0); assert.deepEqual(out.misses.map(m => m.reason).sort(), ['NO_LICENSED_LANDSCAPE_FILE', 'VENUE_PHOTO_HOST_MISMATCH']);
 const ledger = JSON.parse(await readFile(join(root, 'state/cloud/images/danang-landmark-ledger.json'), 'utf8'));
 assert.equal(ledger.records[0].credit, 'Tác giả'); assert.equal(ledger.records[0].aiGenerated, false); assert.match(ledger.records[0].license, /CC BY-SA/);
});
