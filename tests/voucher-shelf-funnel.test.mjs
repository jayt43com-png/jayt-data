import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, readFile, writeFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {buildVoucherShelfFunnel, funnelInputRecords, runVoucherShelfFunnel} from '../scripts/voucher-shelf-funnel.mjs';

const now = Date.parse('2026-11-18T00:00:00Z'), HOUR = 3600000;
const iso = hours => new Date(now + hours * HOUR).toISOString();
const coupon = (id = 'a', patch = {}) => ({id, voucher_id: id, platform: 'shopee', code: 'MÃ-CHUNG',
 source: 'fixture', observed_at: iso(-1), checked_at: iso(-1), expires_at: iso(48), scope: 'platform_wide',
 classification: {minimum_spend: 100000, kind: 'AMOUNT', discount_value: 15000,
  new_customer_only: false, all_categories: true}, ...patch});
const shelf = records => ({shelves: [{id: 'vouchers-shopee', items: records.map(row => ({id: 'shopee:' + row.id, code: row.code}))}]});
const build = (records, snapshot = shelf(records)) => buildVoucherShelfFunnel(records, snapshot, {now});
const stats = (records, snapshot) => build(records, snapshot).per_marketplace.shopee;
function reconcile(report) {
 for (const result of [...Object.values(report.per_marketplace), report.totals]) {
  assert.equal(result.raw, result.len_ke + Object.values(result.loai).reduce((sum, value) => sum + value, 0));
  assert.equal(result.chenh, 0);
  assert.ok(result.raw >= result.qua_precheck && result.qua_precheck >= result.con_han && result.raw >= result.len_ke);
 }
}
async function sandbox(t) {
 const directory = await mkdtemp(new URL('./fixtures/V2-10698-', import.meta.url));
 t.after(() => rm(directory, {recursive: true, force: true}));
 await mkdir(join(directory, 'out'));
 return directory;
}

test('automatic feed workflow runs the funnel after collection and retains its report', async () => {
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /schedule:\s*\n(?:[^\n]*\n)*?\s+- cron:/);
 const collect = workflow.indexOf('run: node scripts/cloud-feed-jobs.mjs --live');
 const funnel = workflow.indexOf('run: node scripts/voucher-shelf-funnel.mjs');
 assert.ok(collect >= 0 && funnel > collect);
 const step = workflow.slice(workflow.lastIndexOf('      - name:', funnel), funnel);
 assert.match(step, /if: env\.FIXTURES != 'true' && steps\.collect\.outcome == 'success'/);
 assert.match(workflow.slice(workflow.indexOf('uses: ./.github/actions/nop-artifact')), /state\/out\/voucher-shelf-funnel\.json/);
});

test('snapshot presence counts missing checked_at separately from actual exclusions and duplicates', () => {
 const on = coupon('on', {checked_at: undefined}), off = coupon('off', {checked_at: undefined});
 const report = build([on, on, off], shelf([on])), result = report.per_marketplace.shopee;
 assert.equal(result.raw, 3);
 assert.equal(result.len_ke, 1);
 assert.equal(result.loai.duplicate, 1);
 assert.equal(result.loai.missing_checked_at, 1);
 assert.deepEqual(result.dieu_kien_khong_dat, {missing_checked_at: 1});
 assert.deepEqual(report.totals.dieu_kien_khong_dat, result.dieu_kien_khong_dat);
 assert.equal(build([on], shelf([])).totals.len_ke, 0);
 reconcile(report);
});

test('real captured API rows on snapshot remain counted despite unknown conditions', async () => {
 const capture = JSON.parse(await readFile(new URL('./fixtures/real/at-shopee-freeship-rows.json', import.meta.url), 'utf8'));
 const records = funnelInputRecords({couponInput: {snapshots: [{merchant: 'shopee', data: capture.rows}]}});
 assert.ok(records.length > 0);
 assert.ok(records.every(row => row.checked_at == null));
 const report = build(records);
 assert.equal(report.totals.len_ke, records.length);
 assert.equal(report.totals.qua_precheck, 0);
 assert.equal(report.totals.dieu_kien_khong_dat.precheck_customer_unknown, records.length);
 assert.equal(Object.values(report.totals.loai).reduce((sum, count) => sum + count, 0), 0);
 reconcile(report);
});

test('phễu: sàn 0 mã -> đủ năm sàn, mọi tổng bằng 0', () => {
 const report = build([]);
 assert.equal(Object.keys(report.per_marketplace).length, 5);
 assert.equal(report.totals.raw, 0);
 reconcile(report);
});
test('phễu: mã đủ dữ liệu lên snapshot -> bốn bước đều bằng 1', () => {
 const result = stats([coupon()]);
 for (const stage of ['raw', 'qua_precheck', 'con_han', 'len_ke']) assert.equal(result[stage], 1);
 reconcile(build([coupon()]));
});
test('danh tính: trùng id, cùng code khác shop và khác sàn -> chỉ loại trùng id', () => {
 const records = [coupon(), coupon(), coupon('b', {scope: 'shop', shop_id: '2'}), coupon('a', {platform: 'tiki'})];
 const report = build(records, {shelves: [...shelf(records.slice(0, 3)).shelves,
  {id: 'vouchers-tiki', items: [{id: 'tiki:a', code: 'MÃ-CHUNG'}]}]});
 assert.equal(report.totals.raw, 4);
 assert.equal(report.totals.loai.duplicate, 1);
 assert.equal(report.totals.len_ke, 3);
 reconcile(report);
});
test('danh tính: id có tiền tố sàn, id số 0, thiếu id và sàn lạ -> không mất hàng', () => {
 const records = [coupon('shopee:ACCESSTRADE:123:CODE'), coupon(0), coupon(null), coupon('x', {platform: '__proto__'})];
 const report = build(records);
 assert.equal(report.totals.len_ke, 2);
 assert.equal(report.unknown_platform, 1);
 assert.equal(report.totals.loai.precheck_identity_unknown, 2);
 reconcile(report);
});
for (const [hours, reason] of [[-1, 'expired'], [0, 'expired'], [1 / HOUR, null], [48, null]]) {
 test(`hạn: còn ${hours} giờ -> ${reason ?? 'lên kệ'}`, () => {
  const row = coupon('a', {expires_at: iso(hours)});
  const result = stats([row], shelf(reason ? [] : [row]));
  assert.equal(result.con_han, reason ? 0 : 1);
  assert.equal(result.loai.expired, reason ? 1 : 0);
  assert.equal(result.len_ke, reason ? 0 : 1);
 });
}
for (const expires_at of [undefined, null, 'sai', '2038-01-01T00:00:00Z']) {
 test(`hạn: ${expires_at} -> thiếu hạn, không mượn expiresAt hoặc refresh_by`, () => {
  const result = stats([coupon('a', {expires_at, expiresAt: iso(48), refresh_by: iso(48)})], shelf([]));
  assert.equal(result.loai.missing_expiry, 1);
  assert.equal(result.con_han, 0);
 });
}
test('hạn: expiry_known false và ngày không tồn tại -> thiếu hạn thật', () => {
 assert.equal(stats([coupon('a', {expiry_known: false})], shelf([])).loai.missing_expiry, 1);
 assert.equal(stats([coupon('a', {expires_at: '2026-02-30T00:00:00Z'})], shelf([])).loai.missing_expiry, 1);
});
for (const hours of [0, -1, -24, -24 - 1 / HOUR]) {
 test(`giờ kiểm: ${hours} giờ -> chỉ loại khi quá 24 giờ`, () => {
  const row = coupon('a', {checked_at: iso(hours)});
  const result = stats([row], shelf(hours < -24 ? [] : [row]));
  assert.equal(result.loai.checked_over_24h, hours < -24 ? 1 : 0);
  assert.equal(result.len_ke, hours < -24 ? 0 : 1);
 });
}
for (const checked_at of [undefined, null, 'sai', iso(1)]) {
 test(`giờ kiểm: ${checked_at} -> thiếu giờ kiểm, không mượn observed_at`, () => {
  assert.equal(stats([coupon('a', {checked_at})], shelf([])).loai.missing_checked_at, 1);
 });
}
test('giờ kiểm: source.checkedAt thật -> dùng được khi thiếu checked_at', () => {
 assert.equal(stats([coupon('a', {checked_at: undefined, source: {label: 'fixture', checkedAt: iso(-1)}})]).len_ke, 1);
});
for (const [minimum, price, expected] of [[100001, 100000, 1], [100000, 100000, 0], [99999, 100000, 0], [0, 0, 0], [100000, undefined, 0]]) {
 test(`giỏ: min ${minimum}, giá ${price} -> loại ${expected}`, () => {
  const row = coupon('a', {min_spend: minimum, price});
  const result = stats([row], shelf(expected ? [] : [row]));
  assert.equal(result.loai.min_spend_over_price, expected);
  assert.equal(result.len_ke, 1 - expected);
 });
}
for (const scope of [undefined, null, '', 'khác']) {
 test(`phạm vi: ${scope} -> loại trước bước qua precheck`, () => {
  const result = stats([coupon('a', {scope})], shelf([]));
  assert.equal(result.loai.missing_scope, 1);
  assert.equal(result.qua_precheck, 0);
 });
}
test('precheck: thiếu minimum, phần trăm thiếu trần, thiếu shop -> giữ đúng lý do', () => {
 const a = coupon('a'); a.classification.minimum_spend = null;
 const b = coupon('b'); Object.assign(b.classification, {kind: 'PERCENT', discount_percentage: 10, max_value: null});
 const c = coupon('c', {scope: 'shop'});
 const report = build([a, b, c], shelf([]));
 assert.equal(report.totals.loai.precheck_minimum_unknown, 1);
 assert.equal(report.totals.loai.precheck_benefit_unknown, 1);
 assert.equal(report.totals.loai.missing_scope, 1);
 reconcile(report);
});
test('snapshot: mã tốt vắng kệ, hub và mã kệ không đủ điều kiện -> tách rõ', () => {
 const snapshot = {shelves: [{id: 'vouchers-shopee', items: [{id: 'shopee:old', code: 'OLD'}, {id: 'hub'}]}]};
 const report = build([coupon(), coupon('old', {expires_at: iso(0)})], snapshot);
 assert.equal(report.totals.loai.not_on_shelf, 1);
 assert.equal(report.totals.len_ke, 1);
 assert.equal(report.totals.loai.expired, 0);
 assert.equal(report.totals.dieu_kien_khong_dat.expired, 1);
 assert.equal(report.shelf_without_eligible_raw, 1);
 reconcile(report);
});
test('tổng: nhiều lý do đồng thời và 5000 mã lỗi -> không đếm hai lần, giữ mã cuối', () => {
 const bad = Array.from({length: 5000}, (_, i) => coupon(String(i), {scope: null, expires_at: iso(-1), checked_at: iso(-48)}));
 const records = [...bad, coupon('good')], report = build(records, shelf([records.at(-1)]));
 assert.equal(report.totals.loai.missing_scope, bad.length);
 assert.equal(report.totals.loai.expired, 0);
 assert.equal(report.totals.len_ke, 1);
 reconcile(report);
});
test('đầu vào: API thô còn mã hết hạn và trùng -> không lọc trước mẫu số raw', () => {
 const row = {id: 'offer', merchant: 'shopee', source: 'fixture', observed_at: iso(-1), shop_id: 0,
  end_time: iso(-1), coupons: [{coupon_code: 'CÙNG-MÃ', discount_value: 15000, minimum_spend: 100000}]};
 const records = funnelInputRecords({couponInput: {snapshots: [{observed_at: iso(-1), data: [row, row]}]}});
 assert.equal(records.length, 2);
 assert.equal(records[0].id, 'shopee:ACCESSTRADE:offer:CÙNG-MÃ');
 assert.equal(records[0].expires_at, iso(-1));
 assert.equal(records[0].classification.minimum_spend, 100000);
 reconcile(build(records));
});
test('job: đọc state và snapshot -> chỉ ghi out, loại projection trùng và chạy CLI offline', async t => {
 const directory = await sandbox(t), records = [coupon(), coupon()];
 await mkdir(join(directory, 'cloud'));
 const input = JSON.stringify({feeds: {coupons: {records}}});
 const snapshot = JSON.stringify(shelf(records));
 await writeFile(join(directory, 'cloud/snapshot-input.json'), input);
 await writeFile(join(directory, 'cloud/site-snapshot.json'), snapshot);
 await writeFile(join(directory, 'out/coupons-optimized.json'), JSON.stringify({schema: 'jayt-coupons-optimized-v1', coupons: records}));
 const report = await runVoucherShelfFunnel({directory, now});
 assert.equal(report.status, 'OK');
 assert.equal(report.totals.raw, records.length);
 assert.equal(report.totals.loai.duplicate, 1);
 assert.deepEqual(JSON.parse(await readFile(join(directory, 'out/voucher-shelf-funnel.json'), 'utf8')), report);
 assert.equal(await readFile(join(directory, 'cloud/snapshot-input.json'), 'utf8'), input);
 assert.equal(await readFile(join(directory, 'cloud/site-snapshot.json'), 'utf8'), snapshot);
 const cli = spawnSync(process.execPath, ['scripts/voucher-shelf-funnel.mjs', '--directory', directory, '--now', iso(0), '--dry-run'], {encoding: 'utf8'});
 assert.equal(cli.status, 0, cli.stderr);
 assert.match(cli.stdout, /shopee/);
 assert.equal(JSON.parse(cli.stdout.trim().split('\n').at(-1)).totals.chenh, 0);
 reconcile(report);
});
test('job: chỉ còn optimized hoặc mất snapshot -> PARTIAL, không gọi là feed thô đầy đủ', async t => {
 const directory = await sandbox(t);
 await writeFile(join(directory, 'out/coupons-optimized.json'), JSON.stringify({schema: 'jayt-coupons-optimized-v1', coupons: [coupon()]}));
 const report = await runVoucherShelfFunnel({directory, now, dryRun: true});
 assert.equal(report.status, 'PARTIAL');
 assert.equal(report.input_stage.shopee, 'optimized_fallback');
 assert.equal(report.snapshot_file, null);
 assert.deepEqual(await readdir(join(directory, 'out')), ['coupons-optimized.json']);
 reconcile(report);
});
test('job: JSON hỏng, state rỗng, tham số sai -> không giấu thiếu dữ liệu', async t => {
 const directory = await sandbox(t);
 await writeFile(join(directory, 'site-snapshot.json'), '{');
 const report = await runVoucherShelfFunnel({directory, now, dryRun: true});
 assert.equal(report.status, 'PARTIAL');
 assert.deepEqual(report.unreadable_files, ['site-snapshot.json']);
 for (const args of [['--unknown'], ['--now', 'sai'], ['--dry-run', '--dry-run']]) {
  assert.equal(spawnSync(process.execPath, ['scripts/voucher-shelf-funnel.mjs', ...args], {encoding: 'utf8'}).status, 1);
 }
 assert.throws(() => buildVoucherShelfFunnel([], null, {now: NaN}), /INPUT_INVALID/);
 reconcile(report);
});
test('đột biến: đổi min > giá thành min >= giá -> ca biên bắt được lỗi', async () => {
 const file = new URL('../lib/voucher-funnel-reasons.mjs', import.meta.url);
 const source = await readFile(file, 'utf8');
 assert.ok(source.includes('minimum > price'));
 const mutated = source.replace('minimum > price', 'minimum >= price')
  .replaceAll("'./voucher-precheck.mjs'", JSON.stringify(new URL('./voucher-precheck.mjs', file).href))
  .replaceAll("'./data-window.mjs'", JSON.stringify(new URL('./data-window.mjs', file).href));
 const module = await import('data:text/javascript;base64,' + Buffer.from(mutated).toString('base64'));
 const result = module.voucherFunnelReason(coupon('edge', {price: 100000}), {now, onShelf: true});
 assert.throws(() => assert.equal(result.reason, null), {code: 'ERR_ASSERTION'});
});
