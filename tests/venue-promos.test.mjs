import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ALLOWED_PROMO_TYPES,
  attachVenuePromosToDanang,
  classifyPromoType,
  collectVenuePromos,
  isValidHttpsUrl,
  normalizePromo,
  parse2lyOffers,
  parseDominosPromos,
  parseIsoDate,
  parsePasgoDaNangPromo,
  parsePhucLongDetail,
  parseWordPressPromos,
  sanitizePromoCopy,
} from '../lib/venue-promos.mjs';
import { runVenuePromosJob } from '../scripts/venue-promos-job.mjs';

const NOW_VN = Date.parse('2026-12-02T10:00:00+07:00');

function basePromo(overrides = {}) {
  return {
    chain_id: 'highlands',
    chain_name: 'Highlands Coffee',
    title: 'Mua 1 Trà size L tặng 1 PhinĐI size S',
    promo_type: 'bogo',
    conditions: 'Đơn tối thiểu 1 ly size L tại quầy, lấy mã trên Zalo mini app Highlands.',
    starts_at: '2026-12-01',
    expires_at: '2026-12-30',
    source: '2ly.vn',
    source_url: 'https://2ly.vn/highlands-coffee#ma-21',
    observed_at: '2026-12-02T02:00:00Z',
    ...overrides,
  };
}

test('hết hạn: ưu đãi hết hạn hôm qua bị tự gỡ, hết hạn đúng hôm nay vẫn còn hiệu lực', () => {
  const expired = normalizePromo(basePromo({ expires_at: '2026-12-01' }), { now: NOW_VN });
  assert.equal(expired.ok, false);
  assert.equal(expired.reason, 'expired');

  const todayOk = normalizePromo(basePromo({ expires_at: '2026-12-02' }), { now: NOW_VN });
  assert.equal(todayOk.ok, true);
  assert.equal(todayOk.item.expires_at, '2026-12-02');

  const badRange = normalizePromo(basePromo({ starts_at: '2026-12-20', expires_at: '2026-12-10' }), { now: NOW_VN });
  assert.equal(badRange.ok, false);
  assert.equal(badRange.reason, 'invalid_date_range');

  const futureStart = normalizePromo(basePromo({ starts_at: '2026-12-10', expires_at: '2026-12-30' }), { now: NOW_VN });
  assert.equal(futureStart.ok, false);
  assert.equal(futureStart.reason, 'not_started_yet');
});

test('thiếu nguồn / thiếu hạn / thiếu điều kiện đều bị loại thẳng', () => {
  const noUrl = normalizePromo(basePromo({ source_url: '' }), { now: NOW_VN });
  assert.equal(noUrl.ok, false);
  assert.equal(noUrl.reason, 'missing_source_url');

  const httpUrl = normalizePromo(basePromo({ source_url: 'http://example.com/promo' }), { now: NOW_VN });
  assert.equal(httpUrl.ok, false);
  assert.equal(httpUrl.reason, 'missing_source_url');

  const noExpiry = normalizePromo(basePromo({ expires_at: null }), { now: NOW_VN });
  assert.equal(noExpiry.ok, false);
  assert.equal(noExpiry.reason, 'missing_expiry');

  const noStart = normalizePromo(basePromo({ starts_at: '' }), { now: NOW_VN });
  assert.equal(noStart.ok, false);
  assert.equal(noStart.reason, 'missing_start_date');

  const noCond = normalizePromo(basePromo({ conditions: '' }), { now: NOW_VN });
  assert.equal(noCond.ok, false);
  assert.equal(noCond.reason, 'missing_conditions');
});

test('trùng lặp: tự gộp bản trùng và ưu tiên nguồn chính thức của thương hiệu', () => {
  const agg = basePromo({
    chain_id: 'phuc-long',
    chain_name: 'Phúc Long Coffee & Tea',
    title: 'Combo Giáng sinh 99K gồm 1 ly size L và 1 bánh',
    promo_type: 'combo',
    starts_at: '2026-11-05',
    expires_at: '2026-12-25',
    source: '2ly.vn',
    source_url: 'https://2ly.vn/phuc-long#ma-13',
    official_source: false,
  });
  const official = {
    ...agg,
    source: 'phuclong.com.vn',
    source_url: 'https://phuclong.com.vn/khuyen-mai/combo-99k',
    official_source: true,
  };
  const exactDup = { ...official };

  const out = collectVenuePromos([agg, official, exactDup], { now: NOW_VN });
  assert.equal(out.items.length, 1);
  assert.equal(out.items[0].source, 'phuclong.com.vn');
  assert.equal(out.items[0].official_source, true);
  assert.equal(out.summary.dropped.duplicate, 2);
});

test('phân loại đủ 5 loại ưu đãi: bogo, free (0 đồng), pct, vnd, combo', () => {
  assert.equal(classifyPromoType('Mua 1 tặng 1 Phin Sữa Đá'), 'bogo');
  assert.equal(classifyPromoType('Mua 2 ly Trà, Freeze size L tặng 1 ly size S'), 'bogo');
  assert.equal(classifyPromoType('Thứ 3 tặng bánh trứng 0đ cho đơn từ 99.000đ'), 'free');
  assert.equal(classifyPromoType('Giảm 50% tối đa 100K thẻ Vietcombank JCB'), 'pct');
  assert.equal(classifyPromoType('Giảm 40K cho đơn từ 120K khi trả thẻ VIB'), 'vnd');
  assert.equal(classifyPromoType('Combo Giáng sinh 99K: 1 ly size L + 1 bánh'), 'combo');
  for (const t of ['bogo', 'free', 'pct', 'vnd', 'combo']) {
    assert.equal(ALLOWED_PROMO_TYPES.has(t), true);
  }
});

test('chữ cấm & giọng JayT: bỏ chữ cấm, bỏ dấu chấm than và loại bài không phải khuyến mãi', () => {
  const cleaned = sanitizePromoCopy('Deal cực hot siêu sốc nhận hoa hồng 100% giảm 40K!');
  assert.equal(/hoa\s*hồng|hot|sốc|siêu|100%|!/iu.test(cleaned), false);

  const notice = normalizePromo(
    basePromo({ title: 'KẾT QUẢ TRÚNG THƯỞNG CHƯƠNG TRÌNH PHIẾU XÉ LỘC MAY' }),
    { now: NOW_VN },
  );
  assert.equal(notice.ok, false);
  assert.equal(notice.reason, 'non_promo_notice');

  const pctWithCap = normalizePromo(
    basePromo({
      title: 'Giảm 50% (tối đa 100K) khi trả bằng thẻ Vietcombank JCB',
      promo_type: 'pct',
      conditions: 'Thanh toán bằng thẻ Vietcombank JCB tại cửa hàng Highlands Coffee.',
    }),
    { now: NOW_VN },
  );
  assert.equal(pctWithCap.ok, true);
  assert.match(pctWithCap.item.promo_badge, /100\.000đ.*50%/);
});

test('lượt 0 ưu đãi tính là ERROR, dưới ngưỡng 10 ưu đãi hoặc 5 chuỗi tính là HELD', () => {
  const zero = collectVenuePromos([], { now: NOW_VN });
  assert.equal(zero.status, 'ERROR');
  assert.equal(zero.reason, 'ZERO_ACTIVE_PROMOS');

  const few = collectVenuePromos([basePromo()], { now: NOW_VN });
  assert.equal(few.status, 'HELD');
  assert.equal(few.reason, 'BELOW_MIN_PROMOS');
});

test('parser 2ly JSON-LD, Phúc Long __NEXT_DATA__, Domino __NEXT_DATA__, WP JSON, PasGo Đà Nẵng', () => {
  const html2ly = `<html><head><script type="application/ld+json">${JSON.stringify({
    '@type': 'ItemList',
    itemListElement: [
      {
        '@type': 'ListItem',
        item: {
          '@type': 'Offer',
          name: 'Highlands Coffee: Mua 1 Trà size L tặng 1 PhinĐI size S',
          description: 'Đơn tối thiểu 1 ly size L. Không áp dụng tại 233 Nguyễn Văn Thoại, VTV8 2 (Đà Nẵng). Nguồn: tab Tháng 12.2026.',
          url: 'https://2ly.vn/highlands-coffee#ma-21',
          validThrough: '2026-12-30T16:59:59.000Z',
          offeredBy: { '@type': 'Organization', name: 'Highlands Coffee' },
        },
      },
    ],
  })}</script></head></html>`;
  const r2ly = parse2lyOffers(html2ly, { pageUrl: 'https://2ly.vn/highlands-coffee', chainId: 'highlands', now: NOW_VN });
  assert.equal(r2ly.length, 1);
  assert.equal(r2ly[0].starts_at, '2026-12-01');
  assert.equal(r2ly[0].expires_at, '2026-12-30');
  assert.ok(r2ly[0].da_nang_excluded.some((s) => s.includes('233 Nguyễn Văn Thoại')));

  const htmlPl = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: {
      pageProps: {
        data: {
          originId: 20261201065900,
          originTitle: 'VIETCOMBANK APPLE PAY TẠI PHÚC LONG HOÀN 105.000Đ',
          sapo: '<p>Hoàn tiền đến 105.000đ từ ngày 18/11/2026 đến hết 17/02/2027 tại Phúc Long.</p>',
          description: '<p>Áp dụng hóa đơn từ 65.000đ.</p>',
        },
      },
    },
  })}</script>`;
  const rPl = parsePhucLongDetail(htmlPl, { pageUrl: 'https://phuclong.com.vn/khuyen-mai/-20261201065900', now: NOW_VN });
  assert.equal(rPl.starts_at, '2026-11-18');
  assert.equal(rPl.expires_at, '2027-02-17');

  const htmlDom = `<script id="__NEXT_DATA__">${JSON.stringify({
    props: {
      pageProps: {
        promotions: {
          data: [
            {
              active: true,
              title: 'Deal Đôi Bánh Đỉnh - Chỉ Từ 50.000VND/Người',
              seo_name: 'deal-doi',
              blog_content: '<p>Áp dụng từ 01/09/2026 đến 31/12/2026 cho đơn 2 pizza.</p>',
            },
          ],
        },
      },
    },
  })}</script>`;
  const rDom = parseDominosPromos(htmlDom, { now: NOW_VN });
  assert.equal(rDom.length, 1);
  assert.equal(rDom[0].source_url, 'https://dominos.vn/promotion-listing/deal-doi');
  assert.equal(rDom[0].expires_at, '2026-12-31');

  const rWp = parseWordPressPromos(
    [
      {
        date: '2026-12-01T08:00:00',
        link: 'https://phela.vn/2026/12/01/uu-dai-o-long/',
        title: { rendered: 'Phê La tặng 1 topping 0đ khi mua trà Ô Long' },
        content: { rendered: '<p>Áp dụng từ 01/12/2026 đến 20/12/2026 tại các cửa hàng Phê La Đà Nẵng.</p>' },
      },
    ],
    { chainId: 'phe-la', chainName: 'Phê La', sourceHost: 'phela.vn', now: NOW_VN },
  );
  assert.equal(rWp.length, 1);
  const normWp = normalizePromo(rWp[0], { now: NOW_VN });
  assert.equal(normWp.ok, true);
  assert.equal(normWp.item.promo_type, 'free');

  const htmlPasgo = `<h1>Thai Market Restaurant - Yên Bái</h1>
    <input name="sfDateFrom" value="02/12/2026">
    <div>Ưu đãi tặng kèm: *Ưu đãi 1: Với mọi khách hàng - Áp dụng đến hết 31/12/2026 Thực đơn chính alacarte - 15% T2 Đặt chỗ trước ít nhất 01 tiếng</div>`;
  const rPg = parsePasgoDaNangPromo(htmlPasgo, { pageUrl: 'https://pasgo.vn/nha-hang/thai-market-restaurant-yen-bai-5615', now: NOW_VN });
  assert.ok(rPg);
  assert.equal(rPg.chain_id, 'thai-market');
  assert.equal(rPg.starts_at, '2026-12-02');
  assert.equal(rPg.expires_at, '2026-12-31');
  assert.equal(rPg.discount_pct, 15);
});

test('nối vào khối Đà Nẵng đang có: không thêm kệ mới, tự bỏ ưu đãi hết hạn', () => {
  const snapshot = {
    shelves: [
      { id: 'danang-coffee', items: [{ id: 'c1', title: 'Highlands Coffee — Bạch Đằng' }] },
      { id: 'danang-places', items: [{ id: 'p1', title: "Domino's Pizza Nguyễn Văn Linh" }] },
    ],
    danangMenu: [
      { id: 'menu:w6-highlands-bach-dang', name: 'Highlands Coffee — Bạch Đằng', shelf: 'danang-coffee' },
      { id: 'menu:w6-katinat-bach-dang', name: 'Katinat Saigon Kafe — Bạch Đằng', shelf: 'danang-coffee' },
    ],
    danangContextDeals: { study: [], events: [] },
  };
  const promoDoc = {
    items: [
      basePromo(),
      basePromo({
        chain_id: 'katinat',
        chain_name: 'Katinat',
        title: 'Giảm 40K đơn từ 120K (đã hết hạn)',
        promo_type: 'vnd',
        expires_at: '2026-11-30',
        source_url: 'https://2ly.vn/katinat#expired',
      }),
    ],
  };
  const res = attachVenuePromosToDanang(snapshot, promoDoc, { now: NOW_VN });
  assert.equal(snapshot.shelves.length, 2);
  assert.equal(res.matchedMenu, 1);
  assert.equal(res.matchedShelfItems, 1);
  assert.equal(res.activePromos.length, 1);
  assert.equal(snapshot.danangMenu[0].venue_promo.chain_id, 'highlands');
  assert.equal(snapshot.danangMenu[1].venue_promo, undefined);
  assert.equal(snapshot.shelves[0].items[0].venue_promo.promo_type, 'bogo');
  assert.equal(snapshot.danangContextDeals.venuePromos.length, 1);
});

test('runVenuePromosJob --fixture đạt >= 10 ưu đãi từ >= 5 chuỗi và mạch cầu chì khi live trả 0', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'jayt-vp-'));
  try {
    const outPath = join(dir, 'venue-promos.json');
    const fxRun = await runVenuePromosJob({
      outFile: outPath,
      fixtureFile: 'tests/fixtures/venue-promos-fixture.json',
      now: NOW_VN,
    });
    assert.equal(fxRun.failed, false);
    assert.equal(fxRun.report.status, 'READY');
    assert.ok(fxRun.report.summary.active_count >= 10);
    assert.ok(fxRun.report.summary.chain_count >= 5);
    assert.equal(fxRun.report.summary.dropped.expired, 1);
    assert.equal(fxRun.report.summary.dropped.missing_source_url, 1);
    assert.equal(fxRun.report.summary.dropped.duplicate, 1);

    // Live run returning 0 items -> failed=true AND retains still-active previous items with HELD status
    const failFetch = async () => ({ ok: false, status: 503, text: async () => '' });
    const zeroRun = await runVenuePromosJob({
      outFile: outPath,
      fetchImpl: failFetch,
      now: NOW_VN,
    });
    assert.equal(zeroRun.failed, true);
    assert.equal(zeroRun.report.status, 'HELD');
    assert.equal(zeroRun.report.retained_previous, true);
    assert.ok(zeroRun.report.items.length >= 10);

    // Fresh output file with 0 items -> ERROR status and failed=true
    const emptyOut = join(dir, 'empty-promos.json');
    const errRun = await runVenuePromosJob({
      outFile: emptyOut,
      fetchImpl: failFetch,
      now: NOW_VN,
    });
    assert.equal(errRun.failed, true);
    assert.equal(errRun.report.status, 'ERROR');
    const saved = JSON.parse(await readFile(emptyOut, 'utf8'));
    assert.equal(saved.reason, 'ZERO_ACTIVE_PROMOS');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('biên soát B0: chặn ngày 31/02, không lệch múi giờ +7h kép, chặn URL nội bộ/user@host', () => {
  assert.equal(parseIsoDate('2026-02-31T00:00:00Z'), null);
  assert.equal(parseIsoDate('2026-02-31'), null);
  assert.equal(parseIsoDate('2026-12-02T20:00:00'), '2026-12-02');
  assert.equal(parseIsoDate('2026-12-02T17:30:00Z'), '2026-12-03');

  assert.equal(isValidHttpsUrl('https://localhost/promo'), false);
  assert.equal(isValidHttpsUrl('https://127.0.0.1/promo'), false);
  assert.equal(isValidHttpsUrl('https://169.254.169.254/latest'), false);
  assert.equal(isValidHttpsUrl('https://192.168.1.10/promo'), false);
  assert.equal(isValidHttpsUrl('https://intranet/promo'), false);
  assert.equal(isValidHttpsUrl('https://brand.vn@evil.com/promo'), false);
  assert.equal(isValidHttpsUrl('https://highlandscoffee.com.vn/khuyen-mai'), true);
});

test('nhãn trung thực soát B0: phân biệt Mua 2 tặng 1, Từ 50.000đ/người, Hoàn tiền, loại hạn ước đoán và không cắt cụt PasGo', () => {
  const buy2 = normalizePromo(
    basePromo({
      title: 'Mua 2 ly Trà, Freeze hoặc MatchaĐI size L tặng 1 ly size S',
      conditions: 'Áp dụng tại cửa hàng Highlands Coffee Đà Nẵng đến hết 30/12/2026.',
    }),
    { now: NOW_VN },
  );
  assert.equal(buy2.ok, true);
  assert.equal(buy2.item.promo_label, 'Mua 2 tặng 1');
  assert.equal(buy2.item.promo_badge, 'Mua 2 tặng 1 · hạn 30/12');

  const dom = normalizePromo(
    basePromo({
      chain_id: 'dominos',
      chain_name: "Domino's Pizza",
      title: 'Deal Đôi Bánh Đỉnh - Chỉ Từ 50.000VND/Người',
      promo_type: 'combo',
      conditions: 'Combo 2 người từ 118.000đ, áp dụng đến 31/12/2026.',
      source_url: 'https://dominos.vn/promotion-listing/deal-doi',
      expires_at: '2026-12-31',
    }),
    { now: NOW_VN },
  );
  assert.equal(dom.ok, true);
  assert.equal(dom.item.promo_badge.includes('Combo 50.000đ'), false);
  assert.equal(dom.item.promo_badge, 'Combo 118.000đ · hạn 31/12');

  const domPerPersonOnly = normalizePromo(
    basePromo({
      chain_id: 'dominos',
      chain_name: "Domino's Pizza",
      title: 'Deal Đôi Bánh Đỉnh - Chỉ Từ 50.000VND/Người',
      promo_type: 'combo',
      conditions: 'Áp dụng cho nhóm từ 2 người tại cửa hàng Đà Nẵng đến hết 31/12/2026.',
      source_url: 'https://dominos.vn/promotion-listing/deal-doi-2',
      expires_at: '2026-12-31',
    }),
    { now: NOW_VN },
  );
  assert.equal(domPerPersonOnly.ok, true);
  assert.equal(domPerPersonOnly.item.promo_badge, 'Từ 50.000đ/người · hạn 31/12');

  const cashback = normalizePromo(
    basePromo({
      chain_id: 'phuc-long',
      chain_name: 'Phúc Long Coffee & Tea',
      title: 'CÙNG VIETCOMBANK CHẠM APPLE PAY TẠI PHÚC LONG, NHẬN HOÀN TIỀN ĐẾN 105.000Đ',
      promo_type: 'vnd',
      conditions: 'Hoàn tiền đến 105.000đ cho giao dịch Apple Pay từ 65.000đ.',
      source_url: 'https://phuclong.com.vn/khuyen-mai/apple-pay',
      expires_at: '2027-02-17',
    }),
    { now: NOW_VN },
  );
  assert.equal(cashback.ok, true);
  assert.match(cashback.item.promo_badge, /^Hoàn đến 105\.000đ/);

  const estimatedExpiry = normalizePromo(
    basePromo({
      chain_id: 'phuc-long',
      chain_name: 'Phúc Long Coffee & Tea',
      title: 'Combo Giáng sinh 99K: 1 ly size L + 1 bánh',
      promo_type: 'combo',
      conditions: 'Phúc Long chưa công bố ngày kết thúc. Ước đoán đến Giáng sinh.',
      source_url: 'https://2ly.vn/phuc-long#xmas',
      expires_at: '2026-12-25',
    }),
    { now: NOW_VN },
  );
  assert.equal(estimatedExpiry.ok, false);
  assert.equal(estimatedExpiry.reason, 'unannounced_expiry');

  const htmlPasgo = `<h1>Thai Market Restaurant - Yên Bái</h1>
    <input name="sfDateFrom" value="02/12/2026">
    <div>Ưu đãi tặng kèm: Áp dụng đến hết 31/12/2026 Sản phẩm Ưu đãi giảm - 15% thực đơn alacarte. Đặt chỗ trước ít nhất 01 tiếng qua PasGo. II. Lưu ý khác</div>`;
  const pg = parsePasgoDaNangPromo(htmlPasgo, {
    pageUrl: 'https://pasgo.vn/nha-hang/thai-market-restaurant-yen-bai-5615',
    now: NOW_VN,
  });
  assert.ok(pg);
  assert.equal(/Ưu đã(?!i)/u.test(pg.conditions), false);
  assert.match(pg.conditions, /Ưu đãi/);
  assert.match(pg.conditions, /Đặt chỗ trước/i);
  assert.equal(pg.da_nang_branches.length, 1);
  assert.match(pg.da_nang_branches[0], /Yên Bái/i);
});

import {chainPromosFor, attachVenuePromosToDanang as attachDn} from '../lib/venue-promos.mjs';
test('03/12: quán chuỗi nhận tối đa 3 ưu đãi thật, mua 1 tặng 1 trước; câu ưu đãi viết tay không nguồn bị bỏ', () => {
 const P = (id, type, title) => ({id, chain_id: 'highlands', chain_name: 'Highlands Coffee', title, promo_type: type, promo_badge: title, expires_at: '2026-12-30', source_url: 'https://2ly.vn/highlands-coffee', go_path: '/go/brand-highlands-zalo'});
 const active = [P('a', 'vnd', 'Giảm 30K'), P('b', 'bogo', 'Mua 1 tặng 1'), P('c', 'pct', 'Giảm 20%'), P('d', 'vnd', 'Giảm 40K'), P('e', 'vnd', 'giảm 30k')];
 assert.deepEqual(chainPromosFor('highlands', active).map(p => p.id), ['b', 'a', 'd']);
 assert.deepEqual(chainPromosFor('kfc', active), []);
 const snap = {danangMenu: [{name: 'Highlands Coffee Điện Biên Phủ'}, {name: 'KFC Nguyễn Văn Linh', deal_badge: 'Thứ 4 Gà Rán giảm sâu'}, {name: 'Quán Bé Mặn', deal_badge: 'Hải sản tươi'}]};
 attachDn(snap, {items: active}, {now: Date.parse('2026-12-03T12:00:00Z')});
 const [hl, kfc, be] = snap.danangMenu;
 if (hl.venue_promo) { assert.ok(hl.venue_promos.length >= 1 && hl.venue_promos.length <= 3); assert.equal(hl.evoucher_go, '/go/brand-highlands-zalo'); }
 assert.equal(kfc.deal_badge, undefined);
 assert.equal(be.deal_badge, 'Hải sản tươi');
});
test('pizza hut homepage promos: daily recheck label, expiry tomorrow, member needs 50%', async () => {
  const { parsePizzaHutHomePromos } = await import('../lib/venue-promos.mjs');
  const sec = (id, title, cards) => `<div id="${id}" class="mt-4"><section><h2>${title}</h2>${cards}</section></div>`;
  const card = (name, desc, price) => `<p class="style_textNameProduct__x">${name}</p><p>${desc}</p>${price ? `<p>Chỉ từ</p><h6>${price} ₫</h6>` : ''}`;
  const html = sec('BUYONEGETONE', 'MUA 1 TẶNG 1', card('MUA 1 TẶNG 1 PIZZA (CỠ VỪA)', 'Mua 1 Pizza Cao Cấp Cỡ Vừa, Tặng 1 Pizza Truyền Thống Cùng Cỡ.'))
    + sec('DEALNONG70', 'DEAL NÓNG 70%', card('Deal Nóng 70% (Cỡ Vừa)', 'Mua 01 Pizza nguyên giá, nhận ưu đãi giảm 70% Pizza thứ 2 cùng size.'))
    + sec('MEMBERPRICE', 'GIÁ THÀNH VIÊN', card('Combo Đủ Đầy', '01 Pizza cỡ nhỏ, 01 mì Ý, 01 lon nước ngọt các loại.', '199.000') + card('Pizza Pepperoni', 'Pepperoni với phô mai. Thành viên được giảm 50% Pizza Size Nhỏ', '129.000'))
    + '<div id="PIZZA" class="mt-4"><section></section></div>';
  const now = Date.parse('2026-12-03T10:00:00Z');
  const raw = parsePizzaHutHomePromos(html, { now });
  assert.equal(raw.length, 3);
  assert.ok(raw.every((r) => r.recheck_daily && r.starts_at === '2026-12-03' && r.expires_at === '2026-12-04'));
  const doc = collectVenuePromos(raw, { now });
  assert.equal(doc.items.length, 3);
  const badges = doc.items.map((i) => i.promo_badge);
  assert.ok(badges.includes('Mua 1 tặng 1 pizza · JayT xem lại mỗi ngày'));
  assert.ok(badges.includes('Giảm 70% pizza thứ 2 · JayT xem lại mỗi ngày'));
  assert.ok(badges.includes('Thành viên giảm 50% pizza nhỏ · JayT xem lại mỗi ngày'));
  assert.ok(doc.items.every((i) => i.chain_id === 'pizza-hut' && !/hạn/.test(i.promo_badge)));
  // Stale data expires on its own the day after next if the job stops.
  assert.equal(collectVenuePromos(raw, { now: Date.parse('2026-12-05T10:00:00Z') }).items.length, 0);
  assert.deepEqual(parsePizzaHutHomePromos('<html></html>', { now }), []);
});
test('lotteria promo pages: dated member deal kept with honest badge, undated/expired dropped', async () => {
  const { parseLotteriaPromoPages } = await import('../lib/venue-promos.mjs');
  const now = Date.parse('2026-12-03T10:00:00Z');
  const pages = [
    { url: 'https://www.lotteria.vn/promotion/memberday', title: '[MEMBERDAY] THỨ 4 NGẬP DEAL- VIP GIẢM 20&, MEMBER GIẢM 10% 15/07/2026 Xem thêm', text: 'Memberday. Thứ 4 hàng tuần - Giảm bill không giới hạn (15.07 - 31.12.2026) - Giảm 10% cho Thành viên MEMBER - Giảm 20% cho Thành viên VIP * Lưu ý: Không áp dụng cùng CTKM khác. Quay lại Chọn khu vực HCM' },
    { url: 'https://www.lotteria.vn/promotion/lunch', title: "RIA'S LUNCH 11/05/2026", text: 'Combo trưa chỉ từ 39K. Chương trình diễn ra từ ngày 11/05 - 30/06/2026. Áp dụng tại cửa hàng.' },
    { url: 'https://www.lotteria.vn/promotion/app', title: 'MỪNG 1 TRIỆU THÀNH VIÊN MUA 1 TẶNG 1', text: 'App Lotteria cán mốc 1.000.000 lượt đăng ký, mua 1 tặng 1.' },
    { url: 'https://evil.example.com/promotion/x', title: 'Giảm 90%', text: 'Từ 01/12 - 31/12/2026 giảm 90%' },
  ];
  const raw = parseLotteriaPromoPages(pages, { now });
  assert.equal(raw.length, 3);
  const doc = collectVenuePromos(raw, { now });
  assert.equal(doc.items.length, 1);
  const it = doc.items[0];
  assert.equal(it.chain_id, 'lotteria');
  assert.equal(it.promo_badge, 'Thành viên giảm 10–20% thứ 4 · hạn 31/12');
  assert.ok(!/xem thêm|15\/07/i.test(it.title));
  assert.equal(it.expires_at, '2026-12-31');
});
test('15/12 M5 S44: bảng PasGo theo thứ tách từng ngày, đủ điều kiện và ngày loại trừ', async () => {
 const { parsePasgoDaNangPromos, collectVenuePromos } = await import('../lib/venue-promos.mjs');
 const now = Date.parse('2026-12-15T02:00:00Z'), url = 'https://pasgo.vn/nha-hang/thai-market-restaurant-yen-bai-5615';
 const thai = '<h1>Thai Market Restaurant - Yên Bái</h1><input name="sfDateFrom" value="02/12/2026"><div>I. Ưu đãi tặng kèm: *Ưu đãi 1: Với mọi khách hàng - Áp dụng đến hết 31/12/2026 Sản phẩm Ưu đãi Áp dụng Thực đơn chính alacarte & Thực đơn combo theo số khách quy định - 15% T2 Đặt chỗ trước ít nhất 01 tiếng Thực đơn chính alacarte & Thực đơn combo theo số khách quy định - 10% T3 - T5 Đặt chỗ trước ít nhất 01 tiếng Thực đơn chính alacarte & Thực đơn combo theo số khách quy định - 5% T6 -CN Đặt chỗ trước ít nhất 01 tiếng *Ưu đãi 2: Với hóa đơn cụ thể Tất cả menu - 12% Cả tuần</div><p>Ưu đãi không được áp dụng các ngày: Tháng 9 (Ngày 1&2); Tháng 12 (Ngày 24, 25, 31) & 10/3 Âm Lịch.</p>';
 const ds = parsePasgoDaNangPromos(thai, { pageUrl: url, now });
 assert.deepEqual(ds.map((x) => x.title), ['Thai Market Đà Nẵng giảm 15% thực đơn chính, thứ 2, đặt bàn trước 1 giờ', 'Thai Market Đà Nẵng giảm 10% thực đơn chính, thứ 3 đến thứ 5, đặt bàn trước 1 giờ', 'Thai Market Đà Nẵng giảm 5% thực đơn chính, thứ 6 đến chủ nhật, đặt bàn trước 1 giờ']);
 assert.match(ds[0].conditions, /Không áp dụng ngày 1\/9, 2\/9, 24\/12, 25\/12, 31\/12\./);
 const kq = collectVenuePromos(ds, { now }).items; assert.equal(kq.length, 3); assert.ok(kq.every((x) => x.promo_type === 'pct'));
 const sushi = '<h1>Sushi World - Phan Bội Châu</h1><input name="sfDateFrom" value="02/12/2026"><div>II. Ưu đãi tặng kèm: *Ưu đãi: Với mọi khách hàng - Áp dụng hết 31/12/2026 Sản phẩm Ưu đãi Áp dụng Tất cả menu (Không bao gồm set lunch) - 10% Thứ 2 - Thứ 6 III. Lưu ý</div>';
 assert.deepEqual(parsePasgoDaNangPromos(sushi, { pageUrl: url, now }).map((x) => x.title), ['Sushi World Đà Nẵng giảm 10% mọi món trừ set trưa, thứ 2 đến thứ 6, đặt bàn trước']);
});
