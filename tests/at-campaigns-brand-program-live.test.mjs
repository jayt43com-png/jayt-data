import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  brandProgramLive,
  extractRegistryGoByCampaignId,
  enrichVenuePromosWithApprovedCampaigns,
  runAtCampaignsPromosJob,
} from '../scripts/at-campaigns-promos-job.mjs';

// 05/12 20:00 giờ VN
const NOW = Date.parse('2026-12-05T13:00:00Z');
const HL_ID = '6709203674879803188';

const REGISTRY = {
  routes: {
    'brand-highlands-zalo': {
      key: 'brand-highlands-zalo',
      kind: 'brand_program',
      record_id: 'highland_antsomi_zalo',
      affiliate_url: `https://go.isclix.com/deep_link/7056405346456083290/${HL_ID}?utm_campaign=r49_coffee_programs`,
      source_url: 'https://zalo.me/s/327411629127312067/games/affiliate',
    },
    'brand-vexere': {
      key: 'brand-vexere',
      kind: 'partner_campaign',
      record_id: 'vexere',
      affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/5222734619328835827?url=https%3A%2F%2Fvexere.com%2F',
      source_url: 'https://vexere.com/',
    },
  },
};

const HL_CAMPAIGN = {
  id: HL_ID,
  merchant: 'highland_antsomi_zalo',
  name: 'Highlands Redeem Zalo',
  category: '59',
  sub_category: '30,75',
  status: 1,
  approval: 'successful',
  url: 'https://zalo.me/s/327411629127312067/games/affiliate',
};

const programs = (over = {}, schema = 'jayt-coffee-redemption-programs-v1') => ({
  schema,
  records: [
    {
      id: 'highlands-dec2026',
      merchant: 'highland_antsomi_zalo',
      go_path: '/go/brand-highlands-zalo',
      start_date: '2026-12-01',
      end_date: '2026-12-31',
      source: { observed_at: new Date(NOW - 2 * 3600e3).toISOString() },
      ...over,
    },
  ],
});
// Đúng dữ liệu đang có trên máy: chương trình tháng 10, nguồn đọc 25/10
const OCTOBER = programs({ start_date: '2026-10-01', end_date: '2026-10-31', source: { observed_at: '2026-10-25T09:59:32.531Z' } });
const HL_ROUTE = REGISTRY.routes['brand-highlands-zalo'];

test('1. Route brand_program chỉ sống khi còn chương trình trong hạn và nguồn đọc trong 24 giờ', () => {
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs(), NOW), true);
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, OCTOBER, NOW), false, 'chương trình tháng 10 đã hết');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ source: { observed_at: new Date(NOW - 25 * 3600e3).toISOString() } }), NOW), false, 'nguồn cũ hơn 24 giờ');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ source: { observed_at: new Date(NOW + 3600e3).toISOString() } }), NOW), false, 'giờ đọc ở tương lai');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ source: {} }), NOW), false, 'thiếu giờ đọc');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ merchant: 'thecoffeehouse_cpv' }), NOW), false, 'khác merchant');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ go_path: '/go/brand-coffeehouse-voucher' }), NOW), false, 'khác route');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({}, 'khac'), NOW), false, 'sai schema');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, null, NOW), false, 'không có tệp chương trình');
  // biên ngày theo giờ VN
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ end_date: '2026-12-05' }), NOW), true, 'hết hạn cuối ngày hôm nay vẫn sống');
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ start_date: '2026-12-06' }), NOW), false, 'chưa bắt đầu');
  const after = Date.parse('2026-12-05T17:30:00Z'); // 00:30 ngày 06/12 giờ VN
  assert.equal(brandProgramLive('brand-highlands-zalo', HL_ROUTE, programs({ end_date: '2026-12-05', source: { observed_at: new Date(after - 3600e3).toISOString() } }), after), false, 'qua nửa đêm VN là hết hạn');
});

test('2. Bản đồ go_path bỏ route brand_program đang 503, giữ route khác', () => {
  const dead = extractRegistryGoByCampaignId(REGISTRY, { coffeePrograms: OCTOBER, now: NOW });
  assert.equal(dead.has(HL_ID), false);
  assert.equal(dead.get('5222734619328835827').go_path, '/go/brand-vexere');
  assert.deepEqual([...dead.paused], ['/go/brand-highlands-zalo']);

  const live = extractRegistryGoByCampaignId(REGISTRY, { coffeePrograms: programs(), now: NOW });
  assert.equal(live.get(HL_ID).go_path, '/go/brand-highlands-zalo');
  assert.equal(live.paused.size, 0);

  const noData = extractRegistryGoByCampaignId(REGISTRY);
  assert.equal(noData.has(HL_ID), false, 'không đọc được chương trình thì không gắn link');
  assert.equal(noData.get('5222734619328835827').go_path, '/go/brand-vexere');
});

test('3. Ưu đãi đã lưu go_path của route đang 503 thì bỏ link, ưu đãi vẫn giữ', () => {
  const existing = {
    items: [
      {
        id: 'vp:highlands:bogo:1:2026-12-30',
        chain_id: 'highlands',
        chain_name: 'Highlands Coffee',
        title: 'Mua 1 Trà tặng 1 ly',
        promo_type: 'bogo',
        promo_badge: 'Mua 1 tặng 1 · hạn 30/12',
        starts_at: '2026-12-01',
        expires_at: '2026-12-30',
        source_url: 'https://2ly.vn/highlands-coffee#ma-22',
        go_path: '/go/brand-highlands-zalo',
      },
    ],
  };
  const map = extractRegistryGoByCampaignId(REGISTRY, { coffeePrograms: OCTOBER, now: NOW });
  const out = enrichVenuePromosWithApprovedCampaigns(existing, [HL_CAMPAIGN], [], { registryGoByCampaignId: map, now: NOW });
  assert.equal(out.items.length, 1, 'ưu đãi vẫn hiện');
  assert.equal(out.items[0].go_path, undefined);
  assert.equal(out.items[0].campaign_id, undefined);
  assert.equal(out.items[0].affiliate_url, undefined);
  const hl = out.approved_fnb_campaigns.find((c) => c.campaign_id === HL_ID);
  assert.equal(hl.go_path, null);

  const liveMap = extractRegistryGoByCampaignId(REGISTRY, { coffeePrograms: programs(), now: NOW });
  const back = enrichVenuePromosWithApprovedCampaigns(existing, [HL_CAMPAIGN], [], { registryGoByCampaignId: liveMap, now: NOW });
  assert.equal(back.items[0].go_path, undefined, 'nguồn 2ly không chứng minh ưu đãi Zalo');
  const offer={...existing.items[0],campaign_id:HL_ID,affiliate_source:'accesstrade-offers-api'};
  const verified=enrichVenuePromosWithApprovedCampaigns({items:[]},[HL_CAMPAIGN],[offer],{registryGoByCampaignId:liveMap,now:NOW});
  assert.equal(verified.items[0].go_path,'/go/brand-highlands-zalo','cho phép khi có ưu đãi khớp chiến dịch');
});

test('4. Chạy job: đọc tệp chương trình cạnh redirect-registry.json', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-brand-live-'));
  const run = async (coffee) => {
    fs.writeFileSync(path.join(tmpDir, 'redirect-registry.json'), JSON.stringify(REGISTRY));
    fs.writeFileSync(path.join(tmpDir, 'coffee-programs-r49.json'), JSON.stringify(coffee));
    return runAtCampaignsPromosJob({
      cwd: tmpDir,
      venuePromosPath: path.join(tmpDir, 'venue-promos.json'),
      b8SeedPath: path.join(tmpDir, 'nonexistent.json'),
      campaignsOutPath: path.join(tmpDir, 'at-approved-campaigns.json'),
      registryPath: path.join(tmpDir, 'redirect-registry.json'),
      bundlePath: path.join(tmpDir, 'no-bundle.json'),
      fixtureCampaigns: [HL_CAMPAIGN],
      fixtureOffersByMerchant: {
        highland_antsomi_zalo: [
          {
            id: 'hl-offer-1',
            name: 'Highlands mua 1 tặng 1 trên Zalo Mini App',
            content: 'Áp dụng tại toàn quốc gồm Đà Nẵng',
            start_time: '2026-12-01',
            end_time: '2026-12-30',
            link: 'https://zalo.me/s/327411629127312067/games/affiliate',
          },
        ],
      },
      now: NOW,
    });
  };
  try {
    const dead = await run(OCTOBER);
    assert.equal(dead.venuePromos.items.length, 1);
    assert.equal(dead.venuePromos.items.some((x) => x.go_path), false);
    assert.equal(dead.venuePromos.approved_fnb_campaigns.find((c) => c.campaign_id === HL_ID).go_path, null);

    fs.rmSync(path.join(tmpDir, 'venue-promos.json'), { force: true });
    const live = await run(programs());
    assert.equal(live.venuePromos.items[0].go_path, '/go/brand-highlands-zalo');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
