import test from 'node:test';
import assert from 'node:assert/strict';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {couponSnapshot} from '../scripts/coupon-snapshot-job.mjs';
import {collectMarketplaceCoupons} from '../scripts/marketplace-coupon-job.mjs';
import {collectMultiCoupons, COUPON_JOBS} from '../scripts/coupon-multi-job.mjs';

const NOW = Date.parse('2026-12-02T02:00:00.000Z');
const OBSERVED_AT = '2026-12-02T01:30:00.000Z';
const START_AT = '2026-12-01T00:00:00.000Z';
const END_AT = '2026-12-10T23:59:59.000Z';
const EXPIRED_AT = '2026-12-01T23:59:59.000Z';

function buildConfig() {
 const makeChannel = (name, fallbackId, fallbackDomain) => {
  const base = permissions?.channels?.[name] ?? {};
  return {
   ...base,
   campaignId: base.campaignId || fallbackId,
   domain: base.domain || fallbackDomain,
   campaign: 'APPROVED',
   publication: 'ALLOWED_WITH_GUARD',
  };
 };
 return {
  ...permissions,
  lazada_at_approved: true,
  channels: {
   ...permissions?.channels,
   shopee: makeChannel('shopee', '5123456789012345671', 'shopee.vn'),
   lazada: makeChannel('lazada', '5123456789012345672', 'lazada.vn'),
   tiktokshop: makeChannel('tiktokshop', '5123456789012345673', 'shop.tiktok.com'),
   tiki: makeChannel('tiki', '5123456789012345674', 'tiki.vn'),
   cellphones: makeChannel('cellphones', '5123456789012345675', 'cellphones.com.vn'),
  },
 };
}

function makeRow({
 id,
 merchant,
 channelKey,
 config,
 code = 'SAVE100K',
 start = START_AT,
 end = END_AT,
 name = 'Giảm 100.000đ đơn từ 1.000.000đ',
 content = 'Áp dụng đơn từ 1.000.000đ',
 discountValue = 100000,
 minimumSpend = 1000000,
 link,
 affLink,
 campaignId,
 shopId = '0',
 scope = 'toan_san',
 coupons,
}) {
 const channel = config.channels[channelKey];
 const sourceLink = link ?? `https://${channel.domain}/khuyen-mai`;
 const cid = campaignId ?? channel.campaignId;
 const row = {
  id,
  merchant,
  campaign_id: cid,
  status: 1,
  time_left: '8 ngày',
  name,
  content,
  link: sourceLink,
  aff_link: affLink ?? `https://go.isclix.com/deep_link/${config.publisherId}/${cid}?url=${encodeURIComponent(sourceLink)}`,
  start_time: start,
  end_time: end,
  discount_value: discountValue,
  minimum_spend: minimumSpend,
  scope,
  observed_at: OBSERVED_AT,
  coupons: coupons ?? [{coupon_code: code, coupon_desc: name}],
 };
 if (shopId !== undefined) row.shop_id = shopId;
 return row;
}

function makeSnapshot(rows, config, options = {}) {
 return couponSnapshot({
  stop: 'SHORT_PAGE',
  pages_fetched: 1,
  unique_rows: rows.length,
  provider_count: rows.length,
  pages: [{evidence: {observed_at: OBSERVED_AT}, rows}],
 }, {channels: config.channels, ...options});
}

const byPair = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0);

test('cellphones và lazada hợp lệ đi từ couponSnapshot qua cả 2 job hạ nguồn', () => {
 const config = buildConfig();
 const snapshot = makeSnapshot([
  makeRow({id: 'cps-ok', merchant: 'CellphoneS', channelKey: 'cellphones', config, code: 'CPS100K', shopId: undefined, scope: 'toan_san'}),
  makeRow({id: 'laz-ok', merchant: 'Lazada', channelKey: 'lazada', config, code: 'LAZ100K'}),
  makeRow({id: 'cps-nocode', merchant: 'CellphoneS', channelKey: 'cellphones', config, coupons: [{coupon_code: '', coupon_desc: 'Giảm 100.000đ'}]}),
  makeRow({id: 'cps-expired', merchant: 'cellphones', channelKey: 'cellphones', config, code: 'CPSEXP', end: EXPIRED_AT}),
  makeRow({id: 'laz-expired', merchant: 'lazada', channelKey: 'lazada', config, code: 'LAZEXP', end: EXPIRED_AT}),
 ], config);

 assert.equal(snapshot.acquisition.drops.khong_co_ma, 1);
 assert.equal(snapshot.data.length, 4);

 const multi = collectMultiCoupons({snapshots: [snapshot]}, {jobs: COUPON_JOBS, now: NOW, config});
 assert.equal(multi.status, 'READY_OFFLINE');
 assert.deepEqual(
  multi.records.map(r => [r.platform, r.code]).sort(byPair),
  [['cellphones', 'CPS100K'], ['lazada', 'LAZ100K']],
 );
 assert.equal(multi.records.find(r => r.code === 'CPS100K')?.scope, 'toan_san');
 assert.equal(multi.platforms.find(p => p.platform === 'cellphones')?.fresh_count, 1);
 assert.equal(multi.platforms.find(p => p.platform === 'lazada')?.fresh_count, 1);
 assert.deepEqual(
  multi.held.map(h => [h.platform, h.coupon, h.reason]).sort(byPair),
  [['cellphones', 'CPSEXP', 'EXPIRED'], ['lazada', 'LAZEXP', 'EXPIRED']],
 );

 const cpsJob = collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-cellphones', now: NOW, config});
 assert.equal(cpsJob.status, 'READY_OFFLINE');
 assert.equal(cpsJob.records.length, 1);
 assert.equal(cpsJob.records[0].merchant, 'cellphones');
 assert.equal(cpsJob.records[0].code, 'CPS100K');
 assert.ok(cpsJob.held.some(h => h.id === 'cps-expired' && h.reason === 'EXPIRED'));

 const lazJob = collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-lazada', now: NOW, config});
 assert.equal(lazJob.status, 'READY_OFFLINE');
 assert.equal(lazJob.records.length, 1);
 assert.equal(lazJob.records[0].merchant, 'lazada');
 assert.equal(lazJob.records[0].code, 'LAZ100K');
 assert.ok(lazJob.held.some(h => h.id === 'laz-expired' && h.reason === 'EXPIRED'));
});

test('dòng thiếu mã hoặc hết hạn bị loại ở cả 2 job hạ nguồn', () => {
 const config = buildConfig();
 const rawSnapshot = {
  endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false',
  observed_at: OBSERVED_AT,
  success: true,
  data: [
   makeRow({id: 'cps-missing-code', merchant: 'cellphones', channelKey: 'cellphones', config, coupons: [{coupon_code: '', coupon_desc: 'Giảm 100.000đ'}]}),
   makeRow({id: 'laz-empty-coupons', merchant: 'lazada', channelKey: 'lazada', config, coupons: []}),
   makeRow({id: 'cps-exp', merchant: 'cellphones', channelKey: 'cellphones', config, code: 'OLD100', end: EXPIRED_AT}),
   makeRow({id: 'laz-exp', merchant: 'lazada', channelKey: 'lazada', config, code: 'OLD200', end: EXPIRED_AT}),
  ],
 };

 const multi = collectMultiCoupons({snapshots: [rawSnapshot]}, {jobs: COUPON_JOBS, now: NOW, config});
 assert.equal(multi.status, 'MISSING_DATA');
 assert.equal(multi.records.length, 0);
 assert.deepEqual(
  multi.held.map(h => [h.id, h.reason]).sort(byPair),
  [
   ['cps-exp', 'EXPIRED'],
   ['cps-missing-code', 'CODE_INVALID'],
   ['laz-empty-coupons', 'CODE_INVALID'],
   ['laz-exp', 'EXPIRED'],
  ],
 );

 const cpsJob = collectMarketplaceCoupons({accessTrade: rawSnapshot}, {job: 'coupon-cellphones', now: NOW, config});
 assert.equal(cpsJob.status, 'MISSING');
 assert.equal(cpsJob.records.length, 0);
 assert.deepEqual(
  cpsJob.held.map(h => [h.id, h.reason]).sort(byPair),
  [['cps-exp', 'EXPIRED'], ['cps-missing-code', 'CODE_INVALID']],
 );

 const lazJob = collectMarketplaceCoupons({accessTrade: rawSnapshot}, {job: 'coupon-lazada', now: NOW, config});
 assert.equal(lazJob.status, 'MISSING');
 assert.equal(lazJob.records.length, 0);
 assert.deepEqual(
  lazJob.held.map(h => [h.id, h.reason]).sort(byPair),
  [['laz-empty-coupons', 'CODE_INVALID'], ['laz-exp', 'EXPIRED']],
 );
});

test('đủ 5 sàn đi qua cùng cổng và giữ nguyên cổng kiểm link, campaign, dữ liệu thiếu', () => {
 const config = buildConfig();
 const tikiFreeship = {
  ...makeRow({
   id: 'tiki-fs',
   merchant: 'tikivn',
   channelKey: 'tiki',
   config,
   code: 'TIKIFS30',
   name: 'Freeship miễn phí vận chuyển 30.000đ',
   content: 'Áp dụng toàn sàn',
   discountValue: 30000,
  }),
  min_spend: 150000,
 };
 delete tikiFreeship.minimum_spend;

 const snapshot = makeSnapshot([
  makeRow({id: 'sh-fs', merchant: 'Shopee', channelKey: 'shopee', config, code: 'SHFS30', name: 'Freeship giảm 30.000đ', discountValue: 30000, minimumSpend: 150000}),
  makeRow({id: 'laz-1', merchant: 'Lazada', channelKey: 'lazada', config, code: 'LAZ100'}),
  makeRow({id: 'tt-1', merchant: 'TIKTOK_CPS', channelKey: 'tiktokshop', config, code: 'TT100'}),
  tikiFreeship,
  makeRow({id: 'cps-1', merchant: 'CellphoneS', channelKey: 'cellphones', config, code: 'CPS100'}),
  makeRow({id: 'cps-bad-link', merchant: 'cellphones', channelKey: 'cellphones', config, code: 'BADLINK', link: 'https://khong-hop-le.example/km'}),
 ], config);

 for (const [job, merchant] of [
  ['coupon-shopee', 'shopee'],
  ['coupon-lazada', 'lazada'],
  ['coupon-tiktokshop', 'tiktokshop'],
  ['coupon-tiki', 'tiki'],
  ['coupon-cellphones', 'cellphones'],
 ]) {
  const res = collectMarketplaceCoupons({accessTrade: snapshot}, {job, now: NOW, config});
  assert.equal(res.status, 'READY_OFFLINE', job);
  assert.equal(res.records.length, 1, job);
  assert.equal(res.records[0].merchant, merchant, job);
 }

 const tikiRes = collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-tiki', now: NOW, config});
 assert.equal(tikiRes.records[0].minimum_spend, 150000);

 const peakSnapshot = makeSnapshot([
  makeRow({id: 'sh-m', merchant: 'Shopee', channelKey: 'shopee', config, code: 'SH100'}),
  makeRow({id: 'laz-m', merchant: 'Lazada', channelKey: 'lazada', config, code: 'LAZ100'}),
  makeRow({id: 'tt-m', merchant: 'tiktok', channelKey: 'tiktokshop', config, code: 'TT100'}),
  makeRow({id: 'tiki-m', merchant: 'tikivn', channelKey: 'tiki', config, code: 'TK100'}),
  makeRow({id: 'cps-m', merchant: 'CellphoneS', channelKey: 'cellphones', config, code: 'CPS100'}),
 ], config, {peakLight: true});
 const multiAll = collectMultiCoupons({snapshots: [peakSnapshot]}, {jobs: COUPON_JOBS, now: NOW, config});
 assert.equal(multiAll.status, 'READY_OFFLINE');
 assert.deepEqual(
  multiAll.records.map(r => r.platform).sort(),
  ['cellphones', 'lazada', 'shopee', 'tiki', 'tiktokshop'],
 );

 const badCampaign = collectMarketplaceCoupons({
  accessTrade: {
   endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false',
   observed_at: OBSERVED_AT,
   success: true,
   data: [makeRow({id: 'cps-bad-cid', merchant: 'cellphones', channelKey: 'cellphones', config, code: 'BADCID', campaignId: '9999999999999999999'})],
  },
 }, {job: 'coupon-cellphones', now: NOW, config});
 assert.equal(badCampaign.records.length, 0);
 assert.equal(badCampaign.held[0]?.reason, 'CAMPAIGN_MISMATCH');

 const cpsRes = collectMarketplaceCoupons({accessTrade: snapshot}, {job: 'coupon-cellphones', now: NOW, config});
 assert.ok(cpsRes.held.some(h => h.id === 'cps-bad-link' && h.reason === 'SOURCE_URL_INVALID'));

 const emptyRes = collectMarketplaceCoupons({accessTrade: {success: true, data: []}}, {job: 'coupon-cellphones', now: NOW, config});
 assert.equal(emptyRes.status, 'MISSING');
 assert.equal(emptyRes.records.length, 0);

 const nullRowMulti = collectMultiCoupons({snapshots: [{success: true, data: [null]}]}, {jobs: COUPON_JOBS, now: NOW, config});
 assert.equal(nullRowMulti.status, 'MISSING_DATA');
 assert.equal(nullRowMulti.records.length, 0);
 assert.equal(nullRowMulti.held[0]?.reason, 'ROW_INVALID');
});
