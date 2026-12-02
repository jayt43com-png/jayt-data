// tests/b12-tien.test.mjs
// Bộ ca thử B12 (43 ca: 16 ca bấm mà 0 đơn + 27 ca ghép đơn). Không mạng, không gói ngoài.

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  NGUONG_XAC_SUAT,
  N_CO_DINH,
  MUC_CANH_BAO,
  nMin,
  n_min,
  canhBaoBam0Don,
} from '../lib/click-zero-order.mjs';

import {
  chuanHoaThoiGian,
  laDonHuy,
  tachSubDon,
  ghepDon,
  ghepMotDon,
} from '../lib/order-matcher.mjs';

describe('B12 - Phat hien bat thuong bam ma 0 don (lib/click-zero-order.mjs)', () => {
  test('Ca 1: r14 = 0.02, 228 luot bam, 0 don -> bao = true, n_min = 228', () => {
    assert.equal(nMin(0.02), 228);
    assert.equal(n_min(0.02), 228);
    const kq = canhBaoBam0Don({ san: 'shopee', luotBam48h: 228, don48h: 0, r14: 0.02 });
    assert.equal(kq.bao, true);
    assert.equal(kq.n_min, 228);
    assert.equal(kq.ly_do, 'xac_suat_<1%');
    assert.equal(kq.muc, MUC_CANH_BAO.CANH_BAO);
    assert.ok(kq.xac_suat < NGUONG_XAC_SUAT);
    assert.ok(Math.abs(kq.xac_suat - 0.00999) < 0.0001);
  });

  test('Ca 2: r14 = 0.02, 227 luot bam, 0 don -> bao = false, xac suat >= 1%', () => {
    const kq = canhBaoBam0Don({ san: 'shopee', luotBam48h: 227, don48h: 0, r14: 0.02 });
    assert.equal(kq.bao, false);
    assert.equal(kq.n_min, 228);
    assert.equal(kq.ly_do, 'chua_du_luot');
    assert.equal(kq.muc, MUC_CANH_BAO.BINH_THUONG);
    assert.ok(kq.xac_suat >= NGUONG_XAC_SUAT);
    assert.ok(Math.abs(kq.xac_suat - 0.0102) < 0.0002);
  });

  test('Ca 3: r14 = 0.02, 500 luot bam, 1 don -> bao = false, ly_do = co_don', () => {
    const kq = canhBaoBam0Don({ san: 'shopee', luotBam48h: 500, don48h: 1, r14: 0.02 });
    assert.equal(kq.bao, false);
    assert.equal(kq.ly_do, 'co_don');
    assert.equal(kq.muc, MUC_CANH_BAO.BINH_THUONG);
    assert.equal(kq.n_min, null);
    assert.equal(kq.xac_suat, null);
  });

  test('Ca 4: san moi (r14 = null), 300 luot bam, 0 don -> bao = true theo nguong co dinh', () => {
    const kq = canhBaoBam0Don({ san: 'san_moi', luotBam48h: 300, don48h: 0, r14: null });
    assert.equal(kq.bao, true);
    assert.equal(kq.n_min, N_CO_DINH);
    assert.equal(kq.ly_do, 'san_moi_>=300_luot_0_don');
    assert.equal(kq.muc, MUC_CANH_BAO.CANH_BAO);
    assert.equal(kq.xac_suat, null);
  });

  test('Ca 5: san moi (r14 = null), 299 luot bam, 0 don -> bao = false', () => {
    const kq = canhBaoBam0Don({ san: 'san_moi', luotBam48h: 299, don48h: 0, r14: null });
    assert.equal(kq.bao, false);
    assert.equal(kq.n_min, N_CO_DINH);
    assert.equal(kq.ly_do, 'san_moi_chua_du_luot');
    assert.equal(kq.muc, MUC_CANH_BAO.BINH_THUONG);
  });

  test('Ca 6: r14 = 0.05, 90 luot bam, 0 don -> bao = true, n_min = 90', () => {
    assert.equal(nMin(0.05), 90);
    const kq = canhBaoBam0Don({ san: 'lazada', luotBam48h: 90, don48h: 0, r14: 0.05 });
    assert.equal(kq.bao, true);
    assert.equal(kq.n_min, 90);
    assert.ok(kq.xac_suat < NGUONG_XAC_SUAT);
  });

  test('Ca 7: r14 = 0.05, 89 luot bam, 0 don -> bao = false', () => {
    const kq = canhBaoBam0Don({ san: 'lazada', luotBam48h: 89, don48h: 0, r14: 0.05 });
    assert.equal(kq.bao, false);
    assert.equal(kq.n_min, 90);
    assert.ok(kq.xac_suat >= NGUONG_XAC_SUAT);
  });

  test('Ca 8: r14 = 0.10, 44 luot bam, 0 don -> bao = true, n_min = 44', () => {
    assert.equal(nMin(0.1), 44);
    const kq = canhBaoBam0Don({ san: 'tiki', luotBam48h: 44, don48h: 0, r14: 0.1 });
    assert.equal(kq.bao, true);
    assert.equal(kq.n_min, 44);
    assert.ok(kq.xac_suat < NGUONG_XAC_SUAT);
  });

  test('Ca 9: r14 = 0.005, 919 luot bam, 0 don -> bao = true, n_min = 919', () => {
    assert.equal(nMin(0.005), 919);
    const kq = canhBaoBam0Don({ san: 'tiktok', luotBam48h: 919, don48h: 0, r14: 0.005 });
    assert.equal(kq.bao, true);
    assert.equal(kq.n_min, 919);
    assert.ok(kq.xac_suat < NGUONG_XAC_SUAT);
  });

  test('Ca 10: r14 = 0 (co du lieu 14 ngay nhung 0 don), 1000 luot -> bao = false', () => {
    const kq = canhBaoBam0Don({ san: 'cellphones', luotBam48h: 1000, don48h: 0, r14: 0 });
    assert.equal(kq.bao, false);
    assert.equal(kq.ly_do, 'r14_bang_0_khong_ap_dung_cong_thuc');
    assert.equal(kq.muc, MUC_CANH_BAO.BINH_THUONG);
    assert.equal(kq.n_min, null);
  });

  test('Ca 11: bao ve bien r <= 0 va gia tri khong huu han', () => {
    assert.equal(nMin(0), null);
    assert.equal(nMin(-0.02), null);
    assert.equal(nMin(Number.NaN), null);
    assert.equal(nMin(Number.POSITIVE_INFINITY), null);
    assert.equal(nMin(1e-20), null);

    const kq = canhBaoBam0Don({ san: 'shopee', luotBam48h: 100, don48h: 0, r14: -0.05 });
    assert.equal(kq.bao, false);
    assert.equal(kq.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kq.ly_do, 'r14_khong_hop_le');
  });

  test('Ca 12: bao ve bien r >= 1', () => {
    assert.equal(nMin(1), 1);
    assert.equal(nMin(1.5), 1);

    const kq1 = canhBaoBam0Don({ san: 'shopee', luotBam48h: 1, don48h: 0, r14: 1 });
    assert.equal(kq1.bao, true);
    assert.equal(kq1.n_min, 1);
    assert.equal(kq1.xac_suat, 0);
    assert.equal(kq1.muc, MUC_CANH_BAO.NGHIEM_TRONG);

    const kq0 = canhBaoBam0Don({ san: 'shopee', luotBam48h: 0, don48h: 0, r14: 1 });
    assert.equal(kq0.bao, false);
    assert.equal(kq0.xac_suat, 1);

    const kqVuot1 = canhBaoBam0Don({ san: 'shopee', luotBam48h: 3, don48h: 0, r14: 1.5 });
    assert.equal(kqVuot1.bao, true);
    assert.equal(kqVuot1.xac_suat, 0);
    assert.equal(kqVuot1.muc, MUC_CANH_BAO.NGHIEM_TRONG);
  });

  test('Ca 13: bao ve bien clicks < 0, don < 0 va dau vao null/undefined', () => {
    const kqBamAm = canhBaoBam0Don({ san: 'shopee', luotBam48h: -5, don48h: 0, r14: 0.02 });
    assert.equal(kqBamAm.bao, false);
    assert.equal(kqBamAm.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kqBamAm.ly_do, 'luot_bam_khong_hop_le');

    const kqDonAm = canhBaoBam0Don({ san: 'shopee', luotBam48h: 50, don48h: -1, r14: 0.02 });
    assert.equal(kqDonAm.bao, false);
    assert.equal(kqDonAm.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kqDonAm.ly_do, 'so_don_khong_hop_le');

    const kqNull = canhBaoBam0Don(null);
    assert.equal(kqNull.bao, false);
    assert.equal(kqNull.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kqNull.ly_do, 'thieu_du_lieu_dau_vao');

    const kqUndef = canhBaoBam0Don(undefined);
    assert.equal(kqUndef.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
  });

  test('Ca 14: phan muc canh bao nghiem_trong khi xac suat < 0.1% hoac san moi >= 600 luot', () => {
    const kqNang = canhBaoBam0Don({ san: 'shopee', luotBam48h: 400, don48h: 0, r14: 0.02 });
    assert.equal(kqNang.bao, true);
    assert.equal(kqNang.muc, MUC_CANH_BAO.NGHIEM_TRONG);
    assert.ok(kqNang.xac_suat < 0.001);

    const kqSanMoiNang = canhBaoBam0Don({ san: 'san_moi', luotBam48h: 600, don48h: 0, r14: null });
    assert.equal(kqSanMoiNang.bao, true);
    assert.equal(kqSanMoiNang.muc, MUC_CANH_BAO.NGHIEM_TRONG);
  });

  test('Ca 15: nMin khong treo vong lap voi r duong rat nho (1e-15, 1e-12) va xu ly dung bien r = 0.99', () => {
    const n15 = nMin(1e-15);
    assert.ok(Number.isSafeInteger(n15) && n15 > 0);
    assert.ok(Math.exp(n15 * Math.log1p(-1e-15)) < NGUONG_XAC_SUAT);
    assert.ok(Math.exp((n15 - 1) * Math.log1p(-1e-15)) >= NGUONG_XAC_SUAT);

    const n12 = nMin(1e-12);
    assert.ok(Number.isSafeInteger(n12) && n12 > 0);
    assert.ok(Math.exp(n12 * Math.log1p(-1e-12)) < NGUONG_XAC_SUAT);
    assert.ok(Math.exp((n12 - 1) * Math.log1p(-1e-12)) >= NGUONG_XAC_SUAT);

    assert.equal(nMin(0.99), 2);
  });

  test('Ca 16: canhBaoBam0Don chan r14 am du don48h > 0 va chan luotBam48h/don48h khong nguyen', () => {
    const kqR14Am = canhBaoBam0Don({ san: 'shopee', luotBam48h: 100, don48h: 1, r14: -0.5 });
    assert.equal(kqR14Am.bao, false);
    assert.equal(kqR14Am.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kqR14Am.ly_do, 'r14_khong_hop_le');

    const kqBamLe = canhBaoBam0Don({ san: 'shopee', luotBam48h: 10.5, don48h: 0, r14: 0.02 });
    assert.equal(kqBamLe.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kqBamLe.ly_do, 'luot_bam_khong_hop_le');

    const kqDonLe = canhBaoBam0Don({ san: 'shopee', luotBam48h: 10, don48h: 1.2, r14: 0.02 });
    assert.equal(kqDonLe.muc, MUC_CANH_BAO.DU_LIEU_KHONG_HOP_LE);
    assert.equal(kqDonLe.ly_do, 'so_don_khong_hop_le');
  });
});

describe('B12 - Ghep luot bam voi don hang (lib/order-matcher.mjs)', () => {
  test('Ca 1: Don co sub4 trung 1 click_id -> ghep cung, ghep_mem = 0', () => {
    const clicks = [
      { click_id: 'clk_001_full', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-01',
      san: 'shopee',
      sub4: 'clk_001_full',
      ts_dat: '2026-12-01T10:05:00+07:00',
      tien_ghi_nhan: 12000,
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'clk_001_full');
    assert.equal(kq.ghep_mem, 0);
    assert.equal(kq.ly_do, 'ghep_cung_sub4');
  });

  test('Ca 2: sub4 hop le nhung click_id khong co trong go_clicks -> thu ghep mem', () => {
    const clicks = [
      { click_id: 'clk_that_02', san: 'shopee', from: 'trang-chu', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-02',
      san: 'shopee',
      from: 'trang-chu',
      sub4: 'clk_khong_co_trong_bang',
      ts_dat: '2026-12-01T10:04:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'clk_that_02');
    assert.equal(kq.ghep_mem, 1);
    assert.equal(kq.ly_do, 'ghep_mem');
  });

  test('Ca 3: Thieu sub4, dung san, cung from, lech +5 phut -> ghep mem', () => {
    const clicks = [
      { click_id: 'clk_003', san: 'lazada', from: 'ma-giam-gia', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-03',
      san: 'lazada',
      from: 'ma-giam-gia',
      ts_dat: '2026-12-01T10:05:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'clk_003');
    assert.equal(kq.ghep_mem, 1);
  });

  test('Ca 4: Thieu sub4, lech dung 10 phut -> ghep mem (gom ca bien 10 phut)', () => {
    const clicks = [
      { click_id: 'clk_004', san: 'shopee', from: 'deal-hot', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-04',
      san: 'shopee',
      from: 'deal-hot',
      ts_dat: '2026-12-01T10:10:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'clk_004');
    assert.equal(kq.ghep_mem, 1);
  });

  test('Ca 5: Thieu sub4, lech 10 phut 1 giay -> khong ghep', () => {
    const clicks = [
      { click_id: 'clk_005', san: 'shopee', from: 'deal-hot', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-05',
      san: 'shopee',
      from: 'deal-hot',
      ts_dat: '2026-12-01T10:10:01+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, null);
    assert.equal(kq.ghep_mem, 0);
  });

  test('Ca 6: Hai luot bam cung from trong cua so -> chon gan nhat truoc ts_dat, hoa chon som hon, ly_do = nhieu_ung_vien', () => {
    const clicksKhacGio = [
      { click_id: 'clk_006_xa', san: 'shopee', from: 'deal', ts: '2026-12-01T10:02:00+07:00' },
      { click_id: 'clk_006_gan', san: 'shopee', from: 'deal', ts: '2026-12-01T10:08:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-06A',
      san: 'shopee',
      from: 'deal',
      ts_dat: '2026-12-01T10:10:00+07:00',
    };
    const kq1 = ghepMotDon(don, clicksKhacGio);
    assert.equal(kq1.click_id, 'clk_006_gan');
    assert.equal(kq1.ghep_mem, 1);
    assert.equal(kq1.ly_do, 'nhieu_ung_vien');

    const clicksHoa = [
      { click_id: 'clk_006_som', san: 'shopee', from: 'deal', ts: '2026-12-01T10:05:00+07:00' },
      { click_id: 'clk_006_sau', san: 'shopee', from: 'deal', ts: '2026-12-01T10:05:00+07:00' },
    ];
    const kq2 = ghepMotDon({ ...don, order_id: 'ORD-06B' }, clicksHoa);
    assert.equal(kq2.click_id, 'clk_006_som');
    assert.equal(kq2.ghep_mem, 1);
    assert.equal(kq2.ly_do, 'nhieu_ung_vien');
  });

  test('Ca 7: Thieu sub4, khac san -> khong ghep', () => {
    const clicks = [
      { click_id: 'clk_007', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-07',
      san: 'lazada',
      from: 'deal',
      ts_dat: '2026-12-01T10:03:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, null);
    assert.equal(kq.ghep_mem, 0);
  });

  test('Ca 8: Thieu sub4, khac from -> khong ghep', () => {
    const clicks = [
      { click_id: 'clk_008', san: 'shopee', from: 'deal-a', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-08',
      san: 'shopee',
      from: 'deal-b',
      ts_dat: '2026-12-01T10:03:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, null);
    assert.equal(kq.ghep_mem, 0);
  });

  test('Ca 9: sub4 rut gon 10 ky tu base32, click_id goc dai hon -> ghep cung theo tien to 10 ky tu', () => {
    const clicks = [
      {
        click_id: 'JBSWY3DPEB7X2K9M4N',
        san: 'tiktok',
        from: 'video',
        ts: '2026-12-01T10:00:00+07:00',
      },
    ];
    const don = {
      order_id: 'ORD-09',
      san: 'tiktok',
      sub4: 'jbswy3dpeb',
      ts_dat: '2026-12-01T10:02:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'JBSWY3DPEB7X2K9M4N');
    assert.equal(kq.ghep_mem, 0);
    assert.equal(kq.ly_do, 'ghep_cung_tien_to_10');
  });

  test('Ca 10: San chi co 1 sub dang from-b-p-sub4 -> tach theo "-" roi ghep cung', () => {
    const daTach = tachSubDon('trang-chu-b1-p2-clk10abc99');
    assert.deepEqual(
      { from: daTach.from, b: daTach.b, p: daTach.p, sub4: daTach.sub4 },
      { from: 'trang-chu', b: 'b1', p: 'p2', sub4: 'clk10abc99' },
    );

    const clicks = [
      { click_id: 'clk10abc99', san: 'tiki', from: 'trang-chu', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-10',
      san: 'tiki',
      sub_id: 'trang-chu-b1-p2-clk10abc99',
      ts_dat: '2026-12-01T10:04:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'clk10abc99');
    assert.equal(kq.ghep_mem, 0);
    assert.equal(kq.ly_do, 'ghep_cung_tach_sub');
  });

  test('Ca 11: Don hien truoc, luot bam ghi tre 30 gio -> lan 1 chua ghep, lan 2 trong 72 gio ghep duoc', () => {
    const don = {
      order_id: 'ORD-11',
      san: 'shopee',
      sub4: 'clk_tre_30h',
      ts_dat: '2026-12-01T10:05:00+07:00',
    };
    const clickTre = {
      click_id: 'clk_tre_30h',
      san: 'shopee',
      from: 'deal',
      ts: '2026-12-01T10:00:00+07:00',
      ts_ghi: '2026-12-02T16:00:00+07:00',
    };

    const lan1 = ghepMotDon(don, [clickTre], { now: '2026-12-01T11:00:00+07:00' });
    assert.equal(lan1.click_id, null);
    assert.equal(lan1.ly_do, 'chua_ghep_cho_thu_lai');
    assert.equal(lan1.qua_han_ghep_lai, false);

    const lan2 = ghepMotDon(don, [clickTre], { now: '2026-12-02T16:05:00+07:00' });
    assert.equal(lan2.click_id, 'clk_tre_30h');
    assert.equal(lan2.ghep_mem, 0);
  });

  test('Ca 12: Don qua 72 gio van chua ghep -> de chua ghep, khong ghep lai nua', () => {
    const don = {
      order_id: 'ORD-12',
      san: 'shopee',
      sub4: 'clk_qua_72h',
      ts_dat: '2026-12-01T10:05:00+07:00',
    };
    const clicks = [
      { click_id: 'clk_qua_72h', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const kq = ghepMotDon(don, clicks, { now: '2026-12-04T10:05:01+07:00' });
    assert.equal(kq.click_id, null);
    assert.equal(kq.ghep_mem, 0);
    assert.equal(kq.ly_do, 'qua_han_ghep_lai');
    assert.equal(kq.qua_han_ghep_lai, true);
  });

  test('Ca 13: Mot click_id co 2 don -> ca hai ghep cung, tinh tien theo tung don', () => {
    const clicks = [
      { click_id: 'clk_013', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const dons = [
      {
        order_id: 'ORD-13A',
        san: 'shopee',
        sub4: 'clk_013',
        ts_dat: '2026-12-01T10:03:00+07:00',
        tien_ghi_nhan: 15000,
      },
      {
        order_id: 'ORD-13B',
        san: 'shopee',
        sub4: 'clk_013',
        ts_dat: '2026-12-01T10:06:00+07:00',
        tien_ghi_nhan: 25000,
      },
    ];
    const { ket_qua, thong_ke } = ghepDon(dons, clicks);
    assert.equal(ket_qua.length, 2);
    assert.equal(ket_qua[0].click_id, 'clk_013');
    assert.equal(ket_qua[1].click_id, 'clk_013');
    assert.equal(ket_qua[0].tien_ghi_nhan, 15000);
    assert.equal(ket_qua[1].tien_ghi_nhan, 25000);
    assert.equal(thong_ke.so_ghep_cung, 2);
    assert.equal(thong_ke.tong_tien_ghi_nhan, 40000);
  });

  test('Ca 14: Luot bam from=qa -> loai khoi tong /go that va khoi ghep mem', () => {
    const clicks = [
      { click_id: 'clk_qa_1', san: 'shopee', from: 'qa', ts: '2026-12-01T10:00:00+07:00' },
      { click_id: 'clk_that_1', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const dons = [
      { order_id: 'ORD-14', san: 'shopee', from: 'qa', ts_dat: '2026-12-01T10:03:00+07:00' },
    ];
    const { ket_qua, thong_ke } = ghepDon(dons, clicks);
    assert.equal(ket_qua[0].click_id, null);
    assert.equal(ket_qua[0].ghep_mem, 0);
    assert.equal(thong_ke.tong_click_that, 1);
    assert.equal(thong_ke.so_click_qa_bi_loai, 1);
  });

  test('Ca 15: Don doi trang thai sang huy -> van giu ghep, tien_ghi_nhan = 0', () => {
    const clicks = [
      { click_id: 'clk_015', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const dons = [
      {
        order_id: 'ORD-15',
        san: 'shopee',
        sub4: 'clk_015',
        trang_thai: 'huy',
        tien_ghi_nhan: 50000,
        ts_dat: '2026-12-01T10:05:00+07:00',
      },
    ];
    const { ket_qua, thong_ke } = ghepDon(dons, clicks);
    assert.equal(ket_qua[0].click_id, 'clk_015');
    assert.equal(ket_qua[0].da_huy, true);
    assert.equal(ket_qua[0].tien_ghi_nhan, 0);
    assert.equal(thong_ke.so_don_huy, 1);
    assert.equal(thong_ke.tong_tien_ghi_nhan, 0);
  });

  test('Ca 16: Xu ly lech mui gio (UTC Z va gio Viet Nam +07:00 / chuoi khong offset)', () => {
    assert.equal(
      chuanHoaThoiGian('2026-12-01T03:00:00Z'),
      chuanHoaThoiGian('2026-12-01T10:00:00+07:00'),
    );
    assert.equal(
      chuanHoaThoiGian('2026-12-01T03:05:00Z'),
      chuanHoaThoiGian('2026-12-01 10:05:00'),
    );

    const clicks = [
      { click_id: 'clk_tz_1', san: 'shopee', from: 'deal', ts: '2026-12-01T03:00:00Z' },
    ];
    const don = {
      order_id: 'ORD-16',
      san: 'shopee',
      from: 'deal',
      ts_dat: '2026-12-01 10:05:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, 'clk_tz_1');
    assert.equal(kq.ghep_mem, 1);
  });

  test('Ca 17: Xu ly trung ma don hang (gop theo san + order_id, don huy ghi de, khong cong trung tien)', () => {
    const clicks = [
      { click_id: 'clk_dup_1', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const dons = [
      {
        order_id: 'ORD-DUP',
        san: 'shopee',
        sub4: 'clk_dup_1',
        trang_thai: 'cho_duyet',
        tien_ghi_nhan: 30000,
        ts_dat: '2026-12-01T10:04:00+07:00',
      },
      {
        order_id: 'ORD-DUP',
        san: 'shopee',
        trang_thai: 'huy',
        tien_ghi_nhan: 30000,
        ts_dat: '2026-12-01T10:04:00+07:00',
      },
    ];
    const { ket_qua, thong_ke } = ghepDon(dons, clicks);
    assert.equal(ket_qua.length, 1);
    assert.equal(ket_qua[0].click_id, 'clk_dup_1');
    assert.equal(ket_qua[0].da_huy, true);
    assert.equal(ket_qua[0].tien_ghi_nhan, 0);
    assert.equal(ket_qua[0].trung_ma_da_gop, true);
    assert.equal(thong_ke.so_don_trung_ma, 1);
    assert.equal(thong_ke.tong_tien_ghi_nhan, 0);
  });

  test('Ca 18: Nguong ti le ghep mem vuot 20% bat canh bao kiem tra sub_id', () => {
    const clicks = [
      { click_id: 'clk_cung', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
      { click_id: 'clk_mem', san: 'shopee', from: 'home', ts: '2026-12-01T10:00:00+07:00' },
    ];

    const muoiDon = Array.from({ length: 10 }, (_, i) => ({
      order_id: `ORD-20-${i}`,
      san: 'shopee',
      from: i < 2 ? 'home' : 'deal',
      sub4: i < 2 ? null : 'clk_cung',
      ts_dat: '2026-12-01T10:05:00+07:00',
    }));
    const kq20 = ghepDon(muoiDon, clicks);
    assert.equal(kq20.thong_ke.ty_le_ghep_mem, 0.2);
    assert.equal(kq20.thong_ke.canh_bao_sub_id, false);
    assert.equal(kq20.thong_ke.thong_bao_sub_id, null);

    const muoiDonVuot = Array.from({ length: 10 }, (_, i) => ({
      order_id: `ORD-30-${i}`,
      san: 'shopee',
      from: i < 3 ? 'home' : 'deal',
      sub4: i < 3 ? null : 'clk_cung',
      ts_dat: '2026-12-01T10:05:00+07:00',
    }));
    const kq30 = ghepDon(muoiDonVuot, clicks);
    assert.equal(kq30.thong_ke.ty_le_ghep_mem, 0.3);
    assert.equal(kq30.thong_ke.canh_bao_sub_id, true);
    assert.ok(typeof kq30.thong_ke.thong_bao_sub_id === 'string');
    assert.ok(!kq30.thong_ke.thong_bao_sub_id.includes('!'));
  });

  test('Ca 19: Khong loi khi du lieu thieu (null, undefined, mang rong)', () => {
    const kqNull = ghepDon(null, undefined);
    assert.deepEqual(kqNull.ket_qua, []);
    assert.equal(kqNull.thong_ke.tong_don, 0);
    assert.equal(kqNull.thong_ke.canh_bao_sub_id, false);

    const kqRong = ghepDon([null, undefined], [null, {}]);
    assert.deepEqual(kqRong.ket_qua, []);
    assert.equal(kqRong.thong_ke.tong_don, 0);

    const kqMotNull = ghepMotDon(null, null);
    assert.equal(kqMotNull.click_id, null);
    assert.equal(kqMotNull.ly_do, 'du_lieu_don_khong_hop_le');
  });

  test('Ca 20: Khong ghep cung khac san va van tim tiep o tien to 10 ky tu cho dung san', () => {
    const clickShopee = [
      { click_id: 'JBSWY3DPEB7X2K9M4N', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const donLazada = {
      order_id: 'ORD-20A',
      san: 'lazada',
      sub4: 'jbswy3dpeb',
      ts_dat: '2026-12-01T10:05:00+07:00',
    };
    const kqKhacSan = ghepMotDon(donLazada, clickShopee);
    assert.equal(kqKhacSan.click_id, null);
    assert.equal(kqKhacSan.ghep_mem, 0);

    const clickHonHop = [
      { click_id: 'jbswy3dpeb', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
      { click_id: 'jbswy3dpeb999999', san: 'lazada', from: 'deal', ts: '2026-12-01T10:01:00+07:00' },
    ];
    const kqDungSan = ghepMotDon({ ...donLazada, order_id: 'ORD-20B' }, clickHonHop);
    assert.equal(kqDungSan.click_id, 'jbswy3dpeb999999');
    assert.equal(kqDungSan.ghep_mem, 0);
    assert.equal(kqDungSan.ly_do, 'ghep_cung_tien_to_10');
  });

  test('Ca 21: Khong ghep cung click xay ra sau gio dat don (ke ca khi chi co 1 ung vien)', () => {
    const clicks = [
      { click_id: 'clk_tuong_lai', san: 'shopee', from: 'deal', ts: '2026-12-01T15:00:00+07:00' },
    ];
    const don = {
      order_id: 'ORD-21',
      san: 'shopee',
      sub4: 'clk_tuong_lai',
      ts_dat: '2026-12-01T10:00:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, null);
    assert.equal(kq.ghep_mem, 0);
  });

  test('Ca 22: Ghi nhan canh bao khi tien to 10 ky tu khop nhieu click_id khac nhau cung san', () => {
    const clicks = [
      { click_id: 'abcdefghij111111', san: 'shopee', from: 'deal', ts: '2026-12-01T10:01:00+07:00' },
      { click_id: 'abcdefghij222222', san: 'shopee', from: 'deal', ts: '2026-12-01T10:04:00+07:00' },
    ];
    const dons = [
      {
        order_id: 'ORD-22',
        san: 'shopee',
        sub4: 'abcdefghij',
        ts_dat: '2026-12-01T10:05:00+07:00',
      },
    ];
    const { ket_qua, thong_ke } = ghepDon(dons, clicks);
    assert.equal(ket_qua[0].click_id, 'abcdefghij222222');
    assert.equal(ket_qua[0].ghep_mem, 0);
    assert.equal(ket_qua[0].canh_bao_tien_to, true);
    assert.equal(ket_qua[0].ly_do, 'ghep_cung_tien_to_10_nhieu_ung_vien');
    assert.equal(thong_ke.so_canh_bao_tien_to_10, 1);
  });

  test('Ca 23: Gop trung ma khong lech tien giua tien_ghi_nhan, so_tien, null, chuoi so va khac kieu chu', () => {
    const dons = [
      {
        order_id: 'ORD-M1',
        san: 'shopee',
        tien_ghi_nhan: 50000,
        ts_cap_nhat: '2026-12-01T10:05:00+07:00',
      },
      {
        order_id: 'ord-m1',
        san: 'shopee',
        so_tien: 30000,
        ts_cap_nhat: '2026-12-01T10:10:00+07:00',
      },
      {
        order_id: 'ORD-M2',
        san: 'shopee',
        tien_ghi_nhan: 50000,
        trang_thai: 'cho_duyet',
      },
      {
        order_id: 'ORD-M2',
        san: 'shopee',
        tien_ghi_nhan: null,
        trang_thai: 'da_duyet',
      },
      {
        order_id: 'ORD-M3',
        san: 'shopee',
        tien_ghi_nhan: 50000,
        ts_cap_nhat: '2026-12-01T10:10:00+07:00',
      },
      {
        order_id: 'ORD-M3',
        san: 'shopee',
        tien_ghi_nhan: 20000,
      },
      {
        order_id: 'ORD-M4',
        san: 'shopee',
        so_tien: '12500',
      },
    ];
    const { ket_qua, thong_ke } = ghepDon(dons, []);
    assert.equal(ket_qua.length, 4);
    assert.equal(ket_qua[0].tien_ghi_nhan, 30000);
    assert.equal(ket_qua[1].tien_ghi_nhan, 50000);
    assert.equal(ket_qua[2].tien_ghi_nhan, 50000);
    assert.equal(ket_qua[3].tien_ghi_nhan, 12500);
    assert.equal(thong_ke.so_don_trung_ma, 3);
    assert.equal(thong_ke.tong_tien_ghi_nhan, 142500);
  });

  test('Ca 24: Nhan dien day du trang thai hoan/tra/khong hop le va khong danh nham hoan_thanh', () => {
    for (const st of [
      'refunded',
      'returned',
      'invalid',
      'hoan_tien',
      'Hoàn tiền',
      'tra_hang',
      'khong_hop_le',
      'cancelled_by_buyer',
    ]) {
      assert.equal(laDonHuy(st), true, `Can nhan dien huy: ${st}`);
    }
    for (const st of ['hop_le', 'hoan_thanh', 'Hoàn thành', 'da_duyet', 'cho_duyet']) {
      assert.equal(laDonHuy(st), false, `Khong duoc danh huy: ${st}`);
    }

    const { ket_qua, thong_ke } = ghepDon(
      [
        { order_id: 'ORD-24A', san: 'shopee', trang_thai: 'refunded', tien_ghi_nhan: 40000 },
        { order_id: 'ORD-24B', san: 'shopee', trang_thai: 'hoan_thanh', tien_ghi_nhan: 25000 },
      ],
      [],
    );
    assert.equal(ket_qua[0].da_huy, true);
    assert.equal(ket_qua[0].tien_ghi_nhan, 0);
    assert.equal(ket_qua[1].da_huy, false);
    assert.equal(ket_qua[1].tien_ghi_nhan, 25000);
    assert.equal(thong_ke.tong_tien_ghi_nhan, 25000);
  });

  test('Ca 25: chuanHoaThoiGian ho tro micro giay 6 chu so, ngay YYYY-MM-DD, khoang trang truoc offset va chan ngay ao', () => {
    assert.equal(
      chuanHoaThoiGian('2026-12-01T10:05:00.123456'),
      chuanHoaThoiGian('2026-12-01T03:05:00.123Z'),
    );
    assert.equal(
      chuanHoaThoiGian('2026-12-01'),
      chuanHoaThoiGian('2026-12-01T00:00:00+07:00'),
    );
    assert.equal(
      chuanHoaThoiGian('2026-12-01 10:05:00 +07:00'),
      chuanHoaThoiGian('2026-12-01T03:05:00Z'),
    );
    assert.equal(chuanHoaThoiGian('2026-02-30 10:00:00'), null);
  });

  test('Ca 26: Khong tach nham sub4 dang UUID o Buoc 2 gay ghep cung/ghep mem sai', () => {
    const clicks = [
      {
        click_id: '446655440000',
        san: 'shopee',
        from: '550e8400-e29b',
        ts: '2026-12-01T10:00:00+07:00',
      },
    ];
    const don = {
      order_id: 'ORD-26',
      san: 'shopee',
      sub4: '550e8400-e29b-41d4-a716-446655440000',
      ts_dat: '2026-12-01T10:03:00+07:00',
    };
    const kq = ghepMotDon(don, clicks);
    assert.equal(kq.click_id, null);
    assert.equal(kq.ghep_mem, 0);
  });

  test('Ca 27: Chuan hoa co ghep_mem chuoi "0", fallback ma_don khi order_id rong va thong bao dung nguong tuy chinh', () => {
    const { ket_qua, thong_ke } = ghepDon(
      [
        {
          order_id: '',
          ma_don: 'ORD-27',
          san: 'shopee',
          click_id: 'clk_da_ghep',
          ghep_mem: '0',
        },
      ],
      [],
    );
    assert.equal(ket_qua[0].order_id, 'ORD-27');
    assert.equal(ket_qua[0].ghep_mem, 0);
    assert.equal(thong_ke.so_ghep_cung, 1);
    assert.equal(thong_ke.so_ghep_mem, 0);

    const clicks = [
      { click_id: 'clk_cung_27', san: 'shopee', from: 'deal', ts: '2026-12-01T10:00:00+07:00' },
      { click_id: 'clk_mem_27', san: 'shopee', from: 'home', ts: '2026-12-01T10:00:00+07:00' },
    ];
    const muoiDon = Array.from({ length: 10 }, (_, i) => ({
      order_id: `ORD-27-NG-${i}`,
      san: 'shopee',
      from: i < 2 ? 'home' : 'deal',
      sub4: i < 2 ? null : 'clk_cung_27',
      ts_dat: '2026-12-01T10:05:00+07:00',
    }));
    const kqNguong15 = ghepDon(muoiDon, clicks, { nguongTyLeGhepMem: 0.15 });
    assert.equal(kqNguong15.thong_ke.canh_bao_sub_id, true);
    assert.ok(kqNguong15.thong_ke.thong_bao_sub_id.includes('15%'));
    assert.ok(!kqNguong15.thong_ke.thong_bao_sub_id.includes('!'));
  });
});
