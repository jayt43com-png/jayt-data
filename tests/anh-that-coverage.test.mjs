import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {deriveMedia} from '../lib/media-derive.mjs';
import {
 IMAGE_BLOCKS,
 REAL_IMAGE_REASON_CODES,
 auditRealImageCoverage,
 extractImageSource,
 extractMissingImageReason,
 formatRealImageCoverageReport,
 isFakeOrAiImage,
 isPlaceholderImage
} from '../scripts/image-block-audit.mjs';

const scriptPath = fileURLToPath(new URL('../scripts/image-block-audit.mjs', import.meta.url));
const fixturePath = fileURLToPath(new URL('./fixtures/V2-11483/snapshot-anh-that.json', import.meta.url));
const liveSnapshotPath = fileURLToPath(new URL('../state/site-snapshot.json', import.meta.url));
const FIXED_NOW = Date.parse('2026-11-26T13:00:00Z');
const EXPECTED_BLOCKS = ['quan', 'su_kien', 'phim', 'dia_danh', 'deal', 'sach'];

function baseSnapshot(overrides = {}) {
 return {
  schema: 'site-snapshot-v1',
  generatedAt: '2026-11-26T12:00:00Z',
  fixtureOnly: true,
  shelves: [],
  ...overrides
 };
}

test('dương tính (đủ 6 khối): fixture chuẩn ảnh thật + khuyết ảnh có lý do -> đạt 100% hợp đồng, không sửa đầu vào', async t => {
 const snapshot = JSON.parse(await readFile(fixturePath, 'utf8'));
 const before = structuredClone(snapshot);

 const report = auditRealImageCoverage(snapshot, {
  source: 'tests/fixtures/V2-11483/snapshot-anh-that.json',
  now: FIXED_NOW
 });

 assert.deepEqual(snapshot, before, 'không được thay đổi snapshot đầu vào');
 assert.equal(report.schema, 'jayt-real-image-coverage-v1');
 assert.equal(report.hop_le, true);
 assert.equal(report.tong_quan.vi_pham, 0);
 assert.equal(report.danh_sach_vi_pham.length, 0);
 assert.equal(report.tong_quan.ti_le_dat_hop_dong_pct, 100);

 // Phủ đủ 6 khối theo thứ tự chuẩn và mọi khối đều có dữ liệu đo được
 assert.deepEqual(report.theo_khoi.map(row => row.khoi), EXPECTED_BLOCKS);
 assert.deepEqual(report.theo_khoi.map(row => row.khoi), IMAGE_BLOCKS.map(block => block.khoi));
 for (const row of report.theo_khoi) {
  assert.ok(row.tong_muc > 0, `khối ${row.khoi} phải có ít nhất 1 mục trong fixture`);
  assert.equal(row.vi_pham, 0, `khối ${row.khoi} không được có vi phạm`);
  assert.equal(row.dat_hop_dong, row.tong_muc);
  assert.equal(row.ti_le_dat_hop_dong_pct, 100);
  assert.equal(row.co_anh_that + row.khuyet_anh_co_ly_do, row.tong_muc);
  assert.equal(row.ti_le_anh_that_pct, Number((100 * row.co_anh_that / row.tong_muc).toFixed(2)));
 }

 // Quan hệ tổng toàn cục khớp tổng 6 khối
 const sumTotal = report.theo_khoi.reduce((sum, row) => sum + row.tong_muc, 0);
 const sumReal = report.theo_khoi.reduce((sum, row) => sum + row.co_anh_that, 0);
 const sumMissingReason = report.theo_khoi.reduce((sum, row) => sum + row.khuyet_anh_co_ly_do, 0);
 assert.equal(report.tong_quan.tong_muc, sumTotal);
 assert.equal(report.tong_quan.co_anh_that, sumReal);
 assert.equal(report.tong_quan.khuyet_anh_co_ly_do, sumMissingReason);
 assert.equal(report.tong_quan.dat_hop_dong, sumTotal);

 const textReport = formatRealImageCoverageReport(report);
 t.diagnostic(`Fixture offline:\n${textReport}`);
 for (const block of EXPECTED_BLOCKS) {
  assert.ok(textReport.includes(`(${block})`), `báo cáo phải liệt kê rõ tỷ lệ khối ${block}`);
 }
 assert.ok(!textReport.includes('NaN'), 'báo cáo không được chứa NaN');
});

test('snapshot trong repo: kiểm ngoại tuyến, báo cáo tỷ lệ và vi phạm từng khối, không lọt ảnh AI/placeholder', async t => {
 const snapshot = JSON.parse(await readFile(liveSnapshotPath, 'utf8'));
 const report = auditRealImageCoverage(snapshot, {
  source: 'state/site-snapshot.json',
  now: FIXED_NOW
 });

 assert.equal(report.theo_khoi.length, 6);
 assert.deepEqual(report.theo_khoi.map(row => row.khoi), EXPECTED_BLOCKS);
 assert.equal(
  report.tong_quan.tong_muc,
  report.tong_quan.co_anh_that + report.tong_quan.khuyet_anh_co_ly_do + report.tong_quan.vi_pham
 );
 assert.equal(report.danh_sach_vi_pham.length, report.tong_quan.vi_pham);

 // Không có ảnh giả/AI hoặc placeholder lọt vào snapshot thật
 assert.equal(report.tong_quan.dem_loi.ANH_GIA_AI, 0);
 assert.equal(report.tong_quan.dem_loi.ANH_PLACEHOLDER, 0);

 // Khối rỗng phải trả null, không được là NaN
 for (const row of report.theo_khoi) {
  if (row.tong_muc === 0) {
   assert.equal(row.ti_le_anh_that_pct, null);
   assert.equal(row.ti_le_dat_hop_dong_pct, null);
  } else {
   assert.equal(row.co_anh_that + row.khuyet_anh_co_ly_do + row.vi_pham, row.tong_muc);
   assert.equal(row.ti_le_anh_that_pct, Number((100 * row.co_anh_that / row.tong_muc).toFixed(2)));
   assert.equal(row.ti_le_dat_hop_dong_pct, Number((100 * row.dat_hop_dong / row.tong_muc).toFixed(2)));
  }
 }
 assert.equal(report.hop_le, report.tong_quan.tong_muc > 0 && report.tong_quan.vi_pham === 0);
 for (const item of report.danh_sach_vi_pham) {
  assert.ok(item.ly_do.length > 0, item.id);
  assert.ok(item.ly_do.every(code => REAL_IMAGE_REASON_CODES.includes(code)), item.id);
 }

 const formatted = formatRealImageCoverageReport(report);
 t.diagnostic(`Snapshot lưu trong repo (không xác minh mạng):\n${formatted}`);
 assert.ok(!formatted.includes('0/0'));
 assert.ok(!formatted.includes('NaN'));
});

// Exercise the public gate output for each shelf, using recorded fixture data only.
for (const block of IMAGE_BLOCKS) {
 const item = {
  id: `fixture-${block.khoi}`, title: `Ảnh thử ${block.ten_khoi}`,
  image: `https://salt.tikicdn.com/ts/product/${block.khoi}.jpg`,
  source: 'fixture', observed_at: '2026-11-26T11:00:00Z'
 };
 const inspect = rows => auditRealImageCoverage(baseSnapshot({
  shelves: [{id: block.shelves[0], items: rows}]
 }), {source: 'fixture', now: FIXED_NOW});

 test(`${block.khoi} URL: HTTPS có truy vấn, chữ hoa đuôi ảnh -> một ảnh thật, tỷ lệ 100`, () => {
  const report = inspect([{...item, image: item.image.replace('.jpg', '.JPEG?w=720')}]);
  assert.equal(report.hop_le, true);
  assert.equal(report.tong_quan.co_anh_that, 1);
  assert.equal(report.theo_khoi.find(row => row.khoi === block.khoi).ti_le_anh_that_pct, 100);
 });

 test(`${block.khoi} URL: giao thức sai, thông tin đăng nhập, ảnh rỗng và đuôi HTML -> loại mọi mục`, () => {
  const bad = ['', 'http://salt.tikicdn.com/a.jpg', '//salt.tikicdn.com/a.jpg',
   'https://user:password@salt.tikicdn.com/a.jpg', 'https://salt.tikicdn.com/a.html'];
  const report = inspect(bad.map((image, i) => ({...item, id: `${item.id}-${i}`, image})));
  assert.equal(report.hop_le, false);
  assert.equal(report.tong_quan.co_anh_that, 0);
  assert.equal(report.tong_quan.vi_pham, bad.length);
  assert.equal(report.tong_quan.dem_loi.SRC_RONG, 1);
  assert.equal(report.tong_quan.dem_loi.SRC_SAI_DINH_DANG, 3);
  assert.equal(report.tong_quan.dem_loi.DUOI_KHONG_PHAI_ANH, 1);
 });

 test(`${block.khoi} nguồn ảnh: mất nguồn hoặc giờ quan sát -> không công nhận ảnh thật`, () => {
  for (const field of ['source', 'observed_at']) {
   const incomplete = {...item};
   delete incomplete[field];
   const report = inspect([incomplete]);
   assert.equal(report.hop_le, false);
   assert.equal(report.tong_quan.co_anh_that, 0);
   assert.equal(report.tong_quan.dem_loi.THIEU_NGUON_ANH, 1, field);
  }
 });

 test(`${block.khoi} photo_reason: lý do build xuất ra -> khuyết có sổ, không tăng tỷ lệ ảnh thật`, () => {
  const report = inspect([{...item, image: null, photo_reason: 'PHOTO_UNAVAILABLE_IN_LEDGER'}]);
  assert.equal(report.hop_le, true);
  assert.equal(report.tong_quan.khuyet_anh_co_ly_do, 1);
  assert.equal(report.tong_quan.co_anh_that, 0);
  assert.equal(report.tong_quan.ti_le_anh_that_pct, 0);
  assert.equal(report.tong_quan.ti_le_dat_hop_dong_pct, 100);
 });

 test(`${block.khoi} photo_reason: vắng, rỗng, unknown và chỉ khoảng trắng -> thiếu lý do`, () => {
  for (const photo_reason of [undefined, '', 'unknown', ' \t ', 0, false, {}]) {
   const report = inspect([{...item, image: null, photo_reason}]);
   assert.equal(report.hop_le, false);
   assert.equal(report.tong_quan.khuyet_anh_co_ly_do, 0);
   assert.equal(report.tong_quan.dem_loi.KHUYET_ANH_THIEU_LY_DO, 1);
  }
 });

 test(`${block.khoi} photo_reason: mã mơ hồ có lý do cũ hợp lệ -> giữ nhánh ghi sổ`, () => {
  const report = inspect([{
   ...item, image: null, photo_reason: 'unknown',
   image_missing_reason: 'Feed chưa cung cấp ảnh có quyền sử dụng'
  }]);
  assert.equal(report.hop_le, true);
  assert.equal(report.tong_quan.khuyet_anh_co_ly_do, 1);
  assert.equal(report.tong_quan.vi_pham, 0);
 });
}

test('biên tải sáu khối: mọi ảnh lỗi -> đếm đủ vi phạm, không bỏ hàng sau lỗi đầu', () => {
 const perBlock = 20;
 const snapshot = baseSnapshot({shelves: IMAGE_BLOCKS.map(block => ({
  id: block.shelves[0],
  items: Array.from({length: perBlock}, (_, i) => ({
   id: `fixture-${block.khoi}-${i}`, image: `http://salt.tikicdn.com/${block.khoi}-${i}.jpg`,
   source: 'fixture', observed_at: '2026-11-26T11:00:00Z'
  }))
 }))});
 const report = auditRealImageCoverage(snapshot, {now: FIXED_NOW});
 assert.equal(report.hop_le, false);
 assert.equal(report.tong_quan.vi_pham, perBlock * IMAGE_BLOCKS.length);
 for (const row of report.theo_khoi) {
  assert.equal(row.vi_pham, perBlock);
  assert.equal(row.dem_loi.SRC_SAI_DINH_DANG, perBlock);
  assert.equal(row.ti_le_anh_that_pct, 0);
 }
});

test('nối dây: workflow feed định kỳ gọi bài thử ảnh thật trước xuất bản -> có cổng tự động', async () => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /cron:/);
 assert.match(workflow, /run: node --test [^\n]*tests\/anh-that-coverage\.test\.mjs/);
});

test('mutation nguồn: tắt điều kiện thiếu nguồn -> oracle phải bắt ảnh bị công nhận nhầm', async () => {
 const original = await readFile(scriptPath, 'utf8');
 const needle = "if (!imageSource) violations.push('THIEU_NGUON_ANH');";
 assert.ok(original.includes(needle));
 const mutant = original.replace(needle, '')
  .replace('../lib/image-auto-gate.mjs', new URL('../lib/image-auto-gate.mjs', import.meta.url).href);
 const broken = await import(`data:text/javascript;base64,${Buffer.from(mutant).toString('base64')}`);
 const snapshot = baseSnapshot({shelves: [{id: 'deals', items: [
  {id: 'fixture-no-source', image: 'https://salt.tikicdn.com/ts/product/mutation.jpg'}
 ]}]});
 const oracle = report => assert.equal(report.tong_quan.co_anh_that, 0);
 oracle(auditRealImageCoverage(snapshot, {now: FIXED_NOW}));
 const bad = broken.auditRealImageCoverage(snapshot, {now: FIXED_NOW});
 assert.equal(bad.tong_quan.co_anh_that, 1);
 assert.throws(() => oracle(bad), assert.AssertionError);
});

test('dương tính (đầu ra deriveMedia): nối đầu ra deriveMedia có nguồn -> hợp lệ; khuyết ảnh có lý do fallback -> ghi sổ đạt', () => {
 const productMedia = deriveMedia({
  kind: 'product',
  title: 'Tai nghe có dây',
  platform: 'tiki',
  image: {aiGenerated: false, feedUrl: 'https://salt.tikicdn.com/ts/product/tai-nghe.jpg'}
 });
 const missingVenueMedia = deriveMedia({
  kind: 'venue',
  title: 'Quán Bún Bò Huế',
  platform: 'danang',
  image: null
 });
 missingVenueMedia.fallback.reason = 'Quán mới thu thập OSM, chưa có ảnh Wikimedia Commons';

 const snapshot = baseSnapshot({
  shelves: [
   {
    id: 'deals',
    items: [
     {
      id: 'tiki:dm-1',
      title: 'Tai nghe có dây',
      media: productMedia,
      source: {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-dm-1'}
     }
    ]
   },
   {
    id: 'danang-places',
    items: [
     {
      id: 'danang-places:dm-2',
      title: 'Quán Bún Bò Huế',
      image: null,
      media: missingVenueMedia,
      source: {label: 'www.openstreetmap.org', checkedAt: '2026-11-26T11:00:00Z', goPath: null}
     }
    ]
   }
  ]
 });

 const report = auditRealImageCoverage(snapshot, {source: 'fixture:deriveMedia', now: FIXED_NOW});
 assert.equal(report.hop_le, true);
 assert.equal(report.tong_quan.co_anh_that, 1);
 assert.equal(report.tong_quan.khuyet_anh_co_ly_do, 1);
 assert.equal(report.tong_quan.vi_pham, 0);
});

test('âm tính (ảnh giả / ảnh AI trên đủ 6 khối): aiGenerated=true, URL/credit mang dấu AI -> đều bị chặn ANH_GIA_AI', () => {
 const snapshot = baseSnapshot({
  shelves: [
   {
    id: 'danang-places',
    items: [
     {
      id: 'danang-places:ai-1',
      title: 'Quán 1',
      image: '/img/aa11bb22cc.webp',
      aiGenerated: true,
      photo_credit: {source_url: 'https://commons.wikimedia.org/wiki/File:Q1.jpg', page_url: 'https://commons.wikimedia.org/wiki/File:Q1.jpg'}
     }
    ]
   },
   {
    id: 'danang-events',
    items: [
     {
      id: 'danang-events:ai-2',
      title: 'Sự kiện 1',
      image: 'https://cdn.example.vn/midjourney-festival.jpg',
      source: {label: 'danangfantasticity.com', checkedAt: '2026-11-26T11:00:00Z', goPath: null}
     }
    ]
   },
   {
    id: 'danang-cinemas',
    items: [
     {
      id: 'danang-cinemas:ai-3',
      title: 'Phim 1',
      image: 'https://admin.metiz.vn/media/dall-e-poster.jpg',
      posterSource: {registryId: 'metiz-ai-3', checkedAt: '2026-11-26T10:00:00Z', expiresAt: '2026-12-26T10:00:00Z'}
     }
    ]
   },
   {
    id: 'deals',
    items: [
     {
      id: 'tiki:ai-4',
      title: 'Deal 1',
      image: 'https://salt.tikicdn.com/ts/product/stable_diffusion_cup.webp',
      source: {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-ai-4'}
     }
    ]
   },
   {
    id: 'books',
    items: [
     {
      id: 'tiki:ai-5',
      title: 'Sách 1',
      image: 'https://salt.tikicdn.com/ts/product/c2pa-cover.jpg',
      source: {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-ai-5'}
     }
    ]
   }
  ],
  danangLandmarks: [
   {
    id: 'ai-landmark',
    name: 'Địa danh 1',
    image: {
     src: '/img/77aa88bb99.webp',
     width: 720,
     height: 480,
     credit: 'Ảnh tạo bởi AI Firefly',
     license: 'CC BY 4.0',
     source_url: 'https://commons.wikimedia.org/wiki/File:Landmark_AI.jpg'
    }
   }
  ]
 });

 const report = auditRealImageCoverage(snapshot, {source: 'fixture:ai-6-blocks', now: FIXED_NOW});
 assert.equal(report.hop_le, false);
 assert.equal(report.tong_quan.tong_muc, 6);
 assert.equal(report.tong_quan.co_anh_that, 0);
 assert.equal(report.tong_quan.vi_pham, 6);
 assert.equal(report.tong_quan.dem_loi.ANH_GIA_AI, 6);
 for (const row of report.theo_khoi) {
  assert.equal(row.dem_loi.ANH_GIA_AI, 1, `khối ${row.khoi} phải chặn được ảnh AI`);
 }
});

test('âm tính (ảnh placeholder trên đủ 6 khối): host/tên tệp placeholder hoặc cờ placeholder=true -> bị chặn ANH_PLACEHOLDER', () => {
 const snapshot = baseSnapshot({
  shelves: [
   {
    id: 'danang-places',
    items: [
     {
      id: 'danang-places:ph-1',
      title: 'Quán PH',
      image: 'https://via.placeholder.com/720x480.png',
      source: {label: 'osm', checkedAt: '2026-11-26T11:00:00Z', goPath: null}
     }
    ]
   },
   {
    id: 'danang-events',
    items: [
     {
      id: 'danang-events:ph-2',
      title: 'Sự kiện PH',
      image: 'https://events.example.vn/assets/no-image.jpg',
      source: {label: 'danangfantasticity.com', checkedAt: '2026-11-26T11:00:00Z', goPath: null}
     }
    ]
   },
   {
    id: 'danang-cinemas',
    items: [
     {
      id: 'danang-cinemas:ph-3',
      title: 'Phim PH',
      image: 'https://placehold.co/360x540.webp',
      posterSource: {registryId: 'ph-3', checkedAt: '2026-11-26T10:00:00Z', expiresAt: '2026-12-26T10:00:00Z'}
     }
    ]
   },
   {
    id: 'deals',
    items: [
     {
      id: 'shopee:ph-4',
      title: 'Deal PH',
      image: 'https://cdn.example.vn/default-thumb.png',
      source: {label: 'shopee.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-ph-4'}
     }
    ]
   },
   {
    id: 'books',
    items: [
     {
      id: 'tiki:ph-5',
      title: 'Sách PH',
      image: 'https://picsum.photos/360/540.jpg',
      source: {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-ph-5'}
     }
    ]
   }
  ],
  danangLandmarks: [
   {
    id: 'ph-landmark',
    name: 'Địa danh PH',
    image: {
     src: '/img/placeholder-landmark.webp',
     width: 720,
     height: 480,
     credit: 'Wikimedia Commons',
     license: 'CC BY 4.0',
     source_url: 'https://commons.wikimedia.org/wiki/File:Placeholder.jpg'
    }
   }
  ]
 });

 const report = auditRealImageCoverage(snapshot, {source: 'fixture:placeholder-6-blocks', now: FIXED_NOW});
 assert.equal(report.hop_le, false);
 assert.equal(report.tong_quan.co_anh_that, 0);
 assert.equal(report.tong_quan.dem_loi.ANH_PLACEHOLDER, 6);
 assert.equal(isPlaceholderImage('/img/88bb99cc00.webp', {image: {placeholder: true}}), true);
});

test('âm tính (không rõ nguồn ảnh trên đủ 6 khối): URL hợp lệ nhưng thiếu nguồn hoặc nguồn mơ hồ -> bị chặn THIEU_NGUON_ANH', () => {
 const snapshot = baseSnapshot({
  shelves: [
   {id: 'danang-places', items: [{id: 'q-ns', title: 'Quán thiếu nguồn', image: '/img/1010101010.webp'}]},
   {id: 'danang-events', items: [{id: 'e-ns', title: 'Sự kiện nguồn mờ', image: 'https://events.example.vn/a.jpg', source: {label: 'chưa rõ', checkedAt: '2026-11-26T11:00:00Z', goPath: null}}]},
   {id: 'danang-cinemas', items: [{id: 'p-ns', title: 'Phim thiếu nguồn', image: 'https://admin.metiz.vn/a.jpg', source: 'fixture:no-time'}]},
   {id: 'deals', items: [{id: 'd-ns', title: 'Deal nguồn unknown', image: 'https://salt.tikicdn.com/a.jpg', source: {label: 'unknown', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-d-ns'}}]},
   {id: 'books', items: [{id: 'b-ns', title: 'Sách thiếu checkedAt', image: 'https://salt.tikicdn.com/b.jpg', source: {label: 'tiki.vn', checkedAt: 'invalid-date', goPath: '/go/snapshot-b-ns'}}]}
  ],
  danangLandmarks: [
   {id: 'l-ns', name: 'Địa danh thiếu nguồn', image: {src: '/img/2020202020.webp', credit: '', license: '', source_url: 'http://insecure.example.com/a'}}
  ]
 });

 const report = auditRealImageCoverage(snapshot, {source: 'fixture:no-source-6-blocks', now: FIXED_NOW});
 assert.equal(report.hop_le, false);
 assert.equal(report.tong_quan.co_anh_that, 0);
 assert.equal(report.tong_quan.dem_loi.THIEU_NGUON_ANH, 6);
 assert.equal(extractImageSource({source: {label: 'N/A', checkedAt: '2026-11-26T11:00:00Z'}}), null);
});

test('âm tính & biên (khuyết ảnh): không ghi lý do hoặc lý do mơ hồ -> KHUYET_ANH_THIEU_LY_DO; ghi lý do rõ -> KHUYET_ANH_CO_LY_DO', () => {
 const missingWithoutReason = baseSnapshot({
  shelves: [
   {id: 'danang-places', items: [{id: 'q-m', title: 'Quán khuyết', image: null, media: {src: null, fallback: {active: true, text: 'Q'}}}]},
   {id: 'danang-events', items: [{id: 'e-m', title: 'Sự kiện khuyết', image: null, ly_do_khuyet_anh: 'chưa rõ'}]},
   {id: 'danang-cinemas', items: [{id: 'p-m', title: 'Phim khuyết', image: null}]},
   {id: 'deals', items: [{id: 'd-m', title: 'Deal khuyết', image: null}]},
   {id: 'books', items: [{id: 'b-m', title: 'Sách khuyết', image: null}]}
  ],
  danangLandmarks: [{id: 'l-m', name: 'Địa danh khuyết', image: null}]
 });

 const badReport = auditRealImageCoverage(missingWithoutReason, {source: 'fixture:missing-no-reason', now: FIXED_NOW});
 assert.equal(badReport.hop_le, false);
 assert.equal(badReport.tong_quan.dem_loi.KHUYET_ANH_THIEU_LY_DO, 6);
 assert.equal(badReport.tong_quan.khuyet_anh_co_ly_do, 0);
 assert.equal(extractMissingImageReason({ly_do_khuyet_anh: '   '}), null);
 assert.equal(extractMissingImageReason({ly_do_khuyet_anh: 'unknown'}), null);

 const missingWithReason = baseSnapshot({
  shelves: [
   {id: 'danang-places', items: [{id: 'q-ok', title: 'Quán khuyết có sổ', image: null, ly_do_khuyet_anh: 'Chưa có ảnh CC đạt chuẩn'}]},
   {id: 'danang-events', items: [{id: 'e-ok', title: 'Sự kiện khuyết có sổ', image: null, image_missing_reason: 'Nguồn sự kiện chỉ có văn bản'}]},
   {id: 'danang-cinemas', items: [{id: 'p-ok', title: 'Phim khuyết có sổ', image: null, missing_image_reason: 'Rạp chưa công bố poster mới'}]},
   {id: 'deals', items: [{id: 'd-ok', title: 'Deal khuyết có sổ', image: null, media: {src: null, fallback: {active: true, text: 'D', reason: 'Feed sàn chưa trả URL ảnh'}}}]},
   {id: 'books', items: [{id: 'b-ok', title: 'Sách khuyết có sổ', image: null, photo_missing_reason: 'Tiki API chưa trả ảnh bìa'}]}
  ],
  danangLandmarks: [{id: 'l-ok', name: 'Địa danh khuyết có sổ', image: null, ly_do_khuyet_anh: 'Đang chờ duyệt bản quyền ảnh Commons'}]
 });

 const okReport = auditRealImageCoverage(missingWithReason, {source: 'fixture:missing-with-reason', now: FIXED_NOW});
 assert.equal(okReport.hop_le, true);
 assert.equal(okReport.tong_quan.co_anh_that, 0);
 assert.equal(okReport.tong_quan.khuyet_anh_co_ly_do, 6);
 assert.equal(okReport.tong_quan.vi_pham, 0);
 assert.equal(okReport.tong_quan.ti_le_anh_that_pct, 0);
 assert.equal(okReport.tong_quan.ti_le_dat_hop_dong_pct, 100);
});

test('âm tính (URL ảnh hỏng / sai giao thức / sai đuôi tệp): bị chặn đúng mã SRC_RONG, SRC_SAI_DINH_DANG, DUOI_KHONG_PHAI_ANH', () => {
 const validSource = {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-x'};
 const snapshot = baseSnapshot({
  shelves: [
   {
    id: 'deals',
    items: [
     {id: 'bad-empty', title: 'Rỗng', image: '   ', source: validSource},
     {id: 'bad-http', title: 'HTTP thường', image: 'http://salt.tikicdn.com/a.jpg', source: validSource},
     {id: 'bad-data', title: 'Data URI', image: 'data:image/png;base64,AAAA', source: validSource},
     {id: 'bad-js', title: 'JS URI', image: 'javascript:alert(1)', source: validSource},
     {id: 'bad-trav', title: 'Path traversal', image: '/img/../secret.webp', source: validSource},
     {id: 'bad-ext-html', title: 'Đuôi HTML', image: 'https://salt.tikicdn.com/page.html', source: validSource},
     {id: 'bad-ext-svg', title: 'Đuôi SVG', image: 'https://salt.tikicdn.com/icon.svg', source: validSource}
    ]
   }
  ]
 });

 const report = auditRealImageCoverage(snapshot, {source: 'fixture:broken-urls', now: FIXED_NOW});
 assert.equal(report.hop_le, false);
 assert.equal(report.tong_quan.co_anh_that, 0);
 assert.equal(report.tong_quan.dem_loi.SRC_RONG, 1);
 assert.equal(report.tong_quan.dem_loi.SRC_SAI_DINH_DANG, 4);
 assert.equal(report.tong_quan.dem_loi.DUOI_KHONG_PHAI_ANH, 2);
});

test('biên (trùng ảnh chéo khối và gộp cùng phim nhiều ngày): không báo giả cùng phim, bắt đúng trùng chéo khối', () => {
 const snapshot = baseSnapshot({
  shelves: [
   {
    id: 'deals',
    items: [
     {
      id: 'tiki:dup-1',
      title: 'Deal trùng',
      image: 'https://salt.tikicdn.com/ts/product/shared-photo.webp',
      source: {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-dup-1'}
     }
    ]
   }
  ],
  danangMenu: [
   {
    id: 'menu:dup-2',
    name: 'Quán trùng',
    image: {
     src: 'https://SALT.TIKICDN.COM/ts/product/shared-photo.webp',
     credit: 'Tiki',
     license: 'CC BY 4.0',
     source_url: 'https://commons.wikimedia.org/wiki/File:Dup.jpg'
    }
   }
  ],
  movieShowtimes: [
   {
    cinema_id: 'metiz',
    days: [
     {date: '2026-11-26', movies: [{title: 'Phim Hai Ngày', poster: {src: '/img/aabbccddee.webp', credit: 'Poster: metiz.vn'}}]},
     {date: '2026-11-27', movies: [{title: 'Phim Hai Ngày', poster: {src: '/img/aabbccddee.webp', credit: 'Poster: metiz.vn'}}]}
    ]
   }
  ]
 });

 const report = auditRealImageCoverage(snapshot, {source: 'fixture:dup-and-dedupe', now: FIXED_NOW});
 const byBlock = new Map(report.theo_khoi.map(row => [row.khoi, row]));
 assert.equal(byBlock.get('phim').tong_muc, 1);
 assert.equal(byBlock.get('phim').co_anh_that, 1);
 assert.equal(byBlock.get('phim').vi_pham, 0);
 assert.equal(byBlock.get('deal').dem_loi.TRUNG_ANH, 1);
 assert.equal(byBlock.get('quan').dem_loi.TRUNG_ANH, 1);
 assert.equal(report.anh_trung.length, 1);
 assert.equal(report.hop_le, false);
});

test('biên (không báo giả tiêu đề chứa chữ AI): sách/phim thật có chữ AI trong tên nhưng ảnh và nguồn thật -> hợp lệ', () => {
 const book = {
  id: 'tiki:book-ai-title',
  title: 'Ứng dụng AI trong quản lý tài chính cá nhân',
  image: 'https://salt.tikicdn.com/ts/product/88/99/00/sach-quan-ly-tai-chinh.jpg',
  source: {label: 'tiki.vn', checkedAt: '2026-11-26T11:00:00Z', goPath: '/go/snapshot-book-ai'}
 };
 assert.equal(isFakeOrAiImage(book, book.image), false);

 const report = auditRealImageCoverage(baseSnapshot({shelves: [{id: 'books', items: [book]}]}), {
  source: 'fixture:ai-in-title',
  now: FIXED_NOW
 });
 assert.equal(report.hop_le, true);
 assert.equal(report.tong_quan.co_anh_that, 1);
 assert.equal(report.tong_quan.vi_pham, 0);
});

test('biên (snapshot rỗng / 0 mục): không chia cho 0, trả null và hop_le=false', () => {
 const report = auditRealImageCoverage(baseSnapshot({shelves: [{id: 'deals', items: []}]}), {
  source: 'fixture:empty',
  now: FIXED_NOW
 });
 assert.equal(report.hop_le, false);
 assert.equal(report.tong_quan.tong_muc, 0);
 assert.equal(report.tong_quan.ti_le_anh_that_pct, null);
 assert.equal(report.tong_quan.ti_le_dat_hop_dong_pct, null);
 for (const code of REAL_IMAGE_REASON_CODES) {
  assert.equal(report.tong_quan.dem_loi[code], 0);
 }
 const formatted = formatRealImageCoverageReport(report);
 assert.ok(formatted.includes('chưa đo được (0 bản ghi)'));
 assert.ok(!formatted.includes('0/0'));
 assert.ok(!formatted.includes('NaN'));
});

test('tự động hóa CLI (--real-coverage): fixture đạt -> mã 0; vi phạm, 0 dòng hoặc lỗi tệp -> mã khác 0 + LEO_THANG', async t => {
 const dir = await mkdtemp(join(tmpdir(), 'V2-11483-'));
 t.after(() => rm(dir, {recursive: true, force: true}));

 const outOk = join(dir, 'ok-coverage.json');
 const okRun = spawnSync(process.execPath, [
  scriptPath,
  '--real-coverage',
  '--snapshot', fixturePath,
  '--output', outOk,
  '--now', '2026-11-26T13:00:00Z'
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.equal(okRun.status, 0, okRun.stderr);
 const saved = JSON.parse(await readFile(outOk, 'utf8'));
 assert.equal(saved.schema, 'jayt-real-image-coverage-v1');
 assert.equal(saved.hop_le, true);
 assert.equal(saved.theo_khoi.length, 6);

 // Có vi phạm -> exit != 0 + LEO_THANG
 const badFile = join(dir, 'bad.json');
 await writeFile(badFile, JSON.stringify(baseSnapshot({
  shelves: [{id: 'deals', items: [{id: 'd-bad', title: 'Ảnh giả', image: 'https://via.placeholder.com/480.png'}]}]
 })));
 const badRun = spawnSync(process.execPath, [
  scriptPath,
  '--real-coverage',
  '--snapshot', badFile,
  '--dry-run'
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.notEqual(badRun.status, 0);
 assert.match(badRun.stderr, /LEO_THANG/);
 assert.match(badRun.stderr, /REAL_IMAGE_COVERAGE_VIOLATIONS/);

 // 0 dòng -> exit != 0 + LEO_THANG
 const emptyFile = join(dir, 'empty.json');
 await writeFile(emptyFile, JSON.stringify(baseSnapshot({shelves: [{id: 'deals', items: []}]})));
 const zeroRun = spawnSync(process.execPath, [
  scriptPath,
  '--real-coverage',
  '--snapshot', emptyFile,
  '--dry-run'
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.notEqual(zeroRun.status, 0);
 assert.match(zeroRun.stderr, /LEO_THANG/);
 assert.match(zeroRun.stderr, /IMAGE_BLOCK_AUDIT_ZERO_ROWS/);

 // Thiếu tệp -> exit != 0 + LEO_THANG
 const missingRun = spawnSync(process.execPath, [
  scriptPath,
  '--real-coverage',
  '--snapshot', join(dir, 'missing.json'),
  '--dry-run'
 ], {encoding: 'utf8', timeout: 10000, windowsHide: true});
 assert.notEqual(missingRun.status, 0);
 assert.match(missingRun.stderr, /LEO_THANG/);
});
