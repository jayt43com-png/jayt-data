import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm, stat} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildVoucherExpiryHistogram, runVoucherExpiryHistogram} from '../scripts/voucher-expiry-histogram.mjs';

const now = Date.parse('2026-11-18T00:00:00Z'), HOUR = 3600000;
const iso = hours => new Date(now + hours * HOUR).toISOString();
const coupon = (id = 'a', patch = {}) => ({voucher_id: id, code: 'MÃ-CHUNG', platform: 'shopee',
 source: 'fixture', observed_at: iso(-1), checked_at: iso(-1), expires_at: iso(48), min_spend: 100000, price: 90000, ...patch});
const build = records => buildVoucherExpiryHistogram([{couponRecords: records}], {now});
const stats = records => build(records).per_marketplace.shopee;
async function sandbox(t) {
 const fixtures = new URL('./fixtures/', import.meta.url);
 await mkdir(fixtures, {recursive: true});
 const root = await mkdtemp(new URL('V2-10693-', fixtures));
 t.after(() => rm(root, {recursive: true, force: true}));
 return root;
}

for (const [hours, bucket] of [[1, 'lt_24h'], [24 - 1 / HOUR, 'lt_24h'], [24, 'h24_72'], [72, 'h24_72'], [72 + 1 / HOUR, 'gt_72h'], [0, 'expired'], [-1, 'expired']]) {
 test(`hạn: còn ${hours} giờ -> ${bucket}`, () => {
  const result = stats([coupon('a', {expires_at: iso(hours)})]);
  assert.equal(result[bucket], 1);
  assert.equal(result.total, 1);
  assert.equal(['lt_24h', 'h24_72', 'gt_72h', 'missing_expiry', 'expired'].reduce((n, key) => n + result[key], 0), result.total);
 });
}
test('hạn: thiếu, null, sai, 2038 mẫu, expiry_known false -> thiếu hạn thật', () => {
 for (const expires_at of [undefined, null, '', 'sai', '2038-01-18T00:00:00Z', '2026-11-20T00:00:00']) {
  assert.equal(stats([coupon('a', {expires_at, expiresAt: iso(1), refresh_by: iso(1)})]).missing_expiry, 1);
 }
 assert.equal(stats([coupon('a', {expiry_known: false})]).missing_expiry, 1);
});
test('giờ kiểm: mới, đúng 24 giờ, quá 24 giờ -> chỉ đếm quá 24 giờ', () => {
 const result = stats([coupon('fresh'), coupon('edge', {checked_at: iso(-24)}), coupon('old', {checked_at: iso(-24 - 1 / HOUR)})]);
 assert.equal(result.checked_over_24h, 1);
 assert.equal(result.missing_checked_at, 0);
});
test('giờ kiểm: thiếu, sai và tương lai -> báo thiếu, không mượn observed_at', () => {
 const result = stats([undefined, null, 'sai', iso(1)].map((checked_at, id) => coupon(String(id), {checked_at})));
 assert.equal(result.missing_checked_at, 4);
 assert.equal(result.checked_over_24h, 0);
 assert.equal(stats([coupon('shelf', {checked_at: undefined, source: {checkedAt: iso(-25)}})]).checked_over_24h, 1);
});
test('giỏ: min lớn hơn, bằng, nhỏ hơn giá và số 0 -> chỉ đếm lớn hơn', () => {
 const result = stats([coupon('over'), coupon('equal', {min_spend: 90000}), coupon('under', {min_spend: 80000}), coupon('zero', {min_spend: 0, price: 0})]);
 assert.equal(result.min_spend_over_price, 1);
 assert.equal(result.missing_min_spend, 0);
 assert.equal(result.missing_price, 0);
});
test('giỏ: thiếu, null, chuỗi và âm -> báo thiếu, không mặc định bằng 0', () => {
 for (const value of [undefined, null, '100000', -1]) {
  const result = stats([coupon('min', {min_spend: value}), coupon('price', {price: value})]);
  assert.equal(result.missing_min_spend, 1);
  assert.equal(result.missing_price, 1);
  assert.equal(result.min_spend_over_price, 0);
 }
 assert.equal(stats([coupon('alias', {min_spend: undefined, price: undefined, classification: {minimum_spend: 100000}, price_vnd: 90000})]).min_spend_over_price, 1);
});
test('sàn: kệ rỗng -> EMPTY; không có nguồn -> NO_DATA, không bịa mã', () => {
 const result = buildVoucherExpiryHistogram([{shelves: [{id: 'vouchers-tiki', items: []}]}], {now});
 assert.equal(result.per_marketplace.tiki.status, 'EMPTY');
 assert.equal(result.per_marketplace.tiki.total, 0);
 assert.equal(result.per_marketplace.shopee.status, 'NO_DATA');
 assert.equal(buildVoucherExpiryHistogram([], {now}).status, 'NO_INPUT');
});
test('danh tính: trùng giữa hai kệ và couponRecords -> đếm một, lấy hạn nguồn', () => {
 const projection = {...coupon('a'), voucher_id: undefined, id: 'shopee:a', expires_at: undefined, expiresAt: iso(1)};
 const result = buildVoucherExpiryHistogram([{shelves: [1, 2].map(() => ({id: 'vouchers-shopee', items: [projection]})), couponRecords: [coupon()]}], {now});
 assert.equal(result.per_marketplace.shopee.total, 1);
 assert.equal(result.per_marketplace.shopee.h24_72, 1);
 assert.equal(result.duplicate_rows, 2);
});
test('danh tính: cùng code khác voucher_id hoặc sàn -> giữ riêng, không nối theo code', () => {
 const result = build([coupon('shop-1'), coupon('shop-2'), coupon('shop-1', {platform: 'tiki'})]);
 assert.equal(result.totals.total, 3);
 assert.equal(result.per_marketplace.shopee.total, 2);
 assert.equal(result.per_marketplace.tiki.total, 1);
 assert.equal(result.duplicate_rows, 0);
});
test('danh tính: bản kiểm mới nhất và raw ưu tiên hơn kệ -> kết quả ổn định', () => {
 const old = coupon('a', {checked_at: iso(-30), expires_at: iso(-1)}), fresh = coupon();
 assert.equal(stats([old, fresh]).h24_72, 1);
 assert.equal(stats([fresh, old]).h24_72, 1);
 assert.equal(stats([coupon('0', {voucher_id: 0})]).total, 1);
});
test('tải: 5000 dòng lỗi và mã tốt cuối -> cách ly đủ, không bỏ mã cuối', () => {
 const invalid = Array.from({length: 5000}, () => ({source: 'fixture', observed_at: iso(-1), code: 'X'}));
 const result = build([...invalid, null, coupon()]);
 assert.equal(result.rejected_rows, invalid.length + 1);
 assert.equal(result.totals.total, 1);
 assert.equal(build(invalid).totals.total, 0);
});
test('kệ: hub không có code -> không đếm; expiresAt bảo thủ không thành hạn thật', () => {
 const result = buildVoucherExpiryHistogram([{shelves: [{id: 'vouchers-shopee', items: [{id: 'hub'}, coupon('a', {expires_at: undefined, expiresAt: iso(1)})]}]}], {now});
 assert.equal(result.totals.total, 1);
 assert.equal(result.totals.missing_expiry, 1);
 assert.equal(result.non_coupon_items, 1);
});
test('nguồn: feeds.coupons và artifact optimizer -> giữ số thật và khử trùng', () => {
 const result = buildVoucherExpiryHistogram([{feeds: {coupons: {records: [coupon()]}}}, {schema: 'jayt-coupons-optimized-v1', coupons: [coupon(), coupon('b')]}], {now});
 assert.equal(result.totals.total, 2);
 assert.equal(result.duplicate_rows, 1);
});
test('chạy tệp: lần hai không đổi, nguồn chỉ đọc, JSON lỗi được báo', async t => {
 const directory = await sandbox(t), input = JSON.stringify({couponRecords: [coupon(), coupon('expired', {expires_at: iso(-1)}), coupon('unknown', {expires_at: null})]});
 await writeFile(join(directory, 'records.json'), input);
 await writeFile(join(directory, 'broken.json'), '{');
 await writeFile(join(directory, 'vouchers-tiki.json'), '[]');
 const first = await runVoucherExpiryHistogram({directory, now});
 const outputFile = join(directory, 'voucher-expiry-histogram.json'), bytes = await readFile(outputFile, 'utf8'), mtime = (await stat(outputFile)).mtimeMs;
 const second = await runVoucherExpiryHistogram({directory, now});
 assert.deepEqual(first, second);
 assert.equal(await readFile(outputFile, 'utf8'), bytes);
 assert.equal((await stat(outputFile)).mtimeMs, mtime);
 assert.equal(await readFile(join(directory, 'records.json'), 'utf8'), input);
 assert.equal(second.totals.total, 3);
 assert.equal(second.totals.expired, 1);
 assert.equal(second.totals.missing_expiry, 1);
 assert.deepEqual(second.unreadable_files, ['broken.json']);
 assert.equal(second.per_marketplace.tiki.status, 'EMPTY');
});
test('chạy tệp: thư mục thiếu -> NO_INPUT, dry-run không tạo tệp', async t => {
 const directory = join(await sandbox(t), 'missing');
 assert.equal((await runVoucherExpiryHistogram({directory, now, dryRun: true})).status, 'NO_INPUT');
 await assert.rejects(readdir(directory), {code: 'ENOENT'});
});
test('dòng lệnh: chạy thật trên fixture -> xuất JSON đúng; đối số sai -> lỗi', async t => {
 const directory = await sandbox(t);
 await writeFile(join(directory, 'records.json'), JSON.stringify({couponRecords: [coupon()]}));
 const script = new URL('../scripts/voucher-expiry-histogram.mjs', import.meta.url);
 const {fileURLToPath} = await import('node:url');
 const args = [fileURLToPath(script), '--directory', directory, '--now', new Date(now).toISOString()];
 const result = spawnSync(process.execPath, args, {encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr);
 assert.equal(JSON.parse(result.stdout).totals.total, 1);
 assert.equal(JSON.parse(await readFile(join(directory, 'voucher-expiry-histogram.json'), 'utf8')).totals.h24_72, 1);
 for (const invalid of [['--now', 'sai'], ['--bad'], ['--now'], ['--dry-run', '--dry-run']]) {
  assert.equal(spawnSync(process.execPath, [fileURLToPath(script), ...invalid], {encoding: 'utf8'}).status, 1);
 }
});
test('đầu vào: đồng hồ lỗi hoặc documents sai -> từ chối', () => {
 for (const value of [NaN, Infinity, 1e20]) assert.throws(() => buildVoucherExpiryHistogram([], {now: value}), /INPUT_INVALID/);
 assert.throws(() => buildVoucherExpiryHistogram(null, {now}), /INPUT_INVALID/);
});
test('đầu vào: shelves sai kiểu -> báo dòng lỗi, không dừng cả lần chạy', () => {
 const result = buildVoucherExpiryHistogram([{shelves: {}}, {couponRecords: [coupon()]}], {now});
 assert.equal(result.rejected_rows, 1);
 assert.equal(result.totals.total, 1);
});
test('đầu ra: trùng đường dẫn nguồn -> từ chối ghi đè, giữ nguyên nguồn', async t => {
 const directory = await sandbox(t), outputFile = join(directory, 'records.json');
 const original = JSON.stringify({couponRecords: [coupon()]});
 await writeFile(outputFile, original);
 await assert.rejects(runVoucherExpiryHistogram({directory, outputFile, now}), /OUTPUT_CONFLICT/);
 assert.equal(await readFile(outputFile, 'utf8'), original);
});
test('đột biến: đổi ranh giới 24 giờ thành <= -> chính test biên bắt lỗi', async t => {
 const directory = await sandbox(t);
 const source = await readFile(new URL('../scripts/voucher-expiry-histogram.mjs', import.meta.url), 'utf8');
 const mutant = source.replace('remaining < 24 * HOUR', 'remaining <= 24 * HOUR');
 assert.notEqual(mutant, source);
 await writeFile(join(directory, 'mutant.mjs'), mutant);
 const suite = (await readFile(new URL('./voucher-expiry-histogram.test.mjs', import.meta.url), 'utf8'))
  .replace('../scripts/voucher-expiry-histogram.mjs', './mutant.mjs');
 const suiteFile = join(directory, 'mutant.test.mjs');
 await writeFile(suiteFile, suite);
 const env = {...process.env};
 delete env.NODE_TEST_CONTEXT;
 const result = spawnSync(process.execPath, ['--test', '--test-name-pattern=h24_72$', suiteFile], {encoding: 'utf8', env});
 assert.equal(result.status, 1, result.stdout + result.stderr);
 assert.match(result.stdout + result.stderr, /ERR_ASSERTION|AssertionError/);
});
