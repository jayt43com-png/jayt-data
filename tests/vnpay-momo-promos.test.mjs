import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  MIN_DELAY_MS,
  USER_AGENT,
  buildConditionText,
  collectVnpayMomoPromos,
  extractAmounts,
  extractExpiryDate,
  extractNextData,
  getVietnamDateParts,
  hasBannedTerm,
  isPathAllowedByRobots,
  parseMomoListing,
  parseVnpayListing,
  runVnpayMomoJob,
  sanitizeUserText,
  validateOutputPayload,
} from '../src/app-offers/vnpay-momo.mjs';

const VNPAY_ROBOTS = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /tim-kiem',
].join('\n');

const MOMO_ROBOTS = [
  'User-agent: *',
  'Allow: /',
  'Disallow: /_next/',
  'Disallow: /tim-kiem',
  'Disallow: /inbienlai',
  'Disallow: /help',
  'Disallow: /view-app/',
  'Disallow: /error/',
].join('\n');

function wrapNextHtml(dataObj) {
  return `<!doctype html><html><head><title>Fixture</title></head><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify(dataObj)}</script></body></html>`;
}

function buildFullMockRoutes() {
  const routes = new Map();
  routes.set('https://vnpay.vn/robots.txt', { status: 200, body: VNPAY_ROBOTS });
  routes.set('https://www.momo.vn/robots.txt', { status: 200, body: MOMO_ROBOTS });

  routes.set(
    'https://vnpay.vn/khuyen-mai',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            postList: {
              itemCount: 415,
              pageCount: 47,
              data: [
                {
                  postId: '06voxssk3p4m',
                  slug: 'giam-5k-thanh-toan-redbus-vnpay-qr',
                  title: 'Thanh toán VNPAY-QR tại redBus nhập mã VNPAYREDBUS giảm 5.000đ!',
                  description: 'Ưu đãi vé xe khách redBus cuối năm.',
                },
                {
                  postId: '0jklzbu6stca',
                  slug: 'giam-30k-thanh-toan-vnpay-qr-tai-shinhan',
                  title: 'Thanh toán VNPAY-QR tại Shinhan Finance nhập mã VNPAYSVFC1 giảm tối đa 30.000đ',
                  description: 'Áp dụng thanh toán qua iShinhan.',
                },
                {
                  postId: '05098q0s52f4',
                  slug: 'quet-vnpay-qr-the-tin-dung-tai-fwd-giam-250k',
                  title: 'Thanh toán VNPAY-QR bằng thẻ tín dụng tại FWD nhập mã VNPAYFWD26 giảm tối đa 250.000đ',
                  description: 'Ưu đãi đóng phí bảo hiểm FWD Việt Nam.',
                },
                {
                  postId: '0tx184kjgc6b',
                  slug: 'dai-tiec-ve-may-bay-tet-giam-1-trieu',
                  title: 'Đại tiệc vé máy bay Tết giảm 1 triệu đồng',
                  description: 'Bài đã hết hạn ngày 26/11/2026.',
                },
                {
                  postId: '0noexpiry001',
                  slug: 'uu-dai-khong-co-han-su-dung',
                  title: 'Ưu đãi giảm 20.000đ không ghi ngày hết hạn',
                  description: 'Đăng ngày 01/12/2026, không có thông tin thời hạn.',
                },
                {
                  postId: '0noamount002',
                  slug: 'tin-tuc-khong-co-so-tien',
                  title: 'Hướng dẫn quét mã VNPAY-QR nhanh chóng',
                  description: 'Áp dụng đến hết ngày 31/12/2026.',
                },
                {
                  postId: '0year2030003',
                  slug: 'gioi-thieu-vi-den-nam-2030',
                  title: 'Ưu đãi dài hạn giảm 50.000đ đến năm 2030',
                  description: 'Chương trình kéo dài đến 19/03/2030.',
                },
                {
                  postId: '0banned00004',
                  slug: 'tuyen-cong-tac-vien-hoa-hong',
                  title: 'Giới thiệu bạn nhận hoa hồng 50.000đ',
                  description: 'Tuyển cộng tác viên đến 31/12/2026.',
                },
              ],
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/giam-5k-thanh-toan-redbus-vnpay-qr-06voxssk3p4m',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Thanh toán VNPAY-QR tại redBus nhập mã VNPAYREDBUS giảm 5.000đ!',
              description: '<p>Giảm 5.000đ cho đơn từ 400.000đ, áp dụng 1 lần/tháng!</p>',
              detail: '<p>Thời gian áp dụng từ 01/12/2026 đến hết ngày 31/12/2026. Nhập mã VNPAYREDBUS khi thanh toán.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/giam-30k-thanh-toan-vnpay-qr-tai-shinhan-0jklzbu6stca',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Thanh toán VNPAY-QR tại Shinhan Finance nhập mã VNPAYSVFC1 giảm tối đa 30.000đ',
              description: '<p>Giảm 10.000đ đơn từ 1.500.000đ; giảm 30.000đ đơn từ 3.000.000đ (1 lần/tháng).</p>',
              detail: '<p>Chương trình áp dụng đến ngày 31/12/2026 trên ứng dụng iShinhan.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/quet-vnpay-qr-the-tin-dung-tai-fwd-giam-250k-05098q0s52f4',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Thanh toán VNPAY-QR bằng thẻ tín dụng tại FWD nhập mã VNPAYFWD26 giảm tối đa 250.000đ',
              description: '<p>Giảm từ 50.000đ cho giao dịch từ 5.000.000đ đến tối đa 250.000đ.</p>',
              detail: '<p>Thời gian khuyến mãi: 01/12/2026 - 31/12/2026. Áp dụng thanh toán thẻ tín dụng tại FWD.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/dai-tiec-ve-may-bay-tet-giam-1-trieu-0tx184kjgc6b',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Đại tiệc vé máy bay Tết giảm 1 triệu đồng',
              description: '<p>Giảm 1.000.000đ cho đơn từ 5.000.000đ.</p>',
              detail: '<p>Chương trình áp dụng từ 01/11/2026 đến hết ngày 26/11/2026.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/uu-dai-khong-co-han-su-dung-0noexpiry001',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Ưu đãi giảm 20.000đ không ghi ngày hết hạn',
              description: '<p>Đăng ngày 01/12/2026.</p>',
              detail: '<p>Giảm 20.000đ cho khách hàng quét mã thanh toán.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/tin-tuc-khong-co-so-tien-0noamount002',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Hướng dẫn quét mã VNPAY-QR nhanh chóng',
              description: '<p>Hướng dẫn sử dụng tiện lợi.</p>',
              detail: '<p>Áp dụng đến hết ngày 31/12/2026 cho mọi khách hàng.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/gioi-thieu-vi-den-nam-2030-0year2030003',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Ưu đãi dài hạn giảm 50.000đ đến năm 2030',
              description: '<p>Giảm 50.000đ cho người dùng mới.</p>',
              detail: '<p>Hạn sử dụng: 19/03/2030.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://vnpay.vn/tuyen-cong-tac-vien-hoa-hong-0banned00004',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            post: {
              title: 'Giới thiệu bạn nhận hoa hồng 50.000đ',
              description: '<p>Tuyển cộng tác viên nhận thưởng 50.000đ.</p>',
              detail: '<p>Áp dụng đến 31/12/2026.</p>',
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://www.momo.vn/tin-tuc/khuyen-mai',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            dataHomePost: {
              Data: {
                Lists: {
                  TotalItems: 3640,
                  Items: [
                    {
                      Id: 9156,
                      Title: 'Thanh toán hóa đơn điện, nước, internet trên MoMo nhận ưu đãi tối đa 100.000đ',
                      Link: '/tin-tuc/khuyen-mai/momo-tri-an-cuoi-nam-thanh-toan-hoa-don-nhan-uu-9156',
                      ShortContent: 'Tri ân cuối năm thanh toán hóa đơn.',
                    },
                    {
                      Id: 9149,
                      Title: 'Thanh toán hóa đơn FPT Telecom bằng MoMo nhập mã MMFPT giảm 100.000đ hoặc 1%',
                      Link: '/tin-tuc/khuyen-mai/thanh-toan-hoa-don-dich-vu-fpt-nhap-ma-mmfpt-giam-9149',
                      ShortContent: 'Ưu đãi hóa đơn FPT Telecom.',
                    },
                    {
                      Id: 9148,
                      Title: 'Liên kết và thanh toán Google Play lần đầu qua MoMo hoàn 10.000đ',
                      Link: '/tin-tuc/khuyen-mai/uu-dai-thang-12-momo-hoan-10k-nap-game-mua-app-9148',
                      ShortContent: 'Hoàn 10K khi nạp game và mua app.',
                    },
                    {
                      Id: 9155,
                      Title: 'Điểm danh chờ ngày sale nhận thưởng đến 25.000đ',
                      Link: '/tin-tuc/khuyen-mai/diem-danh-cho-ngay-sale-nhan-thuong-den-25000d-9155',
                      ShortContent: 'Áp dụng Hoàn Tiền Mua Sắm qua link sàn.',
                    },
                    {
                      Id: 9101,
                      Title: 'Ưu đãi MoMo tháng 11 giảm 20.000đ',
                      Link: '/tin-tuc/khuyen-mai/uu-dai-momo-thang-11-het-han-9101',
                      ShortContent: 'Đã kết thúc ngày 25/11/2026.',
                    },
                    {
                      Id: 9156,
                      Title: 'Bản trùng lặp hóa đơn MoMo tối đa 100.000đ',
                      Link: '/tin-tuc/khuyen-mai/momo-tri-an-cuoi-nam-thanh-toan-hoa-don-nhan-uu-9156',
                      ShortContent: 'Bản trùng URL để kiểm khử trùng.',
                    },
                  ],
                },
              },
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://www.momo.vn/tin-tuc/khuyen-mai/momo-tri-an-cuoi-nam-thanh-toan-hoa-don-nhan-uu-9156',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            dataPostDetail: {
              Data: {
                Title: 'Thanh toán hóa đơn điện, nước, internet trên MoMo nhận ưu đãi tối đa 100.000đ',
                Content: '<p>Thanh toán hóa đơn điện, nước, internet nhận ưu đãi tối đa 100.000đ. Áp dụng đến hết ngày 31/12/2026.</p>',
              },
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://www.momo.vn/tin-tuc/khuyen-mai/thanh-toan-hoa-don-dich-vu-fpt-nhap-ma-mmfpt-giam-9149',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            dataPostDetail: {
              Data: {
                Title: 'Thanh toán hóa đơn FPT Telecom bằng MoMo nhập mã MMFPT giảm 100.000đ hoặc 1%',
                Content: '<p>Nhập mã MMFPT giảm 100.000đ cho khách mới hoặc giảm 1% tối đa 15.000đ. Thời gian áp dụng đến 31/12/2026.</p>',
              },
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://www.momo.vn/tin-tuc/khuyen-mai/uu-dai-thang-12-momo-hoan-10k-nap-game-mua-app-9148',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            dataPostDetail: {
              Data: {
                Title: 'Liên kết và thanh toán Google Play lần đầu qua MoMo hoàn 10.000đ',
                Content: '<p>Hoàn 10.000đ cho khách hàng lần đầu liên kết và thanh toán Google Play. Hạn áp dụng đến 31/12/2026.</p>',
              },
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://www.momo.vn/tin-tuc/khuyen-mai/diem-danh-cho-ngay-sale-nhan-thuong-den-25000d-9155',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            dataPostDetail: {
              Data: {
                Title: 'Điểm danh chờ ngày sale nhận thưởng đến 25.000đ',
                Content: '<p>Áp dụng Hoàn Tiền Mua Sắm qua link sàn, lịch điểm danh 09/12–11/12/2026, thưởng đến 25.000đ.</p>',
              },
            },
          },
        },
      }),
    },
  );

  routes.set(
    'https://www.momo.vn/tin-tuc/khuyen-mai/uu-dai-momo-thang-11-het-han-9101',
    {
      status: 200,
      body: wrapNextHtml({
        props: {
          pageProps: {
            dataPostDetail: {
              Data: {
                Title: 'Ưu đãi MoMo tháng 11 giảm 20.000đ',
                Content: '<p>Giảm 20.000đ cho đơn từ 100.000đ. Chương trình kết thúc ngày 25/11/2026.</p>',
              },
            },
          },
        },
      }),
    },
  );

  return routes;
}

function createMockFetch(routes, requestLog = []) {
  return async (url, init = {}) => {
    requestLog.push({ url, headers: init.headers || {} });
    const route = routes.get(url);
    if (!route) {
      return { status: 404, text: async () => 'Not Found' };
    }
    return { status: route.status, text: async () => route.body };
  };
}

const FIXED_NOW = new Date('2026-12-01T11:00:00Z'); // 2026-12-01 18:00:00 +07:00

test('1. robots.txt: cho phép đường dẫn khuyến mãi hợp lệ và chặn đường dẫn cấm của VNPAY & MoMo', () => {
  assert.equal(isPathAllowedByRobots(VNPAY_ROBOTS, '/khuyen-mai'), true);
  assert.equal(isPathAllowedByRobots(VNPAY_ROBOTS, '/giam-5k-thanh-toan-redbus-vnpay-qr-06voxssk3p4m'), true);
  assert.equal(isPathAllowedByRobots(VNPAY_ROBOTS, '/tim-kiem?q=qr'), false);

  assert.equal(isPathAllowedByRobots(MOMO_ROBOTS, '/tin-tuc/khuyen-mai'), true);
  assert.equal(isPathAllowedByRobots(MOMO_ROBOTS, '/tin-tuc/khuyen-mai/momo-9156'), true);
  assert.equal(isPathAllowedByRobots(MOMO_ROBOTS, '/_next/data/build/khuyen-mai.json'), false);
  assert.equal(isPathAllowedByRobots(MOMO_ROBOTS, '/help/huong-dan'), false);
  assert.equal(isPathAllowedByRobots(MOMO_ROBOTS, '/error/500'), false);
});

test('2. robots.txt: nhóm User-agent JayTDataBot cụ thể được ưu tiên hơn nhóm *', () => {
  const customRobots = [
    'User-agent: *',
    'Allow: /',
    '',
    'User-agent: JayTDataBot',
    'Disallow: /khuyen-mai',
  ].join('\n');

  assert.equal(isPathAllowedByRobots(customRobots, '/khuyen-mai', 'JayTDataBot'), false);
  assert.equal(isPathAllowedByRobots(customRobots, '/khuyen-mai', 'OtherBot'), true);
});

test('3. extractNextData: bóc JSON từ #__NEXT_DATA__ và trả null khi thiếu hoặc JSON lỗi', () => {
  const html = '<html><body><script type="application/json" id="__NEXT_DATA__">{"props":{"pageProps":{"ok":true}}}</script></body></html>';
  assert.deepEqual(extractNextData(html), { props: { pageProps: { ok: true } } });
  assert.equal(extractNextData('<html><body>Không có script</body></html>'), null);
  assert.equal(extractNextData('<script id="__NEXT_DATA__">{invalid json</script>'), null);
});

test('4. extractExpiryDate: bóc đúng định dạng hạn tiếng Việt, khoảng ngày và loại ngày sai lịch', () => {
  assert.equal(extractExpiryDate('Áp dụng đến hết ngày 31/12/2026'), '2026-12-31');
  assert.equal(extractExpiryDate('Lịch điểm danh 09/12–11/12/2026, thưởng đến 25.000đ'), '2026-12-11');
  assert.equal(extractExpiryDate('Từ 01/11/2026 đến 26/11/2026'), '2026-11-26');
  assert.equal(extractExpiryDate('Hiệu lực hết ngày 31.12.2026'), '2026-12-31');
  assert.equal(extractExpiryDate('Áp dụng đến hết ngày 15 tháng 12 năm 2026'), '2026-12-15');
  assert.equal(extractExpiryDate('Hạn đến 31/02/2026'), null);
  assert.equal(extractExpiryDate('Đăng ngày 01/12/2026. Mua sắm tiện lợi.'), null);
});

test('5. extractAmounts: bóc số tiền VND, K, phần trăm, mức tối đa và đơn tối thiểu chính xác', () => {
  assert.deepEqual(extractAmounts('Giảm 5.000đ cho đơn từ 400.000đ'), {
    giam_vnd: 5000,
    giam_pct: null,
    toi_da: null,
    don_toi_thieu: 400000,
  });

  assert.deepEqual(extractAmounts('Giảm 25% tối đa 60.000đ'), {
    giam_vnd: null,
    giam_pct: 25,
    toi_da: 60000,
    don_toi_thieu: null,
  });

  assert.deepEqual(extractAmounts('Nhận ưu đãi tối đa 100.000đ'), {
    giam_vnd: 100000,
    giam_pct: null,
    toi_da: 100000,
    don_toi_thieu: null,
  });

  assert.deepEqual(
    extractAmounts('Giảm 10.000đ đơn từ 1.500.000đ; giảm 30.000đ đơn từ 3.000.000đ, giảm tối đa 30.000đ'),
    {
      giam_vnd: 30000,
      giam_pct: null,
      toi_da: 30000,
      don_toi_thieu: 1500000,
    },
  );

  assert.deepEqual(extractAmounts('Giảm 100.000đ hoặc giảm 1% tối đa 15.000đ'), {
    giam_vnd: 100000,
    giam_pct: 1,
    toi_da: 15000,
    don_toi_thieu: null,
  });

  assert.deepEqual(extractAmounts('Hoàn 10K khi nạp game'), {
    giam_vnd: 10000,
    giam_pct: null,
    toi_da: null,
    don_toi_thieu: null,
  });

  assert.deepEqual(extractAmounts('Chạy bộ 10km mỗi ngày không có ưu đãi tiền'), {
    giam_vnd: null,
    giam_pct: null,
    toi_da: null,
    don_toi_thieu: null,
  });
});

test('6. getVietnamDateParts: chuyển đúng ngày sang múi giờ +07:00 ở ranh giới nửa đêm UTC', () => {
  const parts = getVietnamDateParts(new Date('2026-12-01T17:30:00Z'));
  assert.equal(parts.todayVn, '2026-12-02');
  assert.equal(parts.checkedAt, '2026-12-02T00:30:00+07:00');
});

test('7. Làm sạch chữ khách thấy: bỏ dấu chấm than, cắt dieu_kien <= 160 ký tự và nhận diện từ cấm', () => {
  assert.equal(sanitizeUserText('Giảm ngay 5.000đ!! Quét mã ngay!'), 'Giảm ngay 5.000đ Quét mã ngay');
  assert.equal(hasBannedTerm('Nhận hoa hồng hấp dẫn'), true);
  assert.equal(hasBannedTerm('Chương trình tuyển cộng tác viên'), true);
  assert.equal(hasBannedTerm('Thanh toán hóa đơn giảm 100.000đ'), false);

  const longFallback = 'Điều kiện áp dụng cho khách hàng thanh toán hóa đơn điện nước trực tuyến qua ví điện tử trong tháng mười hai năm 2026 với nhiều hạng mục dịch vụ hỗ trợ toàn quốc tại các tỉnh thành.';
  const cond = buildConditionText({
    amounts: { giam_vnd: 10000, giam_pct: null, toi_da: null, don_toi_thieu: null },
    promoCode: null,
    fullText: '',
    fallbackText: longFallback,
  });
  assert.ok(cond.length > 0 && cond.length <= 160);
  assert.equal(cond.includes('!'), false);
});

test('8. collectVnpayMomoPromos: thu thập đủ 3 mẫu VNPAY và 4 mẫu MoMo còn hạn với URL chuẩn', async () => {
  const routes = buildFullMockRoutes();
  const { payload } = await collectVnpayMomoPromos({
    fetchImpl: createMockFetch(routes),
    sleepImpl: async () => {},
    now: FIXED_NOW,
  });

  assert.equal(payload.today_vn, '2026-12-01');
  assert.equal(payload.tong_so, 7);
  assert.equal(payload.thong_ke.vnpay_qr, 3);
  assert.equal(payload.thong_ke.momo, 4);

  const redbus = payload.items.find((x) => x.url_nguon.endsWith('06voxssk3p4m'));
  assert.ok(redbus);
  assert.equal(redbus.vi, 'vnpay_qr');
  assert.equal(redbus.san, 'redBus');
  assert.equal(redbus.pham_vi, 'du_lich');
  assert.equal(redbus.giam_vnd, 5000);
  assert.equal(redbus.don_toi_thieu, 400000);
  assert.equal(redbus.han, '2026-12-31');
  assert.equal(redbus.ten.includes('!'), false);
  assert.equal(redbus.dieu_kien.includes('!'), false);

  const saleMomo = payload.items.find((x) => x.url_nguon.endsWith('9155'));
  assert.ok(saleMomo);
  assert.equal(saleMomo.vi, 'momo');
  assert.equal(saleMomo.pham_vi, 'san_tmdt');
  assert.equal(saleMomo.han, '2026-12-11');
  assert.equal(saleMomo.giam_vnd, 25000);
});

test('9. Cổng lọc hết hạn: loại bỏ bài VNPAY hạn 26/11/2026 và bài MoMo hết hạn (0 bài hết hạn lọt qua)', async () => {
  const routes = buildFullMockRoutes();
  const { payload } = await collectVnpayMomoPromos({
    fetchImpl: createMockFetch(routes),
    sleepImpl: async () => {},
    now: FIXED_NOW,
  });

  const urls = payload.items.map((x) => x.url_nguon);
  assert.equal(urls.some((u) => u.includes('0tx184kjgc6b')), false);
  assert.equal(urls.some((u) => u.includes('9101')), false);
  assert.equal(payload.items.filter((x) => x.han < '2026-12-01').length, 0);
});

test('10. Cổng lọc thiếu hạn, thiếu số tiền, dài hạn 2030 và từ cấm: loại toàn bộ', async () => {
  const routes = buildFullMockRoutes();
  const { payload } = await collectVnpayMomoPromos({
    fetchImpl: createMockFetch(routes),
    sleepImpl: async () => {},
    now: FIXED_NOW,
  });

  const urls = payload.items.map((x) => x.url_nguon);
  assert.equal(urls.some((u) => u.includes('0noexpiry001')), false);
  assert.equal(urls.some((u) => u.includes('0noamount002')), false);
  assert.equal(urls.some((u) => u.includes('0year2030003')), false);
  assert.equal(urls.some((u) => u.includes('0banned00004')), false);
  assert.equal(payload.items.filter((x) => !x.han).length, 0);
  assert.equal(payload.items.filter((x) => x.giam_vnd === null && x.giam_pct === null).length, 0);
});

test('11. Giãn cách >= 1500ms giữa các request và gửi đúng User-Agent JayTDataBot/1.0', async () => {
  const routes = buildFullMockRoutes();
  const requestLog = [];
  const sleepCalls = [];

  await collectVnpayMomoPromos({
    fetchImpl: createMockFetch(routes, requestLog),
    sleepImpl: async (ms) => {
      sleepCalls.push(ms);
    },
    delayMs: 500, // Cố tình truyền nhỏ hơn MIN_DELAY_MS để kiểm tra sàn 1500ms
    now: FIXED_NOW,
  });

  assert.ok(requestLog.length >= 6);
  assert.equal(sleepCalls.length, requestLog.length - 1);
  for (const ms of sleepCalls) {
    assert.ok(ms >= MIN_DELAY_MS, `Giãn cách ${ms}ms nhỏ hơn ${MIN_DELAY_MS}ms`);
  }
  for (const req of requestLog) {
    assert.equal(req.headers['User-Agent'], USER_AGENT);
  }
});

test('12. Khử trùng bản ghi trùng URL trong cùng nguồn danh sách', async () => {
  const routes = buildFullMockRoutes();
  const { payload } = await collectVnpayMomoPromos({
    fetchImpl: createMockFetch(routes),
    sleepImpl: async () => {},
    now: FIXED_NOW,
  });

  const momo9156Matches = payload.items.filter((x) => x.url_nguon.endsWith('9156'));
  assert.equal(momo9156Matches.length, 1);
});

test('13. runVnpayMomoJob: ghi tệp JSON hợp lệ khi đạt ngưỡng >= 4 ưu đãi còn hạn', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vnpay-momo-ok-'));
  const outputPath = path.join(tempDir, 'data', 'wallet-promos-vnpay-momo.json');
  try {
    const routes = buildFullMockRoutes();
    await runVnpayMomoJob({
      outputPath,
      fetchImpl: createMockFetch(routes),
      sleepImpl: async () => {},
      now: FIXED_NOW,
    });

    const raw = await fs.readFile(outputPath, 'utf8');
    const parsed = JSON.parse(raw);
    const gate = validateOutputPayload(parsed, '2026-12-01', 4);
    assert.equal(gate.ok, true, gate.errors.join('; '));
    assert.equal(parsed.tong_so, 7);
    for (const item of parsed.items) {
      assert.equal(item.ten.includes('!'), false);
      assert.equal(item.dieu_kien.includes('!'), false);
      assert.ok(item.dieu_kien.length <= 160);
      assert.equal(hasBannedTerm(item.ten), false);
      assert.equal(hasBannedTerm(item.dieu_kien), false);
    }
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('14. Không ghi đè tệp cũ khi tổng số ưu đãi còn hạn nhỏ hơn 4', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vnpay-momo-low-'));
  const outputPath = path.join(tempDir, 'wallet-promos-vnpay-momo.json');
  const sentinelContent = '{"sentinel":"du-lieu-cu-hop-le","items":[]}\n';

  try {
    await fs.writeFile(outputPath, sentinelContent, 'utf8');
    const routes = buildFullMockRoutes();
    // Chỉ giữ 1 bài VNPAY còn hạn và 1 bài MoMo còn hạn (tổng 2 < 4)
    routes.set(
      'https://vnpay.vn/khuyen-mai',
      {
        status: 200,
        body: wrapNextHtml({
          props: {
            pageProps: {
              postList: {
                data: [
                  {
                    postId: '06voxssk3p4m',
                    slug: 'giam-5k-thanh-toan-redbus-vnpay-qr',
                    title: 'Thanh toán VNPAY-QR tại redBus giảm 5.000đ',
                  },
                ],
              },
            },
          },
        }),
      },
    );
    routes.set(
      'https://www.momo.vn/tin-tuc/khuyen-mai',
      {
        status: 200,
        body: wrapNextHtml({
          props: {
            pageProps: {
              dataHomePost: {
                Data: {
                  Lists: {
                    Items: [
                      {
                        Id: 9156,
                        Title: 'Thanh toán hóa đơn MoMo tối đa 100.000đ',
                        Link: '/tin-tuc/khuyen-mai/momo-tri-an-cuoi-nam-thanh-toan-hoa-don-nhan-uu-9156',
                      },
                    ],
                  },
                },
              },
            },
          },
        }),
      },
    );

    await assert.rejects(
      () =>
        runVnpayMomoJob({
          outputPath,
          fetchImpl: createMockFetch(routes),
          sleepImpl: async () => {},
          now: FIXED_NOW,
        }),
      /ngưỡng cổng đầu ra/,
    );

    const after = await fs.readFile(outputPath, 'utf8');
    assert.equal(after, sentinelContent);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('15. Không ghi đè tệp cũ khi robots.txt chặn hoặc nguồn trả lỗi HTTP 503', async () => {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'vnpay-momo-err-'));
  const outputPath = path.join(tempDir, 'wallet-promos-vnpay-momo.json');
  const sentinelContent = '{"sentinel":"khong-duoc-ghi-de","items":[]}\n';

  try {
    await fs.writeFile(outputPath, sentinelContent, 'utf8');
    const blockedRoutes = buildFullMockRoutes();
    blockedRoutes.set('https://vnpay.vn/robots.txt', {
      status: 200,
      body: 'User-agent: *\nDisallow: /khuyen-mai',
    });

    await assert.rejects(
      () =>
        runVnpayMomoJob({
          outputPath,
          fetchImpl: createMockFetch(blockedRoutes),
          sleepImpl: async () => {},
          now: FIXED_NOW,
        }),
      /robots\.txt/,
    );
    assert.equal(await fs.readFile(outputPath, 'utf8'), sentinelContent);

    const errorRoutes = buildFullMockRoutes();
    errorRoutes.set('https://www.momo.vn/tin-tuc/khuyen-mai', { status: 503, body: 'Service Unavailable' });

    await assert.rejects(
      () =>
        runVnpayMomoJob({
          outputPath,
          fetchImpl: createMockFetch(errorRoutes),
          sleepImpl: async () => {},
          now: FIXED_NOW,
        }),
      /HTTP 503/,
    );
    assert.equal(await fs.readFile(outputPath, 'utf8'), sentinelContent);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
});

test('16. Chống sập khi dữ liệu đầu vào rỗng, null hoặc undefined', () => {
  assert.equal(extractNextData(null), null);
  assert.equal(extractExpiryDate(undefined), null);
  assert.deepEqual(extractAmounts(null), {
    giam_vnd: null,
    giam_pct: null,
    toi_da: null,
    don_toi_thieu: null,
  });
  assert.deepEqual(parseVnpayListing(null), []);
  assert.deepEqual(parseMomoListing({}), []);
  assert.equal(isPathAllowedByRobots(null, '/khuyen-mai'), false);
  const gate = validateOutputPayload(null, '2026-12-01', 4);
  assert.equal(gate.ok, false);
});
