import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MEO_CATEGORIES,
  MEO_MAX_WORDS,
  MEO_MIN_PER_CATEGORY,
  attachMeoTheoLoai,
  buildMeoTheoLoai,
  countWords,
  isValidGoPath,
  parseExpiryInfo,
  validateMeoEntry,
} from '../lib/meo-san-ma.mjs';
import { copyGate, lengthGate, toneGate, viGate } from '../lib/copy-gate.mjs';

const NOW = Date.parse('2026-12-02T20:00:00+07:00');
const ROUTE_A = '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa';
const ROUTE_B = '/go/snapshot-bbbbbbbbbbbbbbbbbbbbbbbb';
const ROUTE_C = '/go/snapshot-cccccccccccccccccccccccc';
const ROUTE_D = '/go/snapshot-dddddddddddddddddddddddd';
const ROUTE_E = '/go/snapshot-eeeeeeeeeeeeeeeeeeeeeeee';
const ROUTE_F = '/go/snapshot-ffffffffffffffffffffffff';
const ROUTE_1 = '/go/snapshot-111111111111111111111111';
const ROUTE_2 = '/go/snapshot-222222222222222222222222';
const ROUTE_3 = '/go/snapshot-333333333333333333333333';
const ROUTE_4 = '/go/snapshot-444444444444444444444444';
const ROUTE_5 = '/go/snapshot-555555555555555555555555';
const ROUTE_6 = '/go/snapshot-666666666666666666666666';
const ROUTE_7 = '/go/snapshot-777777777777777777777777';
const ROUTE_8 = '/go/snapshot-888888888888888888888888';
const ROUTE_9 = '/go/snapshot-999999999999999999999999';

const ALLOWED_ROUTES = new Set([
  ROUTE_A, ROUTE_B, ROUTE_C, ROUTE_D, ROUTE_E, ROUTE_F,
  ROUTE_1, ROUTE_2, ROUTE_3, ROUTE_4, ROUTE_5, ROUTE_6, ROUTE_7, ROUTE_8, ROUTE_9,
]);

function sampleFixture() {
  return {
    snapshot: {
      shelves: [
        {
          id: 'danang-coffee',
          items: [
            { id: 'cf-1', name_vi: 'Highlands Coffee', evoucher_go: ROUTE_A, expiresAt: '2026-12-30T16:59:59Z', deal_badge: 'Mua 1 tặng 1' },
            { id: 'cf-2', name_vi: 'Katinat Saigon Kafe — Bạch Đằng', evoucher_go: ROUTE_B, expiresAt: '2026-12-31T16:59:59Z', deal_badge: 'Giảm 40.000đ' },
            { id: 'cf-3', name_vi: 'Phúc Long Coffee & Tea — Nguyễn Văn Linh', evoucher_go: ROUTE_C, expiresAt: '2027-02-17T16:59:59Z', deal_badge: 'Hoàn đến 105.000đ' },
          ],
        },
        {
          id: 'danang-places',
          items: [
            { id: 'fd-1', name_vi: 'Jollibee Hòa Khánh — Tôn Đức Thắng', evoucher_go: ROUTE_D, expiresAt: '2026-12-05T09:45:19Z', deal_badge: 'Combo trưa HSSV từ 39K' },
            { id: 'fd-2', name_vi: 'KFC Nguyễn Văn Linh', evoucher_go: ROUTE_E, expiresAt: '2026-12-05T09:45:19Z', deal_badge: 'Combo Trưa Nay Ăn Gì 45K' },
            { id: 'fd-3', name_vi: 'Lotteria Vincom Ngô Quyền', evoucher_go: ROUTE_F, expiresAt: '2026-12-05T09:45:19Z', deal_badge: 'Combo Gà Sốt Đậu 69K' },
            { id: 'fd-4', name_vi: 'GoGi House — Nguyễn Văn Linh', evoucher_go: ROUTE_1, expiresAt: '2026-12-05T09:45:19Z', deal_badge: 'Áp E-voucher giảm 15% tổng hóa đơn' },
          ],
        },
        {
          id: 'vouchers-tiki',
          items: [
            { id: 'tk-1', platform: 'tiki', code: 'NSLD2', title: '[Nhà Sách Lao Động]-Giảm 10% tối đa 35K', kind: 'PERCENT', value: 10, max_discount: 35000, min_spend: 500000, expiresAt: '2027-09-07T16:59:59Z', goPath: ROUTE_2 },
            { id: 'tk-2', platform: 'tiki', code: 'ROCK07', title: '[ROCKSPACE OFFICIAL STORE]-Giảm 10K cho đơn hàng từ 100K', value: 10000, min_spend: 100000, expiresAt: '2026-12-31T16:59:59Z', goPath: ROUTE_3 },
            { id: 'tk-3', platform: 'tiki', code: 'MINH00100K', title: '[Áo Dài Mian 1]-Giảm 100K cho đơn hàng từ 3 triệu', value: 100000, min_spend: 3000000, expiresAt: '2027-01-01T16:59:59Z', goPath: ROUTE_4 },
          ],
        },
        {
          id: 'vouchers-shopee',
          items: [
            { id: 'sp-1', platform: 'shopee', code: 'NEWSTKB26', title: '[Nhà sách online Newshop]-Giảm 51,000 VNĐ cho đơn tối thiểu 90,000 VNĐ', expiresAt: '2026-12-18T16:59:59Z', goPath: ROUTE_5 },
            { id: 'sp-2', platform: 'shopee', code: 'HOCMBTTT3', title: '[Nhà sách HOCMAI]-Giảm 30,000 VNĐ cho đơn tối thiểu 0 VNĐ', expiresAt: '2026-12-04T09:05:24Z', goPath: ROUTE_6 },
            { id: 'sp-3', platform: 'shopee', code: 'UGRE3BAU', title: '[UGREEN OFFICIAL STORE]-Giảm 100,000 VNĐ cho đơn tối thiểu 150,000 VNĐ', expiresAt: '2026-12-31T16:59:59Z', goPath: ROUTE_7 },
            { id: 'sp-4', platform: 'shopee', code: 'YODY94HTX', title: '[YODY Official Store]-Giảm 100,000 VNĐ cho đơn tối thiểu 499,000 VNĐ', expiresAt: '2026-12-04T16:59:59Z', goPath: ROUTE_8 },
            { id: 'sp-5', platform: 'shopee', code: 'JBP12221', title: '[CANIFA Official Store]-Giảm 45,000 VNĐ cho đơn tối thiểu 339,000 VNĐ', expiresAt: '2026-12-04T16:59:59Z', goPath: ROUTE_9 },
            { id: 'sp-6', platform: 'shopee', code: 'GOSFLY40K', title: '[GOSFLY SHOES]-Giảm 40,000 VNĐ cho đơn tối thiểu 0 VNĐ', expiresAt: '2026-12-04T09:06:28Z', goPath: ROUTE_A },
            // My pham phai bi loai khoi cong-nghe & thoi-trang
            { id: 'sp-cos', platform: 'shopee', code: 'PINKHAK1A', title: '[PINKFLASH Official Store]-Giảm 100,000 VNĐ son môi', expiresAt: '2026-12-04T09:06:28Z', goPath: ROUTE_B },
          ],
        },
        {
          id: 'vouchers-cellphones',
          items: [
            { id: 'cp-1', platform: 'cellphones', title: 'GIẢM 3 TRIỆU KHI MUA IPHONE DUO THANH TOÁN BẰNG THẺ TECHCOMBANK', value: 3000000, expiresAt: '2026-12-31T16:59:59Z', goPath: ROUTE_C },
            { id: 'cp-2', platform: 'cellphones', title: 'ƯU ĐÃI GIẢM ĐẾN 2 TRIỆU DÀNH CHO CHỦ THẺ PVCOMBANK', value: 2000000, expiresAt: '2026-12-31T16:59:59Z', goPath: ROUTE_D },
          ],
        },
      ],
    },
    venuePromos: [
      {
        id: 'vp:highlands:momo',
        chain_id: 'highlands',
        chain_name: 'Highlands Coffee',
        category: 'drink',
        title: 'Mua 1 tặng 1 Phin Sữa Đá qua MoMo Ví Trả Sau',
        promo_type: 'bogo',
        promo_label: 'Mua 1 tặng 1',
        conditions: 'Thanh toán MoMo Ví Trả Sau tại cửa hàng Highlands Coffee Đà Nẵng.',
        expires_at: '2026-12-31',
      },
      {
        id: 'vp:katinat:vib',
        chain_id: 'katinat',
        chain_name: 'Katinat Saigon Kafe',
        category: 'drink',
        title: 'Giảm 40K cho đơn từ 120K thẻ VIB',
        promo_type: 'vnd',
        discount_vnd: 40000,
        min_spend_vnd: 120000,
        conditions: 'Thanh toán bằng thẻ VIB đến hết 31/12/2026.',
        expires_at: '2026-12-31',
      },
      {
        id: 'vp:phuc-long:applepay',
        chain_id: 'phuc-long',
        chain_name: 'Phúc Long Coffee & Tea',
        category: 'drink',
        title: 'Chạm Apple Pay tại Phúc Long nhận hoàn tiền đến 105.000đ',
        promo_type: 'vnd',
        discount_vnd: 105000,
        conditions: 'Hoàn tiền khi chạm Apple Pay thẻ Vietcombank.',
        expires_at: '2027-02-17',
      },
    ],
    walletSources: [
      {
        items: [
          {
            vi: 'momo',
            san: 'Shopee',
            pham_vi: 'san_tmdt',
            giam_vnd: 15000,
            toi_da: 25000,
            han: '2026-12-11',
            ten: 'Điểm danh chờ ngày sale, nhận thưởng đến 25.000đ khi dán link Hoàn Tiền Mua Sắm',
            dieu_kien: 'Áp dụng Shopee Hoàn Tiền Mua Sắm',
          },
          {
            vi: 'vnpay_qr',
            san: 'Du lịch',
            pham_vi: 'du_lich',
            giam_vnd: 500000,
            han: '2027-02-07',
            ten: 'Thông báo danh sách 2027 khách hàng nhận suất hỗ trợ',
          },
        ],
      },
    ],
  };
}

test('dương: xuất đủ 5 loại {ca-phe, do-an, sach, cong-nghe, thoi-trang} mỗi loại >= 3 mẹo đạt chuẩn jayt-meo & jayt-giong', () => {
  const fx = sampleFixture();
  const shelfCountBefore = fx.snapshot.shelves.length;
  const { meo_theo_loai, counts, total } = attachMeoTheoLoai(fx.snapshot, {
    venuePromos: fx.venuePromos,
    walletSources: fx.walletSources,
    allowedSnapshotRoutes: ALLOWED_ROUTES,
    now: NOW,
  });

  assert.equal(fx.snapshot.shelves.length, shelfCountBefore, 'Không được thêm kệ mới');
  assert.deepEqual(Object.keys(meo_theo_loai), [...MEO_CATEGORIES]);
  assert.ok(total >= MEO_CATEGORIES.length * MEO_MIN_PER_CATEGORY);

  for (const cat of MEO_CATEGORIES) {
    assert.ok(counts[cat] >= MEO_MIN_PER_CATEGORY, `${cat} phải có >= 3 mẹo, thực tế ${counts[cat]}`);
    for (const m of meo_theo_loai[cat]) {
      assert.equal(m.category, cat);
      assert.ok(countWords(m.text) <= MEO_MAX_WORDS, `Mẹo > 22 từ: ${m.text}`);
      assert.equal(lengthGate(m.text, 'tip'), true, `lengthGate fail: ${m.text}`);
      assert.equal(copyGate(m.text), true, `copyGate fail: ${m.text}`);
      assert.equal(toneGate(m.text), true, `toneGate fail: ${m.text}`);
      assert.equal(viGate(m.text), true, `viGate fail: ${m.text}`);
      assert.match(m.text, /\d/, `Thiếu số cụ thể: ${m.text}`);
      assert.equal(isValidGoPath(m.go_path, ALLOWED_ROUTES), true, `go_path không hợp lệ: ${m.go_path}`);
      assert.ok(parseExpiryInfo(m.expires_at, NOW), `expires_at không hợp lệ: ${m.expires_at}`);
      assert.ok(m.source_field && m.trigger && Object.keys(m.fields).length > 0);
      assert.equal(/pinkflash/iu.test(m.text), false, 'Không để mỹ phẩm lọt sang công nghệ/thời trang');
    }
  }

  // Kiem tra ten quan Da Nang khong bi cat cut 'Jollibee Hòa' hay 'KFC Nguyễn'
  assert.equal(meo_theo_loai['do-an'].some((m) => /Jollibee Hòa|KFC Nguyễn/.test(m.text)), false);
  assert.equal(meo_theo_loai.sach.some((m) => m.text.includes('Nhà Sách Lao Động')), true);
  assert.equal(meo_theo_loai.sach.some((m) => m.source_kind === 'wallet_promo' && m.wallet === 'MoMo'), true);
});

test('âm: mẹo hết hạn, thiếu go_path, URL ngoài, chữ cấm, không có số hoặc > 22 từ đều tự rơi', () => {
  const baseValid = {
    id: 'meo:test:1',
    category: 'ca-phe',
    text: 'Đơn Highlands từ 135.000đ bớt 30.000đ đến 30/12; mở e-voucher trước khi gọi.',
    go_path: ROUTE_A,
    expires_at: '2026-12-30',
    source_field: 'venuePromos[].discount_vnd',
    fields: { discount_vnd: 30000 },
    trigger: 'discount_vnd > 0',
  };
  assert.equal(validateMeoEntry(baseValid, { now: NOW, allowedSnapshotRoutes: ALLOWED_ROUTES }).ok, true);

  // Hết hạn -> tự rơi
  assert.equal(
    validateMeoEntry({ ...baseValid, expires_at: '2026-12-01' }, { now: NOW, allowedSnapshotRoutes: ALLOWED_ROUTES }).reason,
    'expired_or_invalid_expiry',
  );
  // Ngày giả 31/02 hoặc năm 2038 -> tự rơi
  assert.equal(parseExpiryInfo('2026-02-31', NOW), null);
  assert.equal(parseExpiryInfo('2038-01-18T00:00:00Z', NOW), null);

  // Thiếu go_path hoặc link trần ngoài /go/ hoặc route không nằm trong bundle -> tự rơi
  assert.equal(validateMeoEntry({ ...baseValid, go_path: '' }, { now: NOW }).reason, 'invalid_go_path');
  assert.equal(validateMeoEntry({ ...baseValid, go_path: 'https://shopee.vn/deal' }, { now: NOW }).reason, 'invalid_go_path');
  assert.equal(
    validateMeoEntry({ ...baseValid, go_path: '/go/snapshot-000000000000000000000000' }, { now: NOW, allowedSnapshotRoutes: ALLOWED_ROUTES }).reason,
    'invalid_go_path',
  );

  // Chữ cấm / giọng sai (hoa hồng, sốc, !, nhé) -> tự rơi
  for (const badText of [
    'Đơn Highlands 135.000đ nhận hoa hồng 30.000đ đến 30/12; mở ngay.',
    'Đơn Highlands 135.000đ giảm sốc 30.000đ đến 30/12; mở ngay.',
    'Đơn Highlands 135.000đ bớt 30.000đ đến 30/12 nhé; mở xem.',
    'Đơn Highlands 135.000đ bớt 30.000đ đến 30/12! mở xem.',
  ]) {
    assert.equal(validateMeoEntry({ ...baseValid, text: badText }, { now: NOW }).ok, false, `Phải chặn: ${badText}`);
  }

  // Mẹo chung chung không có số -> tự rơi
  assert.equal(
    validateMeoEntry({ ...baseValid, text: 'Nên so giá kỹ trước khi mở đơn để tiết kiệm hơn.' }, { now: NOW }).reason,
    'missing_number',
  );

  // Quá 22 từ -> tự rơi
  const words23 = 'Đơn Highlands từ 135.000đ bớt 30.000đ đến 30/12 bạn nên mở e-voucher rồi kiểm tra thật kỹ điều kiện trước khi gọi món tại quầy.';
  assert.ok(countWords(words23) > 22);
  assert.equal(validateMeoEntry({ ...baseValid, text: words23 }, { now: NOW }).reason, 'too_long');

  // Nguồn rỗng -> trả 5 mảng rỗng, không bịa mẹo
  const empty = buildMeoTheoLoai({ snapshot: {}, venuePromos: [], walletPromos: [], now: NOW });
  for (const cat of MEO_CATEGORIES) {
    assert.deepEqual(empty[cat], []);
  }
});

test('biên: ranh giới hết hạn đúng 1ms, đúng 22 vs 23 từ, và tính nhất quán múi giờ', () => {
  const base = {
    id: 'meo:edge:1',
    category: 'sach',
    text: 'Chép mã NSLD2 Nhà Sách Lao Động Tiki: bớt 35.000đ đơn từ 500.000đ đến 07/09.',
    go_path: ROUTE_2,
    expires_at: '2026-12-02T14:00:00.000Z',
    source_field: 'shelves[vouchers-tiki].code',
    fields: { code: 'NSLD2', discount_vnd: 35000 },
    trigger: 'expiresAt > now',
  };

  // Đúng 1ms trước hạn -> đạt; đúng thời điểm hết hạn -> rơi
  const expMs = Date.parse('2026-12-02T14:00:00.000Z');
  assert.equal(validateMeoEntry(base, { now: expMs - 1 }).ok, true);
  assert.equal(validateMeoEntry(base, { now: expMs }).ok, false);

  // Hạn ngày VN YYYY-MM-DD: 23:59:59+07 đạt, 00:00:00 ngày hôm sau rơi
  const dateOnly = { ...base, expires_at: '2026-12-02' };
  assert.equal(validateMeoEntry(dateOnly, { now: Date.parse('2026-12-02T23:59:00+07:00') }).ok, true);
  assert.equal(validateMeoEntry(dateOnly, { now: Date.parse('2026-12-03T00:00:00+07:00') }).ok, false);

  // Ranh giới đúng 22 từ -> đạt; 23 từ -> rơi
  const exact22 = 'Chép mã NSLD2 Nhà Sách Lao Động trên Tiki để bớt 35.000đ cho đơn từ 500.000đ áp dụng đến hết ngày 07/09.';
  assert.equal(countWords(exact22), 22);
  assert.equal(validateMeoEntry({ ...base, text: exact22 }, { now: expMs - 1 }).ok, true);

  const exact23 = `${exact22} mở`;
  assert.equal(countWords(exact23), 23);
  assert.equal(validateMeoEntry({ ...base, text: exact23 }, { now: expMs - 1 }).reason, 'too_long');

  // Toàn bộ dữ liệu fixture khi chuyển now sang 2028 -> tất cả mẹo hết hạn tự rơi hết về 0
  const fx = sampleFixture();
  const futureRes = buildMeoTheoLoai({
    snapshot: fx.snapshot,
    venuePromos: fx.venuePromos,
    walletSources: fx.walletSources,
    allowedSnapshotRoutes: ALLOWED_ROUTES,
    now: Date.parse('2028-01-01T00:00:00+07:00'),
  });
  for (const cat of MEO_CATEGORIES) {
    assert.equal(futureRes[cat].length, 0, `${cat} phải tự rơi hết khi qua hạn`);
  }
});

test('âm trung thực hạn & khoảng giảm: nguồn thiếu hạn thật (TTL 72h) không được chứa "đến", giữ nguyên khoảng giảm và điều kiện ngắn', () => {
  const genAt = '2026-12-02T09:45:19.585Z';
  const ttl72h = '2026-12-05T09:45:19.585Z'; // generatedAt + 72h (hạn kỹ thuật, không phải hạn thật của quán)
  const snap = {
    generatedAt: genAt,
    shelves: [
      {
        id: 'danang-coffee',
        items: [
          {
            id: 'cf-hl',
            name_vi: 'Highlands Coffee',
            evoucher_go: ROUTE_A,
            expiresAt: ttl72h,
            deal_badge: 'Giảm 20K–35K đơn nhóm sáng & chiều',
          },
          {
            id: 'cf-kt',
            name_vi: 'Katinat Saigon Kafe — Bạch Đằng',
            evoucher_go: ROUTE_B,
            expiresAt: ttl72h,
            deal_badge: 'Ưu đãi E-voucher & Ví điện tử giảm 15K khung chiều',
          },
          {
            id: 'cf-pl',
            name_vi: 'Phúc Long Coffee & Tea — Nguyễn Văn Linh',
            evoucher_go: ROUTE_C,
            expiresAt: ttl72h,
            deal_badge: 'E-voucher giảm 20% Trà Đào Cam Sả & Trà Sữa Ô Long',
          },
        ],
      },
      {
        id: 'danang-places',
        items: [
          {
            id: 'fd-lot',
            name_vi: 'Lotteria Vincom Ngô Quyền',
            evoucher_go: ROUTE_D,
            expiresAt: ttl72h,
            deal_badge: 'Combo Gà Sốt Đậu 69K · Săn mã E-voucher giảm 15K–25K',
          },
          {
            id: 'fd-gogi',
            name_vi: 'GoGi House — Nguyễn Văn Linh',
            evoucher_go: ROUTE_E,
            expiresAt: ttl72h,
            deal_badge: 'Áp E-voucher Golden Gate Shopee/Lazada giảm 15%–20% tổng hóa đơn',
          },
          {
            id: 'fd-kichi',
            name_vi: 'Kichi-Kichi Lẩu Băng Chuyền — Vincom Ngô Quyền',
            evoucher_go: ROUTE_F,
            expiresAt: ttl72h,
            deal_badge: 'Buffet trưa T2–T6 chỉ 199K · Ghép E-voucher Golden Gate giảm thêm',
          },
        ],
      },
    ],
  };

  // Không truyền venuePromos -> rơi về danang-coffee & danang-places vốn chỉ có TTL 72h
  const res = buildMeoTheoLoai({
    snapshot: snap,
    venuePromos: [],
    allowedSnapshotRoutes: ALLOWED_ROUTES,
    now: NOW,
  });

  assert.equal(res['ca-phe'].length, 3);
  assert.equal(res['do-an'].length, 3);

  for (const m of [...res['ca-phe'], ...res['do-an']]) {
    assert.equal(m.has_real_expiry, false);
    assert.equal(m.expires_at, ttl72h, 'Vẫn giữ expires_at TTL để tự rơi khi quá hạn');
    assert.equal(/(?<![\p{L}\p{N}])đến(?![\p{L}\p{N}])/iu.test(m.text), false, `Không được in 'đến' khi thiếu hạn thật: ${m.text}`);
    assert.equal(/\b05\/12\b/.test(m.text), false, `Không được in hạn tự đặt 05/12: ${m.text}`);
  }

  const hl = res['ca-phe'].find((x) => x.text.includes('Highlands'));
  assert.ok(hl);
  assert.match(hl.text, /20\.000–35\.000đ/, `Phải giữ đúng khoảng 20.000–35.000đ: ${hl.text}`);
  assert.match(hl.text, /đơn nhóm sáng, chiều/, `Phải giữ điều kiện gốc: ${hl.text}`);

  const kt = res['ca-phe'].find((x) => x.text.includes('Katinat'));
  assert.ok(kt);
  assert.match(kt.text, /buổi chiều/, `Phải giữ điều kiện buổi chiều: ${kt.text}`);

  const lot = res['do-an'].find((x) => x.text.includes('Lotteria'));
  assert.ok(lot);
  assert.match(lot.text, /15\.000–25\.000đ/, `Phải giữ đúng khoảng 15.000–25.000đ: ${lot.text}`);

  const gogi = res['do-an'].find((x) => x.text.includes('GoGi'));
  assert.ok(gogi);
  assert.match(gogi.text, /15%–20%/, `Phải giữ đúng khoảng 15%–20%: ${gogi.text}`);
  assert.match(gogi.text, /tổng hóa đơn/, `Phải giữ điều kiện tổng hóa đơn: ${gogi.text}`);

  // Kiểm tra TTL vẫn tự rơi sau 72h
  const afterTtl = buildMeoTheoLoai({
    snapshot: snap,
    venuePromos: [],
    allowedSnapshotRoutes: ALLOWED_ROUTES,
    now: Date.parse('2026-12-06T00:00:00Z'),
  });
  assert.equal(afterTtl['ca-phe'].length, 0);
  assert.equal(afterTtl['do-an'].length, 0);

  // validateMeoEntry chặn cứng nếu ai đó cố in 'đến dd/mm' lên mẹo has_real_expiry=false
  const fakeDeadline = validateMeoEntry(
    {
      id: 'meo:fake:1',
      category: 'ca-phe',
      text: 'Highlands bớt 20.000–35.000đ đơn nhóm sáng, chiều đến 05/12; mở e-voucher.',
      go_path: ROUTE_A,
      expires_at: ttl72h,
      has_real_expiry: false,
      source_field: 'shelves[danang-coffee].deal_badge',
      fields: { venue: 'Highlands' },
      trigger: 'ttl > now',
    },
    { now: NOW, allowedSnapshotRoutes: ALLOWED_ROUTES },
  );
  assert.equal(fakeDeadline.ok, false);
  assert.equal(fakeDeadline.reason, 'synthetic_expiry_in_text');
});

test('tách trường combo_price_vnd khỏi discount_vnd: giá combo/buffet không ghi nhầm thành số tiền bớt', () => {
  const ttl72h = '2026-12-05T09:45:19.585Z';
  const snap = {
    generatedAt: '2026-12-02T09:45:19.585Z',
    shelves: [
      {
        id: 'danang-places',
        items: [
          {
            id: 'fd-jol',
            name_vi: 'Jollibee Hòa Khánh — Tôn Đức Thắng',
            evoucher_go: ROUTE_A,
            expiresAt: ttl72h,
            deal_badge: 'Combo trưa HSSV từ 39K · Gà Giòn + Mì Ý sốt bò bằm',
          },
          {
            id: 'fd-kfc',
            name_vi: 'KFC Nguyễn Văn Linh',
            evoucher_go: ROUTE_B,
            expiresAt: ttl72h,
            deal_badge: 'Thứ 4 Gà Rán giảm sâu & Combo Trưa Nay Ăn Gì 45K',
          },
          {
            id: 'fd-lot',
            name_vi: 'Lotteria Vincom Ngô Quyền',
            evoucher_go: ROUTE_C,
            expiresAt: ttl72h,
            deal_badge: 'Combo Gà Sốt Đậu 69K · Săn mã E-voucher giảm 15K–25K',
          },
          {
            id: 'fd-kichi',
            name_vi: 'Kichi-Kichi Lẩu Băng Chuyền — Vincom Ngô Quyền',
            evoucher_go: ROUTE_D,
            expiresAt: ttl72h,
            deal_badge: 'Buffet trưa T2–T6 chỉ 199K · Ghép E-voucher Golden Gate giảm thêm',
          },
          {
            id: 'fd-gogi',
            name_vi: 'GoGi House — Nguyễn Văn Linh',
            evoucher_go: ROUTE_E,
            expiresAt: ttl72h,
            deal_badge: 'Áp E-voucher Golden Gate Shopee/Lazada giảm 15%–20% tổng hóa đơn',
          },
        ],
      },
    ],
  };

  const res = buildMeoTheoLoai({
    snapshot: snap,
    venuePromos: [],
    allowedSnapshotRoutes: ALLOWED_ROUTES,
    now: NOW,
    limitPerCategory: 5,
  });

  const byName = (kw) => res['do-an'].find((m) => m.text.includes(kw));

  const jol = byName('Jollibee');
  assert.ok(jol);
  assert.equal(jol.combo_price_vnd, 39000);
  assert.equal(jol.discount_vnd, undefined, 'Giá combo 39K không được ghi vào discount_vnd');

  const kfc = byName('KFC');
  assert.ok(kfc);
  assert.equal(kfc.combo_price_vnd, 45000);
  assert.equal(kfc.discount_vnd, undefined, 'Giá combo 45K không được ghi vào discount_vnd');

  const lot = byName('Lotteria');
  assert.ok(lot);
  assert.equal(lot.combo_price_vnd, 69000);
  assert.equal(lot.discount_vnd, 15000, 'Lotteria có mức bớt thật 15K–25K -> discount_vnd = 15000');

  const kichi = byName('Kichi-Kichi');
  assert.ok(kichi);
  assert.equal(kichi.combo_price_vnd, 199000);
  assert.equal(kichi.discount_vnd, undefined, 'Giá buffet 199K không được ghi vào discount_vnd');

  const gogi = byName('GoGi');
  assert.ok(gogi);
  assert.equal(gogi.combo_price_vnd, undefined);
  assert.equal(gogi.discount_vnd, undefined);
});
