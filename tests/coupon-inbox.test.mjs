import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {collectMultiCoupons, readCouponInbox, COUPON_JOBS} from '../scripts/coupon-multi-job.mjs';
import {collectFeedJobs} from '../scripts/feed-jobs.mjs';
import {couponMultiSample, sampleNow as now} from '../fixtures/coupon-multi.sample.mjs';
import {resolverSample, now as resolverNow} from '../fixtures/link-resolver.sample.mjs';
import {runBuildSnapshot, VOUCHER_SHELF_MAX} from '../scripts/build-snapshot.mjs';
import {SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');
async function workspace(run) {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-coupon-inbox-'));
 try { await run(dir, pathToFileURL(dir + '/')); }
 finally { await rm(dir, {recursive: true, force: true}); }
}

test('inbox thật: không có bản xuất -> HELD từng sàn, không tạo mã', async () => workspace(async (dir, inbox) => {
 const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10042/inbox.json', import.meta.url), 'utf8'));
 assert.equal(fixture.source, 'fixture');
 assert.ok(Number.isFinite(Date.parse(fixture.observed_at)));
 assert.deepEqual(fixture.status.records, []);
 assert.deepEqual(fixture.status.latestExports, {});
 await writeFile(join(dir, 'status.json'), JSON.stringify(fixture.status));
 const input = await readCouponInbox({inbox});
 assert.deepEqual(input, {});
 const result = await collectFeedJobs({coupons: input}, {jobs: COUPON_JOBS, now});
 assert.deepEqual(result.coupons.records, []);
 for (const platform of result.sources.filter(row => row.platform)) {
  assert.equal(platform.publication, 'HELD');
  assert.equal(platform.fresh_count, null);
  assert.equal(platform.candidate_count, 0);
  assert.deepEqual(platform.reasons, ['SOURCE_INPUT_MISSING']);
 }
}));

test('đọc inbox: capture có sẵn -> giữ mã, hạn, nguồn và giờ kiểm của mẫu mô phỏng', async () => workspace(async (dir, inbox) => {
 // These positive rows are simulated existing test data, not real inbox coupons.
 const capture = couponMultiSample().snapshots.find(row => row.merchant === 'shopee');
 capture.data = [capture.data[0]];
 await writeFile(join(dir, 'coupons-accesstrade.json'), JSON.stringify(capture));
 const result = collectMultiCoupons(await readCouponInbox({inbox}), {now});
 const record = result.records[0];
 assert.equal(record.code, capture.data[0].coupons[0].coupon_code);
 assert.equal(record.minimum_spend, 100000);
 assert.equal(record.source_url, capture.data[0].link);
 assert.equal(record.observed_at, new Date(Date.parse(capture.observed_at)).toISOString());
 assert.ok(Date.parse(record.expires_at) > now);
 assert.equal(record.affiliate_url, capture.data[0].aff_link);
 assert.equal(record.publication, 'HELD_FIXTURE');
 assert.deepEqual(result.platforms.find(row => row.platform === 'shopee').reasons, []);
}));

test('đọc inbox: bundle có sẵn và capture cùng tồn tại -> ưu tiên bundle kể cả rỗng', async () => workspace(async (dir, inbox) => {
 await writeFile(join(dir, 'coupon-multi.json'), JSON.stringify({snapshots: []}));
 await writeFile(join(dir, 'coupons-accesstrade.json'), JSON.stringify(couponMultiSample().snapshots[0]));
 assert.deepEqual(await readCouponInbox({inbox}), {snapshots: []});
 assert.deepEqual(collectMultiCoupons(await readCouponInbox({inbox}), {now}).records, []);
}));

test('đọc inbox: tệp lỗi hoặc đường dẫn tường minh thiếu -> báo lỗi, không lấy nguồn thay', async () => workspace(async (dir, inbox) => {
 await writeFile(join(dir, 'coupon-multi.json'), '{');
 await writeFile(join(dir, 'coupons-accesstrade.json'), JSON.stringify(couponMultiSample().snapshots[0]));
 await assert.rejects(readCouponInbox({inbox}), /COUPON_INPUT_INVALID/);
 await assert.rejects(readCouponInbox({inbox, inputFile: join(dir, 'missing.json')}), /COUPON_INPUT_INVALID/);
 await writeFile(join(dir, 'coupon-multi.json'), JSON.stringify({snapshots: []}));
 await writeFile(join(dir, 'explicit.json'), '\uFEFF' + JSON.stringify({snapshots: []}));
 assert.deepEqual(await readCouponInbox({inbox, inputFile: join(dir, 'explicit.json')}), {snapshots: []});
}));

test('HELD: capture rỗng, lỗi cấu trúc hoặc mã hết hạn -> giữ lý do riêng', () => {
 const sample = couponMultiSample().snapshots.find(row => row.merchant === 'tiktokshop');
 for (const merchant of ['tiktok', 'tiktok_cps', 'tiktok-shop', 'tiktokshop']) {
  const snapshot = {...sample, merchant, endpoint: sample.endpoint.replace('tiktokshop', merchant), data: []};
  const empty = collectMultiCoupons({snapshots: [snapshot]}, {now}).platforms.find(row => row.platform === 'tiktokshop');
  assert.equal(empty.publication, 'HELD');
  assert.deepEqual(empty.reasons, ['NO_VALID_COUPONS']);
  snapshot.data = sample.data.map(row => ({...row, merchant, end_time: new Date(now).toISOString(), coupons: row.coupons.map(c => ({...c, end_time: new Date(now).toISOString()}))}));
  const expired = collectMultiCoupons({snapshots: [snapshot]}, {now});
  assert.deepEqual(expired.records, []);
  assert.ok(expired.platforms.find(row => row.platform === 'tiktokshop').reasons.includes('EXPIRED'));
 }
 const invalid = collectMultiCoupons({snapshots: [{data: null}]}, {now});
 assert.ok(invalid.platforms.every(row => row.publication === 'HELD' && row.reasons.includes('COUPON_FEED_INVALID')));
 const disabled = collectMultiCoupons({}, {jobs: [], now});
 assert.ok(disabled.platforms.every(row => row.publication === 'DISABLED' && row.reasons.length === 0));
});

test('HELD: nhiều mã thiếu affiliate -> loại hết, không tạo đường mua thay thế', () => {
 const snapshot = couponMultiSample().snapshots.find(row => row.merchant === 'shopee');
 const data = Array.from({length: 250}, (_, i) => ({...snapshot.data[0], id: 'INVALID_' + i, aff_link: null}));
 const result = collectMultiCoupons({snapshots: [{...snapshot, data}]}, {now});
 assert.deepEqual(result.records, []);
 assert.equal(result.held.length, data.length);
 assert.deepEqual(result.platforms.find(row => row.platform === 'shopee').reasons, ['MISSING_AFF_LINK', 'NO_VALID_COUPONS']);
});

for (const [label, count, invalid] of [
 ['đủ dữ liệu', 1, false], ['thiếu affiliate', 1, true],
 ['đúng giới hạn', VOUCHER_SHELF_MAX, false]
]) test(`mã ngoài kệ: ${label} -> registry riêng hợp lệ và có giới hạn`, async () => workspace(async dir => {
 const sample = JSON.parse(JSON.stringify(resolverSample().bundle), (key, value) =>
  key === 'fixtureOnly' ? false : key === 'mode' && value === 'FIXTURE' ? 'HOST' : value);
 const seed = sample.coupons.find(row => row.platform === 'shopee');
 const records = Array.from({length: count}, (_, i) => ({...seed, id: 'TESTONLY-private-' + i,
  code: 'TESTONLYPRIVATE' + i, ...(invalid ? {aff_link: null} : {})}));
 const writes = [];
 await runBuildSnapshot({input: {feeds: {coupons: {records}}, links: sample.links}, now: resolverNow,
  root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json'),
  publish: async (...args) => writes.push(args)});
 const payload = JSON.parse(writes.find(([sql]) => sql === SNAPSHOT_WRITE)[1][1]);
 assert.equal(payload.snapshot.shelves.flatMap(shelf => shelf.items).length, 0);
 assert.equal(payload.resolver.coupons.length, invalid ? 0 : Math.min(count, VOUCHER_SHELF_MAX));
 for (const row of payload.resolver.coupons) {
  assert.ok(payload.resolver.links.some(link => link.destination_url === row.source_url && link.aff_link === row.aff_link));
  assert.ok(Date.parse(row.expires_at) > resolverNow);
 }
}));

test('kệ voucher 4 sàn: đủ dữ liệu lên kệ với /go affiliate, mã quá hạn/thiếu nguồn/sai scope bị loại', async () => workspace(async dir => {
 const sample = resolverSample();
 const valid = sample.bundle.coupons.map((row, i) => ({...row, title: 'Mã giảm tiền mẫu kiểm thử',
  ...(i % 3 === 1 ? {scope: 'shop', shop_id: 'shop-' + row.platform} : {})}));
 const rejected = sample.bundle.coupons.slice(0, 3).map((row, i) => ({...row, id: row.id + '-bad-' + i,
  title: 'Mã giảm tiền mẫu kiểm thử', ...(i === 0 ? {expires_at: new Date(resolverNow).toISOString()} :
   i === 1 ? {source_url: null, aff_link: null} : {scope: null, terms: null})}));
 const snapshot = await runBuildSnapshot({input: {fixtureOnly: true, feeds: {coupons: {records: [...valid, ...rejected]}}, links: sample.bundle.links},
  now: resolverNow, allowFixtures: true, root: dir, outputFile: join(dir, 'snapshot.json'), routesFile: join(dir, 'routes.json')});
 for (const platform of ['shopee', 'lazada', 'tiktokshop', 'tiki']) {
  const items = snapshot.shelves.find(shelf => shelf.id === 'vouchers-' + platform).items;
  assert.equal(items.length, valid.filter(row => row.platform === platform).length);
  assert.ok(items.every(item => item.status === 'AVAILABLE' && /^\/go\/snapshot-/.test(item.goPath) && item.code && item.expires_at && item.source.checkedAt));
  assert.ok(items.some(item => item.terms.startsWith('Chỉ áp cho shop này. ')));
  assert.ok(items.every(item => !rejected.some(bad => item.id.endsWith(bad.id))));
 }
}));

test('kệ voucher 4 sàn: đủ dữ liệu -> đủ code, hạn, đơn tối thiểu, nguồn, observed_at, /go; thiếu link hoặc sai scope -> chặn', async () => {
 const {buildSnapshot} = await import('../scripts/build-snapshot.mjs');
 const {bestCouponForBasket} = await import('../lib/coupon-benefits.mjs');
 const couponInput = couponMultiSample();
 const collected = collectMultiCoupons(couponInput, {now});
 const byPlatform = new Map(collected.records.map(row => [row.platform, row]));
 const links = ['shopee', 'lazada', 'tiktokshop', 'tiki'].map(platform => {
  const row = byPlatform.get(platform);
  const final_url = row.source_url + '?af_siteid=7056405346456083290';
  return {platform, destination_url: row.source_url, aff_link: row.affiliate_url, affiliateEvidence: row.affiliateEvidence,
   status: 'verified', fixtureOnly: true, goPath: '/go/snapshot-TESTONLY-' + platform,
   redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'FIXTURE', fixtureOnly: true, channel: platform,
    checked_at: row.observed_at, results: [{source_url: row.source_url, start_url: row.affiliate_url, final_url,
     affiliateEvidence: row.affiliateEvidence, status: 'PASS', http_status: 200,
     steps: [{url: row.affiliate_url, status: 302, location: final_url}, {url: final_url, status: 200, location: null}]}]}};
 });
 const snapshot = buildSnapshot({couponInput, links}, {now, allowFixtures: true});
 for (const platform of ['shopee', 'lazada', 'tiktokshop', 'tiki']) {
  const shelf = snapshot.shelves.find(s => s.id === 'vouchers-' + platform);
  assert.equal(shelf.status, 'READY', platform);
  assert.ok(shelf.items.length > 0, platform);
  for (const item of shelf.items) {
   assert.equal(item.platform, platform);
   assert.ok(item.code && item.terms && item.source.label);
   assert.equal(item.source.checkedAt, '2026-11-08T09:00:00.000Z');
   assert.ok(Date.parse(item.expires_at) > now && Date.parse(item.expiresAt) > now);
   assert.equal(item.goPath, '/go/snapshot-TESTONLY-' + platform);
   assert.equal(item.source.goPath, item.goPath);
   assert.equal(item.status, 'AVAILABLE');
  }
  const shopCoupon = collected.records.find(row => row.platform === platform && row.scope === 'shop');
  assert.equal(bestCouponForBasket({amount: 100000, coupons: [shopCoupon], now}, platform).coupon, null);
  assert.equal(bestCouponForBasket({amount: 100000, coupons: [shopCoupon], shop_id: '999', now}, platform).coupon, null);
  assert.equal(bestCouponForBasket({amount: 100000, coupons: [shopCoupon], shop_id: shopCoupon.shop_id, now}, platform).coupon?.id, shopCoupon.id);
 }
 const noLinks = buildSnapshot({couponInput}, {now, allowFixtures: true});
 for (const platform of ['shopee', 'lazada', 'tiktokshop', 'tiki']) {
  const shelf = noLinks.shelves.find(s => s.id === 'vouchers-' + platform);
  assert.ok(shelf.items.every(item => item.goPath === null && item.source.goPath === null && item.status === 'NEEDS_AFFILIATE'));
 }
});
