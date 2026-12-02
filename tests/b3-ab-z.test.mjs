import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { zHaiTiLe, pValueHaiPhia, ketLuanAB, cauLichSu } from '../lib/ab-z.mjs';

const near = (a, b, eps = 0.01) => {
  assert.ok(Math.abs(a - b) <= eps, `ky vong ${a} gan ${b} trong khoang ${eps}`);
};

const LICH_URL = new URL('../config/lich-mua-1212.json', import.meta.url);
const RAW_LICH = readFileSync(LICH_URL, 'utf8');
const LICH = JSON.parse(RAW_LICH);

test('ab-z: A 400/20000, B 520/20000 -> z ~4.00 va pValue < 0.001', () => {
  const z = zHaiTiLe(400, 20000, 520, 20000);
  const p = pValueHaiPhia(z);
  near(z, 4.0, 0.01);
  assert.ok(p > 0 && p < 0.001, `pValue=${p}`);
});

test('ab-z: dao A/B thi z doi dau va pValue doi xung', () => {
  const zPos = zHaiTiLe(400, 20000, 520, 20000);
  const zNeg = zHaiTiLe(520, 20000, 400, 20000);
  near(zNeg, -4.0, 0.01);
  near(pValueHaiPhia(zPos), pValueHaiPhia(zNeg), 1e-12);
});

test('ab-z: chong chia 0, NaN, null/undefined, bam > xem va kiem moc pValue(1.96)', () => {
  assert.ok(Number.isNaN(zHaiTiLe(0, 0, 5, 100)));
  assert.ok(Number.isNaN(zHaiTiLe(null, 100, 5, 100)));
  assert.ok(Number.isNaN(zHaiTiLe(undefined, 100, 5, 100)));
  assert.ok(Number.isNaN(zHaiTiLe(120, 100, 5, 100)));
  assert.ok(Number.isNaN(zHaiTiLe(-1, 100, 5, 100)));
  assert.equal(zHaiTiLe(0, 100, 0, 100), 0);
  assert.equal(zHaiTiLe(100, 100, 100, 100), 0);
  assert.equal(pValueHaiPhia(0), 1);
  assert.ok(Number.isNaN(pValueHaiPhia(NaN)));
  near(pValueHaiPhia(1.96), 0.05, 0.001);
});

test('ketLuanAB: ngay 14 du 3 dieu kien -> B_thang', () => {
  const r = ketLuanAB({ A: { bam: 400, xem: 20000 }, B: { bam: 520, xem: 20000 }, ngay: 14 });
  assert.equal(r.duMau, true);
  assert.equal(r.hon15, true);
  assert.equal(r.vuotZ, true);
  assert.ok(r.pValue < 0.05);
  assert.equal(r.ket_qua, 'B_thang');
});

test('ketLuanAB: ngay 10 du dieu kien van dang_chay', () => {
  const r = ketLuanAB({ A: { bam: 400, xem: 20000 }, B: { bam: 520, xem: 20000 }, ngay: 10 });
  assert.equal(r.ket_qua, 'dang_chay');
});

test('ketLuanAB: bien hon dung 15% nhung z ~1.79 -> chua_ket_luan', () => {
  const r = ketLuanAB({ A: { bam: 300, xem: 15000 }, B: { bam: 345, xem: 15000 }, ngay: 14 });
  assert.equal(r.hon15, true);
  assert.equal(r.vuotZ, false);
  near(r.z, 1.79, 0.01);
  assert.ok(r.pValue > 0.05);
  assert.equal(r.ket_qua, 'chua_ket_luan');
});

test('ketLuanAB: B < 300 bam du z ~4.2 -> chua_ket_luan; A hon han B -> cung chua_ket_luan', () => {
  const r1 = ketLuanAB({ A: { bam: 310, xem: 15000 }, B: { bam: 290, xem: 10000 }, ngay: 14 });
  assert.equal(r1.duMau, false);
  near(r1.z, 4.22, 0.01);
  assert.equal(r1.ket_qua, 'chua_ket_luan');

  const r2 = ketLuanAB({ A: { bam: 520, xem: 20000 }, B: { bam: 400, xem: 20000 }, ngay: 14 });
  assert.equal(r2.ket_qua, 'chua_ket_luan');
});

test('ketLuanAB: du lieu thieu (null/undefined/mau so 0) khong nem loi', () => {
  const rNull = ketLuanAB(null);
  assert.equal(rNull.ket_qua, 'chua_ket_luan');
  assert.equal(rNull.duMau, false);
  assert.ok(Number.isNaN(rNull.z));
  assert.ok(Number.isNaN(rNull.pValue));

  const rZero = ketLuanAB({ A: { bam: 0, xem: 0 }, B: { bam: 350, xem: 10000 }, ngay: 14 });
  assert.equal(rZero.ket_qua, 'chua_ket_luan');
  assert.ok(Number.isNaN(rZero.ctrA));
});

test('cauLichSu: xu ly nhanh du 30 ngay, thieu lich su va giaNamNgoai null', () => {
  const gia30 = Array.from({ length: 30 }, (_, i) => 100000 + i * 1000);
  assert.deepEqual(
    cauLichSu({ giaNay: 100000, gia30ngay: gia30, giaNamNgoai: null }),
    ['thap_nhat_30_ngay']
  );
  assert.deepEqual(
    cauLichSu({ giaNay: 100000, gia30ngay: gia30.slice(0, 12), giaNamNgoai: null }),
    []
  );
  assert.deepEqual(
    cauLichSu({ giaNay: 100000, gia30ngay: gia30, giaNamNgoai: 120000 }),
    ['thap_nhat_30_ngay', 'so_voi_nam_ngoai']
  );
  assert.deepEqual(cauLichSu(null), []);
});

test('lich-mua-1212.json: du 10 ngay lien tiep tu 2026-12-03 den 2026-12-12', () => {
  assert.ok(Array.isArray(LICH));
  assert.equal(LICH.length, 10);
  const kyVongNgay = [
    '2026-12-03',
    '2026-12-04',
    '2026-12-05',
    '2026-12-06',
    '2026-12-07',
    '2026-12-08',
    '2026-12-09',
    '2026-12-10',
    '2026-12-11',
    '2026-12-12',
  ];
  assert.deepEqual(
    LICH.map((dong) => dong.ngay),
    kyVongNgay
  );
});

test('lich-mua-1212.json: dung hop dong truong bat buoc va trang_thai_rong co /ma', () => {
  for (const dong of LICH) {
    assert.equal(dong.chuoi, '12.12');
    assert.equal(dong.khuon_id, null);
    assert.equal(typeof dong.dieu_kien_so, 'string');
    assert.ok(dong.dieu_kien_so.trim().length > 0);
    assert.equal(typeof dong.trang_thai_rong, 'string');
    assert.ok(dong.trang_thai_rong.includes('/ma'), `thieu /ma o ngay ${dong.ngay}`);
  }
});

test('lich-mua-1212.json: giu giong JayT, 0 dau cham than va 0 tu cam', () => {
  assert.equal(RAW_LICH.includes('!'), false, 'khong duoc co dau cham than');
  const tuCam = /(?<![\p{L}\p{N}_])(?:nh[eé]|s[oố]c|hot|si[eê]u|hoa\s+h[oồ]ng)(?![\p{L}\p{N}_])/iu;
  for (const dong of LICH) {
    for (const [khoa, giaTri] of Object.entries(dong)) {
      if (typeof giaTri !== 'string') continue;
      assert.equal(
        tuCam.test(giaTri),
        false,
        `phat hien tu cam tai ngay ${dong.ngay} truong ${khoa}: ${giaTri}`
      );
    }
  }
});
