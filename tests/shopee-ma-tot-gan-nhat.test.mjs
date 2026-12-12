// 12/12 M1 (TĐH luật 19): coupon-shopee 502 trang 30/138 -> gates rỗng -> NO_SHOP_CODES -> kệ Shopee 100 -> 0, consecutiveFailures 3 mà không ai được báo.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {pickGates, LASTGOOD_MAX_MS} from '../scripts/shopee-coupon-shop-deals-job.mjs';
import {p0Alerts, alertBody, snapshotAlert} from '../scripts/cloud-job-alert.mjs';

test('bao dong goi production: cu hon 6 gio la P0; dung 6 gio chua; khong doc duoc thi khong bia', () => {
 const t = Date.parse('2026-12-12T04:00:00Z');
 const a = snapshotAlert('2026-12-11T15:23:43.045Z', t);
 assert.equal(a.job, 'goi-production'); assert.equal(a.ageH, 12.6);
 assert.match(alertBody([a]), /Gói production cũ 12.6 giờ/);
 assert.equal(snapshotAlert(new Date(t - 6 * 3600000).toISOString(), t), null);
 assert.equal(snapshotAlert(null, t), null); assert.equal(snapshotAlert('x', t), null);
});

const now = Date.parse('2026-12-12T03:00:00Z');
const code = (shop, c, exp = '2026-12-31T00:00:00Z') => ({shop_id: shop, code: c, expires_at: exp});
const lastgood = (age, recs) => ({acceptedRecords: recs, savedAt: new Date(now - age).toISOString()});

test('duong: luot nay gates rong thi dung bo ma tot gan nhat, danh dau stale kem gio', () => {
 const lg = lastgood(3 * 3600000, [code('11', 'A'), code('22', 'B')]);
 const r = pickGates({status: 'HELD'}, lg, now);
 assert.equal(r.gates.acceptedRecords.length, 2);
 assert.deepEqual(r.stale, {since: lg.savedAt, codes: 2});
});

test('duong: luot nay co ma thi dung ma moi, khong stale', () => {
 const fresh = {acceptedRecords: [code('33', 'C')]};
 const r = pickGates(fresh, lastgood(3600000, [code('11', 'A')]), now);
 assert.equal(r.gates, fresh); assert.equal(r.stale, null);
});

test('am: bo ma cu qua 48 gio, khong co gio, hoac het han het thi khong dung (khong tao so gia)', () => {
 assert.equal(pickGates({}, lastgood(LASTGOOD_MAX_MS + 1, [code('11', 'A')]), now).stale, null);
 assert.equal(pickGates({}, {acceptedRecords: [code('11', 'A')]}, now).stale, null);
 assert.equal(pickGates({}, lastgood(3600000, [code('11', 'A', '2026-12-11T00:00:00Z')]), now).stale, null);
 assert.equal(pickGates({}, null, now).stale, null);
});

test('bien: chi giu ma con han trong bo cu', () => {
 const r = pickGates({}, lastgood(3600000, [code('11', 'A'), code('22', 'B', '2026-12-12T02:00:00Z')]), now);
 assert.deepEqual(r.gates.acceptedRecords.map(c => c.code), ['A']);
});

test('bao dong: consecutiveFailures >= 2 cua coupon-shopee la P0; 1 lan thi chua', () => {
 const a = p0Alerts({jobs: {'coupon-shopee': {status: 'HELD', consecutiveFailures: 2}, 'price-job': {consecutiveFailures: 9}}});
 assert.deepEqual(a.map(x => x.job), ['coupon-shopee']);
 assert.match(alertBody(a, {runId: '1'}), /coupon-shopee: 2 lượt liền/);
 assert.deepEqual(p0Alerts({jobs: {'coupon-shopee': {status: 'HELD', consecutiveFailures: 1}}}), []);
 assert.deepEqual(p0Alerts(null), []);
});

test('noi day: vong may goi cloud-job-alert va mo Issue nguon-p0; build luu lastgood', async () => {
 const wf = await readFile(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url), 'utf8');
 assert.match(wf, /node scripts\/cloud-job-alert\.mjs state\/cloud\/status\.json/);
 assert.match(wf, /--label nguon-p0/);
 const cf = await readFile(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url), 'utf8');
 assert.match(cf, /coupon-shopee-gates\.lastgood|'-gates\.lastgood\.json'/);
});

test('shopCodeMiss: noi ro vi sao mon qua url_ok ma khong co ma (log funnel.miss)', async () => {
 const {shopCodeMiss, selectCouponShopDeals} = await import('../scripts/shopee-coupon-shop-deals-job.mjs');
 const now = Date.parse('2026-12-12T04:00:00Z'), far = '2026-12-20T00:00:00Z', soon = '2026-12-12T20:00:00Z';
 assert.equal(shopCodeMiss([], 100000, now), 'no_code');
 assert.equal(shopCodeMiss([{code: 'FSV-1', expires_at: far}], 100000, now), 'freeship_only');
 assert.equal(shopCodeMiss([{code: 'A', expires_at: soon, discount_value: 5000}], 100000, now), 'expires_lt_1d');
 assert.equal(shopCodeMiss([{code: 'A', expires_at: far, minimum_spend: 500000, discount_value: 5000}], 100000, now), 'min_spend_gt_price');
 assert.equal(shopCodeMiss([{code: 'A', expires_at: far, minimum_spend: 0, discount_value: 0}], 100000, now), 'no_saving');
 const funnel = {};
 const rows = [{url: 'https://shopee.vn/product/7/9', price: 100000, discount: 50}]; // 9e4af96e: price = gia ban, discount = % san khai
 assert.equal(selectCouponShopDeals(rows, new Map([['7', [{code: 'A', expires_at: far, minimum_spend: 500000, discount_value: 5000}]]]), {now, funnel}).length, 0);
 assert.deepEqual(funnel.miss, {min_spend_gt_price: 1});
});
