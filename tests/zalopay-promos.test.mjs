import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  ALLOWED_NGU_CANH,
  DEFAULT_DELAY_MS,
  MAX_CONDITION_LENGTH,
  URL_NGUON_REGEX,
  USER_AGENT,
  buildSourceUrl,
  extractDiscountInfo,
  extractItems,
  formatVnIso,
  isRobotsAllowed,
  processZaloPayItems,
  runZaloPayPromos,
  toVnDate,
  validateGate,
} from "../src/app-offers/zalopay.mjs";

const FIXED_NOW = new Date("2026-12-01T10:55:00Z"); // 2026-12-01T17:55:00+07:00
const FIXED_TODAY_VN = "2026-12-01";

const VALID_ROBOTS_TXT = [
  "User-agent: *",
  "Allow: /",
  "Sitemap: https://zalopay.vn/sitemap.xml",
].join("\n");

function buildPrimaryFixture() {
  return {
    data: [
      {
        id: 8521,
        title:
          "Lần đầu thanh toán FPT Play trên website bằng ZaloPay giảm đến 60K!",
        slug: "lan-dau-thanh-toan-zalopay-tren-website-fpt-play-giam-den-60-k",
        description:
          "<p>Giảm 25% tối đa 60.000đ cho lần đầu thanh toán gói FPT Play trên website fptplay.vn bằng ZaloPay!</p>",
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-31T16:30:00Z",
        news_sub_category: { id: 5, name: "Giải trí", slug: "giai-tri" },
      },
      {
        id: 8305,
        title: "Thanh toán tự động Home Credit bằng ZaloPay giảm tối đa 50.000đ",
        slug: "uu-dai-khi-thanh-toan-tu-dong-home-credit-bang-zalopay",
        description:
          "Nhận ưu đãi giảm tối đa 50.000đ khi bật thanh toán tự động hợp đồng Home Credit trên ZaloPay.",
        start: "2026-10-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 8, name: "Tài chính", slug: "tai-chinh" },
      },
      {
        id: 8866,
        title: "Chuyển tiền cho chủ shop trên Messenger bằng ZaloPay tặng 20.000 Xu",
        slug: "chuyen-tien-tren-messenger-bang-zalopay",
        description:
          "Chuyển tiền mua hàng cho chủ shop ngay trên Messenger bằng ZaloPay nhận tặng 20.000 Xu.",
        start: "2026-11-15T00:00:00Z",
        end: "2026-12-13T16:30:00Z",
        news_sub_category: { id: 12, name: "Mua sắm", slug: "mua-sam" },
      },
      {
        id: 8503,
        title: "Thanh toán HiFPT bằng ZaloPay giảm đến 50%",
        slug: "uu-dai-thanh-toan-hifpt-bang-zalopay-giam-50-phan-tram",
        description:
          "Khách hàng thanh toán hóa đơn internet trên ứng dụng HiFPT qua ZaloPay được giảm đến 50% cho đơn từ 100.000đ.",
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 3, name: "Hóa đơn", slug: "hoa-don" },
      },
      {
        id: 8512,
        title: "Thanh toán HD SAISON qua ZaloPay ưu đãi tối đa 50.000đ",
        slug: "thanh-toan-hd-saison-qua-zalopay-uu-dai-50k",
        description:
          "Thanh toán khoản vay HD SAISON trên ZaloPay nhận ưu đãi tối đa 50.000đ cho giao dịch từ 1.000.000đ.",
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 8, name: "Tài chính", slug: "tai-chinh" },
      },
      {
        id: 8500,
        title: "Thanh toán Shinhan Finance bằng ZaloPay giảm tối đa 50.000đ",
        slug: "thanh-toan-shinhan-finance-bang-zalopay-giam-50k",
        description:
          "Nhập mã ưu đãi khi thanh toán hợp đồng Shinhan Finance trên ZaloPay giảm tối đa 50.000đ.",
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 8, name: "Tài chính", slug: "tai-chinh" },
      },
      {
        id: 8344,
        title: "Đặt vé Vinpearl & VinWonders bằng ZaloPay giảm tối đa 2.000.000đ",
        slug: "dat-ve-vinpearl-vinwonders-bang-zalopay-giam-2-trieu",
        description:
          "Ưu đãi du lịch tại Vinpearl & VinWonders giảm tối đa 2.000.000đ khi thanh toán trực tuyến bằng ZaloPay.",
        start: "2026-10-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 9, name: "Du lịch", slug: "du-lich" },
      },
      // Bài hết hạn dù API type_status=1 vẫn trả về
      {
        id: 7901,
        title: "Ưu đãi Shopee tháng 11 giảm 30.000đ",
        slug: "uu-dai-shopee-thang-11-giam-30k",
        description: "Giảm 30.000đ cho đơn từ 200.000đ khi thanh toán bằng ZaloPay.",
        start: "2026-11-01T00:00:00Z",
        end: "2026-11-30T16:59:59Z", // 2026-11-30 23:59:59 +07:00 -> hết hạn
        news_sub_category: { id: 12, name: "Mua sắm", slug: "mua-sam" },
      },
      // Bài dài hạn bất thường đến 2030 (> 540 ngày)
      {
        id: 7001,
        title: "Giới thiệu tính năng mở ví ZaloPay nhận quà 50.000đ",
        slug: "gioi-thieu-tinh-nang-mo-vi-zalopay",
        description: "Mở ví và liên kết ngân hàng nhận ưu đãi 50.000đ.",
        start: "2025-03-19T00:00:00Z",
        end: "2030-03-19T16:59:00Z",
        news_sub_category: { id: 1, name: "Giới thiệu", slug: "gioi-thieu" },
      },
      // Bài thiếu số tiền / phần trăm
      {
        id: 8900,
        title: "Hướng dẫn liên kết tài khoản ngân hàng trên ZaloPay năm 2026",
        slug: "huong-dan-lien-ket-ngan-hang-zalopay",
        description:
          "Các bước liên kết ngân hàng nhanh chóng cho giao dịch từ 500.000đ an toàn hơn.",
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 2, name: "Hướng dẫn", slug: "huong-dan" },
      },
      // Bài chứa từ cấm
      {
        id: 8902,
        title: "Tuyển cộng tác viên nhận hoa hồng 100.000đ mỗi đơn",
        slug: "tuyen-cong-tac-vien-nhan-thuong",
        description: "Chia sẻ liên kết nhận hoa hồng 100.000đ không giới hạn.",
        start: "2026-11-01T00:00:00Z",
        end: "2026-12-31T16:59:00Z",
        news_sub_category: { id: 12, name: "Mua sắm", slug: "mua-sam" },
      },
    ],
  };
}

function buildSubCategoryFixture() {
  return {
    data: [
      // Trùng id 8866 với API chính
      {
        id: 8866,
        title: "Chuyển tiền cho chủ shop trên Messenger bằng ZaloPay tặng 20.000 Xu",
        slug: "chuyen-tien-tren-messenger-bang-zalopay",
        description: "Bản sao từ danh mục mua sắm.",
        start: "2026-11-15T00:00:00Z",
        end: "2026-12-13T16:30:00Z",
        news_sub_category: { id: 12, name: "Mua sắm", slug: "mua-sam" },
      },
      // Bài mua sắm cũ 2025 đã hết hạn
      {
        id: 6123,
        title: "Siêu sale Lazada 12.12 giảm 50.000đ",
        slug: "sieu-sale-lazada-12-12-giam-50k",
        description: "Giảm 50.000đ cho đơn từ 300.000đ trên Lazada.",
        start: "2025-12-01T00:00:00Z",
        end: "2025-12-15T16:59:00Z",
        news_sub_category: { id: 12, name: "Mua sắm", slug: "mua-sam" },
      },
    ],
  };
}

function createMockResponse(status, body) {
  return {
    status,
    ok: status >= 200 && status < 300,
    async text() {
      return typeof body === "string" ? body : JSON.stringify(body);
    },
    async json() {
      return typeof body === "string" ? JSON.parse(body) : body;
    },
  };
}

test("1. isRobotsAllowed cho phep Allow: / va chan khi Disallow / hoac /api/", () => {
  const paths = [
    "/khuyen-mai",
    "/api/get-new-by-category-for-promotion",
    "/api/get-news-by-sub-category-for-promotion",
  ];
  assert.equal(isRobotsAllowed(VALID_ROBOTS_TXT, paths), true);

  const disallowAll = "User-agent: *\nDisallow: /";
  assert.equal(isRobotsAllowed(disallowAll, paths), false);

  const disallowApi = "User-agent: *\nAllow: /\nDisallow: /api/";
  assert.equal(isRobotsAllowed(disallowApi, paths), false);

  const disallowSpecificBot = [
    "User-agent: *",
    "Allow: /",
    "User-agent: JayTDataBot",
    "Disallow: /",
  ].join("\n");
  assert.equal(isRobotsAllowed(disallowSpecificBot, paths), false);
});

test("2. Doi mui gio +07:00 (toVnDate & formatVnIso) xu ly dung ranh gioi ngay VN", () => {
  assert.equal(toVnDate("2026-12-31T16:30:00Z"), "2026-12-31");
  assert.equal(toVnDate("2026-12-31T16:59:00Z"), "2026-12-31");
  assert.equal(toVnDate("2026-11-30T17:00:00Z"), "2026-12-01");
  assert.equal(toVnDate("2026-11-30T16:59:59Z"), "2026-11-30");
  assert.equal(toVnDate("2026-12-13"), "2026-12-13");
  assert.equal(toVnDate("khong-hop-le"), null);
  assert.equal(toVnDate(null), null);
  assert.equal(formatVnIso(FIXED_NOW), "2026-12-01T17:55:00+07:00");
});

test("3. Loc bo bai het han theo +07:00, bai thieu han, va giu bai het han dung hom nay", () => {
  const items = [
    {
      id: 101,
      title: "Hết hạn trước 1 giây theo giờ VN giảm 20.000đ",
      slug: "het-han-truoc-1-giay",
      description: "Giảm 20.000đ cho đơn từ 100.000đ.",
      end: "2026-11-30T16:59:59Z", // 2026-11-30 +07:00 -> hết hạn
    },
    {
      id: 102,
      title: "Còn hạn đúng ngày hôm nay theo giờ VN giảm 25.000đ",
      slug: "con-han-dung-hom-nay",
      description: "Giảm 25.000đ cho đơn từ 100.000đ.",
      end: "2026-11-30T17:00:00Z", // 2026-12-01 +07:00 -> còn hạn
    },
    {
      id: 103,
      title: "Thiếu hạn sử dụng giảm 30.000đ",
      slug: "thieu-han-su-dung",
      description: "Giảm 30.000đ.",
      end: "",
    },
  ];

  const { offers, rejected } = processZaloPayItems(items, { now: FIXED_NOW });
  assert.equal(offers.length, 1);
  assert.equal(offers[0].han, "2026-12-01");
  assert.equal(rejected.expired, 1);
  assert.equal(rejected.missing_han, 1);
});

test("4. Loc bo bai dai han bat thuong (> 540 ngay nhu 2030) va giu bai <= 540 ngay", () => {
  const items = [
    {
      id: 201,
      title: "Bài giới thiệu đến năm 2030 giảm 50.000đ",
      slug: "bai-gioi-thieu-2030",
      description: "Tặng 50.000đ khi mở ví.",
      end: "2030-03-19T16:59:00Z",
    },
    {
      id: 202,
      title: "Bài vượt đúng 541 ngày giảm 50.000đ",
      slug: "bai-vuot-541-ngay",
      description: "Giảm 50.000đ.",
      end: "2028-05-25", // 541 ngày kể từ 2026-12-01 (2028 là năm nhuận)
    },
    {
      id: 203,
      title: "Bài đúng ngưỡng 540 ngày giảm 50.000đ",
      slug: "bai-dung-540-ngay",
      description: "Giảm 50.000đ.",
      end: "2028-05-24", // 540 ngày kể từ 2026-12-01
    },
  ];

  const { offers, rejected } = processZaloPayItems(items, { now: FIXED_NOW });
  assert.equal(offers.length, 1);
  assert.equal(offers[0].han, "2028-05-24");
  assert.equal(rejected.too_long_horizon, 2);
});

test("5. Loc bo bai thieu so tien/% giam (ke ca khi chi co don toi thieu hoac nam 2026)", () => {
  const items = [
    {
      id: 301,
      title: "Thông báo bảo trì ZaloPay năm 2026",
      slug: "thong-bao-bao-tri-2026",
      description: "Áp dụng cho giao dịch từ 500.000đ trên toàn hệ thống.",
      end: "2026-12-31T16:59:00Z",
    },
    {
      id: 302,
      title: "Thanh toán Shopee bằng ZaloPay giảm 15.000đ",
      slug: "thanh-toan-shopee-giam-15k",
      description: "Áp dụng cho đơn từ 150.000đ.",
      end: "2026-12-31T16:59:00Z",
    },
  ];

  const { offers, rejected } = processZaloPayItems(items, { now: FIXED_NOW });
  assert.equal(offers.length, 1);
  assert.equal(offers[0].giam_vnd, 15000);
  assert.equal(offers[0].don_toi_thieu, 150000);
  assert.equal(rejected.missing_discount, 1);
});

test("6. Boc chinh xac giam_vnd, giam_pct, toi_da, don_toi_thieu tu cau chu tieng Viet", () => {
  const fpt = extractDiscountInfo(
    "Lần đầu thanh toán FPT Play giảm đến 60K",
    "Giảm 25% tối đa 60.000đ khi thanh toán gói FPT Play."
  );
  assert.deepEqual(fpt, {
    giam_vnd: null,
    giam_pct: 25,
    toi_da: 60000,
    don_toi_thieu: null,
  });

  const homeCredit = extractDiscountInfo(
    "Thanh toán tự động Home Credit giảm tối đa 50.000đ",
    "Áp dụng hợp đồng từ 1.000.000đ."
  );
  assert.deepEqual(homeCredit, {
    giam_vnd: 50000,
    giam_pct: null,
    toi_da: 50000,
    don_toi_thieu: null,
  });

  const messenger = extractDiscountInfo(
    "Chuyển tiền trên Messenger tặng 20.000 Xu",
    "Áp dụng cho giao dịch từ 200.000đ."
  );
  assert.deepEqual(messenger, {
    giam_vnd: 20000,
    giam_pct: null,
    toi_da: null,
    don_toi_thieu: 200000,
  });

  const vinpearl = extractDiscountInfo(
    "Đặt vé Vinpearl giảm tối đa 2 triệu",
    "Ưu đãi trực tuyến qua ZaloPay."
  );
  assert.deepEqual(vinpearl, {
    giam_vnd: 2000000,
    giam_pct: null,
    toi_da: 2000000,
    don_toi_thieu: null,
  });
});

test("7. Kiem tra chuan hoa url_nguon va tu choi slug/id khong hop le", () => {
  assert.equal(
    buildSourceUrl("lan-dau-thanh-toan-zalopay-giam-den-60-k", 8521),
    "https://zalopay.vn/lan-dau-thanh-toan-zalopay-giam-den-60-k-8521"
  );
  assert.equal(
    buildSourceUrl("uu-dai-home-credit-8305", 8305),
    "https://zalopay.vn/uu-dai-home-credit-8305"
  );
  assert.equal(buildSourceUrl("Slug Khong Hop Le", 123), null);
  assert.equal(buildSourceUrl("hop-le", "abc"), null);
  assert.equal(buildSourceUrl("", 123), null);

  const { offers } = processZaloPayItems(buildPrimaryFixture().data, {
    now: FIXED_NOW,
  });
  assert.ok(offers.length >= 5);
  for (const offer of offers) {
    assert.match(offer.url_nguon, URL_NGUON_REGEX);
  }
});

test("8. Cat dieu_kien <= 160 ky tu, bo dau cham than & HTML, loai tu cam", () => {
  const longDesc =
    "<p>Giảm 20.000đ! Áp dụng cho khách hàng thanh toán hóa đơn điện nước internet trên ứng dụng ZaloPay với điều kiện đơn từ 100.000đ và giới hạn số lượng lượt sử dụng mỗi ngày trong suốt thời gian diễn ra chương trình khuyến mãi toàn quốc!</p>";
  const items = [
    {
      id: 401,
      title: "Thanh toán hóa đơn điện nước giảm 20.000đ!!!",
      slug: "thanh-toan-hoa-don-giam-20k",
      description: longDesc,
      end: "2026-12-31T16:59:00Z",
    },
    {
      id: 402,
      title: "Giới thiệu bạn nhận hoa hồng 50.000đ",
      slug: "gioi-thieu-nhan-thuong",
      description: "Nhận hoa hồng trực tiếp 50.000đ.",
      end: "2026-12-31T16:59:00Z",
    },
  ];

  const { offers, rejected } = processZaloPayItems(items, { now: FIXED_NOW });
  assert.equal(offers.length, 1);
  assert.equal(rejected.banned_content, 1);
  assert.ok(offers[0].dieu_kien.length <= MAX_CONDITION_LENGTH);
  assert.equal(offers[0].ten.includes("!"), false);
  assert.equal(offers[0].dieu_kien.includes("!"), false);
  assert.equal(offers[0].dieu_kien.includes("<p>"), false);
});

test("9. Khu trung theo id va khoa (vi, pham_vi, giam_vnd, giam_pct, han)", () => {
  const items = [
    {
      id: 501,
      title: "Thanh toán Home Credit giảm tối đa 50.000đ",
      slug: "home-credit-lan-1",
      description: "Giảm tối đa 50.000đ.",
      end: "2026-12-31T16:59:00Z",
    },
    {
      id: 501,
      title: "Thanh toán Home Credit giảm tối đa 50.000đ (trùng id)",
      slug: "home-credit-lan-1",
      description: "Giảm tối đa 50.000đ.",
      end: "2026-12-31T16:59:00Z",
    },
    {
      id: 502,
      title: "Ưu đãi Home Credit tháng 12 giảm tối đa 50.000đ (trùng khóa)",
      slug: "home-credit-lan-2",
      description: "Giảm tối đa 50.000đ.",
      end: "2026-12-31T16:30:00Z",
    },
  ];

  const { offers, rejected } = processZaloPayItems(items, { now: FIXED_NOW });
  assert.equal(offers.length, 1);
  assert.equal(rejected.duplicate_id, 1);
  assert.equal(rejected.duplicate_key, 1);
});

test("10. Kiem tra du luoc do 13 truong va gan dung ngu_canh hop le", () => {
  const { offers } = processZaloPayItems(buildPrimaryFixture().data, {
    now: FIXED_NOW,
  });
  assert.equal(offers.length, 7);

  const requiredKeys = [
    "ten",
    "vi",
    "san",
    "pham_vi",
    "ngu_canh",
    "giam_vnd",
    "giam_pct",
    "toi_da",
    "don_toi_thieu",
    "han",
    "dieu_kien",
    "url_nguon",
    "checked_at",
  ];

  for (const offer of offers) {
    for (const key of requiredKeys) {
      assert.ok(Object.hasOwn(offer, key), `Thiếu trường ${key}`);
    }
    assert.equal(offer.vi, "zalopay");
    assert.ok(ALLOWED_NGU_CANH.has(offer.ngu_canh));
    assert.equal(offer.checked_at, "2026-12-01T17:55:00+07:00");
  }

  const bySan = new Map(offers.map((o) => [o.san, o]));
  assert.equal(bySan.get("FPT Play").ngu_canh, "giai_tri");
  assert.equal(bySan.get("Home Credit").ngu_canh, "tai_chinh");
  assert.equal(bySan.get("Messenger").ngu_canh, "san_tmdt");
  assert.equal(bySan.get("HiFPT").ngu_canh, "hoa_don");
  assert.equal(bySan.get("Vinpearl & VinWonders").ngu_canh, "du_lich");
});

test("11. Cong validateGate dat khi >= 5 uu dai hop le va truot khi < 5 hoac co ban ghi loi", () => {
  const { offers } = processZaloPayItems(buildPrimaryFixture().data, {
    now: FIXED_NOW,
  });

  const passGate = validateGate(offers, { todayVn: FIXED_TODAY_VN });
  assert.equal(passGate.ok, true);
  assert.equal(passGate.errors.length, 0);

  const failCount = validateGate(offers.slice(0, 4), {
    todayVn: FIXED_TODAY_VN,
  });
  assert.equal(failCount.ok, false);
  assert.ok(failCount.errors.some((e) => e.includes("ngưỡng tối thiểu")));

  const withExpired = [...offers.slice(0, 4), { ...offers[4], han: "2026-11-30" }];
  const failExpired = validateGate(withExpired, { todayVn: FIXED_TODAY_VN });
  assert.equal(failExpired.ok, false);
  assert.ok(failExpired.errors.some((e) => e.includes("hết hạn")));

  const withBadCondition = [
    ...offers.slice(0, 4),
    { ...offers[4], dieu_kien: "a".repeat(161) },
  ];
  const failCond = validateGate(withBadCondition, { todayVn: FIXED_TODAY_VN });
  assert.equal(failCond.ok, false);
});

test("12. Luong runZaloPayPromos thanh cong: kiem robots.txt, gian 2s, ghi tep dau ra dat cong", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "zalopay-promos-ok-"));
  const outputPath = path.join(tmpDir, "data", "wallet-promos-zalopay.json");
  const metricsPath = path.join(tmpDir, "CHI_SO.json");

  const calls = [];
  const sleepDurations = [];

  const mockFetch = async (url, init) => {
    calls.push({ url, userAgent: init?.headers?.["User-Agent"] });
    if (url.includes("robots.txt")) {
      return createMockResponse(200, VALID_ROBOTS_TXT);
    }
    if (url.includes("category_id=6")) {
      return createMockResponse(200, buildPrimaryFixture());
    }
    if (url.includes("sub_category_id=12")) {
      return createMockResponse(200, buildSubCategoryFixture());
    }
    return createMockResponse(404, "Not Found");
  };

  try {
    const result = await runZaloPayPromos({
      fetchImpl: mockFetch,
      sleep: async (ms) => {
        sleepDurations.push(ms);
      },
      now: FIXED_NOW,
      outputPath,
      metricsPath,
    });

    assert.equal(result.ok, true);
    assert.equal(result.count, 7);
    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.endsWith("/robots.txt"));
    assert.ok(calls[1].url.includes("category_id=6"));
    assert.ok(calls[2].url.includes("sub_category_id=12"));
    assert.ok(calls.every((c) => c.userAgent === USER_AGENT));
    assert.deepEqual(sleepDurations, [DEFAULT_DELAY_MS]);

    const saved = JSON.parse(await fs.readFile(outputPath, "utf8"));
    assert.equal(saved.source, "zalopay");
    assert.equal(saved.count, 7);
    assert.equal(saved.offers.length, 7);
    assert.equal(
      saved.offers.filter((o) => o.han < FIXED_TODAY_VN).length,
      0
    );
    assert.equal(saved.offers.filter((o) => !o.han).length, 0);

    const metrics = JSON.parse(await fs.readFile(metricsPath, "utf8"));
    assert.equal(metrics.zalopay_promos.status, "ok");
    assert.equal(metrics.zalopay_promos.count, 7);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("13. Khong ghi de tep cu khi robots.txt cam va ghi log loi vao CHI_SO.json", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "zalopay-promos-rb-"));
  const outputPath = path.join(tmpDir, "data", "wallet-promos-zalopay.json");
  const metricsPath = path.join(tmpDir, "CHI_SO.json");

  const previousContent = JSON.stringify({
    source: "zalopay",
    count: 6,
    offers: [{ ten: "Bản cũ hợp lệ" }],
  });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, previousContent, "utf8");
  await fs.writeFile(metricsPath, JSON.stringify({ existing_key: 1 }), "utf8");

  const mockFetch = async (url) => {
    if (url.includes("robots.txt")) {
      return createMockResponse(200, "User-agent: *\nDisallow: /");
    }
    throw new Error("Không được gọi API khi robots.txt đã cấm");
  };

  try {
    const result = await runZaloPayPromos({
      fetchImpl: mockFetch,
      sleep: async () => {},
      now: FIXED_NOW,
      outputPath,
      metricsPath,
    });

    assert.equal(result.ok, false);
    assert.match(result.error, /robots\.txt/i);
    assert.equal(await fs.readFile(outputPath, "utf8"), previousContent);

    const metrics = JSON.parse(await fs.readFile(metricsPath, "utf8"));
    assert.equal(metrics.existing_key, 1);
    assert.equal(metrics.zalopay_promos.status, "error");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("14. Khong ghi de tep cu khi API tra ve HTTP 500 hoac loi mang", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "zalopay-promos-err-"));
  const outputPath = path.join(tmpDir, "data", "wallet-promos-zalopay.json");
  const metricsPath = path.join(tmpDir, "CHI_SO.json");

  const previousContent = JSON.stringify({
    source: "zalopay",
    count: 5,
    offers: [{ ten: "Dữ liệu trước lỗi HTTP" }],
  });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, previousContent, "utf8");

  const mockFetch = async (url) => {
    if (url.includes("robots.txt")) {
      return createMockResponse(200, VALID_ROBOTS_TXT);
    }
    return createMockResponse(500, "Internal Server Error");
  };

  try {
    const result = await runZaloPayPromos({
      fetchImpl: mockFetch,
      sleep: async () => {},
      now: FIXED_NOW,
      outputPath,
      metricsPath,
    });

    assert.equal(result.ok, false);
    assert.match(result.error, /HTTP 500/);
    assert.equal(await fs.readFile(outputPath, "utf8"), previousContent);

    const metrics = JSON.parse(await fs.readFile(metricsPath, "utf8"));
    assert.equal(metrics.zalopay_promos.status, "error");
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("15. Khong ghi de tep cu khi truot cong gate (< 5 uu dai con han)", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "zalopay-promos-gate-"));
  const outputPath = path.join(tmpDir, "data", "wallet-promos-zalopay.json");
  const metricsPath = path.join(tmpDir, "CHI_SO.json");

  const previousContent = JSON.stringify({
    source: "zalopay",
    count: 7,
    offers: [{ ten: "Dữ liệu trước khi trượt gate" }],
  });
  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.writeFile(outputPath, previousContent, "utf8");

  const smallFixture = { data: buildPrimaryFixture().data.slice(0, 3) };
  const mockFetch = async (url) => {
    if (url.includes("robots.txt")) {
      return createMockResponse(200, VALID_ROBOTS_TXT);
    }
    if (url.includes("category_id=6")) {
      return createMockResponse(200, smallFixture);
    }
    return createMockResponse(200, { data: [] });
  };

  try {
    const result = await runZaloPayPromos({
      fetchImpl: mockFetch,
      sleep: async () => {},
      now: FIXED_NOW,
      outputPath,
      metricsPath,
    });

    assert.equal(result.ok, false);
    assert.equal(result.count, 3);
    assert.equal(await fs.readFile(outputPath, "utf8"), previousContent);

    const metrics = JSON.parse(await fs.readFile(metricsPath, "utf8"));
    assert.equal(metrics.zalopay_promos.status, "error");
    assert.equal(metrics.zalopay_promos.count, 3);
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});

test("16. Xu ly an toan du lieu rong/null/undefined va nhieu dang boc JSON", () => {
  assert.deepEqual(extractItems(null), []);
  assert.deepEqual(extractItems(undefined), []);
  assert.deepEqual(extractItems({}), []);
  assert.deepEqual(extractItems([{ id: 1 }]), [{ id: 1 }]);
  assert.deepEqual(extractItems({ data: { items: [{ id: 2 }] } }), [{ id: 2 }]);
  assert.deepEqual(extractItems({ data: { data: [{ id: 3 }] } }), [{ id: 3 }]);

  const emptyProcessed = processZaloPayItems(null, { now: FIXED_NOW });
  assert.deepEqual(emptyProcessed.offers, []);

  const mixedProcessed = processZaloPayItems([null, undefined, {}], {
    now: FIXED_NOW,
  });
  assert.deepEqual(mixedProcessed.offers, []);
  assert.equal(mixedProcessed.rejected.invalid_item, 2);
  assert.equal(mixedProcessed.rejected.invalid_url, 1);
});
