import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {
 IMAGE_BLOCKS,
 auditImageBlocks,
 classifyImageSrc,
 runImageBlockAudit
} from '../scripts/image-block-audit.mjs';

const scriptPath = fileURLToPath(new URL('../scripts/image-block-audit.mjs', import.meta.url));
const fixturePath = fileURLToPath(new URL('./fixtures/V2-11424/snapshot-ha03.json', import.meta.url));
const FIXED_NOW = Date.parse('2026-11-24T13:00:00Z');

test('HA-03 fixture (12/28 ảnh hỏng): đủ 6 khối, tỉ lệ % chính xác và liệt kê đủ 12 mục kèm lý do', async () => {
 const raw = await readFile(fixturePath, 'utf8');
 const snapshot = JSON.parse(raw);
 const before = structuredClone(snapshot);

 const report = auditImageBlocks(snapshot, {
  source: 'tests/fixtures/V2-11424/snapshot-ha03.json',
  now: FIXED_NOW
 });

 assert.deepEqual(snapshot, before, 'không được sửa snapshot đầu vào');
 assert.equal(report.schema, 'jayt-image-block-audit-v1');
 assert.equal(report.source, 'tests/fixtures/V2-11424/snapshot-ha03.json');
 assert.equal(report.observed_at, snapshot.generatedAt);

 // Đủ 6 khối theo thứ tự chuẩn
 assert.deepEqual(
  report.theo_khoi.map(row => row.khoi),
  IMAGE_BLOCKS.map(block => block.khoi)
 );
 assert.equal(report.theo_khoi.length, 6);

 // Tổng quan khớp quan hệ tổng = hợp lệ + lỗi
 const sumBlockTotal = report.theo_khoi.reduce((acc, row) => acc + row.tong_muc, 0);
 const sumBlockValid = report.theo_khoi.reduce((acc, row) => acc + row.co_anh_hop_le, 0);
 const sumBlockInvalid = report.theo_khoi.reduce((acc, row) => acc + row.so_muc_loi, 0);
 assert.equal(report.tong_quan.tong_muc, sumBlockTotal);
 assert.equal(report.tong_quan.co_anh_hop_le, sumBlockValid);
 assert.equal(report.tong_quan.so_muc_loi, sumBlockInvalid);
 assert.equal(report.danh_sach_can_xu_ly.length, report.tong_quan.so_muc_loi);

 // Fixture HA-03 có đúng 12 mục lỗi trên 28 mục
 assert.equal(report.tong_quan.tong_muc, 28);
 assert.equal(report.tong_quan.so_muc_loi, 12);
 assert.equal(report.tong_quan.co_anh_hop_le, 16);
 assert.equal(report.tong_quan.ti_le_co_anh_pct, 57.14);

 // Phủ đủ cả 5 loại lỗi trong báo cáo
 assert.equal(report.tong_quan.dem_loi.SRC_THIEU, 2);
 assert.equal(report.tong_quan.dem_loi.SRC_RONG, 2);
 assert.equal(report.tong_quan.dem_loi.SRC_SAI_DINH_DANG, 3);
 assert.equal(report.tong_quan.dem_loi.DUOI_KHONG_PHAI_ANH, 3);
 assert.equal(report.tong_quan.dem_loi.TRUNG_ANH, 2);
 assert.equal(report.anh_trung.length, 1);
 assert.equal(report.anh_trung[0].so_muc, 2);

 // Mục thiếu ảnh có fallback -> can_ghi_ly_do; mục hỏng/trống/trùng -> can_thay
 const byId = new Map(report.danh_sach_can_xu_ly.map(row => [row.id, row]));
 assert.equal(byId.get('danang-places:ha03-q2').hanh_dong, 'can_ghi_ly_do');
 assert.deepEqual(byId.get('danang-places:ha03-q2').ly_do, ['SRC_THIEU']);
 assert.equal(byId.get('danang-cinemas:ha03-p3').hanh_dong, 'can_thay');
 assert.equal(byId.get('danang-coffee:ha03-c2').hanh_dong, 'can_thay');
 assert.deepEqual(byId.get('danang-coffee:ha03-c2').trung_voi, ['quan:danang-coffee:ha03-c3']);

 // Mọi mục trong danh sách xử lý đều có source, observed_at, lý do rõ ràng
 for (const item of report.danh_sach_can_xu_ly) {
  assert.ok(item.source.length > 0);
  assert.ok(Number.isFinite(Date.parse(item.observed_at)));
  assert.ok(item.ly_do.length > 0);
  assert.ok(item.mo_ta_ly_do.length > 0);
 }
});

test('classifyImageSrc: ảnh hợp lệ -> hop_le=true; thiếu/rỗng/URL hỏng/đuôi lạ -> đúng mã lỗi', () => {
 for (const good of [
  'https://salt.tikicdn.com/ts/product/a.jpg',
  'https://cdn.example.vn/photo.JPEG?w=480',
  '/img/1234567890.webp',
  'https://img.example.com/x.png#frag',
  'https://img.example.com/y.avif'
 ]) {
  const res = classifyImageSrc(good);
  assert.equal(res.hop_le, true, good);
  assert.deepEqual(res.ly_do, []);
  assert.ok(res.normalized_src);
 }

 assert.deepEqual(classifyImageSrc(null).ly_do, ['SRC_THIEU']);
 assert.deepEqual(classifyImageSrc(undefined).ly_do, ['SRC_THIEU']);
 assert.deepEqual(classifyImageSrc('').ly_do, ['SRC_RONG']);
 assert.deepEqual(classifyImageSrc('   \t ').ly_do, ['SRC_RONG']);

 for (const badFormat of [
  123,
  'http://example.com/a.jpg',
  'data:image/png;base64,abc',
  'javascript:alert(1)',
  '//cdn.example.com/a.jpg',
  'relative/a.jpg',
  '/img/../secret.webp',
  'https://user:pass@example.com/a.jpg',
  'https://example.com/a b.jpg',
  'https://localhost/a.jpg'
 ]) {
  const res = classifyImageSrc(badFormat);
  assert.equal(res.hop_le, false, String(badFormat));
  assert.deepEqual(res.ly_do, ['SRC_SAI_DINH_DANG'], String(badFormat));
 }

 for (const badExt of [
  'https://example.com/page.html',
  'https://example.com/doc.pdf',
  'https://example.com/icon.svg',
  'https://example.com/file-no-ext',
  '/img/archive.zip'
 ]) {
  const res = classifyImageSrc(badExt);
  assert.equal(res.hop_le, false, badExt);
  assert.deepEqual(res.ly_do, ['DUOI_KHONG_PHAI_ANH'], badExt);
 }
});

test('trùng ảnh chéo khối và dedupe lịch chiếu/sách: không báo giả cùng phim nhiều ngày, bắt đúng trùng chéo khối', () => {
 const snapshot = {
  schema: 'site-snapshot-v1',
  generatedAt: '2026-11-24T12:00:00Z',
  fixtureOnly: true,
  shelves: [
   {
    id: 'deals',
    items: [
     {id: 'shopee:1', title: 'Deal 1', image: 'https://cdn.example.com/dup.webp', media: {src: 'https://cdn.example.com/dup.webp'}}
    ]
   },
   {
    id: 'books',
    items: [
     {id: 'tiki:b1', title: 'Sách 1', image: null, media: {src: null}}
    ]
   }
  ],
  books: [
   {id: 'tiki:b1', title: 'Sách 1', cover: 'https://salt.tikicdn.com/b1.jpg'}
  ],
  danangMenu: [
   {id: 'menu:m1', name: 'Quán 1', image: {src: 'https://cdn.example.com/dup.webp'}}
  ],
  movieShowtimes: [
   {
    cinema_id: 'metiz',
    days: [
     {date: '2026-11-24', movies: [{title: 'Phim A', poster: {src: '/img/aabbccddee.webp'}}]},
     {date: '2026-11-25', movies: [{title: 'Phim A', poster: {src: '/img/aabbccddee.webp'}}]}
    ]
   }
  ]
 };

 const report = auditImageBlocks(snapshot, {source: 'fixture', now: FIXED_NOW});
 const byBlock = new Map(report.theo_khoi.map(row => [row.khoi, row]));

 // Sách lấy cover từ snapshot.books và không bị đếm đôi
 assert.equal(byBlock.get('sach').tong_muc, 1);
 assert.equal(byBlock.get('sach').co_anh_hop_le, 1);
 assert.equal(byBlock.get('sach').ti_le_co_anh_pct, 100);

 // Phim A xuất hiện 2 ngày chiếu chỉ tính 1 mục và không bị báo trùng ảnh
 assert.equal(byBlock.get('phim').tong_muc, 1);
 assert.equal(byBlock.get('phim').co_anh_hop_le, 1);
 assert.equal(byBlock.get('phim').dem_loi.TRUNG_ANH, 0);

 // Deal và Quán dùng chung 1 ảnh -> cả hai bị gắn TRUNG_ANH
 assert.equal(byBlock.get('deal').dem_loi.TRUNG_ANH, 1);
 assert.equal(byBlock.get('quan').dem_loi.TRUNG_ANH, 1);
 assert.equal(report.anh_trung.length, 1);

 // Khối rỗng (su_kien, dia_danh) trả ti_le_co_anh_pct = null, không NaN
 assert.equal(byBlock.get('su_kien').tong_muc, 0);
 assert.equal(byBlock.get('su_kien').ti_le_co_anh_pct, null);
 assert.equal(byBlock.get('dia_danh').tong_muc, 0);
 assert.equal(byBlock.get('dia_danh').ti_le_co_anh_pct, null);
});

test('đầu vào lỗi: thiếu shelves hoặc items sai kiểu -> ném lỗi', () => {
 for (const bad of [null, {}, {shelves: null}, {shelves: [{id: 'deals', items: null}]}]) {
  assert.throws(() => auditImageBlocks(bad), /IMAGE_BLOCK_AUDIT_/);
 }
});

test('CLI: chạy trên fixture HA-03 -> xuất JSON, mã 0; 0 dòng hoặc lỗi -> mã khác 0 + LEO_THANG', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'V2-11424-'));
 t.after(() => rm(dir, {recursive: true, force: true}));

 const outFile = join(dir, 'state', 'image-block-audit.json');
 const okRun = spawnSync(process.execPath, [
  scriptPath,
  '--snapshot', fixturePath,
  '--output', outFile,
  '--now', '2026-11-24T13:00:00Z'
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.equal(okRun.status, 0, okRun.stderr);
 const saved = JSON.parse(await readFile(outFile, 'utf8'));
 assert.equal(saved.tong_quan.tong_muc, 28);
 assert.equal(saved.tong_quan.so_muc_loi, 12);
 assert.equal(saved.theo_khoi.length, 6);

 // 0 dòng -> exit != 0 + LEO_THANG
 const emptySnapshotFile = join(dir, 'empty-snapshot.json');
 await writeFile(emptySnapshotFile, JSON.stringify({
  schema: 'site-snapshot-v1',
  generatedAt: '2026-11-24T12:00:00Z',
  fixtureOnly: true,
  shelves: [{id: 'deals', items: []}]
 }));
 const zeroRun = spawnSync(process.execPath, [
  scriptPath,
  '--snapshot', emptySnapshotFile,
  '--output', join(dir, 'zero-out.json')
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.notEqual(zeroRun.status, 0);
 assert.match(zeroRun.stderr, /LEO_THANG/);
 assert.match(zeroRun.stderr, /IMAGE_BLOCK_AUDIT_ZERO_ROWS/);

 // Thiếu tệp nguồn -> exit != 0 + LEO_THANG
 const missingRun = spawnSync(process.execPath, [
  scriptPath,
  '--snapshot', join(dir, 'does-not-exist.json'),
  '--output', join(dir, 'missing-out.json')
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.notEqual(missingRun.status, 0);
 assert.match(missingRun.stderr, /LEO_THANG/);

 // Ghi đè nguồn -> từ chối
 await assert.rejects(
  runImageBlockAudit({snapshotFile: emptySnapshotFile, outputFile: emptySnapshotFile}),
  /IMAGE_BLOCK_AUDIT_OUTPUT_OVERWRITES_SOURCE/
 );
});
