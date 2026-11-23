import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {deflateSync} from 'node:zlib';
import {analyzeBannerRaster, auditImageBannerOverlays, hasOverlayMarker} from '../scripts/image-banner-overlay-audit.mjs';

const script = fileURLToPath(new URL('../scripts/image-banner-overlay-audit.mjs', import.meta.url));
const fixtureBase = fileURLToPath(new URL('./fixtures/V2-10810/', import.meta.url));
const provenance = {source: 'fixture', observed_at: '2026-11-20T00:00:00Z'};
const item = (id, image, extra = {}) => ({id, image, ...provenance, ...extra});
const snapshot = (...items) => ({shelves: [{id: 'deals', items}]});
const emptyLedger = {records: []};
const white = [245, 245, 245, 255], red = [255, 0, 0, 255], yellow = [255, 230, 0, 255];

function raster(color = () => white, width = 100, height = 100) {
 const data = Buffer.alloc(width * height * 4);
 for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(color(x, y), (y * width + x) * 4);
 return {width, height, data};
}
function chunk(type, bytes = Buffer.alloc(0)) {
 const out = Buffer.alloc(bytes.length + 12);
 out.writeUInt32BE(bytes.length); out.write(type, 4, 'ascii'); bytes.copy(out, 8);
 let crc = 0xffffffff;
 for (const byte of out.subarray(4, 8 + bytes.length)) {
  crc ^= byte;
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
 }
 out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, bytes.length + 8);
 return out;
}
function png(image) {
 const {width, height, data} = image, header = Buffer.alloc(13), raw = Buffer.alloc((width * 4 + 1) * height);
 header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
 for (let y = 0; y < height; y++) data.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
 return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND')]);
}
async function fixture(t, snap = snapshot(), ledger = emptyLedger, files = {}) {
 await mkdir(fixtureBase, {recursive: true});
 const root = await mkdtemp(join(fixtureBase, 'case-'));
 t.after(async () => {
  await rm(root, {recursive: true, force: true});
  await rmdir(fixtureBase).catch(error => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error; });
 });
 for (const [file, bytes] of Object.entries({'src/site-snapshot.json': JSON.stringify(snap),
  'state/cloud/images/danang-photo-ledger.json': JSON.stringify(ledger), ...files})) {
  await mkdir(dirname(join(root, file)), {recursive: true});
  await writeFile(join(root, file), bytes);
 }
 return root;
}
const run = args => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 15000, windowsHide: true});

test('ảnh sạch: PNG cục bộ -> một ảnh sạch, không vi phạm, tỷ lệ 100', async t => {
 const root = await fixture(t, snapshot(item('sạch', 'clean.png')), emptyLedger, {'clean.png': png(raster())});
 const report = await auditImageBannerOverlays({root, decoder: null});
 assert.equal(report.totalChecked, 1);
 assert.equal(report.bannerOverlayCount, 0);
 assert.equal(report.cleanCount, 1);
 assert.equal(report.cleanRatePct, 100);
 assert.equal(report.status, 'PASS');
});

for (const [side, color, testPixel] of [
 ['top', red, (x, y) => y < 10], ['bottom', yellow, (x, y) => y >= 90],
 ['left', red, x => x < 10], ['right', yellow, x => x >= 90]
]) {
 test(`viền ${side}: dải đỏ hoặc vàng -> phát hiện đúng cạnh và trường ảnh`, async t => {
  const root = await fixture(t, snapshot(item('món-1', 'photo.png')), emptyLedger,
   {'photo.png': png(raster((x, y) => testPixel(x, y) ? color : white))});
  const report = await auditImageBannerOverlays({root, decoder: null});
  assert.equal(report.bannerOverlayCount, 1);
  assert.equal(report.cleanRatePct, 0);
  assert.equal(report.status, 'FAIL');
  assert.equal(report.violations[0].item_id, 'món-1');
  assert.equal(report.violations[0].imageField, 'shelves[0].items[0].image');
  assert.equal(report.violations[0].reason, 'SATURATED_EDGE_BAND');
  assert.deepEqual(report.violations[0].analysis.suspiciousEdges, [side]);
 });
}

test('màu vật thể: vật đỏ ở giữa hoặc toàn ảnh đỏ -> không kết luận viền quảng cáo', () => {
 for (const image of [raster((x, y) => x >= 25 && x < 75 && y >= 25 && y < 75 ? red : white), raster(() => red)])
  assert.equal(analyzeBannerRaster(image).bannerOverlay, false);
});

test('màu viền: xanh, nhạt, tối và đỏ hoàn toàn trong suốt -> không phát hiện', () => {
 for (const color of [[0, 0, 255, 255], [255, 200, 200, 255], [100, 0, 0, 255], [255, 0, 0, 0]])
  assert.equal(analyzeBannerRaster(raster((x, y) => y < 10 ? color : white)).bannerOverlay, false);
});

test('ngưỡng màu: bão hòa bằng ngưỡng và sáng đủ -> phát hiện; thấp hơn -> bỏ qua', () => {
 for (const [color, expected] of [[[200, 70, 70, 255], true], [[200, 71, 71, 255], false],
  [[166, 0, 0, 255], true], [[165, 0, 0, 255], false], [[255, 76, 0, 255], true], [[255, 77, 0, 255], false]])
  assert.equal(analyzeBannerRaster(raster((x, y) => y < 10 ? color : white)).bannerOverlay, expected, String(color));
});

test('mật độ viền: bằng 55 phần trăm -> phát hiện; thiếu một pixel -> bỏ qua', () => {
 const at = analyzeBannerRaster(raster((x, y) => y < 5 || y === 5 && x < 50 ? red : white));
 const below = analyzeBannerRaster(raster((x, y) => y < 5 || y === 5 && x < 49 ? red : white));
 assert.equal(at.bands.top.density, .55);
 assert.equal(at.bannerOverlay, true);
 assert.equal(below.bands.top.density, .549);
 assert.equal(below.bannerOverlay, false);
});

test('dải liên tục: chấm đỏ phân tán đạt mật độ nhưng thiếu hàng dài -> bỏ qua', () => {
 const result = analyzeBannerRaster(raster((x, y) => y < 10 && x % 20 < 11 ? red : white));
 assert.equal(result.bands.top.density, .55);
 assert.equal(result.bands.top.denseLineRatio, 0);
 assert.equal(result.bannerOverlay, false);
});

test('hàng dài: đúng 35 phần trăm -> phát hiện; dưới ngưỡng dù mật độ đủ -> bỏ qua', () => {
 const at = analyzeBannerRaster(raster((x, y) => y < 7 || y < 20 && x < 62 ? red : white, 200, 200));
 const below = analyzeBannerRaster(raster((x, y) => y < 6 || y < 20 && x < 72 ? red : white, 200, 200));
 assert.equal(at.bands.top.denseLineRatio, .35);
 assert.equal(at.bannerOverlay, true);
 assert.ok(below.bands.top.density >= .55);
 assert.equal(below.bands.top.denseLineRatio, .3);
 assert.equal(below.bannerOverlay, false);
});

test('raster: thiếu pixel, kích thước sai, vượt giới hạn -> từ chối; một pixel -> chạy được', () => {
 for (const image of [{width: 0, height: 1, data: []}, {width: 1, height: 1, data: []},
  {width: 4001, height: 4000, data: []}]) assert.throws(() => analyzeBannerRaster(image), /IMAGE_RASTER_INVALID/);
 assert.equal(analyzeBannerRaster(raster(() => white, 1, 1)).bannerOverlay, false);
});

test('mẫu URL: hậu tố frame, overlay, watermark và mã hóa -> đúng một vi phạm mỗi trường', async t => {
 const urls = ['https://cf.shopee.vn/file/sku_frame.jpg', 'https://img.lazada.vn/sku.jpg?overlay=sale',
  'https://p.tiktokcdn.com/sku~watermark.webp', 'https://salt.tikicdn.com/sku_%2566rame.png'];
 const root = await fixture(t, snapshot(...urls.map((url, i) => item(`sku-${i}`, url))));
 const report = await auditImageBannerOverlays({root});
 assert.equal(report.bannerOverlayCount, urls.length);
 assert.deepEqual(report.violations.map(row => row.item_id), urls.map((_, i) => `sku-${i}`));
 assert.ok(report.violations.every(row => row.reason === 'URL_OVERLAY_MARKER' && row.suggestedCleanImage === null));
});

test('mẫu URL: thiếu, mã hóa hỏng, từ chứa frame và watermark ở ranh giới -> không bắt nhầm', () => {
 for (const value of [null, undefined, '', 'https://img.test/framed-chair.jpg', 'https://img.test/mywatermarking.png', '%zz'])
  assert.equal(hasOverlayMarker(value), false);
 for (const value of ['https://img.test/SKU-WATERMARK.jpg', '/images/promo_frame.png', '/images/sale-banner.jpg'])
  assert.equal(hasOverlayMarker(value), true);
});

test('URL sạch: không gọi mạng, chỉ kiểm mẫu -> chưa kiểm pixel, tỷ lệ sạch bằng không', async t => {
 const root = await fixture(t, snapshot(item('remote', 'https://img.test/original.jpg')));
 const report = await auditImageBannerOverlays({root});
 assert.equal(report.totalChecked, 1);
 assert.equal(report.unverifiedCount, 1);
 assert.equal(report.cleanCount, 0);
 assert.equal(report.cleanRatePct, 0);
 assert.equal(report.status, 'INCOMPLETE');
 assert.equal(report.unresolved[0].reason, 'REMOTE_PIXELS_NOT_CHECKED');
});

test('tệp thiếu hoặc hỏng: không tăng số banner hay số ảnh sạch -> vẫn xử lý ảnh sau', async t => {
 const root = await fixture(t, snapshot(item('missing', 'missing.png'), item('broken', 'broken.jpg'), item('ok', 'ok.png')),
  emptyLedger, {'broken.jpg': 'not an image', 'ok.png': png(raster())});
 const report = await auditImageBannerOverlays({root, decoder: null});
 assert.equal(report.errorCount, 2);
 assert.equal(report.bannerOverlayCount, 0);
 assert.equal(report.cleanCount, 1);
 assert.equal(report.cleanRatePct, 33.33);
 assert.deepEqual(report.unresolved.map(row => row.reason), ['IMAGE_FILE_MISSING', 'IMAGE_FORMAT_UNSUPPORTED']);
});

test('đường dẫn: ảnh web cục bộ đọc được; thoát root và giao thức lạ -> báo lỗi', async t => {
 const root = await fixture(t, snapshot(item('ok', '/images/ok.png'), item('escape', '../outside.png'), item('scheme', 'data:image/png;base64,AAA')),
  emptyLedger, {'images/ok.png': png(raster())});
 const report = await auditImageBannerOverlays({root, decoder: null});
 assert.equal(report.cleanCount, 1);
 assert.deepEqual(report.unresolved.map(row => row.reason), ['IMAGE_PATH_OUTSIDE_ROOT', 'IMAGE_SCHEME_UNSUPPORTED']);
});

test('ledger: ảnh ACTIVE và nguồn có watermark -> kiểm cả hai, bỏ ảnh REMOVED', async t => {
 const ledger = {records: [{venue_id: 'quán-1', status: 'ACTIVE', file: 'venue.png', source_url: 'https://img.test/venue_watermark.jpg', ...provenance},
  {venue_id: 'quán-2', status: 'REMOVED', file: 'missing.png', ...provenance},
  {venue_id: 'quán-3', status: 'ACTIVE', file: null, ...provenance}]};
 const root = await fixture(t, snapshot(), ledger, {'venue.png': png(raster())});
 const report = await auditImageBannerOverlays({root, decoder: null});
 assert.equal(report.totalChecked, 3);
 assert.equal(report.bannerOverlayCount, 1);
 assert.equal(report.errorCount, 1);
 assert.equal(report.violations[0].item_id, 'quán-1');
 assert.equal(report.violations[0].imageField, 'records[0].source_url');
 assert.equal(report.violations[0].suggestedCleanImage, 'venue.png');
});

test('khối snapshot: media, srcset, danh sách images và ledger -> tổng bằng các khối', async t => {
 const snap = {shelves: [{id: 'deals', items: [item('same', 'ok.png', {media: {src: 'ok.png', srcset: 'ok.png 1x, https://img.test/frame.jpg 2x'}})]},
  {id: 'danang', items: [item('same', 'https://img.test/watermark.jpg')]}], themeCombos: [{id: 'combo', images: ['ok.png']}]};
 const root = await fixture(t, snap, {records: [{venue_id: 'q', status: 'ACTIVE', file: 'missing.png', ...provenance}]}, {'ok.png': png(raster())});
 const report = await auditImageBannerOverlays({root, decoder: null});
 for (const key of ['totalChecked', 'bannerOverlayCount', 'cleanCount', 'errorCount', 'unverifiedCount'])
  assert.equal(report[key], Object.values(report.blocks).reduce((sum, block) => sum + block[key], 0));
 assert.equal(report.blocks['snapshot:deals'].totalChecked, 4);
 assert.equal(report.blocks['snapshot:deals'].cleanRatePct, 75);
 assert.equal(report.blocks['snapshot:danang'].bannerOverlayCount, 1);
 assert.equal(report.blocks['snapshot:themeCombos'].cleanCount, 1);
 assert.equal(report.blocks['ledger:danang'].errorCount, 1);
 assert.equal(report.violations[0].suggestedCleanImage, 'ok.png');
 assert.equal(report.violations[1].suggestedCleanImage, null);
});

test('đầu vào rỗng: không ảnh -> số đếm và tỷ lệ bằng không, không chia cho không', async t => {
 const report = await auditImageBannerOverlays({root: await fixture(t)});
 assert.equal(report.totalChecked, 0);
 assert.equal(report.cleanRatePct, 0);
 assert.equal(report.status, 'PASS');
 assert.deepEqual(report.blocks, {});
});

test('đầu vào thiếu hoặc sai: không báo sạch -> JSON có lỗi đầu vào', async t => {
 const root = await fixture(t, {shelves: 'bad'}, {records: 'bad'});
 let report = await auditImageBannerOverlays({root});
 assert.equal(report.status, 'INCOMPLETE');
 assert.deepEqual(report.inputErrors.map(row => row.reason), ['SNAPSHOT_SHELVES_INVALID', 'LEDGER_RECORDS_INVALID']);
 await rm(join(root, 'src/site-snapshot.json'));
 await writeFile(join(root, 'state/cloud/images/danang-photo-ledger.json'), '{');
 report = await auditImageBannerOverlays({root});
 assert.deepEqual(report.inputErrors.map(row => row.reason), ['INPUT_MISSING', 'INPUT_UNREADABLE']);
});

test('đầu vào null và ledger file trắng: không coi là ảnh sạch -> lỗi rõ ràng', async t => {
 const root = await fixture(t, null, null);
 const invalid = await auditImageBannerOverlays({root});
 assert.equal(invalid.inputErrors.length, 2);
 assert.equal(invalid.status, 'INCOMPLETE');
 const missing = await auditImageBannerOverlays({root, snapshot: snapshot(), ledger: {records: [
  {venue_id: 'q', status: 'ACTIVE', file: '  ', ...provenance}]}});
 assert.equal(missing.errorCount, 1);
 assert.equal(missing.unresolved[0].reason, 'IMAGE_FILE_MISSING');
});

test('biên tải: nhiều ảnh đều lỗi và khóa trùng -> không bỏ mục, kết quả ổn định', async t => {
 const items = Array.from({length: 100}, (_, i) => item('same', `missing-${i}.png`));
 const root = await fixture(t, snapshot(...items));
 const first = await auditImageBannerOverlays({root});
 assert.equal(first.totalChecked, items.length);
 assert.equal(first.errorCount, first.totalChecked);
 assert.equal(first.unresolved.length, items.length);
 assert.deepEqual(await auditImageBannerOverlays({root}), first);
});

for (const [name, image, expectedCode] of [['sạch', 'ok.png', 0], ['banner', 'https://img.test/frame.jpg', 2], ['thiếu', 'missing.png', 1]]) {
 test(`lệnh độc lập ${name}: xuất JSON đủ số đếm -> mã ${expectedCode}, không ghi tệp`, async t => {
  const root = await fixture(t, snapshot(item('sku', image)), emptyLedger, {'ok.png': png(raster())});
  const before = await readdir(root, {recursive: true});
  const result = run(['--root', root]);
  assert.equal(result.status, expectedCode, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report, await auditImageBannerOverlays({root}));
  for (const key of ['totalChecked', 'bannerOverlayCount', 'cleanRatePct']) assert.equal(typeof report[key], 'number');
  assert.deepEqual(await readdir(root, {recursive: true}), before);
 });
}

test('tham số lệnh: chọn snapshot và ledger khác; cờ thiếu hoặc lạ -> lỗi rõ ràng', async t => {
 const root = await fixture(t);
 const valid = run(['--root', root, '--snapshot', 'src/site-snapshot.json', '--ledger', 'state/cloud/images/danang-photo-ledger.json']);
 assert.equal(valid.status, 0, valid.stderr);
 for (const args of [['--root'], ['--unknown', root], ['--root', '--ledger']]) {
  const result = run(args);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Usage:/);
 }
});

test('hợp đồng bắt lỗi: cố ý bỏ ngưỡng mật độ -> test ảnh viền đỏ bắt được', async t => {
 const root = await fixture(t);
 const original = await readFile(script, 'utf8'), needle = 'bands[side].density >= BANNER_RULE.density';
 assert.ok(original.includes(needle));
 const dependency = pathToFileURL(fileURLToPath(new URL('../lib/image-raster.mjs', import.meta.url))).href;
 const mutantFile = join(root, 'mutant.mjs');
 await writeFile(mutantFile, original.replace("'../lib/image-raster.mjs'", JSON.stringify(dependency)).replace(needle, 'bands[side].density > 1'));
 const mutant = await import(pathToFileURL(mutantFile).href);
 const image = raster((x, y) => y < 10 ? red : white);
 assert.equal(analyzeBannerRaster(image).bannerOverlay, true);
 assert.throws(() => assert.equal(mutant.analyzeBannerRaster(image).bannerOverlay, true), assert.AssertionError);
});
