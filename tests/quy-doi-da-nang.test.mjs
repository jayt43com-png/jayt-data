import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoScriptPath = path.resolve(__dirname, '../scripts/quy-doi-da-nang.mjs');
const siblingScriptPath = path.resolve(__dirname, './quy-doi-da-nang.mjs');
const scriptPath = fs.existsSync(repoScriptPath) ? repoScriptPath : siblingScriptPath;

const { tinhQuyDoi, chonDonViQuyDoi } = await import(pathToFileURL(scriptPath).href);

describe('tinhQuyDoi — ca dương', () => {
  test('3 quán cà phê hợp lệ (gồm khoảng giá min-max và verified_price_vnd) ra đúng trung vị làm tròn 1.000đ', () => {
    const rows = [
      {
        id: 'cf-1',
        name: 'Quán Cà Phê A',
        verified: true,
        price_per_cup_min_vnd: 15000,
        price_per_cup_max_vnd: 35000, // điểm giữa = 25.000
        source_url: 'https://example.com/cf-1',
        observed_at: '21/11/2026',
      },
      {
        id: 'cf-2',
        name: 'Quán Cà Phê B',
        verification_status: 'DA_XAC_MINH',
        verified_price_vnd: 29500, // trung vị của [25000, 29500, 50000] = 29.500 -> làm tròn 30.000
        source_url: 'https://example.com/cf-2',
        verified_at: '2026-11-10T00:00:00+07:00',
      },
      {
        id: 'cf-3',
        name: 'Quán Cà Phê C',
        verified: true,
        price_per_cup_min_vnd: 40000,
        price_per_cup_max_vnd: 60000, // điểm giữa = 50.000
        source_url: 'https://example.com/cf-3',
        observed_at: '2026-12-11T18:17:57.088Z',
      },
    ];

    const result = tinhQuyDoi(rows);
    const cafe = result.units.find((u) => u.unit === 'ly cà phê');

    assert.ok(cafe, 'Phải tạo được đơn vị ly cà phê');
    assert.equal(cafe.n_samples, 3);
    assert.equal(cafe.price_vnd, 30000);
    assert.equal(cafe.min_vnd, 25000);
    assert.equal(cafe.max_vnd, 50000);
    assert.equal(cafe.oldest_observed_at, '2026-11-10');
    assert.equal(cafe.samples.length, 3);
    assert.deepEqual(
      cafe.samples.map((s) => s.id),
      ['cf-1', 'cf-2', 'cf-3'],
    );
  });

  test('tính đúng trung vị số mẫu chẵn và giới hạn samples tối đa 5 quán', () => {
    const rows = [18000, 22000, 26000, 31000, 35000, 42000].map((price, idx) => ({
      id: `dn-cf-0${idx + 1}`,
      name: `Cafe ${idx + 1}`,
      verified: true,
      price_per_cup_min_vnd: price,
      price_per_cup_max_vnd: price,
      source_url: `https://example.com/cafe-${idx + 1}`,
      observed_at: '2026-12-11',
    }));

    // Trung vị của [18000, 22000, 26000, 31000, 35000, 42000] = (26000 + 31000) / 2 = 28500 -> làm tròn 29000
    const result = tinhQuyDoi(rows);
    const cafe = result.units.find((u) => u.unit === 'ly cà phê');

    assert.ok(cafe);
    assert.equal(cafe.n_samples, 6);
    assert.equal(cafe.price_vnd, 29000);
    assert.equal(cafe.samples.length, 5);
  });
});

describe('tinhQuyDoi — ca âm (lọc bỏ mẫu không hợp lệ)', () => {
  test('bỏ qua quán verified: false, CHUA_XAC_MINH, thiếu source_url hoặc giá <= 0', () => {
    const rows = [
      // 3 quán hợp lệ -> trung vị = 30.000
      {
        id: 'ok-1',
        name: 'Cafe Chuẩn 1',
        verified: true,
        price_per_cup_min_vnd: 20000,
        price_per_cup_max_vnd: 20000,
        source_url: 'https://example.com/ok-1',
        observed_at: '2026-12-01',
      },
      {
        id: 'ok-2',
        name: 'Cafe Chuẩn 2',
        price_per_cup_min_vnd: 30000,
        price_per_cup_max_vnd: 30000,
        source_url: 'https://example.com/ok-2',
        observed_at: '2026-12-02',
      },
      {
        id: 'ok-3',
        name: 'Cafe Chuẩn 3',
        verified: true,
        price_per_cup_min_vnd: 40000,
        price_per_cup_max_vnd: 40000,
        source_url: 'https://example.com/ok-3',
        observed_at: '2026-12-03',
      },
      // Các quán không hợp lệ với giá nhiễu rất cao
      {
        id: 'bad-unverified',
        name: 'Cafe Chưa Xác Minh',
        verified: false,
        price_per_cup_min_vnd: 500000,
        price_per_cup_max_vnd: 600000,
        source_url: 'https://example.com/bad-1',
        observed_at: '2026-12-04',
      },
      {
        id: 'bad-status',
        name: 'Cafe Trạng Thái Chưa Xác Minh',
        verification_status: 'CHUA_XAC_MINH',
        verified_price_vnd: 700000,
        source_url: 'https://example.com/bad-2',
        verified_at: '2026-12-04',
      },
      {
        id: 'bad-empty-url',
        name: 'Cafe Thiếu Link Rỗng',
        verified: true,
        price_per_cup_min_vnd: 800000,
        price_per_cup_max_vnd: 800000,
        source_url: '   ',
        observed_at: '2026-12-04',
      },
      {
        id: 'bad-null-url',
        name: 'Cafe Thiếu Link Null',
        verified: true,
        price_per_cup_min_vnd: 900000,
        price_per_cup_max_vnd: 900000,
        source_url: null,
        observed_at: '2026-12-04',
      },
      {
        id: 'bad-zero-price',
        name: 'Cafe Giá 0',
        verified: true,
        price_per_cup_min_vnd: 0,
        price_per_cup_max_vnd: 0,
        source_url: 'https://example.com/bad-5',
        observed_at: '2026-12-04',
      },
    ];

    const result = tinhQuyDoi(rows);
    const cafe = result.units.find((u) => u.unit === 'ly cà phê');

    assert.ok(cafe);
    assert.equal(cafe.n_samples, 3);
    assert.equal(cafe.price_vnd, 30000);
    assert.equal(cafe.min_vnd, 20000);
    assert.equal(cafe.max_vnd, 40000);
    assert.deepEqual(
      cafe.samples.map((s) => s.id),
      ['ok-1', 'ok-2', 'ok-3'],
    );
  });
});

describe('tinhQuyDoi — ca biên (dưới 3 mẫu vào khong_lam)', () => {
  test('chỉ có 2 mẫu hợp lệ thì đơn vị vào khong_lam, không vào units', () => {
    const rows = [
      {
        id: 'cf-a',
        name: 'Cafe 1',
        verified: true,
        price_per_cup_min_vnd: 20000,
        price_per_cup_max_vnd: 30000,
        source_url: 'https://example.com/cf-a',
        observed_at: '2026-12-10',
      },
      {
        id: 'cf-b',
        name: 'Cafe 2',
        verified: true,
        price_per_cup_min_vnd: 30000,
        price_per_cup_max_vnd: 40000,
        source_url: 'https://example.com/cf-b',
        observed_at: '2026-12-11',
      },
      {
        id: 'cf-c-invalid',
        name: 'Cafe 3 bị loại',
        verified: false,
        price_per_cup_min_vnd: 35000,
        price_per_cup_max_vnd: 45000,
        source_url: 'https://example.com/cf-c',
        observed_at: '2026-12-11',
      },
      {
        name: 'Mì Quảng A',
        verified: true,
        price_per_person_min_vnd: 25000,
        price_per_person_max_vnd: 30000,
        tags: ['bua_trua'],
        source_url: 'https://example.com/mq-a',
        observed_at: '2026-12-11',
      },
      {
        name: 'Mì Quảng B',
        verified: true,
        price_per_person_min_vnd: 30000,
        price_per_person_max_vnd: 35000,
        tags: ['bua_trua'],
        source_url: 'https://example.com/mq-b',
        observed_at: '2026-12-11',
      },
    ];

    const result = tinhQuyDoi(rows);

    assert.equal(
      result.units.find((u) => u.unit === 'ly cà phê'),
      undefined,
    );
    assert.equal(
      result.units.find((u) => u.unit === 'tô mì Quảng'),
      undefined,
    );

    const cafeSkip = result.khong_lam.find((k) => k.unit === 'ly cà phê');
    const miQuangSkip = result.khong_lam.find((k) => k.unit === 'tô mì Quảng');

    assert.ok(cafeSkip);
    assert.equal(cafeSkip.n_samples, 2);
    assert.equal(cafeSkip.min_required_samples, 3);

    assert.ok(miQuangSkip);
    assert.equal(miQuangSkip.n_samples, 2);
    assert.equal(miQuangSkip.min_required_samples, 3);
  });
});

describe('chonDonViQuyDoi — luật chọn đơn vị với S = 29.000, 142.000, 1.400.000', () => {
  const sampleUnits = [
    { unit: 'ổ bánh mì', price_vnd: 15000, n_samples: 3 },
    { unit: 'tô mì Quảng', price_vnd: 25000, n_samples: 3 },
    { unit: 'ly cà phê', price_vnd: 30000, n_samples: 17 },
    { unit: 'bữa trưa', price_vnd: 38000, n_samples: 31 },
    { unit: 'phần bánh tráng cuốn thịt heo', price_vnd: 79000, n_samples: 4 },
    { unit: 'bữa hải sản', price_vnd: 133000, n_samples: 4 },
  ];

  test('S = 29.000đ chọn đơn vị lớn nhất <= 29.000đ là tô mì Quảng (25.000đ) -> 1 tô mì Quảng', () => {
    const res = chonDonViQuyDoi(29000, sampleUnits);
    assert.equal(res.show_conversion, true);
    assert.equal(res.selected_unit, 'tô mì Quảng');
    assert.equal(res.quantity, 1);
    assert.equal(res.display, '1 tô mì Quảng');
  });

  test('S = 142.000đ chọn bữa hải sản (133.000đ) -> 1 bữa hải sản; và khi tối đa là bữa trưa (38.000đ) -> làm tròn xuống 3,5 bữa trưa', () => {
    const resFull = chonDonViQuyDoi(142000, sampleUnits);
    assert.equal(resFull.show_conversion, true);
    assert.equal(resFull.selected_unit, 'bữa hải sản');
    assert.equal(resFull.quantity, 1);
    assert.equal(resFull.display, '1 bữa hải sản');

    const basicUnits = sampleUnits.filter((u) => u.price_vnd <= 38000);
    const resBasic = chonDonViQuyDoi(142000, basicUnits);
    assert.equal(resBasic.show_conversion, true);
    assert.equal(resBasic.selected_unit, 'bữa trưa');
    assert.equal(resBasic.quantity, 3.5);
    assert.equal(resBasic.display, '3,5 bữa trưa');
  });

  test('S = 1.400.000đ ẩn quy đổi vì mọi đơn vị đều cho S / price_vnd > 5', () => {
    const res = chonDonViQuyDoi(1400000, sampleUnits);
    assert.equal(res.show_conversion, false);
    assert.equal(res.selected_unit, null);
    assert.equal(res.quantity, null);
    assert.equal(res.display, null);
  });

  test('S = 15.000đ ẩn quy đổi vì nhỏ hơn ngưỡng hiển thị 20.000đ', () => {
    const res = chonDonViQuyDoi(15000, sampleUnits);
    assert.equal(res.show_conversion, false);
    assert.equal(res.selected_unit, null);
  });
});

describe('kiểm tra tích hợp với 3 tệp dữ liệu Đà Nẵng nếu có sẵn trên đĩa', () => {
  const repoDataDir = path.resolve(__dirname, '../data/danang');
  const dataDir = fs.existsSync(path.join(repoDataDir, 'cafe_28.json'))
    ? repoDataDir
    : __dirname;
  const requiredFiles = ['cafe_28.json', 'quan_an_60.json', 'cafe_40_argon.json'];
  const hasAllDataFiles = requiredFiles.every((file) =>
    fs.existsSync(path.join(dataDir, file)),
  );

  test(
    'khớp số liệu 4 đơn vị cốt lõi và tổng số đơn vị trên dữ liệu thật',
    { skip: !hasAllDataFiles },
    () => {
      const rows = requiredFiles.flatMap((file) => {
        const raw = fs.readFileSync(path.join(dataDir, file), 'utf8').replace(/^\uFEFF/, '');
        return JSON.parse(raw);
      });

      const out = tinhQuyDoi(rows);
      const byName = new Map(out.units.map((u) => [u.unit, u]));

      assert.equal(out.units.length, 11);
      assert.equal(out.khong_lam.length, 7);

      assert.equal(byName.get('ly cà phê')?.n_samples, 17);
      assert.equal(byName.get('ly cà phê')?.price_vnd, 30000);
      assert.equal(byName.get('ly cà phê')?.oldest_observed_at, '2026-11-10');

      assert.equal(byName.get('tô mì Quảng')?.n_samples, 3);
      assert.equal(byName.get('tô mì Quảng')?.price_vnd, 25000);

      assert.equal(byName.get('bữa trưa')?.n_samples, 31);
      assert.equal(byName.get('bữa trưa')?.price_vnd, 38000);

      assert.equal(byName.get('ổ bánh mì')?.n_samples, 3);
      assert.equal(byName.get('ổ bánh mì')?.price_vnd, 15000);
    },
  );
});
