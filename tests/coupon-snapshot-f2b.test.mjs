import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {runCouponSnapshotJob, couponSnapshot} from '../scripts/coupon-snapshot-job.mjs';
import {quoteLargeCampaignIds, parseJsonPreserveCampaignId} from '../lib/json-preserve-campaign-id.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');

const sample = JSON.parse(await readFile(new URL('../fixtures/d5-data.sample.json', import.meta.url), 'utf8'));
const now = Date.parse(sample.accessTrade.observed_at);
const tokenName = ['ACCESSTRADE', 'API', 'TOKEN'].join('_');
const rows = sample.accessTrade.data.slice(0, 4);

async function workspace(run) {
 const dir = await mkdtemp(new URL('../.tmp-coupon-f2b-', import.meta.url));
 try { await run(dir); } finally { await rm(dir, {recursive: true, force: true}); }
}

test('quoteLargeCampaignIds preserves >=16-digit integer campaign ids without corrupting strings', () => {
 const raw = '{"name":"Deal \\"campaign_id\\": 5087153089503673507 path\\\\","campaign_id":5087153089503673507,"campaign":{"id":6648523843406889655},"small_campaign":{"campaign_id":123456},"already":"5087153089503673507"}';
 const parsed = parseJsonPreserveCampaignId(raw);
 assert.equal(parsed.campaign_id, '5087153089503673507');
 assert.equal(parsed.campaign.id, '6648523843406889655');
 assert.equal(parsed.small_campaign.campaign_id, 123456);
 assert.equal(parsed.name, 'Deal "campaign_id": 5087153089503673507 path\\');
 assert.equal(quoteLargeCampaignIds(''), '');
 assert.equal(quoteLargeCampaignIds(null), null);
});

test('string campaign_id, campaign_id_str, campaign.id and cellphones channel match accurately', () => {
 const lazadaId = permissions.channels.lazada.campaignId;
 const cellphonesId = permissions.channels.cellphones.campaignId;
 const fetched = {
  stop: 'SHORT_PAGE',
  pages_fetched: 1,
  unique_rows: 4,
  provider_count: 4,
  pages: [{
   evidence: {observed_at: sample.accessTrade.observed_at},
   rows: [
    {...rows[2], id: 'LZ-STR', merchant: 'lazada', campaign_id: lazadaId},
    {...rows[2], id: 'LZ-ALT-STR', merchant: 'Lazada', campaign_id: Number(lazadaId), campaign_id_str: lazadaId},
    {...rows[2], id: 'LZ-OBJ-ID', merchant: 'lazada', campaign_id: undefined, campaign: {id: lazadaId}},
    {...rows[2], id: 'CPS-1', merchant: 'cellphones', campaign_id: cellphonesId, name: 'Giảm 500K mua điện thoại'}
   ]
  }]
 };
 const snapshot = couponSnapshot(fetched);
 assert.deepEqual(snapshot.data.map(r => r.id), ['LZ-STR', 'LZ-ALT-STR', 'LZ-OBJ-ID', 'CPS-1']);
 assert.equal(snapshot.data[0].campaign_id, lazadaId);
 assert.equal(snapshot.data[1].campaign_id, lazadaId);
 assert.equal(snapshot.data[3].campaign_id, cellphonesId);
 assert.deepEqual(snapshot.acquisition.drops, {
  merchant_ngoai_danh_sach: 0,
  campaign_khac: {},
  khong_co_ma: 0,
  khong_freeship: 0
 });
 // Without cellphones campaignId configured, cellphones is counted as merchant_ngoai_danh_sach.
 const withoutCps = {...permissions.channels, cellphones: {domain: 'cellphones.com.vn'}};
 assert.throws(
  () => couponSnapshot({
   ...fetched,
   unique_rows: 1,
   provider_count: 1,
   pages: [{evidence: {observed_at: sample.accessTrade.observed_at}, rows: [fetched.pages[0].rows[3]]}]
  }, {channels: withoutCps}),
  err => err.message === 'COUPON_SELECTION_EMPTY' && err.drops.merchant_ngoai_danh_sach === 1
 );
});

test('raw JSON large integer campaign_id matches via fetch wrapper while off-by-1 id stays blocked', async () => workspace(async dir => {
 const envFile = join(dir, 'local.env');
 const outputFile = join(dir, 'snapshot.json');
 await writeFile(envFile, tokenName + '=' + randomUUID() + '\n');
 const lazadaId = permissions.channels.lazada.campaignId;
 const offByOneId = lazadaId.slice(0, -1) + (lazadaId.endsWith('8') ? '7' : '8');
 assert.equal(Number(lazadaId), Number(offByOneId));
 const rawJson = JSON.stringify({
  data: [
   {...rows[2], id: 'LZ-RAW-OK', merchant: 'lazada', campaign_id: '__OK__', name: 'Deal "campaign_id": ' + lazadaId},
   {...rows[2], id: 'LZ-RAW-BAD', merchant: 'lazada', campaign_id: '__BAD__'}
  ],
  count: 2
 }).replace('"__OK__"', lazadaId).replace('"__BAD__"', offByOneId);

 await runCouponSnapshotJob({fetch: true, outputFile}, {
  env: {ACCESSTRADE_ENV_FILE: envFile},
  now: () => now,
  fetchImpl: async () => new Response(rawJson, {headers: {'content-type': 'application/json'}})
 });
 const snapshot = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.deepEqual(snapshot.data.map(r => r.id), ['LZ-RAW-OK']);
 assert.equal(snapshot.data[0].campaign_id, lazadaId);
 assert.equal(snapshot.data[0].name, 'Deal "campaign_id": ' + lazadaId);
 assert.deepEqual(snapshot.acquisition.drops.campaign_khac.lazada, [offByOneId]);

 // Fixture file with raw unquoted large integer campaign_id also matches.
 const fixturePath = join(dir, 'raw-fixture.json');
 const fixtureOutput = join(dir, 'fixture-snapshot.json');
 const rawFixture = JSON.stringify({
  fixtureOnly: true,
  now: sample.accessTrade.observed_at,
  pages: [{data: [{...rows[2], id: 'LZ-FIX-OK', merchant: 'lazada', campaign_id: '__OK__'}], count: 1}]
 }).replace('"__OK__"', lazadaId);
 await writeFile(fixturePath, rawFixture);
 await runCouponSnapshotJob({fixtureFile: fixturePath, outputFile: fixtureOutput});
 const fixtureSnap = JSON.parse(await readFile(fixtureOutput, 'utf8'));
 assert.deepEqual(fixtureSnap.data.map(r => r.id), ['LZ-FIX-OK']);
 assert.equal(fixtureSnap.data[0].campaign_id, lazadaId);
}));

test('unknown merchants and filter drops are recorded accurately in acquisition.drops', () => {
 const lazadaId = permissions.channels.lazada.campaignId;
 const shopeeId = permissions.channels.shopee.campaignId;
 const fetched = {
  stop: 'SHORT_PAGE',
  pages_fetched: 1,
  unique_rows: 12,
  provider_count: 12,
  pages: [{
   evidence: {observed_at: sample.accessTrade.observed_at},
   rows: [
    {...rows[2], id: 'OK-1', merchant: 'lazada', campaign_id: lazadaId},
    {...rows[2], id: 'M-1', merchant: 'lazadavn'},
    {...rows[2], id: 'M-2', merchant: 'sendo'},
    {...rows[2], id: 'C-1', merchant: 'lazada', campaign_id: '101'},
    {...rows[2], id: 'C-2', merchant: 'lazada', campaign_id: '102'},
    {...rows[2], id: 'C-3', merchant: 'lazada', campaign_id: '102'},
    {...rows[2], id: 'C-4', merchant: 'lazada', campaign_id: '103'},
    {...rows[2], id: 'C-5', merchant: 'lazada', campaign_id: '104'},
    {...rows[2], id: 'C-6', merchant: 'lazada', campaign_id: '105'},
    {...rows[2], id: 'C-7', merchant: 'lazada', campaign_id: '106'},
    {...rows[2], id: 'NC-1', merchant: 'lazada', campaign_id: lazadaId, coupons: []},
    {...rows[2], id: 'NF-1', merchant: 'shopee', campaign_id: shopeeId, name: 'Giảm 20K', coupons: [{coupon_code: 'SHP20', coupon_desc: 'Giảm 20K'}]}
   ]
  }]
 };
 const snapshot = couponSnapshot(fetched);
 assert.equal(snapshot.acquisition.selected_rows, 1);
 assert.deepEqual(snapshot.acquisition.drops, {
  merchant_ngoai_danh_sach: 2,
  campaign_khac: {lazada: ['101', '102', '103', '104', '105']},
  khong_co_ma: 1,
  khong_freeship: 1
 });
});

test('unique_rows > 0 with 0 selected throws COUPON_SELECTION_EMPTY and preserves previous file', async () => workspace(async dir => {
 const envFile = join(dir, 'local.env');
 const outputFile = join(dir, 'snapshot.json');
 await writeFile(envFile, tokenName + '=' + randomUUID() + '\n');
 await writeFile(outputFile, 'previous complete capture');
 const lazadaId = permissions.channels.lazada.campaignId;
 const body = {
  data: [
   {...rows[2], id: 'OTHER-M', merchant: 'unknown_store'},
   {...rows[2], id: 'BAD-CID', merchant: 'lazada', campaign_id: '999'},
   {...rows[2], id: 'NO-CODE', merchant: 'lazada', campaign_id: lazadaId, coupons: []}
  ],
  count: 3
 };
 await assert.rejects(
  runCouponSnapshotJob({fetch: true, outputFile}, {
   env: {ACCESSTRADE_ENV_FILE: envFile},
   now: () => now,
   fetchImpl: async () => new Response(JSON.stringify(body), {headers: {'content-type': 'application/json'}})
  }),
  err => err.message === 'COUPON_SELECTION_EMPTY' &&
   err.drops.merchant_ngoai_danh_sach === 1 &&
   err.drops.khong_co_ma === 1 &&
   err.drops.campaign_khac.lazada[0] === '999'
 );
 assert.equal(await readFile(outputFile, 'utf8'), 'previous complete capture');
 assert.ok(!(await readdir(dir)).some(name => name.endsWith('.tmp')));

 // Direct imprecise JS number without raw string is never accepted.
 assert.throws(
  () => couponSnapshot({
   stop: 'SHORT_PAGE',
   pages_fetched: 1,
   unique_rows: 1,
   provider_count: 1,
   pages: [{
    evidence: {observed_at: sample.accessTrade.observed_at},
    rows: [{...rows[2], id: 'UNSAFE-NUM', merchant: 'lazada', campaign_id: Number(lazadaId)}]
   }]
  }),
  err => err.message === 'COUPON_SELECTION_EMPTY' &&
   err.drops.campaign_khac.lazada[0] === String(Number(lazadaId))
 );
}));
