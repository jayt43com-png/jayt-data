import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import {couponMultiSample, sampleNow as now} from '../fixtures/coupon-multi.sample.mjs';

const jobs = ['coupon-lazada', 'coupon-tiktokshop'];
const collect = input => collectMultiCoupons(input, {jobs, now});
const read = async path => JSON.parse(await readFile(new URL('../' + path, import.meta.url), 'utf8'));

test('nguồn mã: thiếu capture -> MISSING_SOURCE và số mã chưa biết', () => {
 const result = collect({});
 assert.equal(result.status, 'MISSING_DATA');
 assert.deepEqual(result.records, []);
 for (const row of result.platforms.filter(row => row.enabled)) {
  assert.equal(row.status, 'MISSING_SOURCE');
  assert.equal(row.fresh_count, null);
 }
});

test('nguồn mã: capture merchant rỗng -> NO_VALID_COUPONS, không nhầm thiếu nguồn', () => {
 for (const merchant of ['lazada', 'tiktokshop']) {
  const result = collect({snapshots: [{merchant, success: true, data: [],
   endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?merchant=' + merchant}]});
  const row = result.platforms.find(row => row.platform === merchant);
  assert.equal(row.status, 'NO_VALID_COUPONS');
  assert.equal(row.fresh_count, 0);
  assert.deepEqual(result.records, []);
 }
});

test('nguồn mã: chiến dịch Lazada chỉ có tên và ngày -> không xuất voucher', async () => {
 const source = await read('docs-argon/lazada-campaigns-0911.json');
 assert.ok(source.chien_dich.length > 0);
 for (const row of source.chien_dich) assert.deepEqual(Object.keys(row).sort(), ['den', 'ten', 'tu']);
 const result = collect({snapshots: [{data: source.chien_dich}]});
 assert.deepEqual(result.records, []);
 assert.equal(result.held.length, source.chien_dich.length);
 assert.ok(result.held.every(row => row.reason === 'MERCHANT_INVALID'));
});

test('nguồn mã: mẫu feed sản phẩm và coupon Tiki -> không xuất mã Lazada/TikTok', async () => {
 const products = await read('fixtures/partner-sync.sample.json');
 const tiki = await read('test/fixtures/coupons-page.json');
 assert.ok(tiki.data.every(row => row.merchant === 'tikivn'));
 assert.deepEqual([...new Set(tiki.data.map(row => row.campaign))], ['62']);
 const rows = ['shopee', 'tiktokshop'].flatMap(merchant => products[merchant].map(row => ({...row, merchant})));
 const result = collect({fixtureOnly: true, snapshots: [tiki, {data: rows}]});
 assert.deepEqual(result.records, []);
 assert.ok(result.held.some(row => row.reason === 'CODE_INVALID'));
 assert.equal(result.publication, 'HELD_FIXTURE');
});

test('nguồn mã: mẫu TikTok đủ trường -> giữ nguyên mức giảm nhưng HELD_FIXTURE', () => {
 const sample = couponMultiSample();
 const snapshot = sample.snapshots.find(row => row.merchant === 'tiktokshop');
 const result = collect({fixtureOnly: true, snapshots: [{...snapshot, data: [snapshot.data[0]]}]});
 assert.equal(result.records[0]?.discount_value, 20000);
 assert.equal(result.records[0]?.publication, 'HELD_FIXTURE');
 assert.equal(result.publication, 'HELD_FIXTURE');
});

test('nguồn mã: toàn bộ mã TikTok thiếu affiliate -> loại toàn bộ, không thay link trần', () => {
 const sample = couponMultiSample();
 const snapshot = sample.snapshots.find(row => row.merchant === 'tiktokshop');
 const data = snapshot.data.map(row => ({...row, aff_link: null}));
 const result = collect({fixtureOnly: true, snapshots: [{...snapshot, data}]});
 assert.deepEqual(result.records, []);
 assert.equal(result.held.length, data.length);
 assert.ok(result.held.every(row => row.reason === 'MISSING_AFF_LINK'));
});
