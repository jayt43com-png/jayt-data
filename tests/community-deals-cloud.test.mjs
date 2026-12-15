import {describe, it, before, after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {
  assertSafePublicUrl,
  validateSourceConfig,
  createHostRateLimiter,
  fetchExternalSourceSafe,
  classifyMarketplaceUrl,
  decodeHtmlEntities,
  parseVndPrice,
  extractVoucherCodes,
  extractJsonLdProducts,
  extractYoutubeFeedUrl,
  parseHtmlDealPage,
  sanitizeCustomerText,
  buildJaytGoUrl,
} from '../lib/community-cloud-core.mjs';
import {runCommunityCloudScan} from '../scripts/community-deals-cloud.mjs';
import {probeOne, score} from '../scripts/community-source-probe.mjs';

let originalFetch;

before(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = async url => {
    throw new Error(`OFFLINE_TEST_NETWORK_BLOCKED:${String(url)}`);
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

function mockResponse(body, status = 200, headers = {}) {
  const hdrMap = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]));
  return {
    status,
    headers: {
      get: name => hdrMap.get(String(name).toLowerCase()) ?? null,
    },
    text: async () => String(body),
  };
}

describe('P1-1: Khóa mạng ngoại tuyến trong bộ kiểm thử', () => {
  it('chặn mọi lệnh gọi globalThis.fetch thật', async () => {
    await assert.rejects(
      () => globalThis.fetch('https://mgg.vn/feed/'),
      /OFFLINE_TEST_NETWORK_BLOCKED/,
    );
  });
});

describe('P0-1: Bóc tĩnh link 5 sàn và cấm gọi host rút gọn tiếp thị', () => {
  it('bóc tĩnh tham số đích từ go.isclix.com (kể cả mã hóa kép) và làm sạch utm', () => {
    const wrapped = 'https://go.isclix.com/deep_link/123?url=https%253A%252F%252Fshopee.vn%252Fao-thun-i.12.34%253Futm_source%253Dblog%2526aff_sub%253Dx';
    const res = classifyMarketplaceUrl(wrapped);
    assert.ok(res);
    assert.equal(res.platform, 'shopee');
    assert.equal(res.url, 'https://shopee.vn/ao-thun-i.12.34');
    assert.equal(res.unwrapped_statically, true);
    assert.equal(res.is_shortlink, false);
  });

  it('loại bỏ hoàn toàn host rút gọn tiếp thị không có đích 5 sàn, không sinh unknown_redirect', () => {
    const blocked = [
      'https://go.isclix.com/deep_link/999',
      'https://go.masoffer.net/abc123',
      'https://go.ecomobi.com/xyz',
      'https://bit.ly/3dealhot',
      'https://tinyurl.com/dealvn',
      'https://atplink.com/san-deal',
      'https://rutgon.me/abc',
      'https://shorten.asia/xyz',
      'https://go.isclix.com/deep_link/1?url=https%3A%2F%2Fexample.org%2Fnot-marketplace',
    ];
    for (const u of blocked) {
      assert.equal(classifyMarketplaceUrl(u), null, `Phải bỏ qua ${u}`);
    }
  });

  it('giữ nguyên link rút gọn nội bộ s.shopee.vn, shp.ee, s.lazada.vn không phân giải', () => {
    const s1 = classifyMarketplaceUrl('https://s.shopee.vn/7fAbCdEf');
    assert.equal(s1.platform, 'shopee');
    assert.equal(s1.is_shortlink, true);
    assert.equal(s1.url, 'https://s.shopee.vn/7fAbCdEf');

    const s2 = classifyMarketplaceUrl('https://s.lazada.vn/s.99887');
    assert.equal(s2.platform, 'lazada');
    assert.equal(s2.is_shortlink, true);

    const s3 = classifyMarketplaceUrl('https://tiki.vn/tai-nghe-p12345.html?spid=67890&utm_medium=rss');
    assert.equal(s3.platform, 'tiki');
    assert.equal(s3.url, 'https://tiki.vn/tai-nghe-p12345.html?spid=67890');
  });
});

describe('P0-2 & P1-2: Chốt chặn SSRF, redirect thủ công, giới hạn byte, giãn nhịp và group kín', () => {
  it('chặn HTTP thường, IP nội bộ/metadata, IPv6, thông tin đăng nhập, cổng lạ, group kín và host tiếp thị', () => {
    const unsafeUrls = [
      'http://mgg.vn/feed/',
      'https://127.0.0.1/feed',
      'https://10.0.0.1/internal',
      'https://169.254.169.254/latest/meta-data/',
      'https://172.16.0.9/admin',
      'https://192.168.1.10/status',
      'https://[::1]/feed',
      'https://localhost/feed',
      'https://service.local/feed',
      'https://metadata.google.internal/computeMetadata/v1/',
      'https://user:secret@mgg.vn/feed/',
      'https://mgg.vn:8443/feed/',
      'https://go.isclix.com/deep_link/1',
      'https://bit.ly/abc',
      'https://s.shopee.vn/7fAbCd',
      'https://www.facebook.com/groups/nghiensansale',
      'https://fb.com/groups/123456',
      'https://zalo.me/g/abc123',
      'https://chat.zalo.me/join',
      'https://t.me/+AbCdEf123',
      'https://t.me/joinchat/AbCdEf',
      'https://mgg.vn/CAN_TDH_DIEN_SLUG',
    ];
    for (const u of unsafeUrls) {
      assert.throws(() => assertSafePublicUrl(u), /UNSAFE_URL:/, `Phải chặn ${u}`);
    }
    assert.throws(
      () => assertSafePublicUrl('https://other.vn/feed/', {expectedHost: 'mgg.vn'}),
      /HOST_MISMATCH/,
    );
  });

  it('cấm enabled=true khi can_xac_minh_url=true hoặc còn placeholder CAN_TDH_DIEN_', () => {
    const r1 = validateSourceConfig({
      id: 'demo-unverified',
      name: 'Nguồn chưa kiểm chứng',
      category: 'deal',
      kind: 'rss',
      host: 'bloggiamgia.vn',
      url: 'https://bloggiamgia.vn/feed/',
      enabled: true,
      can_xac_minh_url: true,
    });
    assert.equal(r1.ok, false);
    assert.ok(r1.errors.includes('ENABLED_UNVERIFIED_SOURCE'));

    const r2 = validateSourceConfig({
      id: 'demo-placeholder',
      name: 'Nguồn mẫu',
      category: 'deal',
      kind: 'rss',
      host: 'mgg.vn',
      url: 'https://mgg.vn/feed/',
      fallback_urls: ['https://mgg.vn/CAN_TDH_DIEN_PATH'],
      enabled: false,
      can_xac_minh_url: true,
    });
    assert.equal(r2.ok, false);
    assert.ok(r2.errors.includes('PLACEHOLDER_FALLBACK_URL'));
  });

  it('kiểm từng bước redirect thủ công và chặn chuyển hướng vào IP nội bộ hoặc host tiếp thị', async () => {
    let seenRedirectOption = null;
    const mockFetch = async (url, init) => {
      seenRedirectOption = init.redirect;
      if (url === 'https://mgg.vn/feed/') {
        return mockResponse('', 302, {location: 'https://169.254.169.254/latest/meta-data/'});
      }
      return mockResponse('ok', 200);
    };
    await assert.rejects(
      () => fetchExternalSourceSafe('https://mgg.vn/feed/', {fetchImpl: mockFetch, expectedHost: 'mgg.vn'}),
      /UNSAFE_URL:PRIVATE_HOST/,
    );
    assert.equal(seenRedirectOption, 'manual');

    const mockAffRedirect = async () => mockResponse('', 302, {location: 'https://go.isclix.com/deep_link/1'});
    await assert.rejects(
      () => fetchExternalSourceSafe('https://mgg.vn/feed/', {fetchImpl: mockAffRedirect}),
      /UNSAFE_URL:MARKETING_REDIRECTOR/,
    );
  });

  it('cắt thân phản hồi đúng trần maxBytes với ReadableStream và giãn nhịp >= 500ms theo host', async () => {
    const bigStream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('A'.repeat(1200)));
        controller.enqueue(new TextEncoder().encode('B'.repeat(1200)));
        controller.close();
      },
    });
    const mockFetch = async () => ({status: 200, headers: {get: () => null}, body: bigStream});
    const res = await fetchExternalSourceSafe('https://mgg.vn/feed/', {fetchImpl: mockFetch, maxBytes: 1024});
    assert.equal(res.ok, true);
    assert.equal(res.bytes, 1024);
    assert.equal(res.truncated, true);

    let now = 10_000;
    const sleeps = [];
    const limiter = createHostRateLimiter({
      minIntervalMs: 100, // Phải tự kẹp lên tối thiểu 500ms
      nowImpl: () => now,
      sleepImpl: async ms => {
        sleeps.push(ms);
        now += ms;
      },
    });
    assert.equal(limiter.minIntervalMs, 500);
    await limiter.wait('https://mgg.vn/feed/');
    now += 100;
    await limiter.wait('https://mgg.vn/feed/?paged=2');
    assert.deepEqual(sleeps, [400]);
  });

  it('kiểm duyệt toàn bộ tệp config/community-sources.json đạt chuẩn bảo mật và đủ 25+ nguồn mới', async () => {
    const cfg = JSON.parse(await readFile(new URL('../config/community-sources.json', import.meta.url), 'utf8'));
    assert.ok(Array.isArray(cfg.sources));
    for (const src of cfg.sources) {
      const check = validateSourceConfig(src);
      assert.equal(check.ok, true, `Nguồn ${src.id} không hợp lệ: ${check.errors.join(', ')}`);
    }
    const enabledCount = cfg.sources.filter(s => s.enabled === true).length;
    const candidateCount = cfg.sources.filter(s => s.can_xac_minh_url === true && s.enabled === false).length;
    assert.ok(enabledCount >= 12, `Cần giữ nguồn sống, hiện có ${enabledCount}`);
    assert.ok(candidateCount >= 25, `Cần tối thiểu 25 nguồn ứng viên mới, hiện có ${candidateCount}`);
  });
});

describe('P1-3 & P2-1: Độ chính xác giá JSON-LD, vệ sinh HTML và giải mã entity 1 lượt', () => {
  it('chuẩn hóa chính xác số thập phân .00 và ,00, chặn số âm', () => {
    assert.equal(parseVndPrice('320000.00'), 320000);
    assert.equal(parseVndPrice('320,000.00'), 320000);
    assert.equal(parseVndPrice('320.000,00'), 320000);
    assert.equal(parseVndPrice('1.290.000đ'), 1290000);
    assert.equal(parseVndPrice('199k'), 199000);
    assert.equal(parseVndPrice('1,5tr'), 1500000);
    assert.equal(parseVndPrice('-320000'), null);
    assert.equal(parseVndPrice(-50000), null);
    assert.equal(parseVndPrice('0'), null);
    assert.equal(parseVndPrice(null), null);
  });

  it('không giải mã kép thực thể HTML và loại bỏ head/script/style khi đọc trang HTML', () => {
    assert.equal(decodeHtmlEntities('&amp;lt;script&amp;gt;'), '&lt;script&gt;');
    const html = `
      <html>
        <head><title>Đầu trang</title><script>var secret = "https://shopee.vn/fake-i.1.2 Mã: FAKE999";</script></head>
        <body>
          <style>.x { content: "Mã: CSS999"; }</style>
          <script type="application/ld+json">
            {"@type":"Product","name":"Tai nghe chính hãng","offers":{"@type":"Offer","url":"https://tiki.vn/tai-nghe-p999.html","price":"320000.00","highPrice":"640000.00"}}
          </script>
          <article>
            <h3>Tai nghe giảm 50% chỉ còn 320.000đ</h3>
            <a href="https://tiki.vn/tai-nghe-p999.html">Mua ngay</a>
            <button data-clipboard-text="TIKI50OFF">Nhập mã giảm 50%</button>
          </article>
        </body>
      </html>`;
    const ld = extractJsonLdProducts(html);
    assert.equal(ld.length, 1);
    assert.equal(ld[0].price_vnd, 320000);
    assert.equal(ld[0].discount_pct, 50);

    const parsed = parseHtmlDealPage(html, {name: 'Test', url: 'https://magiamgia.com/deal-soc/'});
    const combinedText = parsed.entries.map(e => e.text).join('\n');
    assert.equal(combinedText.includes('FAKE999'), false);
    assert.equal(combinedText.includes('CSS999'), false);
    const codes = extractVoucherCodes(combinedText, parsed.entries.map(e => e.html).join('\n'));
    assert.ok(codes.some(c => c.code === 'TIKI50OFF' && c.is_deep));
  });

  it('rút gọn chữ khách thấy đúng copy-gate (không dấu chấm than, không cụm cấm)', () => {
    const clean = sanitizeCustomerText('Săn deal giảm sốc 50%!! Nhận hoa hồng ngay!');
    assert.equal(clean.includes('!'), false);
    assert.equal(/hoa\s+hồng/i.test(clean), false);
  });
});

describe('Quy trình quét đám mây đầy đủ (RSS phân trang, WP-JSON, Telegram, YouTube, F&B và /go)', () => {
  it('lật hết trang, lọc deal >= 30%, tách mã giảm sâu, ưu đãi ăn uống và ép mọi link qua /go', async () => {
    const fixtures = new Map([
      [
        'https://magiamgiatiki.vn/feed/',
        mockResponse(`<?xml version="1.0"?><rss><channel>
          <item>
            <title>Nồi chiên không dầu giảm 45% chỉ còn 1.100.000đ</title>
            <link>https://magiamgiatiki.vn/bai-1</link>
            <content:encoded><![CDATA[Giá gốc 2.000.000đ chỉ còn 1.100.000đ <a href="https://go.isclix.com/deep_link/1?url=https%3A%2F%2Ftiki.vn%2Fnoi-chien-p111.html%3Fspid%3D222">Xem</a> Nhập mã: TIKI45DEAL giảm 45% tối đa 150k]]></content:encoded>
          </item>
          <item>
            <title>Đồ gia dụng giảm nhẹ 10%</title>
            <link>https://magiamgiatiki.vn/bai-2</link>
            <description><![CDATA[Giảm 10% tại https://tiki.vn/item-nho-p222.html]]></description>
          </item>
        </channel></rss>`),
      ],
      [
        'https://magiamgiatiki.vn/feed/?paged=2',
        mockResponse(`<?xml version="1.0"?><rss><channel>
          <item>
            <title>Bàn phím cơ giảm 35% còn 650.000đ</title>
            <link>https://magiamgiatiki.vn/bai-3</link>
            <description><![CDATA[Mua tại https://tiki.vn/ban-phim-p333.html]]></description>
          </item>
        </channel></rss>`),
      ],
      [
        'https://magiamgiatiki.vn/feed/?paged=3',
        mockResponse('Not found', 404),
      ],
      [
        'https://mgg.vn/wp-json/wp/v2/posts?per_page=50&page=1',
        mockResponse(JSON.stringify([
          {
            link: 'https://mgg.vn/ma-shopee',
            date_gmt: '2026-12-08T01:00:00',
            title: {rendered: 'Tổng hợp mã Shopee giảm sâu 40%'},
            content: {rendered: '<p>Giảm 40% <a href="https://s.shopee.vn/7fDeal01">Săn ngay</a> <button data-clipboard-text="SHP40DEEP">Copy mã giảm 40%</button></p>'},
          },
        ]), 200, {'x-wp-totalpages': '2'}),
      ],
      [
        'https://mgg.vn/wp-json/wp/v2/posts?per_page=50&page=2',
        mockResponse(JSON.stringify([
          {
            link: 'https://mgg.vn/ma-lazada',
            date_gmt: '2026-12-08T00:30:00',
            title: {rendered: 'Deal Lazada giảm 50%'},
            content: {rendered: '<p>Giảm 50% <a href="https://s.lazada.vn/s.5566">Lazada</a> Mã giảm 50k: LAZ50K đơn từ 199k</p>'},
          },
        ]), 200, {'x-wp-totalpages': '2'}),
      ],
      [
        'https://t.me/s/sandealcongnghe',
        mockResponse(`
          <div class="tgme_widget_message_wrap"><div class="tgme_widget_message" data-post="sandealcongnghe/200">
            <div class="tgme_widget_message_text">Tai nghe giảm 38% chỉ còn 490k https://cellphones.com.vn/tai-nghe-abc.html Mã: CPS38OFF</div>
            <time datetime="2026-12-08T02:00:00+00:00"></time>
          </div></div>
        `),
      ],
      [
        'https://t.me/s/sandealcongnghe?before=200',
        mockResponse('<div class="tgme_channel_history"></div>'),
      ],
      [
        'https://www.youtube.com/@bloggiamgia',
        mockResponse('<html><head><link rel="alternate" type="application/rss+xml" href="https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012"></head><body></body></html>'),
      ],
      [
        'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012',
        mockResponse(`<?xml version="1.0"?><feed>
          <entry>
            <title>Săn mã TikTok Shop giảm 35%</title>
            <link rel="alternate" href="https://www.youtube.com/watch?v=abc"/>
            <media:description>Link săn deal https://shop.tiktok.com/view/product/999 Mã giảm 35%: TT35VIP</media:description>
          </entry>
        </feed>`),
      ],
      [
        'https://gogi.com.vn/khuyen-mai',
        mockResponse(`
          <html><body>
            <a href="/khuyen-mai/buffet-nuong-giam-30">Buffet nướng GoGi giảm 30% chỉ còn 299.000đ</a>
          </body></html>
        `),
      ],
    ]);

    const mockFetch = async url => {
      const resp = fixtures.get(url);
      if (!resp) return mockResponse('Not found', 404);
      return resp;
    };

    const config = {
      policy: {min_discount_pct: 30, target_deals_min: 50, target_deep_codes_min: 20, min_interval_ms: 500},
      sources: [
        {id: 'tiki-rss', name: 'Tiki RSS', category: 'deal', kind: 'rss', host: 'magiamgiatiki.vn', url: 'https://magiamgiatiki.vn/feed/', paginate_mode: 'wp_rss_paged', max_pages: 4, enabled: true, can_xac_minh_url: false},
        {id: 'mgg-wp', name: 'MGG WP', category: 'deal', kind: 'wpjson', host: 'mgg.vn', url: 'https://mgg.vn/wp-json/wp/v2/posts?per_page=50&page=1', max_pages: 3, enabled: true, can_xac_minh_url: false},
        {id: 'tg-cn', name: 'TG CN', category: 'deal', kind: 'telegram', host: 't.me', url: 'https://t.me/s/sandealcongnghe', max_pages: 3, enabled: true, can_xac_minh_url: false},
        {id: 'yt-bgg', name: 'YT BGG', category: 'deal', kind: 'html', subtype: 'youtube_handle', host: 'youtube.com', url: 'https://www.youtube.com/@bloggiamgia', max_pages: 1, enabled: true, can_xac_minh_url: false},
        {id: 'gogi', name: 'GoGi', brand: 'GoGi House', category: 'fnb', fnb_type: 'buffet', kind: 'html', host: 'gogi.com.vn', url: 'https://gogi.com.vn/khuyen-mai', max_pages: 1, enabled: true, can_xac_minh_url: false},
        {id: 'disabled-cand', name: 'Chưa xác minh', category: 'deal', kind: 'rss', host: 'riokupon.com', url: 'https://riokupon.com/feed/', enabled: false, can_xac_minh_url: true},
      ],
    };

    const out = await runCommunityCloudScan({
      config,
      fetchImpl: mockFetch,
      sleepImpl: async () => {},
      nowImpl: () => 1_765_170_000_000,
    });

    assert.equal(out.summary.sources_enabled, 5);
    assert.equal(out.summary.sources_ok, 5);
    // Phải lọc bỏ deal 10%, giữ 6 deal >= 30% (2 Tiki + 1 Shopee + 1 Lazada + 1 CellphoneS + 1 TikTok)
    assert.equal(out.deals.length, 6);
    assert.ok(out.deals.every(d => d.discount_pct >= 30));
    assert.ok(out.deals.every(d => d.click_url.startsWith('/go?url=')));
    assert.ok(out.deals.every(d => !/isclix|masoffer|ecomobi|bit\.ly/i.test(d.target_url)));

    // Đủ 5 mã giảm sâu đã khử trùng và định tuyến /go
    // 15/12 M2 (S70): vẫn tách đủ 5 mã; mã có bài khác ngày quét (giờ VN) bị bỏ, đếm ở codes_cu_bo
    assert.equal(out.codes.length + out.summary.codes_cu_bo, 5);
    assert.equal(out.summary.deep_codes_count, out.codes.length);
    const ngayQuet = new Date(Date.parse(out.generated_at) + 7 * 3600000).toISOString().slice(0, 10);
    assert.ok(out.codes.every(c => new Date(Date.parse(c.published_at) + 7 * 3600000).toISOString().slice(0, 10) === ngayQuet));
    assert.ok(out.codes.every(c => c.click_url.startsWith('/go?url=')));

    // Ưu đãi buffet GoGi được tách sạch và đi qua /go
    assert.equal(out.fnb_offers.length, 1);
    assert.equal(out.fnb_offers[0].fnb_type, 'buffet');
    assert.equal(out.fnb_offers[0].price_vnd, 299000);
    assert.ok(out.fnb_offers[0].click_url.startsWith('/go?url='));

    // Không bịa đạt mục tiêu khi số đo thật < 50
    assert.equal(out.summary.targets.deals_met, false);
    assert.equal(out.summary.targets.deep_codes_met, false);
  });

  it('bản vá scripts/community-source-probe.mjs chặn URL không an toàn và tìm được RSS YouTube', async () => {
    const blocked = await probeOne('https://www.facebook.com/groups/nghiensansale', async () => mockResponse('ok'));
    assert.equal(blocked.http, 'BLOCKED_URL');
    assert.equal(blocked.blocked, true);

    const mockYtFetch = async url => {
      if (url === 'https://www.youtube.com/@bloggiamgia') {
        return mockResponse('<link rel="alternate" href="https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012">');
      }
      return mockResponse('<feed><entry><title>Giảm 40% shopee.vn/x Mã: YT40SALE 199k</title></entry></feed>');
    };
    const ytRes = await probeOne('https://www.youtube.com/@bloggiamgia', mockYtFetch);
    assert.equal(ytRes.http, 200);
    assert.equal(ytRes.youtube_feed_url, 'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012');
    assert.ok(ytRes.links >= 1 && ytRes.codes >= 1);

    assert.deepEqual(score(null), {links: 0, codes: 0, money: 0, deep_pct: 0, fnb_words: 0});
    assert.equal(extractYoutubeFeedUrl('no channel here'), null);
    assert.ok(buildJaytGoUrl('https://s.shopee.vn/7fAb', {platform: 'shopee', source_id: 's1', kind: 'deal'}).startsWith('/go?url='));
  });
});

describe('S66: chỉ đếm deal thật còn mới', () => {
  it('bài báo mã, bài cũ, giá không khớp, link chương trình đều không được tính', async () => {
    const {lyDoKhongPhaiDealThat: ly, maConMoi} = await import('../lib/community-cloud-core.mjs');
    const now = Date.parse('2026-12-15T07:00:00Z'), d = o => ({title: 'Bánh quy bơ Danisa 454g', price_vnd: 90000, original_price_vnd: 150000, discount_pct: 40, target_url: 'https://shopee.vn/product/1/2', published_at: '2026-12-14T07:00:00Z', ...o});
    assert.equal(ly(d(), now), null);
    assert.equal(ly(d({published_at: '2021-08-07T00:00:00Z'}), now), 'QUA_7_NGAY');
    assert.equal(ly(d({title: '🔥 Mã Săn Shopee Lúc 21H'}), now), 'BAI_BAO_MA');
    assert.equal(ly(d({original_price_vnd: null}), now), 'THIEU_GIA_GOC');
    assert.equal(ly(d({price_vnd: 29000, original_price_vnd: 12000000, discount_pct: 50}), now), 'GIA_KHONG_KHOP');
    assert.equal(ly(d({target_url: 'https://shopee.vn/m/6-6'}), now), 'KHONG_PHAI_LINK_MON');
    assert.equal(maConMoi({published_at: '2026-12-14T00:00:00Z'}, now), true);
    assert.equal(maConMoi({published_at: '2021-03-23T00:00:00Z'}, now), false);
  });
});
