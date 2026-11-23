import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {brandMatcher} from '../lib/danang-photo-block.mjs';
import {runLandmarkPhotoJob} from '../scripts/danang-landmark-photo-job.mjs';

const brand = extra => ({slug: 'phe-la', name: 'Phê La', match: ['phe la'], file: 'state/cloud/images/danang/brand-phe-la.webp', width: 480, height: 320, credit: 'Phê La (phela.vn)', license: 'Ảnh thương hiệu', source_url: 'https://phela.vn/', aiGenerated: false, status: 'ACTIVE', ...extra});

test('thương hiệu: khớp theo tên (không dấu, nguyên từ), mọi chi nhánh dùng chung ảnh', () => {
 const match = brandMatcher({brands: [brand(), brand({slug: 'highlands', match: ['highlands coffee'], file: 'state/cloud/images/danang/brand-highlands.webp'})]});
 assert.equal(match('Phê La - Nguyễn Văn Linh').src, '/img/danang/brand-phe-la.webp');
 assert.equal(match('PHE LA Bạch Đằng').src, '/img/danang/brand-phe-la.webp');
 assert.equal(match('Highlands Coffee Điện Biên Phủ').src, '/img/danang/brand-highlands.webp');
});
test('thương hiệu: quán lẻ, tên chỉ chứa một phần từ, hoặc bản ghi thiếu nguồn/AI thì không có ảnh', () => {
 const match = brandMatcher({brands: [brand(), brand({slug: 'x', match: ['ab'], file: 'state/cloud/images/danang/brand-x.webp'}), brand({slug: 'y', match: ['quan y'], aiGenerated: true, file: 'state/cloud/images/danang/brand-y.webp'}), brand({slug: 'z', match: ['quan z'], credit: '', file: 'state/cloud/images/danang/brand-z.webp'})]});
 for (const name of ['Mì Quảng Bà Mua', 'Cà phê Phe Lanh', 'Quán Y', 'Quán Z', undefined, '']) assert.equal(match(name), null, String(name));
 assert.equal(brandMatcher(undefined)('Phê La'), null);
});
test('job: ảnh thương hiệu cùng máy chủ với trang; khác máy chủ bị từ chối; chọn từ Commons có tác giả + giấy phép', async () => {
 const root = await mkdtemp(join(tmpdir(), 'br-')); await mkdir(join(root, 'data/danang'), {recursive: true});
 await writeFile(join(root, 'data/danang/landmark-photos.json'), JSON.stringify({landmarks: [], brands: [
  {slug: 'ok', name: 'Ok', match: ['ok cafe'], page_url: 'https://ok.vn/', image_url: 'https://cdn.ok.vn/a.png', credit: 'Ok', license: 'L'},
  {slug: 'bad', name: 'Bad', match: ['bad cafe'], page_url: 'https://bad.vn/', image_url: 'https://evil.example/a.png', credit: 'Bad', license: 'L'},
  {slug: 'com', name: 'Com', match: ['com cafe'], commons_file: 'File:Com Cafe storefront.jpg', credit: 'x', license: 'x'}]}));
 const info = {width: 3000, height: 2000, thumburl: 'https://thumb.wikimedia.org/x.jpg', url: 'https://upload.wikimedia.org/x.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:Com_Cafe.jpg', extmetadata: {LicenseShortName: {value: 'CC BY-SA 3.0'}, Artist: {value: 'Người chụp'}}};
 const fetchImpl = async url => String(url).includes('w/api.php') ? {status: 200, json: async () => ({query: {pages: {1: {title: 'File:Com Cafe storefront.jpg', imageinfo: [info]}}}})} : {status: 200, headers: {get: () => 'image/png'}, arrayBuffer: async () => new ArrayBuffer(4)};
 const out = await runLandmarkPhotoJob({root, fetchImpl, run: async () => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(50)]), pause: async () => {}});
 assert.equal(out.brand_photos, 2); assert.deepEqual(out.misses.map(m => m.reason), ['BRAND_PHOTO_HOST_MISMATCH']);
 const ledger = JSON.parse(await readFile(join(root, 'state/cloud/images/danang-landmark-ledger.json'), 'utf8')), com = ledger.brands.find(b => b.slug === 'com');
 assert.equal(com.credit, 'Người chụp'); assert.match(com.license, /CC BY-SA/); assert.ok(ledger.brands.every(b => b.aiGenerated === false && b.bytes <= 61440));
});
