import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { toVnParts, formatVnIso, resolveValidityVn } from '../scripts/lib/san-an-uong/time-vn.mjs';
import {
  evaluateDeal,
  rankDeals,
  sweepExpiredDeals,
  loadGateConfig,
} from '../scripts/lib/san-an-uong/gate.mjs';
import {
  detectBlockOrCaptcha,
  SOURCE_REGISTRY,
} from '../scripts/lib/san-an-uong/sources-f1-f3.mjs';
import { runSanAnUongJob, DEFAULT_CONFIG_PATH } from '../scripts/san-an-uong-job.mjs';

const NOW_VN = '2026-12-09T11:30:00+07:00'; // Thu 4 (Wednesday), 11:30 gio VN

function makeValidDeal(overrides = {}) {
  return {
    sourceId: 'pizzahut',
    machine: 'F1',
    brand: 'Pizza Hut',
    title: 'Pizza Hut: Mua 1 tặng 1 pizza cỡ vừa tại Đà Nẵng',
    description: 'Áp dụng hôm nay khung giờ 11:00 - 22:00 tại Đà Nẵng.',
    sourceUrl: 'https://pizzahut.vn/khuyen-mai',
    destinationUrl: 'https://pizzahut.vn/khuyen-mai/mua-1-tang-1',
    imageUrl: 'https://cdn.pizzahut.vn/images/bogo.jpg',
    checkedAt: NOW_VN,
    ...overrides,
  };
}

test('Điều 1: Loại kèo — ca dương, ca âm và ca biên', async () => {
  const config = await loadGateConfig(DEFAULT_CONFIG_PATH);

  // Ca duong: 0 dong
  const zeroDeal = evaluateDeal(
    makeValidDeal({
      sourceId: 'grabfood',
      brand: 'GrabFood',
      deliveryApp: 'GrabFood',
      title: 'Kèo 0đ trà sữa GrabFood Đà Nẵng',
      description: 'Duy nhất hôm nay khung giờ 11:00 - 14:00 tại Đà Nẵng.',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(zeroDeal.passed, true);
  assert.equal(zeroDeal.deal.dealType, 'free_or_gift');
  assert.equal(zeroDeal.deal.dealPrice, 0);

  // Ca duong: tang mon
  const giftDeal = evaluateDeal(
    makeValidDeal({
      brand: 'Phúc Long',
      title: 'Tặng 1 ly trà đào khi đặt món tại Phúc Long Đà Nẵng',
      description: 'Áp dụng hôm nay đến 22:00 tại Đà Nẵng.',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(giftDeal.passed, true);
  assert.equal(giftDeal.deal.dealType, 'free_or_gift');

  // Ca duong: mua 1 tang 1 & mua 2 tang 1
  const bogo1 = evaluateDeal(makeValidDeal(), { config, now: NOW_VN });
  assert.equal(bogo1.passed, true);
  assert.equal(bogo1.deal.dealType, 'bogo');

  const bogo2 = evaluateDeal(
    makeValidDeal({
      brand: 'Gong Cha',
      title: 'Gong Cha: Mua 2 tặng 1 trà sữa tại Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(bogo2.passed, true);
  assert.equal(bogo2.deal.dealType, 'bogo');

  // Ca bien duong: giam dung 40%
  const disc40 = evaluateDeal(
    makeValidDeal({
      sourceId: 'pasgo_danang',
      brand: 'Pasgo',
      deliveryApp: 'Pasgo',
      title: 'Nhà hàng Đà Nẵng giảm 40% bữa trưa qua Pasgo',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(disc40.passed, true);
  assert.equal(disc40.deal.dealType, 'discount_pct');
  assert.equal(disc40.deal.discountPct, 40);

  // Ca bien duong: giam 40% tinh tu gia that (100k -> 60k)
  const discByPrice = evaluateDeal(
    makeValidDeal({
      title: 'Ưu đãi bữa trưa tại Pizza Hut Đà Nẵng',
      originalPrice: 100000,
      dealPrice: 60000,
    }),
    { config, now: NOW_VN }
  );
  assert.equal(discByPrice.passed, true);
  assert.equal(discByPrice.deal.dealType, 'discount_pct');
  assert.equal(discByPrice.deal.discountPct, 40);

  // Ca bien duong: dong gia nuoc dung 30.000d va mon dung 50.000d
  const flatDrink30 = evaluateDeal(
    makeValidDeal({
      brand: 'Phúc Long',
      itemKind: 'drink',
      title: 'Phúc Long đồng giá 30.000đ trà sen vàng Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(flatDrink30.passed, true);
  assert.equal(flatDrink30.deal.dealType, 'flat_price');
  assert.equal(flatDrink30.deal.dealPrice, 30000);

  const flatFood50 = evaluateDeal(
    makeValidDeal({
      brand: 'Lotteria',
      itemKind: 'food',
      title: 'Lotteria đồng giá 50.000đ cơm gà giòn Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(flatFood50.passed, true);
  assert.equal(flatFood50.deal.dealType, 'flat_price');
  assert.equal(flatFood50.deal.dealPrice, 50000);

  // Ca am: freeship 0d khong phai keo 0d mon an
  const freeshipOnly = evaluateDeal(
    makeValidDeal({
      brand: 'GrabFood',
      deliveryApp: 'GrabFood',
      title: 'Freeship 0đ cho đơn từ 50k trên GrabFood Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(freeshipOnly.passed, false);

  // Ca bien am: mua 3 tang 1 bi loai
  const bogo3 = evaluateDeal(
    makeValidDeal({
      title: 'Mua 3 tặng 1 bánh ngọt tại Pizza Hut Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(bogo3.passed, false);
  assert.ok(bogo3.reasons.includes('unsupported_bogo_ratio'));

  // Ca bien am: giam 39% bi loai
  const disc39 = evaluateDeal(
    makeValidDeal({
      title: 'Nhà hàng Đà Nẵng giảm 39% bữa trưa qua Pasgo',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(disc39.passed, false);
  assert.ok(disc39.reasons.includes('discount_below_min'));

  // Ca am: tieu de ghi 50% nhung gia that chi giam 39% (khong tin gia gach/bia so)
  const inflatedHeadline = evaluateDeal(
    makeValidDeal({
      title: 'Giảm 50% suất ăn trưa tại Pizza Hut Đà Nẵng',
      originalPrice: 100000,
      dealPrice: 61000,
    }),
    { config, now: NOW_VN }
  );
  assert.equal(inflatedHeadline.passed, false);

  // Ca bien am: dong gia nuoc 31.000d (>30k) va mon 51.000d (>50k)
  const flatDrink31 = evaluateDeal(
    makeValidDeal({
      brand: 'Phúc Long',
      itemKind: 'drink',
      title: 'Phúc Long đồng giá 31.000đ trà sen vàng Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(flatDrink31.passed, false);
  assert.ok(flatDrink31.reasons.includes('flat_price_above_drink_limit'));

  const flatFood51 = evaluateDeal(
    makeValidDeal({
      brand: 'Lotteria',
      itemKind: 'food',
      title: 'Lotteria đồng giá 51.000đ cơm gà giòn Đà Nẵng',
    }),
    { config, now: NOW_VN }
  );
  assert.equal(flatFood51.passed, false);
  assert.ok(flatFood51.reasons.includes('flat_price_above_food_limit'));
});

test('Điều 2: Còn hạn hôm nay theo giờ VN (UTC+7) và khung giờ', () => {
  // Dang trong khung gio 11:00 - 14:00
  const inWindow = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng hôm nay khung giờ 11:00 - 14:00 tại Đà Nẵng.',
    }),
    { now: '2026-12-09T11:30:00+07:00' }
  );
  assert.equal(inWindow.passed, true);
  assert.equal(inWindow.deal.slotStatus, 'active');
  assert.equal(inWindow.deal.timeWindow, '11:00 - 14:00');
  assert.equal(inWindow.deal.expiresAt, '2026-12-09T14:00:00+07:00');

  // Sap mo hom nay (10:00 cho khung 11:00 - 14:00)
  const upcoming = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng hôm nay khung giờ 11:00 - 14:00 tại Đà Nẵng.',
    }),
    { now: '2026-12-09T10:00:00+07:00' }
  );
  assert.equal(upcoming.passed, true);
  assert.equal(upcoming.deal.slotStatus, 'upcoming_today');

  // Bien het han dung 14:00:00 gio VN -> phai loai
  const exactEnd = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng hôm nay khung giờ 11:00 - 14:00 tại Đà Nẵng.',
    }),
    { now: '2026-12-09T14:00:00+07:00' }
  );
  assert.equal(exactEnd.passed, false);
  assert.ok(exactEnd.reasons.includes('time_window_passed'));

  // Bien lech mui gio UTC va VN: 17:05Z ngay 09/12 la 00:05 ngay 10/12 gio VN
  const utcMidnightCheck = toVnParts('2026-12-09T17:05:00Z');
  assert.equal(utcMidnightCheck.dateKey, '2026-12-10');
  assert.equal(formatVnIso('2026-12-09T17:05:00Z'), '2026-12-10T00:05:00+07:00');

  const expiredByVnDay = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng tại Đà Nẵng.',
      expiresAt: '2026-12-09T23:59:59+07:00',
    }),
    { now: '2026-12-09T17:05:00Z' }
  );
  assert.equal(expiredByVnDay.passed, false);
  assert.ok(expiredByVnDay.reasons.includes('expired'));

  const validNextVnDay = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng tại Đà Nẵng.',
      startsAt: '2026-12-10T08:00:00+07:00',
      expiresAt: '2026-12-10T22:00:00+07:00',
    }),
    { now: '2026-12-09T17:05:00Z' }
  );
  assert.equal(validNextVnDay.passed, true);

  // Keo bat dau ngay mai -> chua hop le hom nay
  const startsTomorrow = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng tại Đà Nẵng.',
      startsAt: '2026-12-10T08:00:00+07:00',
      expiresAt: '2026-12-10T22:00:00+07:00',
    }),
    { now: NOW_VN }
  );
  assert.equal(startsTomorrow.passed, false);
  assert.ok(startsTomorrow.reasons.includes('starts_after_today'));

  // Thieu han dung -> loai, khong bia so
  const missingExpiry = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng tại Đà Nẵng cho mọi món.',
      expiresAt: undefined,
    }),
    { now: NOW_VN }
  );
  assert.equal(missingExpiry.passed, false);
  assert.ok(missingExpiry.reasons.includes('missing_expires_at'));

  // Thu trong tuan (2026-12-09 la Thu 4) & khong nham "ly thu 2" thanh Thu 2
  const validWed = resolveValidityVn({
    text: 'Áp dụng hôm nay, thứ 4 hàng tuần',
    now: NOW_VN,
  });
  assert.equal(validWed.valid, true);

  const wrongTue = resolveValidityVn({
    text: 'Áp dụng hôm nay, chỉ thứ 3 hàng tuần',
    now: NOW_VN,
  });
  assert.equal(wrongTue.valid, false);
  assert.equal(wrongTue.reason, 'not_valid_today_weekday');

  const secondCupNotMonday = resolveValidityVn({
    text: 'Giảm 50% ly thứ 2 hôm nay',
    now: NOW_VN,
  });
  assert.equal(secondCupNotMonday.valid, true);
});

test('Điều 3: Dùng được ở Đà Nẵng — dương, âm và biên loại trừ thành phố khác', () => {
  // Nhac truc tiep quan Hai Chau, Da Nang
  const explicitDistrict = evaluateDeal(
    makeValidDeal({
      brand: 'Quán Mì Quảng Bà Mua',
      title: 'Quán Mì Quảng giảm 45% tại quận Hải Châu, Đà Nẵng',
    }),
    { now: NOW_VN }
  );
  assert.equal(explicitDistrict.passed, true);
  assert.equal(explicitDistrict.deal.district, 'Hải Châu');

  // Chuoi co chi nhanh Da Nang khong ghi loai tru
  const chainDanang = evaluateDeal(
    makeValidDeal({
      brand: 'Pizza Hut',
      title: 'Pizza Hut: Mua 1 tặng 1 pizza cỡ vừa',
      description: 'Áp dụng hôm nay khung giờ 11:00 - 22:00 trên toàn hệ thống.',
    }),
    { now: NOW_VN }
  );
  assert.equal(chainDanang.passed, true);
  assert.equal(chainDanang.deal.danangReason, 'danang_chain');

  // Chuoi co chi nhanh Da Nang nhung keo chi ap dung TP.HCM -> loai
  const hcmOnly = evaluateDeal(
    makeValidDeal({
      brand: 'Pizza Hut',
      title: 'Pizza Hut: Mua 1 tặng 1 pizza cỡ vừa',
      description: 'Áp dụng hôm nay, chỉ áp dụng tại TP.HCM.',
    }),
    { now: NOW_VN }
  );
  assert.equal(hcmOnly.passed, false);
  assert.ok(hcmOnly.reasons.includes('other_city_only'));

  // Loai tru ro Da Nang
  const excludedDanang = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng hôm nay, không áp dụng tại Đà Nẵng.',
    }),
    { now: NOW_VN }
  );
  assert.equal(excludedDanang.passed, false);
  assert.ok(excludedDanang.reasons.includes('danang_explicitly_excluded'));

  // Quan dia phuong o tinh khac khong co o Da Nang -> loai
  const otherLocal = evaluateDeal(
    makeValidDeal({
      brand: 'Quán Bún Đậu Phố Cổ',
      title: 'Quán Bún Đậu Phố Cổ giảm 50% tại Cần Thơ',
      description: 'Áp dụng hôm nay tại Cần Thơ.',
    }),
    { now: NOW_VN }
  );
  assert.equal(otherLocal.passed, false);
});

test('Điều 4 & điều kiện ẩn & ảnh thật & copy-gate', () => {
  // 1. Keo hop le co 2 dieu kien an doc ro + khung gio (khong nham voi tu cam "khủng") + anh that + /go/
  const readableTwoConds = evaluateDeal(
    makeValidDeal({
      title: 'Pizza Hut giảm 50% bữa trưa tại Đà Nẵng',
      description:
        'Áp dụng hôm nay khung giờ 11:00 - 14:00 tại Đà Nẵng. Điều kiện áp dụng: đơn tối thiểu 100k, chỉ áp dụng ăn tại quán.',
    }),
    { now: NOW_VN }
  );
  assert.equal(readableTwoConds.passed, true);
  assert.equal(readableTwoConds.deal.hiddenConditions.length, 2);
  assert.ok(readableTwoConds.deal.hiddenConditions.includes('Đơn tối thiểu 100.000đ'));
  assert.ok(readableTwoConds.deal.hiddenConditions.includes('Chỉ áp dụng ăn tại quán'));
  assert.ok(readableTwoConds.deal.goUrl.startsWith('/go/san-'));
  assert.equal(readableTwoConds.deal.imageUrl, 'https://cdn.pizzahut.vn/images/bogo.jpg');
  assert.equal(readableTwoConds.deal.sourceUrl, 'https://pizzahut.vn/khuyen-mai');
  assert.ok(readableTwoConds.deal.checkedAt.endsWith('+07:00'));
  assert.ok(readableTwoConds.deal.expiresAt.endsWith('+07:00'));

  // 2. Keo hop le co 3 dieu kien an doc ro + ma uu dai
  const readableThreeConds = evaluateDeal(
    makeValidDeal({
      sourceId: 'grabfood',
      brand: 'GrabFood',
      deliveryApp: 'GrabFood',
      title: 'GrabFood giảm 45% trà sữa Đà Nẵng',
      description:
        'Nhập mã ANTRUA45, áp dụng hôm nay khung giờ 11:00 - 14:00. Chỉ tài khoản mới, tối đa 1 lần/người, chỉ giao hàng.',
      imageUrl: 'https://food-cms.grab.com/compressed_webp/tra-sua.webp',
    }),
    { now: NOW_VN }
  );
  assert.equal(readableThreeConds.passed, true);
  assert.equal(readableThreeConds.deal.voucherCode, 'ANTRUA45');
  assert.equal(readableThreeConds.deal.hiddenConditions.length, 3);
  assert.ok(readableThreeConds.deal.hiddenConditions.includes('Chỉ áp dụng tài khoản mới'));
  assert.ok(readableThreeConds.deal.hiddenConditions.includes('Giới hạn 1 lần mỗi người'));
  assert.ok(readableThreeConds.deal.hiddenConditions.includes('Chỉ áp dụng giao hàng'));

  // 3. Link dich chua boc /go/san- hoac destinationUrl khong hop le -> loai
  const rawGoLink = evaluateDeal(
    makeValidDeal({ goUrl: 'https://pizzahut.vn/khuyen-mai/raw' }),
    { now: NOW_VN }
  );
  assert.equal(rawGoLink.passed, false);
  assert.ok(rawGoLink.reasons.includes('invalid_go_link'));

  const badDest = evaluateDeal(
    makeValidDeal({ destinationUrl: 'javascript:alert(1)' }),
    { now: NOW_VN }
  );
  assert.equal(badDest.passed, false);
  assert.ok(badDest.reasons.includes('invalid_destination_url'));

  // 4. Yeu cau nhap ma nhung khong doc ra ma -> loai
  const missingCode = evaluateDeal(
    makeValidDeal({
      description: 'Nhập mã ưu đãi trong app để giảm 50% hôm nay tại Đà Nẵng.',
    }),
    { now: NOW_VN }
  );
  assert.equal(missingCode.passed, false);
  assert.ok(missingCode.reasons.includes('missing_voucher_code'));

  // 5. Dieu kien an mo ho khong doc ra duoc -> loai
  const opaqueConds = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng hôm nay tại Đà Nẵng. Có điều kiện kèm theo, chi tiết hỏi nhân viên tại quán.',
    }),
    { now: NOW_VN }
  );
  assert.equal(opaqueConds.passed, false);
  assert.ok(opaqueConds.reasons.includes('opaque_hidden_conditions'));

  const unreadableMinOrder = evaluateDeal(
    makeValidDeal({
      description: 'Áp dụng hôm nay tại Đà Nẵng, yêu cầu đơn tối thiểu theo quy định cửa hàng.',
    }),
    { now: NOW_VN }
  );
  assert.equal(unreadableMinOrder.passed, false);
  assert.ok(unreadableMinOrder.reasons.includes('unreadable_min_order'));

  // 6. Anh thieu / placeholder / AI / data URI -> loai
  const missingImg = evaluateDeal(makeValidDeal({ imageUrl: '' }), { now: NOW_VN });
  assert.equal(missingImg.passed, false);
  assert.ok(missingImg.reasons.includes('missing_image_url'));

  const placeholderImg = evaluateDeal(
    makeValidDeal({ imageUrl: 'https://via.placeholder.com/600x400' }),
    { now: NOW_VN }
  );
  assert.equal(placeholderImg.passed, false);
  assert.ok(placeholderImg.reasons.includes('blocked_placeholder_or_ai_image'));

  const aiImg = evaluateDeal(
    makeValidDeal({ imageUrl: 'https://oaidalleapiprodscus.blob.core.windows.net/ai-dish.png' }),
    { now: NOW_VN }
  );
  assert.equal(aiImg.passed, false);
  assert.ok(aiImg.reasons.includes('blocked_placeholder_or_ai_image'));

  const dataImg = evaluateDeal(
    makeValidDeal({ imageUrl: 'data:image/png;base64,iVBORw0KGgo=' }),
    { now: NOW_VN }
  );
  assert.equal(dataImg.passed, false);
  assert.ok(dataImg.reasons.includes('invalid_image_protocol'));

  // 7. Copy-gate: cam dau cham than, "hoa hong", "soc", "khung", thieu dau tieng Viet
  const hasExclaim = evaluateDeal(
    makeValidDeal({ title: 'Pizza Hut: Mua 1 tặng 1 pizza cỡ vừa tại Đà Nẵng!' }),
    { now: NOW_VN }
  );
  assert.equal(hasExclaim.passed, false);
  assert.ok(hasExclaim.reasons.includes('copy_gate_failed'));

  const hasCommission = evaluateDeal(
    makeValidDeal({ verdictText: 'Đặt qua liên kết có hoa hồng cao tại Đà Nẵng' }),
    { now: NOW_VN }
  );
  assert.equal(hasCommission.passed, false);
  assert.ok(hasCommission.reasons.includes('copy_gate_failed'));

  const hasSoc = evaluateDeal(
    makeValidDeal({ title: 'Giảm sốc 50% bữa trưa tại Pizza Hut Đà Nẵng' }),
    { now: NOW_VN }
  );
  assert.equal(hasSoc.passed, false);
  assert.ok(hasSoc.reasons.includes('copy_gate_failed'));

  const hasKhung = evaluateDeal(
    makeValidDeal({ title: 'Ưu đãi khủng giảm 50% tại Pizza Hut Đà Nẵng' }),
    { now: NOW_VN }
  );
  assert.equal(hasKhung.passed, false);
  assert.ok(hasKhung.reasons.includes('copy_gate_failed'));

  const noDiacritics = evaluateDeal(
    makeValidDeal({ title: 'Mua 1 tang 1 pizza co vua tai Da Nang' }),
    { now: NOW_VN }
  );
  assert.equal(noDiacritics.passed, false);
  assert.ok(noDiacritics.reasons.includes('copy_gate_failed'));
});

test('Xếp hạng kèo (2.3), F5 soát hạn và an toàn khi dữ liệu thiếu (null/undefined)', () => {
  const ranked = rankDeals(
    [
      { id: 'flat-30', dealType: 'flat_price', dealPrice: 30000, expiresAt: '2026-12-09T20:00:00+07:00', district: 'Sơn Trà' },
      { id: 'disc-45-st', dealType: 'discount_pct', discountPct: 45, expiresAt: '2026-12-09T20:00:00+07:00', district: 'Sơn Trà' },
      { id: 'disc-45-hc', dealType: 'discount_pct', discountPct: 45, expiresAt: '2026-12-09T20:00:00+07:00', district: 'Hải Châu' },
      { id: 'disc-50', dealType: 'discount_pct', discountPct: 50, expiresAt: '2026-12-09T21:00:00+07:00', district: 'Liên Chiểu' },
      { id: 'bogo-late', dealType: 'bogo', expiresAt: '2026-12-09T22:00:00+07:00', district: 'Hải Châu' },
      { id: 'bogo-early', dealType: 'bogo', expiresAt: '2026-12-09T14:00:00+07:00', district: 'Sơn Trà' },
      { id: 'zero-deal', dealType: 'free_or_gift', expiresAt: '2026-12-09T15:00:00+07:00', district: 'Thanh Khê' },
    ],
    { preferredDistrict: 'Hải Châu' }
  );

  assert.deepEqual(
    ranked.map((d) => d.id),
    ['zero-deal', 'bogo-early', 'bogo-late', 'disc-50', 'disc-45-hc', 'disc-45-st', 'flat-30']
  );

  const swept = sweepExpiredDeals(
    [
      { id: 'expired', expiresAt: '2026-12-09T11:00:00+07:00', checkedAt: '2026-12-09T10:00:00+07:00' },
      { id: 'expiring-soon', expiresAt: '2026-12-09T12:00:00+07:00', checkedAt: '2026-12-09T11:00:00+07:00' },
      { id: 'stale-active', expiresAt: '2026-12-09T20:00:00+07:00', checkedAt: '2026-12-09T04:00:00+07:00' },
    ],
    { now: NOW_VN }
  );
  assert.equal(swept.removedExpired.length, 1);
  assert.equal(swept.active.length, 2);
  assert.equal(swept.expiringSoon.length, 1);
  assert.equal(swept.expiringSoon[0].id, 'expiring-soon');
  assert.equal(swept.stale.length, 1);
  assert.equal(swept.stale[0].id, 'stale-active');

  // Du lieu thieu khong nem ngoai le
  assert.equal(evaluateDeal(null).passed, false);
  assert.equal(evaluateDeal(undefined).passed, false);
  assert.equal(evaluateDeal({}).passed, false);
  assert.deepEqual(rankDeals(null), []);
  assert.deepEqual(sweepExpiredDeals(undefined).active, []);
});

test('Nhận diện chặn IP / captcha và ghi rõ nguồn bị chặn theo báo cáo dò nguồn', () => {
  assert.equal(detectBlockOrCaptcha(403, '').reason, 'blocked_403');
  assert.equal(detectBlockOrCaptcha(429, '').reason, 'rate_limited_429');
  assert.equal(
    detectBlockOrCaptcha(200, '<html><div id="cf-challenge">Verify you are human</div></html>').reason,
    'captcha_detected'
  );
  assert.equal(detectBlockOrCaptcha(200, '<article>Giảm 50% hợp lệ</article>').blocked, false);

  const byId = new Map(SOURCE_REGISTRY.map((s) => [s.id, s]));
  assert.equal(byId.get('highlands').status, 'blocked_403');
  assert.equal(byId.get('mcdonalds').status, 'blocked_403');
  assert.equal(byId.get('lotteria').status, 'js_rendered');
  assert.equal(byId.get('kfc').status, 'js_rendered');
  assert.equal(byId.get('dominos').status, 'http_404');
  assert.equal(byId.get('golden_gate').status, 'http_404');
  assert.equal(byId.get('be').status, 'http_500');
  assert.equal(byId.get('pasgo_danang').status, 'active');
  assert.equal(byId.get('pizzahut').status, 'active');
  assert.equal(byId.get('grabfood').status, 'active');
});

test('Chạy job end-to-end offline (mode=full và mode=sweep)', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jayt-san-an-uong-'));
  try {
    const tgUrl = 'https://t.me/s/shopeefood_dn_fixture';
    const fixtures = {
      'https://pizzahut.vn/khuyen-mai': `
        <html><body>
          <article class="promo-card">
            <h3>Pizza Hut: Mua 1 tặng 1 pizza cỡ vừa!</h3>
            <p>Áp dụng hôm nay khung giờ 11:00 - 22:00 tại Đà Nẵng. Đơn tối thiểu 150k, chỉ ăn tại quán.</p>
            <img src="https://cdn.pizzahut.vn/images/bogo-tue.jpg" alt="Mua 1 tặng 1" />
            <a href="/khuyen-mai/mua-1-tang-1">Xem ưu đãi</a>
          </article>
          <article class="promo-card">
            <h3>Pizza Hut giảm 25% combo gia đình</h3>
            <p>Áp dụng hôm nay đến 22:00 tại Đà Nẵng.</p>
            <img src="https://cdn.pizzahut.vn/images/combo-25.jpg" alt="Giảm 25%" />
            <a href="/khuyen-mai/combo-25">Xem ưu đãi</a>
          </article>
        </body></html>
      `,
      'https://food.grab.com/vn/vi/': `
        <html><body>
          <article class="promo-card">
            <h3>Kèo 0đ trà sữa GrabFood Đà Nẵng</h3>
            <p>Duy nhất hôm nay khung giờ 11:00 - 13:00. Chỉ tài khoản mới, tối đa 1 lần/người, chỉ giao hàng.</p>
            <img src="https://food-cms.grab.com/compressed_webp/deal-0d.webp" alt="Kèo 0đ" />
            <a href="https://food.grab.com/vn/vi/deal-0d-da-nang">Mở GrabFood</a>
          </article>
          <article class="promo-card">
            <h3>Freeship 0đ đơn từ 50k trên GrabFood</h3>
            <p>Áp dụng hôm nay khung giờ 11:00 - 20:00 tại Đà Nẵng.</p>
            <img src="https://food-cms.grab.com/compressed_webp/freeship.webp" alt="Freeship" />
            <a href="https://food.grab.com/vn/vi/freeship">Mở GrabFood</a>
          </article>
        </body></html>
      `,
      'https://pasgo.vn/da-nang/nha-hang': `
        <html><body>
          <article class="wapitem">
            <h3>Nhà hàng Lẩu Nướng Hải Châu giảm 45% đặt bàn</h3>
            <p>Quận Hải Châu, Đà Nẵng. Áp dụng hôm nay khung giờ 11:00 - 21:00. Cần đặt bàn trước qua Pasgo.</p>
            <img data-src="https://pasgo.vn/Upload/anh-nha-hang/lau-nuong-hc.jpg" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP===" alt="Lẩu nướng" />
            <a href="/nha-hang/lau-nuong-hai-chau-da-nang">Đặt bàn</a>
          </article>
          <article class="wapitem">
            <h3>Bánh xèo Sơn Trà đồng giá 49.000đ suất ăn trưa</h3>
            <p>Quận Sơn Trà, Đà Nẵng. Áp dụng hôm nay khung giờ 11:00 - 20:00.</p>
            <img src="https://pasgo.vn/Upload/anh-nha-hang/banh-xeo-st.jpg" alt="Bánh xèo" />
            <a href="/nha-hang/banh-xeo-son-tra">Đặt bàn</a>
          </article>
        </body></html>
      `,
      [tgUrl]: `
        <html><body>
          <div class="tgme_widget_message_wrap">
            <div class="tgme_widget_message" data-post="shopeefood_dn_fixture/101">
              <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn4.cdn-telegram.org/file/sf-deal-1.jpg')"></a>
              <div class="tgme_widget_message_text">Giảm 50% trà sữa Đà Nẵng trên ShopeeFood!<br/>Nhập mã SF50DN, áp dụng hôm nay khung giờ 11:00 - 14:00, đơn tối thiểu 60k, chỉ giao hàng.<br/><a href="https://shopeefood.vn/da-nang/tra-sua-uu-dai">Đặt ngay</a></div>
              <a class="tgme_widget_message_date" href="https://t.me/shopeefood_dn_fixture/101"><time datetime="2026-12-09T03:00:00+00:00"></time></a>
            </div>
          </div>
        </body></html>
      `,
    };

    const fetchedUrls = [];
    const mockFetch = async (url) => {
      fetchedUrls.push(url);
      if (Object.prototype.hasOwnProperty.call(fixtures, url)) {
        return { status: 200, text: async () => fixtures[url] };
      }
      return { status: 404, text: async () => 'Not Found' };
    };

    // 1. Chay mode=full luc 11:30 gio VN
    const fullRes = await runSanAnUongJob({
      mode: 'full',
      now: '2026-12-09T11:30:00+07:00',
      outDir: tmpDir,
      configPath: DEFAULT_CONFIG_PATH,
      fetchImpl: mockFetch,
      env: { SAN_TELEGRAM_SHOPEEFOOD_URL: tgUrl },
    });

    assert.equal(fetchedUrls.length, 4);
    assert.equal(fullRes.nowPayload.mode, 'full');
    assert.equal(fullRes.nowPayload.degraded, false);
    assert.equal(fullRes.nowPayload.publishBlocked, false);
    assert.equal(fullRes.nowPayload.summary.scanned, 7);
    assert.equal(fullRes.nowPayload.summary.published, 5);
    assert.equal(fullRes.nowPayload.summary.rejected, 2);
    assert.equal(fullRes.nowPayload.items.length, 5);

    // Thu tu xep hang: 0d -> mua 1 tang 1 -> giam 50% -> giam 45% -> dong gia 49k
    assert.equal(fullRes.nowPayload.items[0].dealType, 'free_or_gift');
    assert.equal(fullRes.nowPayload.items[1].dealType, 'bogo');
    assert.equal(fullRes.nowPayload.items[2].dealType, 'discount_pct');
    assert.equal(fullRes.nowPayload.items[2].discountPct, 50);
    assert.equal(fullRes.nowPayload.items[2].voucherCode, 'SF50DN');
    assert.equal(fullRes.nowPayload.items[3].dealType, 'discount_pct');
    assert.equal(fullRes.nowPayload.items[3].discountPct, 45);
    assert.equal(fullRes.nowPayload.items[4].dealType, 'flat_price');
    assert.equal(fullRes.nowPayload.items[4].dealPrice, 49000);

    // Kiem tra du truong bat buoc va tep ghi ra dia
    const diskNow = JSON.parse(await fs.readFile(fullRes.paths.nowFilePath, 'utf8'));
    const diskGoMap = JSON.parse(await fs.readFile(fullRes.paths.goMapFilePath, 'utf8'));
    const diskReport = JSON.parse(await fs.readFile(fullRes.paths.reportFilePath, 'utf8'));
    assert.equal(diskNow.items.length, 5);
    assert.equal(diskGoMap.routeCount, 5);
    for (const item of diskNow.items) {
      assert.ok(item.checkedAt);
      assert.ok(item.expiresAt);
      assert.ok(item.sourceUrl.startsWith('https://'));
      assert.ok(item.imageUrl.startsWith('https://'));
      assert.ok(item.goUrl.startsWith('/go/san-'));
      assert.ok(diskGoMap.routes[item.goUrl]);
    }
    const highlandsReport = diskReport.sources.find((s) => s.id === 'highlands');
    assert.equal(highlandsReport.status, 'skipped_known_issue');

    // 2. Chay mode=sweep (F5) luc 14:30 gio VN: khong goi mang, go 2 keo da het han (13:00 va 14:00)
    const sweepRes = await runSanAnUongJob({
      mode: 'sweep',
      now: '2026-12-09T14:30:00+07:00',
      outDir: tmpDir,
      configPath: DEFAULT_CONFIG_PATH,
      fetchImpl: async () => {
        throw new Error('mode=sweep không được gọi mạng');
      },
    });

    assert.equal(sweepRes.nowPayload.mode, 'sweep');
    assert.equal(sweepRes.nowPayload.summary.expiredRemoved, 2);
    assert.equal(sweepRes.nowPayload.summary.published, 3);
    assert.equal(sweepRes.nowPayload.items.length, 3);
    assert.equal(sweepRes.goMapPayload.routeCount, 3);
    assert.equal(sweepRes.nowPayload.sweptAt, '2026-12-09T14:30:00+07:00');

    const sweepNowMs = new Date('2026-12-09T14:30:00+07:00').getTime();
    for (const item of sweepRes.nowPayload.items) {
      assert.ok(new Date(item.expiresAt).getTime() > sweepNowMs);
      assert.equal(item.checkedAt, '2026-12-09T11:30:00+07:00');
    }

    const diskAfterSweep = JSON.parse(await fs.readFile(sweepRes.paths.nowFilePath, 'utf8'));
    assert.equal(diskAfterSweep.items.length, 3);

    // 3. Chay mode=full luc 20:30 khi nguon bi chan 403/captcha/429/rong:
    //    phai giu ban tot gan nhat NHUNG van go keo het han luc 20:00 (con 2 keo: 21:00 va 22:00)
    const degradedFetch = async (url) => {
      if (url.includes('pizzahut')) return { status: 403, text: async () => 'Forbidden' };
      if (url.includes('grab')) {
        return {
          status: 200,
          text: async () => '<html><div class="cf-challenge">Verify you are human</div></html>',
        };
      }
      if (url.includes('pasgo')) return { status: 429, text: async () => 'Too Many Requests' };
      return { status: 200, text: async () => '<html><body></body></html>' };
    };

    const degradedRes = await runSanAnUongJob({
      mode: 'full',
      now: '2026-12-09T20:30:00+07:00',
      outDir: tmpDir,
      configPath: DEFAULT_CONFIG_PATH,
      fetchImpl: degradedFetch,
      env: { SAN_TELEGRAM_SHOPEEFOOD_URL: tgUrl },
    });

    assert.equal(degradedRes.nowPayload.degraded, true);
    assert.equal(degradedRes.nowPayload.publishBlocked, true);
    assert.ok(degradedRes.nowPayload.alerts.some((a) => a.code === 'ALL_SOURCES_FAILED'));
    assert.ok(degradedRes.nowPayload.alerts.some((a) => a.code === 'TOTAL_DROP_OVER_50PCT'));
    assert.equal(degradedRes.nowPayload.summary.expiredRemoved, 1);
    assert.equal(degradedRes.nowPayload.items.length, 2);
    assert.ok(
      degradedRes.nowPayload.items.every(
        (it) => new Date(it.expiresAt).getTime() > new Date('2026-12-09T20:30:00+07:00').getTime()
      )
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
});
