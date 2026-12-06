import test from 'node:test';
import assert from 'node:assert/strict';
import {
  attachVenuePromosToDanang,
  compactPromoSummary,
  normalizePromo,
  preservePromoGoPaths,
  resolvePromoClaimLink,
  selectActiveVenuePromos,
} from '../lib/venue-promos.mjs';

const NOW = Date.parse('2026-12-06T09:00:00+07:00');

function basePromo(overrides = {}) {
  return {
    chain_id: 'highlands',
    chain_name: 'Highlands Coffee',
    title: 'Mua 1 tặng 1 trà sen vàng tại Đà Nẵng',
    conditions: 'Áp dụng khi thanh toán qua MoMo tại cửa hàng Đà Nẵng.',
    starts_at: '2026-12-01',
    expires_at: '2026-12-31',
    source: '2ly.vn',
    source_url: 'https://2ly.vn/highlands-coffee',
    official_source: false,
    ...overrides,
  };
}

test('normalizePromo and selectActiveVenuePromos preserve JayT /go/ path and set jayt_go claim fields', () => {
  const res = normalizePromo(basePromo({ go_path: '  /go/highlands-bogo_1  ' }), { now: NOW });
  assert.equal(res.ok, true);
  assert.equal(res.item.go_path, '/go/highlands-bogo_1');
  assert.equal(res.item.claim_url, '/go/highlands-bogo_1');
  assert.equal(res.item.claim_mode, 'jayt_go');
  assert.equal(res.item.claim_label, 'Lấy mã');
  assert.equal(res.item.in_store_only, false);

  const active = selectActiveVenuePromos({ items: [basePromo({ goPath: '/go/highlands-camel' })] }, { now: NOW });
  assert.equal(active.length, 1);
  assert.equal(active[0].go_path, '/go/highlands-camel');
  assert.equal(active[0].claim_url, '/go/highlands-camel');
  assert.equal(active[0].claim_mode, 'jayt_go');
  assert.equal(active[0].in_store_only, false);
});

test('promo without /go/ keeps official source_url as claim_url and never fabricates /go/', () => {
  const res = normalizePromo(
    basePromo({
      chain_id: 'phuc-long',
      chain_name: 'Phúc Long Coffee & Tea',
      title: 'Giảm 30.000đ hóa đơn từ 100.000đ',
      conditions: 'Áp dụng tại cửa hàng Phúc Long Đà Nẵng đến hết 31/12/2026.',
      source: 'phuclong.com.vn',
      source_url: 'https://phuclong.com.vn/khuyen-mai/giam-30k',
      official_source: true,
    }),
    { now: NOW }
  );
  assert.equal(res.ok, true);
  assert.equal(res.item.go_path, undefined);
  assert.equal(res.item.claim_url, 'https://phuclong.com.vn/khuyen-mai/giam-30k');
  assert.equal(res.item.claim_mode, 'source_url');
  assert.equal(res.item.claim_label, 'Xem ưu đãi');
  assert.equal(res.item.in_store_only, false);

  const compact = compactPromoSummary(res.item);
  assert.equal(compact.goPath, undefined);
  assert.equal(compact.claim_url, 'https://phuclong.com.vn/khuyen-mai/giam-30k');
  assert.equal(compact.claim_mode, 'source_url');
  assert.equal(compact.in_store_only, false);
});

test('attachVenuePromosToDanang populates claim links on both danangMenu and shelves (danang-places, danang-coffee)', () => {
  const promoDoc = {
    items: [
      basePromo({
        chain_id: 'highlands',
        title: 'Mua 1 tặng 1 trà sen vàng',
        source_url: 'https://2ly.vn/highlands-coffee',
        go_path: '/go/highlands-momo',
      }),
      basePromo({
        chain_id: 'thai-market',
        chain_name: 'Thai Market Đà Nẵng',
        category: 'restaurant',
        title: 'Thai Market giảm 15% thực đơn tại Đà Nẵng',
        conditions: 'Đặt bàn trước, áp dụng tại các cơ sở Đà Nẵng đến hết 31/12/2026.',
        source: 'thaimarket.vn',
        source_url: 'https://thaimarket.vn/uu-dai-da-nang',
        official_source: true,
      }),
    ],
  };

  const snapshot = {
    danangMenu: [
      { id: 'v:highlands-bd', name: 'Highlands Coffee Bạch Đằng' },
      { id: 'v:thai-market', name: 'Thai Market Yên Bái' },
      { id: 'pasgo:123', name: 'Thai Market Trần Quốc Toản' },
    ],
    shelves: [
      {
        id: 'danang-coffee',
        items: [{ venueId: 'v:highlands-bd', title: 'Highlands Coffee Bạch Đằng' }],
      },
      {
        id: 'danang-places',
        items: [{ venueId: 'v:thai-market', title: 'Thai Market Yên Bái' }],
      },
    ],
    danangContextDeals: {},
  };

  const out = attachVenuePromosToDanang(snapshot, promoDoc, { now: NOW });
  assert.equal(out.matchedMenu, 2);
  assert.equal(out.matchedShelfItems, 2);

  // Cafe with JayT /go/ on both danangMenu and danang-coffee shelf
  for (const target of [snapshot.danangMenu[0], snapshot.shelves[0].items[0]]) {
    assert.equal(target.evoucher_go, '/go/highlands-momo');
    assert.equal(target.evoucher_label, 'Lấy mã');
    assert.equal(target.promo_claim_url, '/go/highlands-momo');
    assert.equal(target.promo_claim_mode, 'jayt_go');
    assert.equal(target.promo_in_store_only, false);
    assert.equal(target.venue_promo.goPath, '/go/highlands-momo');
    assert.equal(target.venue_promo.claim_url, '/go/highlands-momo');
  }

  // Restaurant without /go/ falls back to official source_url on both danangMenu and danang-places shelf
  for (const target of [snapshot.danangMenu[1], snapshot.shelves[1].items[0]]) {
    assert.equal(target.evoucher_go, undefined);
    assert.equal(target.promo_claim_url, 'https://thaimarket.vn/uu-dai-da-nang');
    assert.equal(target.promo_claim_mode, 'source_url');
    assert.equal(target.promo_claim_label, 'Xem ưu đãi');
    assert.equal(target.promo_in_store_only, false);
    assert.equal(target.venue_promo.claim_url, 'https://thaimarket.vn/uu-dai-da-nang');
  }

  // PasGo venue stays untouched
  assert.equal(snapshot.danangMenu[2].venue_promo, undefined);

  // Context deals carry claim fields
  assert.equal(snapshot.danangContextDeals.venuePromos.length, 2);
  assert.ok(snapshot.danangContextDeals.venuePromos.every((p) => typeof p.claim_url === 'string' && p.in_store_only === false));
});

test('attachVenuePromosToDanang prefers sibling chain /go/ and preserves existing evoucher_go', () => {
  const promoDoc = {
    items: [
      basePromo({
        title: 'Mua 1 tặng 1 trà sen vàng',
        source_url: 'https://2ly.vn/highlands-bogo',
      }),
      basePromo({
        title: 'Giảm 20.000đ đơn từ 60.000đ',
        conditions: 'Áp dụng cho hóa đơn từ 60.000đ tại Đà Nẵng.',
        source_url: 'https://2ly.vn/highlands-20k',
        go_path: '/go/highlands-20k',
      }),
    ],
  };

  const snapshot = {
    danangMenu: [
      { id: 'v:hl1', name: 'Highlands Coffee 1' },
      { id: 'v:hl2', name: 'Highlands Coffee 2', evoucher_go: '/go/existing-hl', evoucher_label: 'Nhận mã' },
    ],
  };

  attachVenuePromosToDanang(snapshot, promoDoc, { now: NOW });

  // Picks up sibling chain /go/ for venue CTA while keeping hit's own source_url on venue_promo
  assert.equal(snapshot.danangMenu[0].evoucher_go, '/go/highlands-20k');
  assert.equal(snapshot.danangMenu[0].promo_claim_url, '/go/highlands-20k');
  assert.equal(snapshot.danangMenu[0].promo_claim_mode, 'jayt_go');
  assert.equal(snapshot.danangMenu[0].venue_promo.claim_url, 'https://2ly.vn/highlands-bogo');

  // Existing evoucher_go is never overwritten
  assert.equal(snapshot.danangMenu[1].evoucher_go, '/go/existing-hl');
  assert.equal(snapshot.danangMenu[1].promo_claim_url, '/go/existing-hl');
  assert.equal(snapshot.danangMenu[1].promo_claim_label, 'Nhận mã');
});

test('negative and boundary cases: missing or invalid URLs yield in_store_only flag Xem tại quán', () => {
  for (const bad of [
    null,
    undefined,
    {},
    { source_url: '' },
    { source_url: 'http://insecure.example.com/promo' },
    { source_url: 'https://localhost/promo' },
    { source_url: 'https://127.0.0.1/promo' },
    { source_url: 'javascript:alert(1)', go_path: '/go/../evil' },
    { go_path: '/go/bad?x=1' },
    { go_path: 'https://evil.example.com/go/abc' },
  ]) {
    const claim = resolvePromoClaimLink(bad);
    assert.equal(claim.claim_url, null);
    assert.equal(claim.claim_mode, 'in_store_only');
    assert.equal(claim.claim_label, 'Xem tại quán');
    assert.equal(claim.in_store_only, true);
    assert.equal(claim.claim_label.includes('!'), false);
    assert.equal(/hoa\s*hồng/i.test(claim.claim_label), false);
  }

  // Invalid go_path paired with valid goPath falls back cleanly to valid goPath
  const mixed = resolvePromoClaimLink({ go_path: '/go/../bad', goPath: '/go/valid-ok' });
  assert.equal(mixed.claim_url, '/go/valid-ok');
  assert.equal(mixed.claim_mode, 'jayt_go');
  assert.equal(mixed.in_store_only, false);

  // compactPromoSummary safely handles missing URL and null input
  assert.equal(compactPromoSummary(null), null);
  const summaryNoUrl = compactPromoSummary({ id: 'vp:test', title: 'Giảm 10%', source_url: 'http://bad.test' });
  assert.equal(summaryNoUrl.source_url, null);
  assert.equal(summaryNoUrl.claim_url, null);
  assert.equal(summaryNoUrl.in_store_only, true);
  assert.equal(summaryNoUrl.claim_label, 'Xem tại quán');
  assert.equal(summaryNoUrl.goPath, undefined);

  // normalizePromo still rejects missing source_url
  const rej = normalizePromo(basePromo({ source_url: '' }), { now: NOW });
  assert.equal(rej.ok, false);
  assert.equal(rej.reason, 'missing_source_url');

  // attachVenuePromosToDanang handles null/empty snapshot safely
  assert.deepEqual(attachVenuePromosToDanang(null, null, { now: NOW }), {
    matchedMenu: 0,
    matchedShelfItems: 0,
    activePromos: [],
  });
});

test('preservePromoGoPaths keeps /go/ only for exact matching source_url across job refreshes', () => {
  const prevItems = [
    { source_url: 'https://2ly.vn/highlands-coffee', go_path: '/go/hl-saved' },
    { source_url: 'https://2ly.vn/katinat', goPath: '/go/kat-saved' },
    { source_url: 'https://2ly.vn/bad', go_path: '/go/../../hack' },
  ];
  const freshItems = [
    normalizePromo(basePromo({ source_url: 'https://2ly.vn/highlands-coffee' }), { now: NOW }).item,
    normalizePromo(basePromo({ source_url: 'https://2ly.vn/other-url' }), { now: NOW }).item,
  ];

  const merged = preservePromoGoPaths(freshItems, prevItems);
  assert.equal(merged[0].go_path, '/go/hl-saved');
  assert.equal(merged[0].claim_url, '/go/hl-saved');
  assert.equal(merged[0].claim_mode, 'jayt_go');
  assert.equal(merged[1].go_path, undefined);
  assert.equal(merged[1].claim_url, 'https://2ly.vn/other-url');
  assert.equal(merged[1].claim_mode, 'source_url');

  assert.deepEqual(preservePromoGoPaths(null, prevItems), []);
});
