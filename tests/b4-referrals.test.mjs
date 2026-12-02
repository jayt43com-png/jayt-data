import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  hVT,
  diemCoHoi,
  xepHang,
  HAN_BAT,
  HAN_IP,
  TOI_DA_THANG,
  thangVN,
  danhGiaRef,
} from '../lib/partner-score-c.mjs';

const MAU_C = [
  {
    id: 'q01',
    ten: 'ma freeship Shopee',
    dauVao: {
      luot_thay_30n: 1000,
      ctr: 0.01,
      vi_tri: 12,
      so_muc_du_lieu: 8,
      co_dia_danh_dn: false,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 990,
  },
  {
    id: 'q02',
    ten: 'quan bun bo Da Nang gan Bach khoa',
    dauVao: {
      luot_thay_30n: 400,
      ctr: 0.005,
      vi_tri: 15,
      so_muc_du_lieu: 6,
      co_dia_danh_dn: true,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 597,
  },
  {
    id: 'q03',
    ten: 'ma giam gia Lazada',
    dauVao: {
      luot_thay_30n: 800,
      ctr: 0.015,
      vi_tri: 25,
      so_muc_du_lieu: 10,
      co_dia_danh_dn: false,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 472.8,
  },
  {
    id: 'q04',
    ten: 'an trua Hai Chau duoi 50k',
    dauVao: {
      luot_thay_30n: 300,
      ctr: 0,
      vi_tri: 35,
      so_muc_du_lieu: 5,
      co_dia_danh_dn: true,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 135,
  },
  {
    id: 'q05',
    ten: 'voucher TikTok con khong (bot)',
    dauVao: {
      luot_thay_30n: 0,
      ctr: 0,
      vi_tri: null,
      so_muc_du_lieu: 7,
      co_dia_danh_dn: false,
      tu_bot_hoac_o_tim: true,
      so_lan_hoi_30n: 40,
    },
    mongDoi: 800,
  },
  {
    id: 'q06',
    ten: 'ca phe Son Tra view bien (o tim)',
    dauVao: {
      luot_thay_30n: 0,
      ctr: 0,
      vi_tri: null,
      so_muc_du_lieu: 5,
      co_dia_danh_dn: true,
      tu_bot_hoac_o_tim: true,
      so_lan_hoi_30n: 10,
    },
    mongDoi: 300,
  },
  {
    id: 'q07',
    ten: 'ma Grab (d=0 do duoi 5 muc)',
    dauVao: {
      luot_thay_30n: 2000,
      ctr: 0.01,
      vi_tri: 10,
      so_muc_du_lieu: 3,
      co_dia_danh_dn: false,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 0,
  },
  {
    id: 'q08',
    ten: 'ma Tiki sach',
    dauVao: {
      luot_thay_30n: 500,
      ctr: 0.01,
      vi_tri: 9,
      so_muc_du_lieu: 5,
      co_dia_danh_dn: false,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 495,
  },
  {
    id: 'q09',
    ten: 'rap chieu phim Da Nang',
    dauVao: {
      luot_thay_30n: 600,
      ctr: 0,
      vi_tri: 30,
      so_muc_du_lieu: 5,
      co_dia_danh_dn: true,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 540,
  },
  {
    id: 'q10',
    ten: 'ma CellphoneS (h=0 do vi tri < 8)',
    dauVao: {
      luot_thay_30n: 900,
      ctr: 0.01,
      vi_tri: 5,
      so_muc_du_lieu: 20,
      co_dia_danh_dn: false,
      tu_bot_hoac_o_tim: false,
    },
    mongDoi: 0,
  },
];

for (const ca of MAU_C) {
  test(`diem C ${ca.id}: ${ca.ten}`, () => {
    assert.equal(diemCoHoi(ca.dauVao), ca.mongDoi);
  });
}

test('xepHang sap xep dung thu tu 10 cau mau va tie-break theo id', () => {
  const ds = MAU_C.map((ca) => ({ id: ca.id, diem: diemCoHoi(ca.dauVao) }));
  const ketQua = xepHang(ds).map((item) => item.id);
  assert.deepEqual(ketQua, [
    'q01',
    'q05',
    'q02',
    'q09',
    'q08',
    'q03',
    'q06',
    'q04',
    'q07',
    'q10',
  ]);
});

test('hVT xu ly dung cac moc bien vi tri', () => {
  assert.equal(hVT(null), 1);
  assert.equal(hVT(undefined), 1);
  assert.equal(hVT(7), 0);
  assert.equal(hVT(8), 1);
  assert.equal(hVT(20), 1);
  assert.equal(hVT(21), 0.6);
  assert.equal(hVT(30), 0.6);
  assert.equal(hVT(31), 0.3);
  assert.equal(hVT(Number.NaN), 0);
});

test('diemCoHoi va xepHang an toan khi du lieu thieu hoac rong', () => {
  assert.equal(diemCoHoi(null), 0);
  assert.equal(diemCoHoi(undefined), 0);
  assert.equal(diemCoHoi({}), 0);
  assert.deepEqual(xepHang(null), []);
  assert.deepEqual(xepHang([]), []);
});

const T0 = Date.parse('2026-12-01T03:00:00Z');
const NGAY = 86_400_000;
const GIO = 3_600_000;
const GIAY = 1_000;

function taoGoc(suaR = {}, suaCtx = {}) {
  const r = {
    gt_hash: 'g1',
    moi_hash: 'm1',
    ts_vao: T0,
    ts_bat_canh_gia: T0 + 2 * NGAY,
    ip_moi: 'ipA',
    ...suaR,
  };
  const ctx = {
    now: T0 + 3 * NGAY,
    ip_gt: { hash: 'ipB', ts: T0 },
    so_hop_le_thang_gt: 0,
    ...suaCtx,
  };
  return { r, ctx };
}

test('referrals ca 1: hop le thuong', () => {
  assert.equal(HAN_BAT, 7 * NGAY);
  assert.equal(HAN_IP, NGAY);
  assert.equal(TOI_DA_THANG, 20);
  const { r, ctx } = taoGoc();
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 1,
    ly_do: 'hop_le',
    nghi_ngo: false,
  });
});

test('referrals ca 2: bat canh gia truoc luc vao -> thoi_gian_loi, nghi_ngo', () => {
  const { r, ctx } = taoGoc({ ts_bat_canh_gia: T0 - GIAY });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'thoi_gian_loi',
    nghi_ngo: true,
  });
});

test('referrals ca 3: bien dung 7 ngay -> hop_le', () => {
  const { r, ctx } = taoGoc({ ts_bat_canh_gia: T0 + 7 * NGAY });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 1,
    ly_do: 'hop_le',
    nghi_ngo: false,
  });
});

test('referrals ca 4: qua 7 ngay 1 giay -> qua_7_ngay, khong nghi ngo', () => {
  const { r, ctx } = taoGoc({ ts_bat_canh_gia: T0 + 7 * NGAY + GIAY });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'qua_7_ngay',
    nghi_ngo: false,
  });
});

test('referrals ca 5: chua bat, con han -> cho_bat_canh_gia', () => {
  const { r, ctx } = taoGoc({ ts_bat_canh_gia: null }, { now: T0 + 3 * NGAY });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: null,
    ly_do: 'cho_bat_canh_gia',
    nghi_ngo: false,
  });
});

test('referrals ca 6: chua bat, het han -> het_han_7_ngay', () => {
  const { r, ctx } = taoGoc({ ts_bat_canh_gia: null }, { now: T0 + 8 * NGAY });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'het_han_7_ngay',
    nghi_ngo: false,
  });
});

test('referrals ca 7: tu moi, trung ma an danh -> tu_moi, nghi_ngo', () => {
  const { r, ctx } = taoGoc({ moi_hash: 'g1' });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'tu_moi',
    nghi_ngo: true,
  });
});

test('referrals ca 8: gian lan 2 trinh duyet cung mang trong 1h -> cung_mang_24h, nghi_ngo', () => {
  const { r, ctx } = taoGoc({}, { ip_gt: { hash: 'ipA', ts: T0 - GIO } });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'cung_mang_24h',
    nghi_ngo: true,
  });
});

test('referrals ca 9: cung mang nhung cach 25 gio -> hop_le', () => {
  const { r, ctx } = taoGoc({}, { ip_gt: { hash: 'ipA', ts: T0 - 25 * GIO } });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 1,
    ly_do: 'hop_le',
    nghi_ngo: false,
  });
});

test('referrals ca 10: cung mang dung 24 gio -> cung_mang_24h, nghi_ngo', () => {
  const { r, ctx } = taoGoc({}, { ip_gt: { hash: 'ipA', ts: T0 - 24 * GIO } });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'cung_mang_24h',
    nghi_ngo: true,
  });
});

test('referrals ca 11: luot thu 20 trong thang -> hop_le', () => {
  const { r, ctx } = taoGoc({}, { so_hop_le_thang_gt: 19 });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 1,
    ly_do: 'hop_le',
    nghi_ngo: false,
  });
});

test('referrals ca 12: luot thu 21 trong thang -> qua_20_luot_thang, khong nghi ngo', () => {
  const { r, ctx } = taoGoc({}, { so_hop_le_thang_gt: 20 });
  assert.deepEqual(danhGiaRef(r, ctx), {
    hop_le: 0,
    ly_do: 'qua_20_luot_thang',
    nghi_ngo: false,
  });
});

test('referrals chong trung nguoi_moi_hash qua da_ton_tai_moi va ds_moi_hash', () => {
  const { r: r1, ctx: ctx1 } = taoGoc({}, { da_ton_tai_moi: true });
  assert.deepEqual(danhGiaRef(r1, ctx1), {
    hop_le: 0,
    ly_do: 'trung_nguoi_moi',
    nghi_ngo: false,
  });

  const { r: r2, ctx: ctx2 } = taoGoc({}, { ds_moi_hash: new Set(['m1']) });
  assert.deepEqual(danhGiaRef(r2, ctx2), {
    hop_le: 0,
    ly_do: 'trung_nguoi_moi',
    nghi_ngo: false,
  });

  const { r: r3, ctx: ctx3 } = taoGoc({}, { ds_moi_hash: [' m1 '] });
  assert.deepEqual(danhGiaRef(r3, ctx3), {
    hop_le: 0,
    ly_do: 'trung_nguoi_moi',
    nghi_ngo: false,
  });
});

test('referrals chan moi bien the tu gioi thieu (0 ca lot qua)', () => {
  const bienThe = [
    taoGoc({ gt_hash: 'g1', moi_hash: ' g1 ' }),
    taoGoc({ gt_hash: 'g1', moi_hash: 'g1', ts_bat_canh_gia: null }),
    {
      r: {
        nguoi_gioi_thieu_hash: 'u99',
        nguoi_moi_hash: 'u99',
        ts_vao: T0,
        ts_bat_canh_gia: T0 + NGAY,
        ip_moi_hash: 'ipZ',
      },
      ctx: { now: T0 + 2 * NGAY, ip_gt: null, so_hop_le_thang_gt: 0 },
    },
  ];
  for (const { r, ctx } of bienThe) {
    assert.deepEqual(danhGiaRef(r, ctx), {
      hop_le: 0,
      ly_do: 'tu_moi',
      nghi_ngo: true,
    });
  }
});

test('thangVN tinh dung theo gio Viet Nam UTC+7 va danhGiaRef an toan khi thieu du lieu', () => {
  assert.equal(thangVN(Date.parse('2026-11-30T17:00:00Z')), '2026-12');
  assert.equal(thangVN(Date.parse('2026-11-30T16:59:59Z')), '2026-11');
  assert.equal(thangVN(null), null);
  assert.deepEqual(danhGiaRef(null, null), {
    hop_le: 0,
    ly_do: 'du_lieu_thieu',
    nghi_ngo: false,
  });
});

test('migration 20261201_referrals.sql co du bang, chi muc va rang buoc chong trung/tu gioi thieu', () => {
  const sql = readFileSync(
    new URL('../migrations/20261201_referrals.sql', import.meta.url),
    'utf8'
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS referrals/i);
  assert.match(sql, /CHECK\s*\(\s*length\(ma_ref\)\s*=\s*6\s*\)/i);
  assert.match(sql, /CHECK\s*\(\s*nguoi_gioi_thieu_hash\s*<>\s*nguoi_moi_hash\s*\)/i);
  assert.match(sql, /UNIQUE\s*\(\s*nguoi_moi_hash\s*\)/i);
  assert.match(sql, /idx_ref_gt_thang/i);
  assert.match(sql, /idx_ref_ma/i);
});
