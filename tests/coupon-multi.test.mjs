import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {classifyCoupon, bestCouponForBasket} from '../lib/coupon-benefits.mjs';
import {collectMultiCoupons, runCouponMultiJob, COUPON_JOBS, PLATFORMS} from '../scripts/coupon-multi-job.mjs';
import {JOBS, collectFeedJobs, runFeedJobs} from '../scripts/feed-jobs.mjs';
import {guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {couponMultiSample, sampleNow as now} from '../fixtures/coupon-multi.sample.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
const approved = {...permissions, lazada_at_approved: true};
function atOnly() { const input = couponMultiSample(); delete input.lazAffiliateCsv; return input; }
const collect = (input = atOnly(), options = {}) => collectMultiCoupons(input, {now, config: approved, ...options});

test('40 labelled rows per platform: valid PUBLISHED, each broken code held for the exact reason', () => {
 const input = atOnly(), result = collect(input);
 assert.equal(result.records.length, input.expected.filter(row => !row.reason).length); assert.equal(result.held.length, input.expected.filter(row => row.reason).length);
 for (const platform of PLATFORMS) assert.equal(input.expected.filter(row => row.platform === platform).length, input.expected.filter(row => row.platform === PLATFORMS[0]).length);
 for (const expected of input.expected) {
  const record = result.records.find(row => row.id.includes(':' + expected.id + ':'));
  const held = result.held.find(row => row.id === expected.id);
  if (expected.reason) { assert.equal(record, undefined); assert.equal(held?.reason, expected.reason, expected.id); }
  else {
   assert.equal(held, undefined, expected.id); assert.equal(record?.validation, 'PUBLISHED', expected.id);
   assert.equal(record.kind, expected.kind); assert.equal(record.classification.books, expected.books);
   assert.equal(record.classification.freeship === true, expected.freeship, expected.id);
   assert.equal(record.publication, 'HELD_FIXTURE');
  }
 }
 for (const row of result.platforms) assert.equal(row.fresh_count, result.records.filter(record => record.platform === row.platform).length);
});

test('freeship recognition has 100 percent precision and recall on all 200 labels', () => {
 const input = atOnly(); let positives = 0;
 for (const snapshot of input.snapshots) for (const row of snapshot.data) {
  const expected = input.expected.find(entry => entry.id === row.id);
  assert.equal(classifyCoupon(row, row.coupons[0]).freeship === true, expected.freeship, row.id);
  if (expected.freeship) positives++;
 }
 assert.equal(positives, input.expected.filter(row => row.freeship).length); assert.ok(positives > 0);
});

test('deterministic classifier retains nulls, distinguishes books/coins/new customers and negations', () => {
 const missing = classifyCoupon({name: 'Mã mẫu không nêu điều kiện'});
 for (const key of ['minimum_spend', 'max_value', 'discount_value', 'discount_percentage', 'categories', 'books', 'freeship', 'coins', 'new_customer_only']) assert.equal(missing[key], null, key);
 assert.equal(classifyCoupon({name: 'Giảm 10K', content: 'Sách vở văn phòng phẩm đẹp'}).books, null);
 assert.equal(classifyCoupon({name: 'Giảm 10K', content: 'Chỉ áp dụng cho ngành Sách.'}).books, true);
 assert.equal(classifyCoupon({name: 'Giảm 10K', categories: [{category_name_show: 'Books > Fiction'}]}).books, true);
 assert.equal(classifyCoupon({name: 'Hoàn 10% xu', coin_percentage: 10}).kind, 'COINS');
 assert.equal(classifyCoupon({name: 'Giảm 10K dành cho người mua mới'}).new_customer_only, true);
 for (const name of ['Không có freeship', 'Chưa có miễn phí vận chuyển', 'Không bao gồm freeship', 'Hết mã freeship', 'Ngoại trừ miễn phí giao hàng']) assert.equal(classifyCoupon({name}).freeship, false, name);
});

test('per-code descriptions override row minimum, category and customer defaults in basket selection', () => {
 for (const platform of PLATFORMS) {
  const input = atOnly(), snapshot = input.snapshots.find(entry => entry.merchant === platform);
  input.snapshots = [snapshot]; snapshot.data = [snapshot.data[0]];
  const row = snapshot.data[0]; row.new_customer_only = false; row.categories = ['Điện tử'];
  const general = {...row.coupons[0]};
  row.coupons = [{...general, coupon_desc: 'Giảm 20K. Chỉ áp dụng cho ngành Sách. Đơn từ 500K.'}];
  let record = collect(input).records[0];
  assert.equal(record.minimum_spend, 500000);
  assert.deepEqual(record.classification.categories, ['Sách']);
  assert.equal(record.classification.all_categories, false);
  const choose = (amount, category, extra = {}) => bestCouponForBasket({amount, category, coupons: [record], now, ...extra}, platform);
  assert.equal(choose(100000, 'Điện tử').discount_vnd, 0);
  assert.equal(choose(100000, 'Sách').discount_vnd, 0);
  assert.equal(choose(500000, 'Điện tử').discount_vnd, 0);
  assert.equal(choose(500000, 'Sách').discount_vnd, 20000);
  row.coupons[0].coupon_desc += ' Chỉ dành cho khách hàng mới.';
  record = collect(input).records[0];
  assert.equal(record.classification.new_customer_only, true);
  assert.equal(choose(500000, 'Sách').discount_vnd, 0);
  assert.equal(choose(500000, 'Sách', {is_new_customer: true}).discount_vnd, 20000);
  row.coupons.push({...general, coupon_code: general.coupon_code + '_GENERAL'});
  assert.equal(collect(input).records.find(entry => entry.code.endsWith('_GENERAL')).minimum_spend, 100000);
 }
});

test('per-code structured categories and description caps take precedence over row defaults', () => {
 const c = classifyCoupon({content: 'Áp dụng mọi ngành.', max_value: 50000}, {categories: ['Điện tử'], coupon_desc: 'Giảm 10% tối đa 20K.'});
 assert.deepEqual(c.categories, ['Điện tử']); assert.equal(c.all_categories, false); assert.equal(c.max_value, 20000);
});

test('explicit freeship without a keyword passes shared validation and retains per-code rejection', () => {
 for (const platform of PLATFORMS) for (const perCode of [false, true]) {
  const input = atOnly(), snapshot = input.snapshots.find(entry => entry.merchant === platform);
  input.snapshots = [snapshot]; snapshot.data = [snapshot.data[0]];
  const row = snapshot.data[0]; row.name = 'Ưu đãi vận chuyển mẫu kiểm thử';
  delete row.discount_value;
  row.freeship = !perCode;
  Object.assign(perCode ? row.coupons[0] : row, {freeship: true, max_value: 25000});
  const result = collect(input), record = result.records[0];
  assert.equal(result.held.length, 0); assert.equal(record.validation, 'PUBLISHED');
  assert.equal(record.kind, 'FREESHIP'); assert.equal(record.classification.max_value, 25000);
  assert.equal(bestCouponForBasket({amount: 100000, shipping_fee: 30000, coupons: [record], now}, platform).discount_vnd, 25000);
  row.coupons.push({...row.coupons[0], coupon_code: row.coupons[0].coupon_code + '_BAD', end_time: '2026/11/08 17:00'});
  assert.equal(collect(input).records.length, 1);
  assert.equal(collect(input).held[0].reason, 'EXPIRED');
  (perCode ? row.coupons[0] : row).freeship = false;
  assert.equal(collect(input).held.find(entry => entry.coupon === row.coupons[0].coupon_code).reason, 'BENEFIT_MISSING');
 }
});

test('approved Lazada accepts AccessTrade and retains LazAffiliate fallback', () => {
 const input = couponMultiSample(), result = collectMultiCoupons(input, {now});
 const disabled = collectMultiCoupons(input, {now, config: {...permissions, lazada_at_approved: false, channels: {...permissions.channels, lazada: {...permissions.channels.lazada, campaign: 'PENDING_APPROVAL', publication: 'HELD'}}}});
 assert.ok(disabled.records.some(row => row.platform === 'lazada' && row.provider === 'LAZAFFILIATE'));
 assert.ok(result.platforms.every(platform => platform.fresh_count > 0));
 assert.ok(result.records.some(row => row.platform === 'lazada' && row.provider === 'ACCESSTRADE'));
 assert.equal(result.held.filter(row => row.platform === 'lazada' && row.reason === 'CAMPAIGN_NOT_APPROVED').length, 0);
 assert.ok(collect(input).records.filter(row => row.platform === 'lazada').every(row => row.provider === 'ACCESSTRADE'));
 assert.equal(permissions.lazada_at_approved, true);
});

test('Coupon and Offers captures preserve merchant provenance; product feeds cannot supply coupons', () => {
 const input = atOnly(), snapshot = input.snapshots[2];
 input.snapshots = [snapshot]; snapshot.endpoint = 'https://api.accesstrade.vn/v1/offers_informations?merchant=tiktokshop';
 assert.equal(collect(input).records.length, input.expected.filter(row => row.platform === 'tiktokshop' && !row.reason).length);
 snapshot.merchant = 'tiki';
 assert.equal(collect(input).records.length, 0);
 assert.ok(collect(input).held.every(row => row.reason === 'MERCHANT_MISMATCH'));
 snapshot.merchant = 'tiktokshop'; snapshot.endpoint = 'https://api.accesstrade.vn/v1/tiktokshop_product_feeds?merchant=tiktokshop';
 assert.equal(collect(input).records.length, 0);
 assert.ok(collect(input).held.some(row => row.reason === 'COUPON_ENDPOINT_REQUIRED'));
 snapshot.endpoint = 'https://api.accesstrade.vn/v1/offers_informations?merchant=tiki';
 assert.ok(collect(input).held.every(row => row.reason === 'MERCHANT_FILTER_MISMATCH'));
 snapshot.merchant_id = '12345'; snapshot.endpoint = 'https://api.accesstrade.vn/v1/offers_informations?merchant=12345';
 assert.equal(collect(input).records.length, input.expected.filter(row => row.platform === 'tiktokshop' && !row.reason).length);
});

test('source placeholders do not erase explicit minima; missing fields stay null in normalized records', () => {
 const input = atOnly(); input.snapshots = [input.snapshots[2]];
 const row = input.snapshots[0].data[0];
 delete row.minimum_spend; row.min_spend = 0; row.content = 'Đơn từ 499K. Mọi khách hàng. Áp dụng mọi ngành.';
 assert.equal(collect(input).records[0].minimum_spend, 499000);
 row.content = 'Điều kiện chưa nêu trong mẫu.'; delete row.min_spend; delete row.shop_id;
 const record = collect(input).records[0];
 assert.equal(record.minimum_spend, null); assert.equal(record.max_value, null);
 assert.equal(record.classification.new_customer_only, null); assert.equal(record.scope, null);
 row.content = 'Chỉ áp dụng cho TPCN';
 assert.equal(collect(input).held.find(entry => entry.id === row.id).reason, 'EXCLUDED_OFFER');
});

test('per-code overrides, missing links, duplicates, source errors and gates stay local to the record', () => {
 const input = atOnly(); input.snapshots = [input.snapshots[2]];
 const row = input.snapshots[0].data[0];
 row.coupons.push({coupon_code: 'TESTONLY_BAD_OVERRIDE', end_time: '2026/11/01 00:00'});
 input.snapshots.push({data: null});
 const result = collect(input);
 assert.equal(result.records.length, input.expected.filter(row => row.platform === 'tiktokshop' && !row.reason).length);
 assert.ok(result.held.some(entry => entry.coupon === 'TESTONLY_BAD_OVERRIDE' && entry.reason === 'TIME_WINDOW_INVALID'));
 assert.equal(result.sourceErrors.length, 1);
 input.snapshots[0].data.push({...row, id: 'TESTONLY_DUPLICATE'});
 assert.ok(collect(input).held.some(entry => entry.reason === 'DUPLICATE_CODE'));
 for (const key of ['truthGuard', 'affiliateGate', 'honestyGate']) assert.equal(result[key].status, 'PASS');
 for (const record of result.records) {
  assert.equal(guardRecord(record, {now}).status, 'AVAILABLE');
  assert.equal(record.publicLinks.source, record.affiliate_url);
  assert.equal(record.end_time, record.expires_at);
  assert.equal(record.affiliateVerification, 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED');
 }
 assert.equal(result.writes, 0); assert.equal(result.affiliateGate.redirectVerification, 'NOT_CHECKED_OFFLINE');
});

const pool = collect().records;
function best(platform, amount, extra = {}) {
 return bestCouponForBasket({amount, coupons: pool, now, ...extra}, platform);
}
// 5 platforms x 3 amounts x 2 eligibility contexts = 30 exact cash-saving cases.
for (const platform of PLATFORMS) for (const amount of [100000, 300000, 500000]) for (const book of [false, true]) {
 test(`bestCouponForBasket ${platform} ${amount} ${book ? 'Sách' : 'mọi ngành'}`, () => {
  const result = best(platform, amount, book ? {category: 'Sách'} : {});
  const expected = amount === 100000 ? book ? 35000 : 20000 : 40000;
  assert.equal(result.discount_vnd, expected);
  assert.equal(result.coupon.platform, platform);
  assert.match(result.reason, /Giảm .*đ.*giỏ/);
 });
}

test('basket never treats coins as cash or assumes shipping, caps, shops or customer eligibility', () => {
 const subset = kind => pool.filter(row => row.kind === kind);
 const options = {amount: 100000, now, coupons: subset('FREESHIP')};
 assert.equal(bestCouponForBasket(options, 'tiki').coupon, null);
 assert.equal(bestCouponForBasket({...options, shipping_fee: 20000}, 'tiki').discount_vnd, 20000);
 assert.equal(bestCouponForBasket({...options, shipping_fee: 50000}, 'tiki').discount_vnd, 30000);
 assert.equal(bestCouponForBasket({...options, coupons: subset('COINS')}, 'tiki').discount_vnd, 0);
 assert.equal(best('tiki', 100000, {is_new_customer: true}).discount_vnd, 30000);
 const shop = pool.find(row => row.platform === 'tiki' && row.scope === 'shop');
 assert.equal(bestCouponForBasket({...options, coupons: [shop]}, 'tiki').coupon, null);
 assert.equal(bestCouponForBasket({...options, coupons: [shop], shop_id: '123'}, 'tiki').discount_vnd, 10000);
 const percent = structuredClone(pool.find(row => row.kind === 'PERCENT' && row.platform === 'tiki'));
 percent.classification.max_value = null;
 assert.equal(bestCouponForBasket({...options, coupons: [percent]}, 'tiki').coupon, null);
 for (const extra of [{now: now + 49 * 3600000}, {is_new_customer: false, category: 'khác', amount: 99999}]) assert.equal(best('tiki', 100000, extra).coupon, null);
 assert.throws(() => bestCouponForBasket({amount: -1, coupons: pool}, 'tiki'), /BASKET_INVALID/);
});

test('feed-jobs opt-in coupons populate OPC counts without altering configured job statuses', async () => {
 const result = await collectFeedJobs({coupons: couponMultiSample()}, {jobs: COUPON_JOBS, now});
 // Compare identities against configured jobs rather than an old partner count.
 assert.deepEqual(result.sources.filter(source => !source.platform).map(source => source.job), JOBS);
 assert.deepEqual(result.sources.filter(source => source.platform).map(source => source.platform), PLATFORMS);
 assert.ok(result.sources.filter(source => source.platform).every(source => source.fresh_count > 0));
 assert.equal(result.coupons.platforms.length, 5);
 assert.equal(result.publication, 'HELD_FIXTURE'); assert.equal(result.writes, 0);
 assert.equal(result.honestyGate.status, 'PASS'); assert.equal(result.affiliateGate.status, 'PASS');
 const disabled = await collectFeedJobs({coupons: couponMultiSample()}, {now});
 assert.equal(disabled.coupons, null); assert.deepEqual(disabled.sources.map(source => source.job), JOBS);
 assert.deepEqual(result.sources.filter(source => !source.platform), disabled.sources);
 const missing = collectMultiCoupons({}, {now});
 assert.ok(missing.platforms.every(platform => platform.fresh_count === null && platform.status === 'MISSING_SOURCE'));
 const malformed = await collectFeedJobs({coupons: {snapshots: {}}}, {jobs: ['coupon-tiki'], now});
 assert.deepEqual(malformed.sources.filter(source => !source.platform).map(source => source.job), JOBS);
 assert.deepEqual(malformed.sources.filter(source => source.platform).map(source => source.platform), ['tiki']);
 assert.equal(malformed.coupons.platforms.find(platform => platform.platform === 'tiki').status, 'SOURCE_ERROR');
 for (const job of COUPON_JOBS) {
  const one = await collectFeedJobs({coupons: couponMultiSample()}, {jobs: [job], now});
  assert.ok(one.coupons.records.every(row => job === 'coupon-tiki-cellphones' ? ['tiki', 'cellphones'].includes(row.platform) : job === 'coupon-' + row.platform));
 }
});

test('default dry-run CLI writes only local state, rejects Execute, and PowerShell forwards coupon flags', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-coupon-multi-'));
 try {
  const inputFile = join(dir, 'input.json'), statusFile = join(dir, 'status.json'), logFile = join(dir, 'feed.log');
  await writeFile(inputFile, JSON.stringify(couponMultiSample()));
  const result = await runCouponMultiJob({inputFile, statusFile, now});
  assert.equal(result.mode, 'DRY_RUN'); assert.equal(result.records.length, collectMultiCoupons(couponMultiSample(), {now}).records.length);
  assert.deepEqual(JSON.parse(await readFile(statusFile, 'utf8')).platforms, result.platforms);
  const cli = spawnSync(process.execPath, ['scripts/coupon-multi-job.mjs', '--input', inputFile, '--status-file', statusFile, '--now', new Date(now).toISOString(), '--tiktokshop'], {encoding: 'utf8'});
  assert.equal(cli.status, 0, cli.stderr);
  assert.ok(JSON.parse(await readFile(statusFile, 'utf8')).records.every(row => row.platform === 'tiktokshop'));
  const tikiCli = spawnSync(process.execPath, ['scripts/coupon-multi-job.mjs', '--input', inputFile, '--status-file', statusFile, '--now', new Date(now).toISOString(), '--tiki'], {encoding: 'utf8'});
  assert.equal(tikiCli.status, 0, tikiCli.stderr);
  assert.ok(JSON.parse(await readFile(statusFile, 'utf8')).records.every(row => row.platform === 'tiki'));
  const rejected = spawnSync(process.execPath, ['scripts/coupon-multi-job.mjs', '--execute'], {encoding: 'utf8'});
  assert.equal(rejected.status, 1); assert.match(rejected.stderr, /COUPON_MULTI_JOB_FAILED/);
  await writeFile(inputFile, JSON.stringify({coupons: couponMultiSample()}));
  const feed = await runFeedJobs({inputFile, statusFile, logFile, jobs: COUPON_JOBS, now});
  assert.equal(feed.coupons.records.length, result.records.length);
  if (process.platform === 'win32') {
   const ps = spawnSync('powershell.exe', ['-NoProfile', '-File', 'feed-jobs.ps1', '-InputFile', inputFile, '-StatusFile', statusFile, '-LogFile', logFile,
    '-Now', new Date(now).toISOString(), '-CouponLazada', '-CouponTikTokShop', '-CouponTikiCellphones', '-CouponShopee'], {encoding: 'utf8'});
   assert.equal(ps.status, 0, ps.stderr);
   assert.ok(JSON.parse(await readFile(statusFile, 'utf8')).coupons.platforms.every(platform => platform.fresh_count > 0));
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});
