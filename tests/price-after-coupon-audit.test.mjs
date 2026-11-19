import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, writeFile, stat, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {auditPriceAfterCoupon as audit, runPriceAfterCouponAudit as run} from '../scripts/price-after-coupon-audit.mjs';

const now = Date.parse('2026-11-19T12:00:00Z');
const observed_at = '2026-11-19T11:00:00Z';
function deal(extra = {}) {
 return {id: 'fixture-deal', platform: 'shopee', source: 'fixture', observed_at,
  priceVnd: 100000, price_after_coupon: 80000,
  best_coupon: {voucher_id: 'fixture-voucher', code: 'FIXTURE', source: 'fixture', observed_at,
   expires_at: '2026-11-20T12:00:00Z', kind: 'AMOUNT', value: 20000, min_spend: 100000}, ...extra};
}
const snapshot = items => ({shelves: [{id: 'deals', items}]});
const check = item => audit(snapshot([item]), {now});
const has = (item, reason) => assert.equal(check(item).errors[reason], 1);
const script = fileURLToPath(new URL('../scripts/price-after-coupon-audit.mjs', import.meta.url));
const cli = args => spawnSync(process.execPath, [script, ...args], {encoding: 'utf8', timeout: 10000});

test('giá sau mã: đầy đủ điều kiện, min bằng giá -> đúng 80000', () => {
 assert.equal(check(deal()).valid, 1);
 assert.equal(check(deal()).invalid, 0);
 const item = deal(); item.best_coupon.source = {label: 'fixture', checkedAt: observed_at};
 assert.equal(check(item).valid, 1);
});

test('sai số: lệch một đồng hai phía -> hợp lệ', () => {
 for (const price_after_coupon of [79999, 80001]) assert.equal(check(deal({price_after_coupon})).valid, 1);
});

test('sai số: lệch hai đồng hai phía -> PRICE_MISMATCH', () => {
 for (const price_after_coupon of [79998, 80002]) has(deal({price_after_coupon}), 'PRICE_MISMATCH');
});

test('đột biến: nới sai số lên hai đồng -> phép kiểm hợp đồng bắt lỗi', async () => {
 const source = await readFile(script, 'utf8');
 const broken = source.replace("Math.abs(stored - expected) > 1", "Math.abs(stored - expected) > 2");
 assert.notEqual(broken, source);
 const mutant = await import(`data:text/javascript;base64,${Buffer.from(broken).toString('base64')}`);
 const result = mutant.auditPriceAfterCoupon(snapshot([deal({price_after_coupon: 80002})]), {now});
 assert.throws(() => assert.equal(result.errors.PRICE_MISMATCH, 1), {code: 'ERR_ASSERTION'});
});

test('đơn tối thiểu: lớn hơn giá một đồng -> sai điều kiện', () => {
 const item = deal(); item.best_coupon.min_spend = 100001;
 has(item, 'MIN_SPEND_ABOVE_PRICE');
});

test('đơn tối thiểu: thiếu, null, chuỗi, âm -> không mặc định thành 0', () => {
 for (const minimum of [undefined, null, '0', -1]) {
  const item = deal(); item.best_coupon.min_spend = minimum;
  has(item, 'MISSING_OR_INVALID_MIN_SPEND');
 }
 const item = deal(); item.best_coupon.min_spend = 0;
 assert.equal(check(item).valid, 1);
});

test('hạn mã: quá hạn, đúng ranh và còn một mili giây -> sai, sai, đúng', () => {
 for (const offset of [-1, 0, 1]) {
  const item = deal(); item.best_coupon.expires_at = new Date(now + offset).toISOString();
  assert.equal(check(item).invalid, offset <= 0 ? 1 : 0);
 }
});

test('hạn mã: thiếu hoặc sai, chỉ có refresh_by -> không mượn hạn', () => {
 for (const expiry of [undefined, null, 'bad']) {
  const item = deal(); item.best_coupon.expires_at = expiry;
  item.best_coupon.refresh_by = '2026-11-21T00:00:00Z';
  has(item, 'MISSING_COUPON_EXPIRY');
 }
});

test('mã nguồn: thiếu best_coupon, null hoặc chỉ có best_coupon -> báo lỗi', () => {
 const item = deal(); delete item.best_coupon;
 has(item, 'MISSING_BEST_COUPON');
 has(deal({best_coupon: null}), 'MISSING_BEST_COUPON');
 const missingPrice = deal(); delete missingPrice.price_after_coupon;
 has(missingPrice, 'INVALID_PRICE_AFTER_COUPON');
});

test('mã nguồn: thiếu id, code, nguồn, giờ nguồn -> từng lỗi được đếm', () => {
 for (const key of ['voucher_id', 'code', 'source', 'observed_at']) {
  const item = deal(); delete item.best_coupon[key];
  has(item, ['source', 'observed_at'].includes(key) ? 'MISSING_COUPON_SOURCE' : 'MISSING_COUPON_ID_OR_CODE');
 }
});

test('trần giảm: giảm vượt trần -> giá kỳ vọng 90000 và lỗi trần', () => {
 const item = deal(); item.best_coupon.max_discount = 10000;
 const result = check(item);
 assert.equal(result.failures[0].expected_price_after_coupon, 90000);
 assert.equal(result.errors.DISCOUNT_ABOVE_CAP, 1);
 item.price_after_coupon = 90000;
 assert.equal(check(item).valid, 1);
});

test('phần trăm: 15%, trần 10000 -> 90000; trần 20000 -> 85000', () => {
 const item = deal({price_after_coupon: 90000});
 Object.assign(item.best_coupon, {kind: 'PERCENT', value: 15, max_discount: 10000});
 assert.equal(check(item).valid, 1);
 item.best_coupon.max_discount = 20000; item.price_after_coupon = 85000;
 assert.equal(check(item).valid, 1);
 item.priceVnd = 100003; item.best_coupon.min_spend = 0; item.price_after_coupon = 85003;
 assert.equal(check(item).valid, 1);
});

test('phần trăm: thiếu trần, trần 0, phần trăm >100, freeship -> sai', () => {
 for (const terms of [{kind: 'PERCENT', value: 10}, {kind: 'PERCENT', value: 10, max_discount: 0},
  {kind: 'PERCENT', value: 101, max_discount: 10000}, {kind: 'FREESHIP', value: 20000}]) {
  const item = deal(); Object.assign(item.best_coupon, terms);
  assert.equal(check(item).invalid, 1);
 }
});

test('classification: dữ liệu chuẩn repo -> tính lại độc lập, bắt discount_vnd sai', () => {
 const item = deal();
 item.best_coupon.classification = {kind: 'AMOUNT', discount_value: 20000, minimum_spend: 0, max_value: null};
 item.best_coupon.discount_vnd = 20000;
 assert.equal(check(item).valid, 1);
 item.best_coupon.discount_vnd = 20002;
 has(item, 'DISCOUNT_MISMATCH');
 delete item.best_coupon.classification; delete item.best_coupon.kind; delete item.best_coupon.value;
 has(item, 'INVALID_DISCOUNT_TERMS');
});

test('giá: cao hơn giá gốc, bằng 0, âm, thiếu hoặc không phải số -> sai', () => {
 has(deal({price_after_coupon: 100001}), 'PRICE_ABOVE_ORIGINAL');
 for (const price_after_coupon of [0, -1, null, '80000', NaN]) has(deal({price_after_coupon}), 'INVALID_PRICE_AFTER_COUPON');
 for (const priceVnd of [0, -1, null, '100000', NaN]) has(deal({priceVnd}), 'INVALID_PRICE');
 const item = deal({price_after_coupon: 0}); item.best_coupon.value = 100000;
 has(item, 'NON_POSITIVE_PRICE_AFTER_COUPON');
});

test('theo sàn và lỗi: nhiều lỗi một deal -> đếm deal một lần, đếm đủ loại', () => {
 const bad = deal({platform: 'lazada', price_after_coupon: 100002});
 bad.best_coupon.min_spend = 200000;
 const result = audit({...snapshot([deal(), bad, {id: 'plain'}, null]), listingOffers: [deal({platform: 'tiki'})]}, {now});
 assert.equal(result.total, result.valid + result.invalid);
 assert.equal(result.valid, 2); assert.equal(result.invalid, 1);
 assert.equal(result.by_platform.shopee.valid, 1); assert.equal(result.by_platform.tiki.valid, 1);
 assert.equal(result.by_platform.lazada.invalid, 1);
 assert.equal(result.errors.MIN_SPEND_ABOVE_PRICE, 1); assert.equal(result.errors.PRICE_ABOVE_ORIGINAL, 1);
});

test('biên tải: 2000 deal lỗi, id và code trùng -> xử lý mọi vị trí, không sửa đầu vào', () => {
 const input = snapshot(Array.from({length: 2000}, (_, i) => deal({platform: i % 2 ? 'shopee' : 'tiki', best_coupon: null})));
 const before = structuredClone(input), result = audit(input, {now});
 assert.equal(result.invalid, input.shelves[0].items.length);
 assert.equal(result.errors.MISSING_BEST_COUPON, result.total);
 assert.equal(result.by_platform.shopee.invalid + result.by_platform.tiki.invalid, result.invalid);
 assert.deepEqual(input, before);
 assert.equal(audit(snapshot([]), {now}).total, 0);
});

test('đầu vào hỏng: cấu trúc hoặc giờ sai -> dừng trước khi ghi', () => {
 for (const input of [null, {}, {shelves: [null]}, {shelves: [{items: {}}]}, {...snapshot([]), listingOffers: {}}]) {
  assert.throws(() => audit(input, {now}), /PRICE_AUDIT_/);
 }
 assert.throws(() => audit(snapshot([]), {now: NaN}), /CLOCK_INVALID/);
});

test('chạy độc lập: ghi JSON, lần hai giữ nội dung và mtime; đầu vào lỗi giữ bản cũ', async t => {
 const directory = await mkdtemp(join(tmpdir(), 'price-after-coupon-audit-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const input = join(directory, 'snapshot.json'), output = join(directory, 'nested', 'audit.json');
 await writeFile(input, JSON.stringify(snapshot([deal()])));
 const args = ['--snapshot', input, '--output', output, '--now', new Date(now).toISOString()];
 const first = cli(args); assert.equal(first.status, 0, first.stderr);
 assert.equal(JSON.parse(first.stdout).valid, 1);
 const bytes = await readFile(output, 'utf8'), mtime = (await stat(output)).mtimeMs;
 const second = cli(args); assert.equal(second.status, 0, second.stderr);
 assert.equal(await readFile(output, 'utf8'), bytes);
 assert.equal((await stat(output)).mtimeMs, mtime);
 for (const extra of [['--bad', 'x'], ['--now', 'bad'], ['--output'], ['--snapshot', input]]) {
  assert.notEqual(cli([...args, ...extra]).status, 0);
 }
 await assert.rejects(run({snapshotFile: input, outputFile: input}), /OVERWRITES_SOURCE/);
 await writeFile(input, '{}');
 await assert.rejects(run({snapshotFile: input, outputFile: output, now}), /SNAPSHOT_INVALID/);
 assert.equal(await readFile(output, 'utf8'), bytes);
});

test('chạy mặc định: không cần workflow, snapshot không có mã -> báo 0 và giữ tệp lần hai', async t => {
 const directory = await mkdtemp(join(tmpdir(), 'price-after-coupon-default-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 await mkdir(join(directory, 'state'));
 await writeFile(join(directory, 'state', 'site-snapshot.json'), JSON.stringify(snapshot([])));
 const invoke = () => spawnSync(process.execPath, [script], {cwd: directory, encoding: 'utf8', timeout: 10000});
 const first = invoke();
 assert.equal(first.status, 0, first.stderr);
 const output = join(directory, 'state', 'out', 'price-after-coupon-audit.json');
 const bytes = await readFile(output, 'utf8'), mtime = (await stat(output)).mtimeMs;
 const report = JSON.parse(bytes);
 assert.equal(report.total, 0);
 assert.equal(report.valid, 0);
 assert.equal(report.invalid, 0);
 assert.deepEqual(JSON.parse(first.stdout).by_platform, report.by_platform);
 for (const counts of Object.values(report.by_platform)) {
  assert.deepEqual(counts, {total: 0, valid: 0, invalid: 0, errors: {}});
 }
 const second = invoke();
 assert.equal(second.status, 0, second.stderr);
 assert.equal(await readFile(output, 'utf8'), bytes);
 assert.equal((await stat(output)).mtimeMs, mtime);
});
