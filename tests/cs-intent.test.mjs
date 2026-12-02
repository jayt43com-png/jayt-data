import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  INTENTS,
  RULE_CONFIG,
  normalize,
  hasSanUrl,
  classify,
  createClassifier,
  formatVnd,
  checkCopyGate,
  assertCopyGate,
  renderReply,
  renderSpecialReply,
} from '../lib/cs-intent.mjs';

// 1. 60 ca lõi (6 câu/ý định x 10 ý định), gồm tiếng Việt có dấu và không dấu.
const CORE_CASES = {
  TINH_GIA: [
    'https://s.shopee.vn/8Kx2Pq',
    'shope.ee/AbC123 giá sao',
    'https://vt.tiktok.com/ZSm4k9/',
    'https://s.lazada.vn/s.Zq1x mã gì dùng được',
    'https://ti.ki/xYz9 tính giúp mình',
    'https://cellphones.com.vn/iphone-15.html',
  ],
  BAO_MA_CHET: [
    'mã Shopee không dùng được',
    'ma Shopee khong dung duoc',
    'lỗi mã giảm giá',
    'hết mã rồi à',
    'voucher Lazada lỗi mã khi thanh toán',
    'mã Tiki hết hạn rồi',
  ],
  MA_SAN: [
    'mã Shopee hôm nay',
    'voucher Lazada còn không',
    'code TikTok Shop',
    'ma giam gia tiki',
    'có mã CellphoneS nào đáng chép không',
    'cho minh xin ma shopee freeship',
  ],
  QUAN_DN: [
    'trưa nay ăn gì gần Hải Châu',
    'quán cà phê Sơn Trà',
    'tối nay ăn gì quận Thanh Khê',
    'an trua gan day',
    'quán bún gần cầu Rồng',
    'cafe lam viec quan Ngu Hanh Son',
  ],
  CANH_GIA: [
    'canh giá tai nghe dưới 500k',
    'báo mình khi xuống 1.200.000đ',
    'nhắc mình khi giá dưới 2tr',
    'canh gia may xay 350000',
    'báo giúp mình khi xuống 3 triệu',
    'nhac minh khi gia duoi 199k',
  ],
  DON_HANG: [
    'đơn của mình chưa giao',
    'hoàn tiền đơn Shopee bao giờ',
    'khiếu nại shop giao sai hàng',
    'giao hang bao lau',
    'don Lazada bi huy',
    'mình muốn hoàn tiền',
  ],
  PHIM: [
    'phim gì hay tối nay',
    'rạp nào gần mình',
    'suất chiếu 19h',
    'lich phim cuoi tuan',
    'rạp Lotte Đà Nẵng hôm nay',
    'con suat nao khong',
  ],
  DI_CHOI: [
    'sự kiện Đà Nẵng tuần này',
    'cuối tuần đi đâu',
    'đi Hội An thế nào',
    've xe di Hue',
    'co su kien nao cuoi tuan nay',
    'vé xe Hội An',
  ],
  CHAO: [
    '/start',
    'chào JayT',
    'Chào bạn',
    'giup minh voi',
    'xin chao',
    '/start ref=web',
  ],
  KHONG_RO: [
    'hôm nay trời đẹp',
    'bạn là ai',
    'cảm ơn',
    'ok',
    'mai mấy giờ',
    'laptop nào tốt cho sinh viên',
  ],
};

assert.equal(INTENTS.length, 10);
assert.equal(Object.keys(CORE_CASES).length, 10);

for (const [expectedIntent, samples] of Object.entries(CORE_CASES)) {
  assert.equal(samples.length, 6, `${expectedIntent} phải đủ 6 ca lõi`);
  for (const sample of samples) {
    test(`core [${expectedIntent}]: ${sample}`, () => {
      const res = classify(sample);
      assert.equal(res.intent, expectedIntent);
    });
  }
}

// 2. Hồi quy 100% ca báo mã chết (đặc biệt khi có tên sàn) vào BAO_MA_CHET
const EXTRA_DEAD_CASES = [
  'mã giảm 50k hết mã rồi',
  'mã freeship Shopee không dùng được',
  'code TikTok bị lỗi rồi',
  'voucher CellphoneS hết lượt',
  'ma Lazada khong ap dung duoc',
  'ma tiki chet roi',
];

for (const sample of EXTRA_DEAD_CASES) {
  test(`dead-code regression -> BAO_MA_CHET: ${sample}`, () => {
    const res = classify(sample);
    assert.equal(res.intent, 'BAO_MA_CHET');
    assert.equal(res.rule, 'e');
  });
}

// 3. Biên bảo mật URL, phân biệt dấu, chuỗi rỗng/lạ/quá dài
test('host giả shopee.vn.evil.com không phải TINH_GIA', () => {
  assert.equal(hasSanUrl(normalize('https://shopee.vn.evil.com/x')), false);
  assert.equal(classify('https://shopee.vn.evil.com/x').intent, 'KHONG_RO');
});

test('host giả fake-shopee.vn không phải TINH_GIA', () => {
  assert.equal(classify('https://fake-shopee.vn/item').intent, 'KHONG_RO');
});

test('địa chỉ email @shopee.vn không bị nhầm thành link sàn', () => {
  assert.equal(classify('lien he support@shopee.vn').intent, 'KHONG_RO');
});

test('"đơn giản" có dấu và không dấu không phải DON_HANG', () => {
  assert.equal(classify('đơn giản thôi').intent, 'KHONG_RO');
  assert.equal(classify('don gian thoi').intent, 'KHONG_RO');
});

test('"tôi" không bị nhầm với "tối"', () => {
  assert.equal(classify('tôi ở gần cầu Rồng').intent, 'KHONG_RO');
});

test('chuỗi rỗng và khoảng trắng trả về KHONG_RO', () => {
  assert.equal(classify('').intent, 'KHONG_RO');
  assert.equal(classify('   \t\n  ').intent, 'KHONG_RO');
});

test('giá trị null/undefined/object không lỗi và trả về KHONG_RO', () => {
  assert.equal(classify(null).intent, 'KHONG_RO');
  assert.equal(classify(undefined).intent, 'KHONG_RO');
  assert.equal(classify(Object.create(null)).intent, 'KHONG_RO');
  assert.equal(classify(12345).intent, 'KHONG_RO');
});

test('emoji và ký tự đặc biệt trả về KHONG_RO', () => {
  assert.equal(classify('😀🎉🔥 🚀').intent, 'KHONG_RO');
  assert.equal(classify('!@#$%^&*()_+-=[]{}|;:",.<>?').intent, 'KHONG_RO');
});

test('cắt chuỗi vượt quá giới hạn maxLength', () => {
  const longText = `${'a'.repeat(RULE_CONFIG.maxLength + 50)} https://shopee.vn/item`;
  assert.equal(classify(longText).intent, 'KHONG_RO');
});

// 4. Kiểm tra tách thứ tự luật trong config
test('RULE_CONFIG đặt BAO_MA_CHET trước MA_SAN', () => {
  const idxDead = RULE_CONFIG.ruleOrder.indexOf('BAO_MA_CHET');
  const idxSan = RULE_CONFIG.ruleOrder.indexOf('MA_SAN');
  assert.ok(idxDead >= 0 && idxSan >= 0 && idxDead < idxSan);
});

test('có thể đảo thứ tự luật qua config mà không sửa mã luật', () => {
  const legacyOrder = [
    'TINH_GIA',
    'MA_SAN',
    'QUAN_DN',
    'CANH_GIA',
    'BAO_MA_CHET',
    'DON_HANG',
    'PHIM',
    'DI_CHOI',
    'CHAO',
  ];
  const legacyClassify = createClassifier({ ruleOrder: legacyOrder });
  assert.equal(legacyClassify('mã Shopee không dùng được').intent, 'MA_SAN');
  assert.equal(classify('mã Shopee không dùng được').intent, 'BAO_MA_CHET');
});

test('ruleOrder chứa tên luật không hợp lệ sẽ báo lỗi rõ ràng', () => {
  assert.throws(() => classify('chào', { ruleOrder: ['KHONG_TON_TAI'] }), RangeError);
});

// 5. Kiểm tra khuôn trả lời 10 ý định + biến thể + copy-gate giọng JayT
function assertJayTVoice(reply) {
  assert.equal(typeof reply.text, 'string');
  assert.ok(reply.text.length > 0);
  const textCheck = checkCopyGate(reply.text);
  assert.equal(textCheck.ok, true, `Copy-gate lỗi ở text: ${textCheck.violations.join(', ')}`);
  for (const btn of reply.buttons) {
    const btnCheck = checkCopyGate(btn);
    assert.equal(btnCheck.ok, true, `Copy-gate lỗi ở nút "${btn}": ${btnCheck.violations.join(', ')}`);
  }
}

test('copy-gate bắt đủ từ cấm và không bắt nhầm từ hợp lệ', () => {
  assert.deepEqual(checkCopyGate('Giảm giá!').violations, ['exclamation']);
  assert.deepEqual(checkCopyGate('Bạn xem thử nhé.').violations, ['nhe']);
  assert.deepEqual(checkCopyGate('Ban xem thu nhe.').violations, ['nhe']);
  assert.deepEqual(checkCopyGate('Deal hot hôm nay').violations, ['hot']);
  assert.deepEqual(checkCopyGate('Giá sốc cuối ngày').violations, ['soc']);
  assert.deepEqual(checkCopyGate('Siêu tiết kiệm').violations, ['sieu']);
  assert.deepEqual(checkCopyGate('Có hoa hồng cao').violations, ['hoa_hong']);
  assert.equal(checkCopyGate('Tai nghe nhẹ 150g, đeo êm.').ok, true);
  assert.throws(() => assertCopyGate('Giảm sốc nhé!'));
});

test('khuôn TINH_GIA đầy đủ dữ liệu và biến thể không có mã', () => {
  const full = renderReply('TINH_GIA', {
    name: 'Tai nghe XYZ',
    variant: 'Màu đen',
    platform: 'Shopee',
    listPrice: 500000,
    finalPrice: 420000,
    couponCode: 'SHOPEE80K',
    couponCondition: 'đơn từ 300k',
    walletOffer: 'ví ShopeePay',
    isLowest30d: true,
    time: '10:30',
  }, { enforceCopyGate: true });
  assert.match(full.text, /Giá mẫu Màu đen/);
  assert.match(full.text, /500\.000đ/);
  assert.match(full.text, /420\.000đ, bớt 80\.000đ/);
  assert.match(full.text, /Cách bớt: SHOPEE80K/);
  assert.match(full.text, /Giá đang thấp nhất 30 ngày/);
  assertJayTVoice(full);

  const noCoupon = renderReply('TINH_GIA', {
    name: 'Tai nghe XYZ',
    platform: 'Tiki',
    listPrice: 300000,
    finalPrice: 300000,
    min30dPrice: 280000,
    time: '11:00',
  }, { enforceCopyGate: true });
  assert.equal(noCoupon.text.includes('Cách bớt:'), false);
  assert.match(noCoupon.text, /thấp nhất 280\.000đ, hiện cao hơn 20\.000đ/);
  assertJayTVoice(noCoupon);
});

test('khuôn TINH_GIA các nhánh hết hàng, giá cũ > 2 giờ, không đọc được giá', () => {
  const oos = renderReply('TINH_GIA', { platform: 'Lazada', outOfStock: true }, { enforceCopyGate: true });
  assert.match(oos.text, /hết hàng trên Lazada/);
  assert.deepEqual(oos.buttons, ['Canh giá', 'Thôi']);
  assertJayTVoice(oos);

  const stale = renderReply('TINH_GIA', { ageMinutes: 150, time: '08:15' }, { enforceCopyGate: true });
  assert.equal(stale.text, 'Giá lúc 08:15.');
  assert.deepEqual(stale.buttons, ['Tính lại']);
  assertJayTVoice(stale);

  const unreadable = renderReply('TINH_GIA', null, { enforceCopyGate: true });
  assert.match(unreadable.text, /chưa đọc được giá/);
  assertJayTVoice(unreadable);
});

test('khuôn MA_SAN 3 mã (tiền trước phần trăm), < 3 mã và 0 mã (không bịa)', () => {
  const three = renderReply('MA_SAN', {
    platform: 'Shopee',
    time: '09:00',
    coupons: [
      { code: 'SP50K', discountAmount: 50000, discountPercent: 10, minOrder: 300000, expiry: '23:59' },
      { code: 'SP30K', discountAmount: 30000, minOrder: 150000, expiry: '23:59' },
      { code: 'SP15K', discountAmount: 15000, discountPercent: 5, minOrder: 99000, expiry: '23:59' },
    ],
  }, { enforceCopyGate: true });
  assert.match(three.text, /giảm 50\.000đ, tức 10%/);
  assert.equal(three.buttons.length, 3);
  assertJayTVoice(three);

  const two = renderReply('MA_SAN', {
    platform: 'TikTok Shop',
    time: '09:00',
    coupons: [
      { code: 'TT20K', discountAmount: 20000, minOrder: 100000 },
      { code: 'TT10K', discountAmount: 10000, minOrder: 50000 },
    ],
  }, { enforceCopyGate: true });
  assert.match(two.text, /JayT chỉ có 2 mã TikTok Shop/);
  assertJayTVoice(two);

  const empty = renderReply('MA_SAN', { platform: 'TikTok Shop', coupons: [] }, { enforceCopyGate: true });
  assert.match(empty.text, /Hiện JayT chưa có mã TikTok Shop còn dùng được\./);
  assert.deepEqual(empty.buttons, ['Mã sàn khác']);
  assertJayTVoice(empty);
});

test('khuôn QUAN_DN có quán (kèm ưu đãi B2) và không có quán', () => {
  const hasPlaces = renderReply('QUAN_DN', {
    district: 'Hải Châu',
    time: '12:00',
    budget: '50k',
    places: [
      { name: 'Bún chả cá A', dish: 'Bún chả cá', price: 35000, closeAt: '21:00' },
      { name: 'Mì Quảng B', dish: 'Mì Quảng', price: 40000, closeAt: '20:30' },
      { name: 'Cơm gà C', dish: 'Cơm gà', price: 45000, closeAt: '21:30' },
    ],
    deliveryOffer: 'Giảm 20k đơn từ 60k',
  }, { enforceCopyGate: true });
  assert.match(hasPlaces.text, /3 quán Hải Châu đang mở lúc 12:00, túi tiền 50k/);
  assert.match(hasPlaces.text, /Giao đồ ăn: Giảm 20k đơn từ 60k/);
  assertJayTVoice(hasPlaces);

  const none = renderReply('QUAN_DN', { district: 'Sơn Trà', budget: '30k', places: [] }, { enforceCopyGate: true });
  assert.match(none.text, /chưa thấy quán Sơn Trà đang mở khớp túi tiền 30k/);
  assertJayTVoice(none);
});

test('khuôn CANH_GIA tạo canh, đủ 20 món, tới giá và thiếu dữ liệu', () => {
  const created = renderReply('CANH_GIA', { item: 'Tai nghe ABC', targetPrice: 450000 }, { enforceCopyGate: true });
  assert.equal(created.text, 'JayT canh Tai nghe ABC cho bạn. Xuống dưới 450.000đ là JayT nhắn.');
  assertJayTVoice(created);

  const capped = renderReply('CANH_GIA', { activeCount: 20 }, { enforceCopyGate: true });
  assert.match(capped.text, /đủ 20 món/);
  assert.deepEqual(capped.buttons, ['Danh sách canh']);
  assertJayTVoice(capped);

  const hit = renderReply('CANH_GIA', {
    triggered: true,
    item: 'Tai nghe ABC',
    currentPrice: 410000,
    targetPrice: 450000,
    platform: 'Shopee',
  }, { enforceCopyGate: true });
  assert.match(hit.text, /đã xuống 410\.000đ trên Shopee, thấp hơn mức 450\.000đ/);
  assertJayTVoice(hit);

  const missing = renderReply('CANH_GIA', {}, { enforceCopyGate: true });
  assertJayTVoice(missing);
});

test('khuôn BAO_MA_CHET có mã thay thế và không có mã thay thế (không bịa)', () => {
  const withAlt = renderReply('BAO_MA_CHET', { alternativeCode: 'SPBACKUP20' }, { enforceCopyGate: true });
  assert.match(withAlt.text, /Mã khác còn dùng được: SPBACKUP20\./);
  assertJayTVoice(withAlt);

  const noAlt = renderReply('BAO_MA_CHET', {}, { enforceCopyGate: true });
  assert.match(noAlt.text, /Hiện chưa có mã thay thế\./);
  assertJayTVoice(noAlt);
});

test('khuôn DON_HANG không hứa hoàn tiền', () => {
  const r1 = renderReply('DON_HANG', { platform: 'Shopee', helpUrl: 'https://help.shopee.vn' }, { enforceCopyGate: true });
  assert.match(r1.text, /Đơn do Shopee giao và xử lý/);
  assert.equal(r1.text.includes('hoàn tiền'), false);
  assertJayTVoice(r1);

  const r2 = renderReply('DON_HANG', null, { enforceCopyGate: true });
  assert.match(r2.text, /Đơn do sàn giao và xử lý/);
  assertJayTVoice(r2);
});

test('khuôn PHIM có giá vé, thiếu giá vé và rỗng', () => {
  const withFilms = renderReply('PHIM', {
    time: '18:00',
    films: [
      { title: 'Phim A', cinema: 'CGV Vĩnh Trung', nextShow: '19:15', ticketPrice: 85000 },
      { title: 'Phim B', cinema: 'Lotte Đà Nẵng', nextShow: '20:00' },
    ],
  }, { enforceCopyGate: true });
  assert.match(withFilms.text, /suất gần nhất 19:15, vé 85\.000đ/);
  assert.match(withFilms.text, /2\. Phim B · Lotte Đà Nẵng · suất gần nhất 20:00$/m);
  assertJayTVoice(withFilms);

  const empty = renderReply('PHIM', { films: [] }, { enforceCopyGate: true });
  assertJayTVoice(empty);
});

test('khuôn DI_CHOI nhánh events=0 (không bịa) và nhánh có sự kiện', () => {
  const zero = renderReply('DI_CHOI', { period: 'cuối tuần này', events: [] }, { enforceCopyGate: true });
  assert.equal(zero.text, 'JayT chưa có sự kiện nào đã xác nhận cho cuối tuần này. Có sự kiện mới JayT nhắn bạn?');
  assert.deepEqual(zero.buttons, ['Nhắn khi có']);
  assertJayTVoice(zero);

  const hasEvents = renderReply('DI_CHOI', {
    period: 'cuối tuần này',
    events: [
      { name: 'Chợ đêm Sơn Trà', datetime: 'T7 19:00', venue: 'Đầu cầu Rồng', isFree: true },
    ],
  }, { enforceCopyGate: true });
  assert.match(hasEvents.text, /1 sự kiện cuối tuần này/);
  assert.match(hasEvents.text, /Miễn phí/);
  assertJayTVoice(hasEvents);
});

test('khuôn CHAO, KHONG_RO và 2 khuôn đặc biệt (ANH, QUA_NGUONG)', () => {
  assertJayTVoice(renderReply('CHAO', undefined, { enforceCopyGate: true }));
  assertJayTVoice(renderReply('KHONG_RO', undefined, { enforceCopyGate: true }));
  assertJayTVoice(renderReply(null, undefined, { enforceCopyGate: true }));
  assertJayTVoice(renderSpecialReply('ANH'));
  assertJayTVoice(renderSpecialReply('QUA_NGUONG'));
  assert.throws(() => renderReply('INTENT_KHONG_TON_TAI'), RangeError);
});

test('formatVnd xử lý số hợp lệ, chuỗi và dữ liệu thiếu', () => {
  assert.equal(formatVnd(1200000), '1.200.000đ');
  assert.equal(formatVnd('50k'), '50k');
  assert.equal(formatVnd(null), '');
  assert.equal(formatVnd(Number.NaN), '');
  assert.equal(formatVnd(-100), '');
});

// 6. Kiểm tra cấu trúc tệp migration 4 bảng B5
test('migrations/20261201_cs_4_tables.sql chứa đủ 4 bảng và chỉ mục chính', () => {
  const sqlPath = new URL('../migrations/20261201_cs_4_tables.sql', import.meta.url);
  const sql = fs.readFileSync(sqlPath, 'utf8');
  for (const table of ['bot_users', 'price_watch', 'bot_events', 'coupon_votes']) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS\\s+${table}\\b`));
  }
  for (const idx of [
    'idx_bot_users_news',
    'idx_pw_user',
    'idx_pw_job',
    'uq_pw_user_product',
    'idx_be_ts',
    'idx_be_user_ts',
    'idx_cv_dead',
  ]) {
    assert.match(sql, new RegExp(`CREATE\\s+(?:UNIQUE\\s+)?INDEX IF NOT EXISTS\\s+${idx}\\b`));
  }
});
