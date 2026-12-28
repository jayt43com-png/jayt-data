import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  classifyCampaign,
  buildJaytDeeplink,
  normalizeAtOfferToVenuePromo,
  enrichVenuePromosWithApprovedCampaigns,
  auditCampaignUsage,
  attachVenuePromosAndCampaignsToDanang,
  runAtCampaignsPromosJob,
} from '../scripts/at-campaigns-promos-job.mjs';

const NOW = Date.parse('2026-12-02T09:50:00Z');

const SAMPLE_CAMPAIGNS = [
  {
    id: '6709203674879803188',
    merchant: 'highland_antsomi_zalo',
    name: 'Highlands Redeem Zalo',
    category: '59',
    sub_category: '30,75',
    status: 1,
    approval: 'successful',
    url: 'https://zalo.me/s/327411629127312067/games/affiliate',
  },
  {
    id: '6699917486599106569',
    merchant: 'thecoffeehouse_cpv',
    name: 'The Coffee House',
    category: '59',
    sub_category: '30',
    status: 1,
    approval: 'successful',
    url: 'https://promothecoffeeehouse.com.vn/',
  },
  {
    id: '6825311236550935187',
    merchant: 'dingtea',
    name: 'Ding Tea',
    category: 'E-COMMERCE',
    sub_category: 'Thực phẩm đồ uống',
    status: 1,
    approval: 'successful',
    url: 'http://promo.dingtea.vn/',
  },
  {
    id: '4751584435713464237',
    merchant: 'shopee',
    name: 'Shopee Việt Nam',
    category: '59',
    sub_category: '59',
    status: 1,
    approval: 'successful',
    url: 'https://shopee.vn/',
  },
  {
    id: '9999999999999999999',
    merchant: 'unapproved_test',
    name: 'KFC Chưa Duyệt',
    category: '59',
    status: 1,
    approval: 'unregistered',
    url: 'https://kfcvietnam.com.vn/',
  },
];

test('1. Phân loại đúng chiến dịch F&B/dịch vụ và thương mại điện tử', () => {
  assert.deepEqual(classifyCampaign(SAMPLE_CAMPAIGNS[0]), { vertical: 'fnb_drink', isFnbOrService: true });
  assert.deepEqual(classifyCampaign(SAMPLE_CAMPAIGNS[1]), { vertical: 'fnb_drink', isFnbOrService: true });
  assert.deepEqual(classifyCampaign(SAMPLE_CAMPAIGNS[2]), { vertical: 'fnb_drink', isFnbOrService: true });
  assert.deepEqual(classifyCampaign(SAMPLE_CAMPAIGNS[3]), { vertical: 'ecommerce', isFnbOrService: false });
  assert.deepEqual(
    classifyCampaign({ merchant: 'klookvn', name: 'Klook', category: '63', url: 'https://www.klook.com/vi/' }),
    { vertical: 'travel_ticket', isFnbOrService: true }
  );
});

test('2. Bọc deeplink affiliate JayT hợp lệ và chặn URL có thông tin đăng nhập/giao thức lạ', () => {
  const link = buildJaytDeeplink('https://zalo.me/s/327411629127312067/games/affiliate', {
    publisherId: '7056405346456083290',
    campaignId: '6709203674879803188',
  });
  assert.equal(
    link,
    'https://go.isclix.com/deep_link/7056405346456083290/6709203674879803188?utm_source=jayt43&utm_medium=affiliate&url=https%3A%2F%2Fzalo.me%2Fs%2F327411629127312067%2Fgames%2Faffiliate'
  );
  assert.equal(buildJaytDeeplink('javascript:alert(1)', { campaignId: '123' }), null);
  assert.equal(buildJaytDeeplink('https://user:pass@example.com/', { campaignId: '123' }), null);
});

test('3. Chuẩn hóa ưu đãi /v1/offers_informations: nhận hạn thật, loại hạn giả 2038 và ưu đãi hết hạn', () => {
  const regMap = new Map([['6709203674879803188', { go_path: '/go/brand-highlands-zalo', affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/6709203674879803188?url=https%3A%2F%2Fzalo.me%2Fs%2F327411629127312067%2Fgames%2Faffiliate' }]]);

  const good = normalizeAtOfferToVenuePromo(
    {
      id: 'hl-01',
      name: 'Highlands mua 1 Trà size L tặng 1 ly size M',
      content: 'Áp dụng tại cửa hàng toàn quốc gồm Đà Nẵng',
      start_time: '2026-12-01',
      end_time: '2026-12-30',
      link: 'https://zalo.me/s/327411629127312067/games/affiliate',
    },
    SAMPLE_CAMPAIGNS[0],
    { registryGoByCampaignId: regMap, now: NOW }
  );
  assert.ok(good);
  assert.equal(good.promo_type, 'bogo');
  assert.equal(good.go_path, '/go/brand-highlands-zalo');
  assert.equal(good.expires_at, '2026-12-30');
  assert.match(good.affiliate_url, /^https:\/\/go\.isclix\.com\/deep_link\/7056405346456083290\/6709203674879803188/);

  // Hạn giả 2038 -> loại
  assert.equal(
    normalizeAtOfferToVenuePromo(
      { id: 'hl-2038', name: 'Ưu đãi giả hạn 2038', end_time: '2038/01/18', link: 'https://zalo.me/s/1' },
      SAMPLE_CAMPAIGNS[0],
      { now: NOW }
    ),
    null
  );

  // Hết hạn -> loại
  assert.equal(
    normalizeAtOfferToVenuePromo(
      { id: 'hl-old', name: 'Ưu đãi đã hết hạn tháng 11', end_time: '2026-11-30', link: 'https://zalo.me/s/1' },
      SAMPLE_CAMPAIGNS[0],
      { now: NOW }
    ),
    null
  );
});

test('4. Bọc deeplink affiliate vào ưu đãi Highlands sẵn có trong venue-promos.json và tự bỏ ưu đãi hết hạn', () => {
  const regMap = new Map([
    [
      '6709203674879803188',
      {
        go_path: '/go/brand-highlands-zalo',
        affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/6709203674879803188?url=https%3A%2F%2Fzalo.me%2Fs%2F327411629127312067%2Fgames%2Faffiliate',
      },
    ],
  ]);
  const existing = {
    items: [
      {
        id: 'vp:highlands:bogo:1:2026-12-30',
        chain_id: 'highlands',
        chain_name: 'Highlands Coffee',
        title: 'Mua 1 Trà tặng 1 ly',
        promo_type: 'bogo',
        promo_label: 'Mua 1 tặng 1',
        promo_badge: 'Mua 1 tặng 1 · hạn 30/12',
        starts_at: '2026-12-01',
        expires_at: '2026-12-30',
        source_url: 'https://2ly.vn/highlands-coffee#ma-22',
      },
      {
        id: 'vp:highlands:expired:2026-11-20',
        chain_id: 'highlands',
        chain_name: 'Highlands Coffee',
        title: 'Ưu đãi cũ hết hạn',
        promo_type: 'vnd',
        expires_at: '2026-11-20',
        source_url: 'https://2ly.vn/highlands-coffee#old',
      },
    ],
  };

  const out = enrichVenuePromosWithApprovedCampaigns(existing, SAMPLE_CAMPAIGNS, [], {
    registryGoByCampaignId: regMap,
    now: NOW,
  });
  assert.equal(out.items.length, 1);
  // A third party venue post is not proof of a Highlands Zalo offer.
  assert.equal(out.items[0].campaign_id, undefined);
  assert.equal(out.items[0].go_path, undefined);
  assert.equal(out.items[0].affiliate_url, undefined);
  assert.equal(out.summary.affiliate_wrapped_count, 0);
  assert.equal(out.approved_fnb_campaigns.length, 3); // Highlands, TCH, Ding Tea (bỏ Shopee & KFC chưa duyệt)
});

test('5. Kiểm toán chiến dịch chưa dùng trên web và phát hiện chiến dịch mới được duyệt tự động', () => {
  const prevDoc = {
    campaigns: [{ id: '4751584435713464237' }],
  };
  const audit = auditCampaignUsage(SAMPLE_CAMPAIGNS, {
    registryText: '6709203674879803188 shopee.vn',
    bundleText: 'shopee.vn',
    venuePromosDoc: { items: [], approved_fnb_campaigns: [] },
    prevApprovedDoc: prevDoc,
    now: NOW,
  });
  assert.equal(audit.summary.total_approved, 4); // bỏ unregistered
  assert.equal(audit.summary.fnb_service_approved, 3);
  assert.equal(audit.summary.unused_on_web_count, 3); // Highlands, TCH, Ding Tea
  assert.equal(audit.summary.newly_approved_count, 3);
});

test('6. Nối vào khối Đà Nẵng có sẵn (không thêm kệ mới) và gắn goPath/affiliate_url cho Highlands', () => {
  const snapshot = {
    shelves: [
      {
        id: 'danang-coffee',
        items: [{ id: 'cf-1', title: 'Highlands Coffee Bạch Đằng' }],
      },
    ],
    danangMenu: [{ name: 'Highlands Coffee 74 Bạch Đằng' }],
    danangContextDeals: {},
  };
  const promoDoc = {
    items: [
      {
        id: 'vp:highlands:1',
        chain_id: 'highlands',
        chain_name: 'Highlands Coffee',
        title: 'Mua 1 Trà tặng 1 ly',
        promo_type: 'bogo',
        promo_label: 'Mua 1 tặng 1',
        promo_badge: 'Mua 1 tặng 1 · hạn 30/12',
        starts_at: '2026-12-01',
        expires_at: '2026-12-30',
        source: '2ly.vn',
        source_url: 'https://2ly.vn/highlands-coffee#ma-22',
        campaign_id: '6709203674879803188',
        go_path: '/go/brand-highlands-zalo',
        affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/6709203674879803188?url=https%3A%2F%2Fzalo.me%2Fs%2F1',
      },
    ],
    approved_fnb_campaigns: [
      {
        campaign_id: '6709203674879803188',
        merchant: 'highland_antsomi_zalo',
        chain_id: 'highlands',
        chain_name: 'Highlands Coffee',
        vertical: 'fnb_drink',
        go_path: '/go/brand-highlands-zalo',
        affiliate_url: 'https://go.isclix.com/deep_link/7056405346456083290/6709203674879803188?url=https%3A%2F%2Fzalo.me%2Fs%2F1',
        source_url: 'https://zalo.me/s/1',
        da_nang_branches: ['74 Bạch Đằng'],
      },
    ],
  };

  const res = attachVenuePromosAndCampaignsToDanang(snapshot, promoDoc, { now: NOW });
  assert.equal(snapshot.shelves.length, 1, 'Không được thêm kệ mới');
  assert.equal(res.matchedMenu, 1);
  assert.equal(res.matchedShelfItems, 1);
  assert.equal(snapshot.shelves[0].items[0].goPath, '/go/brand-highlands-zalo');
  assert.equal(snapshot.shelves[0].items[0].venue_promo.campaign_id, '6709203674879803188');
  assert.equal(snapshot.danangContextDeals.venuePromos.length, 1);
  assert.equal(snapshot.danangContextDeals.approvedCampaigns.length, 1);
});

test('7. Chạy end-to-end fixture ghi atomic venue-promos.json và at-approved-campaigns.json', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'at-camp-promos-'));
  try {
    const vpOut = path.join(tmpDir, 'venue-promos.json');
    const campOut = path.join(tmpDir, 'at-approved-campaigns.json');
    const res = await runAtCampaignsPromosJob({
      cwd: tmpDir,
      venuePromosPath: vpOut,
      b8SeedPath: path.join(tmpDir, 'nonexistent.json'),
      campaignsOutPath: campOut,
      registryPath: path.join(tmpDir, 'no-reg.json'),
      bundlePath: path.join(tmpDir, 'no-bundle.json'),
      fixtureCampaigns: SAMPLE_CAMPAIGNS,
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
    assert.equal(fs.existsSync(vpOut), true);
    assert.equal(fs.existsSync(campOut), true);
    assert.equal(res.venuePromos.items.length, 1);
    assert.equal(res.audit.summary.total_approved, 4);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
