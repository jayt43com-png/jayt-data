import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  isBlockedAffiliateOrShortenerUrl,
  detectBlocked,
  sanitizeUserText,
  parseDiscount,
  parseExpiry,
  extractCondition,
  extractPromoCode,
  classifyCategory,
  evaluateDaNangApplicability,
  extractOffersFromFeed,
  extractOffersFromJsonLd,
  extractOffersFromEmbeddedJson,
  extractOffersFromHtml,
  extractNextPageUrls,
  safeFetchText,
  loadPasgoVenuePromos,
  runFnbOffersPipeline,
} from '../scripts/fnb-offers-cloud.mjs';

import {
  handleRequest as relayHandleRequest,
  isAllowedTargetUrl,
} from '../cloudflare/fnb-fetch-relay.mjs';

globalThis.fetch = async (input) => {
  const url = typeof input === 'string' ? input : input?.url || String(input);
  throw new Error(`Offline test đã khóa globalThis.fetch, cấm gọi mạng thật: ${url}`);
};

const FIXED_NOW = new Date('2026-12-08T05:17:00.000Z');

function mockResponse({ status = 200, body = '', headers = {} } = {}) {
  const lowerHeaders = new Map(
    Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    status,
    headers: {
      get(name) {
        return lowerHeaders.get(String(name).toLowerCase()) ?? null;
      },
    },
    async text() {
      return body;
    },
  };
}

test('config/fnb-sources-danang.json hợp lệ, đủ >= 15 nguồn đề xuất mới và không chứa link rút gọn tiếp thị', async () => {
  const cfgPath = new URL('../config/fnb-sources-danang.json', import.meta.url);
  const cfg = JSON.parse(await readFile(cfgPath, 'utf8'));
  assert.ok(Array.isArray(cfg.sources) && cfg.sources.length >= 30);

  const newCandidates = cfg.sources.filter((s) => s.probe_status === 'candidate_new');
  assert.ok(newCandidates.length >= 15, `Cần >= 15 nguồn mới, hiện có ${newCandidates.length}`);

  const ids = new Set();
  const categories = new Set();
  for (const s of cfg.sources) {
    assert.ok(!ids.has(s.id), `Trùng id nguồn: ${s.id}`);
    ids.add(s.id);
    categories.add(s.category);
    assert.ok(s.url.startsWith('https://'), `URL phải là HTTPS: ${s.url}`);
    assert.equal(isBlockedAffiliateOrShortenerUrl(s.url), false, `Không được dùng host tiếp thị: ${s.url}`);
  }
  for (const requiredCat of ['phim', 'buffet', 'cafe', 'an_uong', 'giai_tri', 'vi_dien_tu', 'ngan_hang', 'dia_phuong']) {
    assert.ok(categories.has(requiredCat), `Thiếu nhóm nguồn: ${requiredCat}`);
  }
});

test('parseDiscount bóc đúng %, số tiền, đồng giá, BOGO, quà tặng và bỏ qua nhiễu', () => {
  const p1 = parseDiscount('Giảm 30% tối đa 50.000đ cho hóa đơn từ 200.000đ');
  assert.equal(p1.discount_type, 'percent');
  assert.equal(p1.discount_percent, 30);
  assert.equal(p1.discount_amount_vnd, 50000);
  assert.equal(p1.discount_text, 'Giảm 30% (tối đa 50.000đ)');

  const p2 = parseDiscount('Tặng voucher 100k khi đặt bàn nhóm 4 người, hóa đơn từ 500k');
  assert.equal(p2.discount_type, 'amount');
  assert.equal(p2.discount_amount_vnd, 100000);
  assert.equal(p2.discount_text, 'Tặng voucher 100.000đ');

  const p3 = parseDiscount('Kichi-Kichi Đi 4 tính tiền 3 buffet lẩu băng chuyền chỉ từ 269k');
  assert.equal(p3.discount_type, 'bogo');
  assert.equal(p3.discount_text, 'Đi 4 tính tiền 3');

  const p4 = parseDiscount('Thứ 3 vui vẻ đồng giá 49.000đ vé 2D tại Galaxy Đà Nẵng');
  assert.equal(p4.discount_type, 'flat_price');
  assert.equal(p4.discount_amount_vnd, 49000);
  assert.equal(p4.discount_text, 'Đồng giá 49.000đ');

  const p5 = parseDiscount('Tặng ngay 1 suất buffet cho khách có sinh nhật trong tháng');
  assert.equal(p5.discount_type, 'gift');

  // Nhiễu không phải ưu đãi giảm giá
  assert.equal(parseDiscount('Cà phê 100% nguyên chất Arabica đã bao gồm VAT 8%'), null);
  assert.equal(parseDiscount('Thông báo khai trương cửa hàng mới tại Hải Châu'), null);
  assert.equal(parseDiscount(null), null);
});

test('parseExpiry lọc chính xác hạn dùng theo múi giờ UTC+7, khoảng ngày, qua năm và ưu đãi đã hết hạn', () => {
  const validFuture = parseExpiry('Áp dụng từ 01/12/2026 đến hết 31/12/2026', { now: FIXED_NOW });
  assert.equal(validFuture.valid_until, '2026-12-31');
  assert.equal(validFuture.is_expired, false);

  const validToday = parseExpiry('HSD: 08/12/2026', { now: FIXED_NOW });
  assert.equal(validToday.valid_until, '2026-12-08');
  assert.equal(validToday.is_expired, false);

  const expired = parseExpiry('Ưu đãi từ 01/11/2026 - 30/11/2026', { now: FIXED_NOW });
  assert.equal(expired.valid_until, '2026-11-30');
  assert.equal(expired.is_expired, true);

  const crossYear = parseExpiry('Áp dụng 15/12 - 15/01', { now: FIXED_NOW });
  assert.equal(crossYear.valid_until, '2027-01-15');
  assert.equal(crossYear.is_expired, false);

  const monthOnly = parseExpiry('Ưu đãi áp dụng trong tháng 12/2026', { now: FIXED_NOW });
  assert.equal(monthOnly.valid_until, '2026-12-31');
  assert.equal(monthOnly.is_expired, false);

  const endedText = parseExpiry('Chương trình đã kết thúc cảm ơn quý khách', { now: FIXED_NOW });
  assert.equal(endedText.is_expired, true);

  const ongoing = parseExpiry('Thứ 3 vui vẻ hàng tuần vé chỉ 49k', { now: FIXED_NOW });
  assert.equal(ongoing.is_expired, false);
  assert.equal(ongoing.status, 'ongoing');

  const pastYear = parseExpiry('Khuyến mãi mừng xuân 2025 giảm 30%', { now: FIXED_NOW });
  assert.equal(pastYear.is_expired, true);

  const staleBlog = parseExpiry('Giảm 20% trà sữa', { now: FIXED_NOW, publishedAt: '2026-05-01' });
  assert.equal(staleBlog.is_expired, true);

  const invalidDate = parseExpiry('Hết hạn 31/02/2026', { now: FIXED_NOW });
  assert.equal(invalidDate.valid_until, null);
});

test('evaluateDaNangApplicability giữ đúng ưu đãi Đà Nẵng/toàn quốc và loại ưu đãi chỉ tỉnh khác', () => {
  assert.deepEqual(
    evaluateDaNangApplicability('Giảm 30% tại Vincom Plaza Ngô Quyền Đà Nẵng', 'has_da_nang'),
    { applies: true, scope: 'da_nang', reason: 'explicit_da_nang' }
  );
  assert.equal(
    evaluateDaNangApplicability('Giảm 30% buffet, không áp dụng tại Đà Nẵng', 'has_da_nang').applies,
    false
  );
  assert.equal(
    evaluateDaNangApplicability('Ưu đãi khai trương chỉ áp dụng tại TP.HCM và Hà Nội', 'has_da_nang').applies,
    false
  );
  assert.equal(
    evaluateDaNangApplicability('Áp dụng tại Hà Nội, TP.HCM, Đà Nẵng', 'has_da_nang').applies,
    true
  );
  assert.equal(
    evaluateDaNangApplicability('Vé 45k toàn hệ thống', 'check_location').applies,
    false
  );
  assert.equal(
    evaluateDaNangApplicability('Vé 45k tại rạp Đà Nẵng', 'check_location').applies,
    true
  );
  assert.equal(
    evaluateDaNangApplicability('Giảm 25% toàn quốc qua ZaloPay', 'national_digital').scope,
    'toan_quoc'
  );
});

test('sanitizeUserText, extractCondition, extractPromoCode và classifyCategory xử lý đúng dữ liệu thực tế', () => {
  const clean = sanitizeUserText('Giảm ngay 50%! Mua ngay!!! Nhận hoa hồng hấp dẫn');
  assert.equal(clean.includes('!'), false);
  assert.equal(clean.toLowerCase().includes('hoa hồng'), false);

  const cond = extractCondition('Giảm 30% cho hóa đơn từ 300.000đ khi thanh toán qua ZaloPay. Không áp dụng ngày lễ');
  assert.ok(cond.includes('300.000đ'));

  assert.equal(extractPromoCode('Nhập mã ZLPCAFE30 giảm 30%'), 'ZLPCAFE30');
  assert.equal(extractPromoCode('Nhập mã giảm 50K cho đơn đầu tiên'), null);

  assert.equal(classifyCategory({ category: 'vi_dien_tu' }, 'Đặt vé xem phim CGV giảm 30k', ''), 'phim');
  assert.equal(classifyCategory({ category: 'vi_dien_tu' }, 'Highlands Coffee mua 1 tặng 1', ''), 'cafe');
  assert.equal(classifyCategory({ category: 'ngan_hang' }, 'Đóng tiền điện giảm 20k', ''), null);
  assert.equal(classifyCategory({ category: 'giai_tri' }, 'Buffet tối hải sản Mikazuki giảm 20%', ''), 'buffet');
});

test('bảo mật: chặn host rút gọn tiếp thị ở cả URL trực tiếp lẫn redirect 302, không vượt captcha', async () => {
  for (const bad of [
    'https://go.isclix.com/deep_link/123',
    'https://fast.accesstrade.com.vn/click?a=1',
    'https://go.masoffer.net/abc',
    'https://go.ecomobi.com/xyz',
    'https://bit.ly/3abc',
    'https://shp.ee/abcdef',
  ]) {
    assert.equal(isBlockedAffiliateOrShortenerUrl(bad), true, `Phải chặn ${bad}`);
  }
  assert.equal(isBlockedAffiliateOrShortenerUrl('https://gogi.com.vn/khuyen-mai'), false);

  const calledUrls = [];
  const fetchMock = async (url) => {
    calledUrls.push(url);
    if (url === 'https://example-fnb.vn/redirect-aff') {
      return mockResponse({ status: 302, headers: { location: 'https://go.isclix.com/deep_link/999' } });
    }
    return mockResponse({ status: 200, body: 'ok' });
  };

  const directBad = await safeFetchText('https://bit.ly/khuyenmai', { fetchImpl: fetchMock });
  assert.equal(directBad.blocked_affiliate, true);
  assert.equal(calledUrls.length, 0);

  const redirectBad = await safeFetchText('https://example-fnb.vn/redirect-aff', { fetchImpl: fetchMock });
  assert.equal(redirectBad.blocked_affiliate, true);
  assert.deepEqual(calledUrls, ['https://example-fnb.vn/redirect-aff']);

  assert.equal(detectBlocked(200, '<html><head><title>Just a moment...</title></head><body>cf-challenge</body></html>'), true);
  assert.equal(detectBlocked(403, '<html><body>Access denied</body></html>'), true);
  assert.equal(
    detectBlocked(200, `<html><body><script src="g-recaptcha"></script><main>${'Ưu đãi ăn uống Đà Nẵng '.repeat(120)}</main></body></html>`),
    false
  );
});

test('trích xuất đa tầng: HTML cards, __NEXT_DATA__, JSON-LD, Atom feed và phân trang', () => {
  const htmlList = `
    <html><body><main>
      <div class="promo-list">
        <div class="promo-card">
          <h3><a href="/khuyen-mai/thu-3-vui-ve">Thứ 3 vui vẻ đồng giá 49.000đ tại Galaxy Đà Nẵng!</a></h3>
          <p>Áp dụng thứ 3 hàng tuần cho thành viên.</p>
        </div>
        <div class="promo-card">
          <h3><a href="/khuyen-mai/combo-bap-nuoc">Giảm 30% combo bắp nước đến 31/12/2026</a></h3>
          <p>Áp dụng toàn quốc.</p>
        </div>
      </div>
      <a rel="next" href="/khuyen-mai/?page=2">Trang 2</a>
      <a href="/khuyen-mai/?page=3">Trang 3</a>
    </main></body></html>
  `;
  const cards = extractOffersFromHtml(htmlList, 'https://www.galaxycine.vn/khuyen-mai/');
  assert.equal(cards.length, 2);
  assert.equal(cards[0].url, 'https://www.galaxycine.vn/khuyen-mai/thu-3-vui-ve');
  assert.deepEqual(
    extractNextPageUrls(htmlList, 'https://www.galaxycine.vn/khuyen-mai/', 3),
    ['https://www.galaxycine.vn/khuyen-mai/?page=2', 'https://www.galaxycine.vn/khuyen-mai/?page=3']
  );

  const nextDataHtml = `
    <html><body>
      <script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
        props: {
          pageProps: {
            promotions: [
              {
                title: 'GoGi House đi 4 tính tiền 3 buffet Xèo Xèo',
                shortDescription: 'Áp dụng cho nhóm từ 4 khách tại Đà Nẵng',
                slug: 'gogi-di-4-tinh-tien-3',
                endDate: '2026-12-31',
                condition: 'Đặt bàn trước ít nhất 2 giờ',
              },
            ],
          },
        },
      })}</script>
    </body></html>
  `;
  const nextItems = extractOffersFromEmbeddedJson(nextDataHtml, 'https://gogi.com.vn/khuyen-mai');
  assert.equal(nextItems.length, 1);
  assert.equal(nextItems[0].structuredEndDate, '2026-12-31');
  assert.equal(nextItems[0].url, 'https://gogi.com.vn/khuyen-mai/gogi-di-4-tinh-tien-3');

  const jsonLdHtml = `
    <html><head><script type="application/ld+json">${JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Offer',
      name: 'Metiz Cinema Đà Nẵng vé 2D chỉ 45k',
      description: 'Áp dụng cho học sinh sinh viên tại Helio Đà Nẵng',
      url: 'https://metiz.vn/khuyen-mai/ve-hssv',
      validThrough: '2026-12-30',
    })}</script></head><body></body></html>
  `;
  const ldItems = extractOffersFromJsonLd(jsonLdHtml, 'https://metiz.vn/khuyen-mai/');
  assert.equal(ldItems.length, 1);
  assert.equal(ldItems[0].structuredEndDate, '2026-12-30');

  const atomXml = `<?xml version="1.0" encoding="utf-8"?>
    <feed xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <title>The Coffee House mua 1 tặng 1 trà trái cây</title>
        <link href="https://thecoffeehouse.com/blogs/news/mua-1-tang-1"/>
        <published>2026-12-01T08:00:00+07:00</published>
        <content><![CDATA[<p>Áp dụng toàn quốc đến hết 25/12/2026 khi đặt qua ứng dụng.</p>]]></content>
      </entry>
    </feed>
  `;
  const feedItems = extractOffersFromFeed(atomXml, 'https://thecoffeehouse.com/blogs/news.atom');
  assert.equal(feedItems.length, 1);
  assert.equal(feedItems[0].url, 'https://thecoffeehouse.com/blogs/news/mua-1-tang-1');
});

test('pipeline ngoại tuyến: quét đa nguồn, mở trang chi tiết, HTTP 404 Pizza Hut, Cloudflare relay, tái dùng PasGo', async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), 'fnb-pasgo-'));
  const pasgoFile = join(tmpDir, 'venue-promos.json');
  try {
    await writeFile(
      pasgoFile,
      JSON.stringify({
        items: [
          {
            venue_name: 'Hải Sản Năm Đảnh',
            title: 'Buffet hải sản giảm 15% khi đặt bàn qua PasGo',
            description: 'Áp dụng đến 31/12/2026 cho hóa đơn từ 400.000đ',
            city: 'Đà Nẵng',
            url: 'https://pasgo.vn/nha-hang/hai-san-nam-danh-da-nang',
          },
          {
            venue_name: 'Nhà Hàng Phố Cổ',
            title: 'Giảm 20% toàn thực đơn',
            description: 'Áp dụng đến 31/12/2026',
            city: 'Hà Nội',
            url: 'https://pasgo.vn/nha-hang/pho-co-ha-noi',
          },
          {
            venue_name: 'Quán Nướng Cũ',
            title: 'Giảm 30% đã hết hạn',
            description: 'Hạn sử dụng 01/11/2026',
            city: 'Đà Nẵng',
            url: 'https://pasgo.vn/nha-hang/quan-nuong-cu',
          },
        ],
      }),
      'utf8'
    );

    const mockPages = new Map([
      [
        'https://www.galaxycine.vn/khuyen-mai/',
        mockResponse({
          status: 200,
          body: `<html><body><main>
            <article>
              <h2><a href="/khuyen-mai/u22-da-nang">Ưu đãi thành viên U22 tại Galaxy Đà Nẵng!</a></h2>
              <p>Xem chi tiết chương trình ưu đãi vé phim.</p>
            </article>
            <article>
              <h2><a href="/khuyen-mai/da-het-han">Giảm 50% vé xem phim đến 15/11/2026</a></h2>
              <p>Áp dụng toàn quốc.</p>
            </article>
          </main></body></html>`,
        }),
      ],
      [
        'https://www.galaxycine.vn/khuyen-mai/u22-da-nang',
        mockResponse({
          status: 200,
          body: `<html><body><article>
            <h1>Ưu đãi thành viên U22 tại Galaxy Đà Nẵng</h1>
            <p>Đồng giá 49.000đ vé 2D. Điều kiện: dành cho thành viên dưới 22 tuổi. Áp dụng đến hết 31/12/2026 tại Đà Nẵng.</p>
          </article></body></html>`,
        }),
      ],
      [
        'https://gogi.com.vn/khuyen-mai',
        mockResponse({
          status: 200,
          body: `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
            props: {
              pageProps: {
                list: [
                  {
                    title: 'GoGi House giảm 20% buffet nướng Hàn Quốc',
                    description: 'Áp dụng toàn quốc cho hóa đơn từ 500.000đ đến 28/12/2026',
                    slug: 'giam-20-buffet',
                  },
                  {
                    title: 'GoGi House chỉ áp dụng tại TP.HCM giảm 30%',
                    description: 'Chỉ áp dụng tại TP.HCM đến 31/12/2026',
                    slug: 'hcm-only',
                  },
                ],
              },
            },
          })}</script></body></html>`,
        }),
      ],
      [
        'https://zalopay.vn/khuyen-mai',
        mockResponse({
          status: 200,
          body: `<html><body><main>
            <div class="promo-card">
              <h3><a href="/khuyen-mai/highlands-30">Highlands Coffee giảm 30% tối đa 30k khi trả ZaloPay</a></h3>
              <p>Nhập mã ZLPCAFE30. Áp dụng toàn quốc đến 31/12/2026.</p>
            </div>
            <div class="promo-card">
              <h3><a href="/khuyen-mai/tien-dien">Đóng tiền điện giảm 20.000đ qua ZaloPay</a></h3>
              <p>Áp dụng toàn quốc đến 31/12/2026.</p>
            </div>
            <div class="promo-card">
              <h3><a href="https://go.isclix.com/deep_link/bad">Link tiếp thị giảm 50% trà sữa</a></h3>
              <p>Áp dụng đến 31/12/2026.</p>
            </div>
          </main></body></html>`,
        }),
      ],
      [
        'https://www.pizzahut.vn/khuyen-mai',
        mockResponse({
          status: 404,
          body: `<html><body><main>${' '.repeat(350)}
            <div class="promo-card">
              <h3>Pizza Hut Mua 1 tặng 1 pizza cỡ lớn thứ 4 hàng tuần</h3>
              <p>Áp dụng toàn quốc cho khách ăn tại nhà hàng hoặc mang về.</p>
            </div>
          </main></body></html>`,
        }),
      ],
      [
        'https://www.highlandscoffee.com.vn/vn/tin-tuc.html',
        mockResponse({ status: 403, body: '<html><body>Access denied</body></html>' }),
      ],
      [
        'https://relay.example.workers.dev/?url=https%3A%2F%2Fwww.highlandscoffee.com.vn%2Fvn%2Ftin-tuc.html',
        mockResponse({
          status: 200,
          headers: {
            'x-relay-blocked': '0',
            'x-relay-upstream-status': '200',
            'x-relay-final-url': 'https://www.highlandscoffee.com.vn/vn/tin-tuc.html',
          },
          body: `<html><body><main>
            <div class="promo-card">
              <h3>Highlands Coffee mua 1 tặng 1 trà sen vàng</h3>
              <p>Áp dụng toàn quốc từ 01/12/2026 đến 20/12/2026.</p>
            </div>
          </main></body></html>`,
        }),
      ],
      [
        'https://vincom.com.vn/vi/khuyen-mai',
        mockResponse({ status: 200, body: '<html><head><title>Just a moment...</title></head><body>cf-challenge</body></html>' }),
      ],
      [
        'https://relay.example.workers.dev/?url=https%3A%2F%2Fvincom.com.vn%2Fvi%2Fkhuyen-mai',
        mockResponse({
          status: 451,
          headers: { 'x-relay-blocked': '1', 'x-relay-upstream-status': '403' },
          body: JSON.stringify({ ok: false, blocked: true }),
        }),
      ],
      [
        'https://www.betacinemas.vn/khuyen-mai.htm',
        mockResponse({
          status: 200,
          body: `<html><body><main>
            <div class="promo-card">
              <h3>Beta Cinemas đồng giá 45k thứ 3 hàng tuần</h3>
              <p>Áp dụng tại toàn bộ cụm rạp Beta.</p>
            </div>
          </main></body></html>`,
        }),
      ],
    ]);

    const fetchMock = async (url) => {
      const hit = mockPages.get(url);
      if (!hit) return mockResponse({ status: 404, body: 'Not found' });
      return hit;
    };

    const miniConfig = {
      kpi: { target_total: 6, target_phim: 1, target_buffet: 2, target_cafe: 2 },
      defaults: { delay_ms: 0, concurrency: 2, max_pages: 2, max_detail_pages: 5 },
      sources: [
        { id: 'galaxycine', brand: 'Galaxy Cinema', category: 'phim', url: 'https://www.galaxycine.vn/khuyen-mai/', scope: 'has_da_nang', probe_status: 'live_github' },
        { id: 'gogi', brand: 'GoGi House', category: 'buffet', url: 'https://gogi.com.vn/khuyen-mai', scope: 'has_da_nang', probe_status: 'live_github' },
        { id: 'zalopay', brand: 'ZaloPay', category: 'vi_dien_tu', url: 'https://zalopay.vn/khuyen-mai', scope: 'national_digital', probe_status: 'live_github' },
        { id: 'pizzahut', brand: 'Pizza Hut', category: 'an_uong', url: 'https://www.pizzahut.vn/khuyen-mai', scope: 'has_da_nang', probe_status: 'live_404_body', allow_404_body: true },
        { id: 'highlands', brand: 'Highlands Coffee', category: 'cafe', url: 'https://www.highlandscoffee.com.vn/vn/tin-tuc.html', scope: 'has_da_nang', probe_status: 'blocked_github', allow_cf_relay: true },
        { id: 'vincom', brand: 'Vincom', category: 'dia_phuong', url: 'https://vincom.com.vn/vi/khuyen-mai', scope: 'has_da_nang', probe_status: 'blocked_github', allow_cf_relay: true },
        { id: 'betacinemas', brand: 'Beta Cinemas', category: 'phim', url: 'https://www.betacinemas.vn/khuyen-mai.htm', scope: 'check_location', probe_status: 'live_github' },
      ],
    };

    const out = await runFnbOffersPipeline({
      config: miniConfig,
      fetchImpl: fetchMock,
      now: FIXED_NOW,
      relay: { url: 'https://relay.example.workers.dev/', token: 'secret-token' },
      pasgoPaths: [pasgoFile],
      delayMs: 0,
    });

    assert.equal(out.counts.total, 6);
    assert.equal(out.counts.by_category.phim, 1);
    assert.equal(out.counts.by_category.buffet, 2);
    assert.equal(out.counts.by_category.cafe, 2);
    assert.equal(out.counts.by_category.an_uong, 1);
    assert.equal(out.kpi.met, true);
    assert.equal(out.pasgo_reuse.loaded, true);
    assert.equal(out.pasgo_reuse.kept_count, 1);

    // Kiểm tra chi tiết từng ưu đãi
    const galaxy = out.offers.find((o) => o.source_id === 'galaxycine');
    assert.equal(galaxy.discount_text, 'Đồng giá 49.000đ');
    assert.equal(galaxy.valid_until, '2026-12-31');
    assert.equal(galaxy.location_scope, 'da_nang');
    assert.equal(galaxy.title.includes('!'), false);

    const zlpCafe = out.offers.find((o) => o.source_id === 'zalopay');
    assert.equal(zlpCafe.category, 'cafe');
    assert.equal(zlpCafe.promo_code, 'ZLPCAFE30');
    assert.equal(zlpCafe.brand, 'Highlands Coffee (ZaloPay)');

    // Vincom vẫn bị captcha qua relay -> báo blocked, không vượt
    const vincomRep = out.sources_report.find((r) => r.id === 'vincom');
    assert.equal(vincomRep.blocked, true);
    assert.equal(vincomRep.via, 'cf_relay');

    // Beta không nêu Đà Nẵng -> bị lọc
    assert.equal(out.offers.some((o) => o.source_id === 'betacinemas'), false);

    // Không có link tiếp thị nào lọt vào đầu ra
    for (const o of out.offers) {
      assert.equal(o.applies_da_nang, true);
      assert.equal(isBlockedAffiliateOrShortenerUrl(o.source_url), false);
      assert.equal(o.title.includes('!'), false);
    }

    // Dữ liệu rỗng/thiếu không gây lỗi
    const emptyOut = await runFnbOffersPipeline({ config: null, pasgoPaths: ['/khong-ton-tai.json'], now: FIXED_NOW });
    assert.equal(emptyOut.counts.total, 0);
    assert.equal(emptyOut.pasgo_reuse.loaded, false);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test('loadPasgoVenuePromos bỏ qua nhẹ nhàng khi tệp không tồn tại', async () => {
  const res = await loadPasgoVenuePromos(['/tmp/khong-co-tep-pasgo-nao.json'], { now: FIXED_NOW });
  assert.equal(res.meta.loaded, false);
  assert.deepEqual(res.offers, []);
});

test('Cloudflare Worker relay: kiểm tra xác thực, allowlist, chặn link tiếp thị và từ chối captcha (451)', async () => {
  const env = { RELAY_TOKEN: 'tok-123' };

  assert.equal(isAllowedTargetUrl('https://www.highlandscoffee.com.vn/vn/tin-tuc.html', env), true);
  assert.equal(isAllowedTargetUrl('https://go.isclix.com/deep_link/1', env), false);
  assert.equal(isAllowedTargetUrl('http://127.0.0.1/admin', env), false);
  assert.equal(isAllowedTargetUrl('https://evil-domain.example/x', env), false);

  const noAuth = await relayHandleRequest(
    new Request('https://relay.example/?url=https%3A%2F%2Fwww.highlandscoffee.com.vn%2Fvn%2Ftin-tuc.html'),
    env
  );
  assert.equal(noAuth.status, 401);

  const badHost = await relayHandleRequest(
    new Request('https://relay.example/?url=https%3A%2F%2Fbit.ly%2Fabc', {
      headers: { Authorization: 'Bearer tok-123' },
    }),
    env
  );
  assert.equal(badHost.status, 403);

  const captchaRes = await relayHandleRequest(
    new Request('https://relay.example/?url=https%3A%2F%2Fvincom.com.vn%2Fvi%2Fkhuyen-mai', {
      headers: { Authorization: 'Bearer tok-123' },
    }),
    env,
    async () => mockResponse({ status: 200, body: '<title>Just a moment...</title>cf-challenge' })
  );
  assert.equal(captchaRes.status, 451);
  assert.equal(captchaRes.headers.get('x-relay-blocked'), '1');

  const okRes = await relayHandleRequest(
    new Request('https://relay.example/?url=https%3A%2F%2Fwww.highlandscoffee.com.vn%2Fvn%2Ftin-tuc.html', {
      headers: { Authorization: 'Bearer tok-123' },
    }),
    env,
    async () => mockResponse({ status: 200, body: '<html><body><h1>Ưu đãi Highlands</h1></body></html>' })
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.headers.get('x-relay-blocked'), '0');
  assert.equal(okRes.headers.get('x-relay-upstream-status'), '200');
});
