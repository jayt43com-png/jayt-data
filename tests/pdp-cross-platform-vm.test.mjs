import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCrossPlatformCompare,
  formatVnd,
} from '../lib/pdp-cross-platform-vm.mjs';

test('01. item null/undefined/rỗng hoặc chỉ có giá tầng ngoài -> visible: false, không bịa sàn', () => {
  assert.deepStrictEqual(buildCrossPlatformCompare(null), { visible: false, rows: [] });
  assert.deepStrictEqual(buildCrossPlatformCompare(undefined), { visible: false, rows: [] });
  assert.deepStrictEqual(buildCrossPlatformCompare({}), { visible: false, rows: [] });
  assert.deepStrictEqual(
    buildCrossPlatformCompare({
      platform: 'shopee',
      price: 199000,
      url: '/go/sp-only',
    }),
    { visible: false, rows: [] }
  );
});

test('02. 0 sàn trong price_by_platform và crossPlatform -> visible: false', () => {
  assert.deepStrictEqual(
    buildCrossPlatformCompare({ price_by_platform: {}, crossPlatform: [] }),
    { visible: false, rows: [] }
  );
});

test('03. 1 sàn hợp lệ (object map hoặc mảng) -> visible: false', () => {
  assert.deepStrictEqual(
    buildCrossPlatformCompare({
      price_by_platform: {
        shopee: { price: 199000, url: '/go/sp-1' },
      },
    }),
    { visible: false, rows: [] }
  );

  assert.deepStrictEqual(
    buildCrossPlatformCompare({
      crossPlatform: [{ platform: 'Lazada', price: 229000, url: '/go/lz-1', verified: true }],
    }),
    { visible: false, rows: [] }
  );
});

test('04. 2 sàn thật trong price_by_platform -> visible: true, sắp xếp tăng dần, đúng savingVnd', () => {
  const vm = buildCrossPlatformCompare({
    price_by_platform: {
      lazada: { price: 249000, url: '/go/lz-1' },
      shopee: { price: 199000, url: '/go/sp-1' },
    },
  });

  assert.equal(vm.visible, true);
  assert.equal(vm.cheapestPlatform, 'shopee');
  assert.equal(vm.cheapestPlatformLabel, 'Shopee');
  assert.equal(vm.savingVnd, 50000);
  assert.equal(vm.savingPct, 20);
  assert.equal(vm.rows.length, 2);

  assert.equal(vm.rows[0].platform, 'shopee');
  assert.equal(vm.rows[0].price, 199000);
  assert.equal(vm.rows[0].priceText, '199.000đ');
  assert.equal(vm.rows[0].isCheapest, true);
  assert.equal(vm.rows[0].badge, 'Rẻ nhất');
  assert.equal(vm.rows[0].diffFromCheapestVnd, 0);
  assert.equal(vm.rows[0].diffText, '');

  assert.equal(vm.rows[1].platform, 'lazada');
  assert.equal(vm.rows[1].price, 249000);
  assert.equal(vm.rows[1].isCheapest, false);
  assert.equal(vm.rows[1].badge, '');
  assert.equal(vm.rows[1].diffFromCheapestVnd, 50000);
  assert.equal(vm.rows[1].diffFromCheapestPct, 25);
  assert.equal(vm.rows[1].diffText, '+50.000đ (+25%)');
});

test('05. 3 sàn thật chưa sắp xếp -> sắp xếp tăng dần và tính đúng chênh lệch từng dòng', () => {
  const vm = buildCrossPlatformCompare({
    price_by_platform: {
      tiki: { price: 250000, url: '/go/tk-1' },
      lazada: { price: 220000, url: '/go/lz-1' },
      shopee: { price: 200000, url: '/go/sp-1' },
    },
  });

  assert.equal(vm.visible, true);
  assert.deepStrictEqual(
    vm.rows.map((r) => r.platform),
    ['shopee', 'lazada', 'tiki']
  );
  assert.deepStrictEqual(
    vm.rows.map((r) => r.price),
    [200000, 220000, 250000]
  );
  assert.equal(vm.cheapestPlatform, 'shopee');
  assert.equal(vm.savingVnd, 50000);
  assert.equal(vm.savingPct, 20);
  assert.equal(vm.rows[0].badge, 'Rẻ nhất');
  assert.equal(vm.rows[1].badge, '');
  assert.equal(vm.rows[2].badge, '');
  assert.equal(vm.rows[1].diffText, '+20.000đ (+10%)');
  assert.equal(vm.rows[2].diffText, '+50.000đ (+25%)');
});

test('06. crossPlatform dạng mảng đã xác minh hỗ trợ cả link /go/ và link nguồn https', () => {
  const vm = buildCrossPlatformCompare({
    crossPlatform: [
      {
        platform: 'Tiki',
        price: 215000,
        url: 'https://tiki.vn/san-pham-p123.html',
        verified: true,
      },
      {
        platform: 'TikTok Shop',
        price: 185000,
        go_url: '/go/tt-1',
        url: 'https://shop.tiktok.com/p/1',
        verified: true,
      },
    ],
  });

  assert.equal(vm.visible, true);
  assert.equal(vm.cheapestPlatform, 'tiktok');
  assert.equal(vm.savingVnd, 30000);
  assert.equal(vm.rows[0].url, '/go/tt-1');
  assert.equal(vm.rows[0].isGoLink, true);
  assert.equal(vm.rows[1].url, 'https://tiki.vn/san-pham-p123.html');
  assert.equal(vm.rows[1].isGoLink, false);
});

test('07. loại sạch giá 0, giá âm, NaN, Infinity, chuỗi sai định dạng', () => {
  const vmHidden = buildCrossPlatformCompare({
    price_by_platform: {
      shopee: { price: 199000, url: '/go/sp-1' },
      lazada: { price: 0, url: '/go/lz-1' },
      tiki: { price: -15000, url: '/go/tk-1' },
      sendo: { price: Number.NaN, url: '/go/sd-1' },
      hasaki: { price: Number.POSITIVE_INFINITY, url: '/go/hk-1' },
      fptshop: { price: '199.000', url: '/go/fpt-1' },
    },
  });

  assert.deepStrictEqual(vmHidden, { visible: false, rows: [] });

  const vmValid = buildCrossPlatformCompare({
    price_by_platform: {
      shopee: { price: '199000', url: '/go/sp-1' },
      lazada: { price: 219000, url: '/go/lz-1' },
      tiki: { price: -1, url: '/go/tk-1' },
    },
  });

  assert.equal(vmValid.visible, true);
  assert.equal(vmValid.rows.length, 2);
  assert.equal(vmValid.savingVnd, 20000);
});

test('08. loại sạch mục thiếu link, link rỗng, link độc hại hoặc map giá trần không có link', () => {
  assert.deepStrictEqual(
    buildCrossPlatformCompare({
      price_by_platform: {
        shopee: 199000,
        lazada: 229000,
      },
    }),
    { visible: false, rows: [] }
  );

  assert.deepStrictEqual(
    buildCrossPlatformCompare({
      crossPlatform: [
        { platform: 'Shopee', price: 199000, url: '/go/sp-ok' },
        { platform: 'Lazada', price: 210000, url: '/go/' },
        { platform: 'Tiki', price: 220000, url: '/go/../secret' },
        { platform: 'Sendo', price: 230000, url: 'javascript:alert(1)' },
        { platform: 'Hasaki', price: 240000, url: '//evil.example/x' },
        { platform: 'FPT Shop', price: 250000, url: '' },
      ],
    }),
    { visible: false, rows: [] }
  );
});

test('09. trùng sàn (khác hoa thường hoặc biến thể tên sàn) chỉ còn 1 sàn -> visible: false', () => {
  const vm = buildCrossPlatformCompare({
    crossPlatform: [
      { platform: 'Shopee', price: 199000, url: '/go/sp-1' },
      { platform: 'shopee.vn', price: 205000, url: '/go/sp-2' },
      { platform: 'Shopee Mall', price: 210000, url: '/go/sp-3' },
    ],
  });

  assert.deepStrictEqual(vm, { visible: false, rows: [] });
});

test('10. trùng sàn đi kèm sàn khác -> gộp giữ giá thấp nhất và ưu tiên link /go/ khi bằng giá', () => {
  const vm = buildCrossPlatformCompare({
    crossPlatform: [
      { platform: 'Shopee', price: 215000, url: '/go/sp-high' },
      { platform: 'shopee.vn', price: 195000, url: 'https://shopee.vn/item-1' },
      { platform: 'Shopee Mall', price: 195000, url: '/go/sp-best' },
      { platform: 'Lazada', price: 225000, url: '/go/lz-1' },
    ],
  });

  assert.equal(vm.visible, true);
  assert.equal(vm.rows.length, 2);
  assert.equal(vm.rows[0].platform, 'shopee');
  assert.equal(vm.rows[0].price, 195000);
  assert.equal(vm.rows[0].url, '/go/sp-best');
  assert.equal(vm.rows[0].isGoLink, true);
  assert.equal(vm.rows[1].platform, 'lazada');
  assert.equal(vm.savingVnd, 30000);
});

test('11. loại bỏ mục chưa xác minh, ước tính, giả lập hoặc hết hàng', () => {
  const vm = buildCrossPlatformCompare({
    crossPlatform: [
      { platform: 'Shopee', price: 199000, url: '/go/sp-1', verified: true },
      { platform: 'Lazada', price: 210000, url: '/go/lz-1', verified: false },
      { platform: 'Tiki', price: 220000, url: '/go/tk-1', estimated: true },
      { platform: 'Sendo', price: 230000, url: '/go/sd-1', mock: true },
      { platform: 'Hasaki', price: 240000, url: '/go/hk-1', available: false },
      { platform: 'FPT Shop', price: 250000, url: '/go/fpt-1', status: 'OUT_OF_STOCK' },
    ],
  });

  assert.deepStrictEqual(vm, { visible: false, rows: [] });
});

test('12. hai sàn bằng giá -> visible: true, savingVnd: 0, gắn nhãn Đồng giá trung thực', () => {
  const vm = buildCrossPlatformCompare({
    price_by_platform: {
      shopee: { price: 200000, url: '/go/sp-1' },
      lazada: { price: 200000, url: '/go/lz-1' },
    },
  });

  assert.equal(vm.visible, true);
  assert.equal(vm.savingVnd, 0);
  assert.equal(vm.savingPct, 0);
  assert.equal(vm.rows.length, 2);
  assert.equal(vm.rows[0].badge, 'Đồng giá');
  assert.equal(vm.rows[1].badge, 'Đồng giá');
  assert.equal(vm.rows[0].diffText, '');
  assert.equal(vm.rows[1].diffText, '');
  assert.equal(vm.summaryText, 'Giá ngang nhau giữa các sàn đang có');
});

test('13. tiền luôn đứng trước phần trăm và formatVnd chuẩn dấu chấm tiếng Việt', () => {
  assert.equal(formatVnd(199000), '199.000đ');
  assert.equal(formatVnd(1250000), '1.250.000đ');

  const vm = buildCrossPlatformCompare({
    price_by_platform: {
      shopee: { price: 200000, url: '/go/sp-1' },
      lazada: { price: 220000, url: '/go/lz-1' },
      tiki: { price: 250000, url: '/go/tk-1' },
    },
  });

  assert.ok(vm.summaryText.indexOf('đ') > -1);
  assert.ok(vm.summaryText.indexOf('%') > vm.summaryText.indexOf('đ'));

  for (const row of vm.rows.slice(1)) {
    assert.ok(row.diffText.indexOf('đ') > -1);
    assert.ok(row.diffText.indexOf('%') > row.diffText.indexOf('đ'));
  }
});

test('14. tuân thủ ngôn từ: tiếng Việt có dấu, 0 dấu chấm than, 0 cụm hoa hồng', () => {
  const vm = buildCrossPlatformCompare({
    crossPlatform: [
      { platform: 'Shopee', price: 250000, url: '/go/sp-1' },
      { platform: 'GearVN!', price: 300000, url: '/go/gv-1' },
    ],
  });

  const userFacingStrings = [
    vm.headingText,
    vm.summaryText,
    vm.cheapestPlatformLabel,
    ...vm.rows.flatMap((r) => [
      r.platformLabel,
      r.priceText,
      r.badge,
      r.diffText,
      r.ctaText,
    ]),
  ];

  for (const text of userFacingStrings) {
    assert.equal(text.includes('!'), false, `Không được có dấu chấm than: ${text}`);
    const normalized = text
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    assert.equal(
      /hoa\s*hong/.test(normalized),
      false,
      `Không được có từ cấm: ${text}`
    );
  }

  assert.equal(vm.headingText, 'So sánh giá theo sàn');
  assert.equal(vm.rows[0].badge, 'Rẻ nhất');
});

test('15. hàm thuần không làm biến đổi dữ liệu đầu vào', () => {
  const input = {
    price_by_platform: {
      tiki: { price: 250000, url: '/go/tk-1' },
      shopee: { price: 199000, url: '/go/sp-1' },
    },
    crossPlatform: [
      { platform: 'Lazada', price: 220000, url: '/go/lz-1', verified: true },
    ],
  };
  const snapshot = JSON.stringify(input);

  const vm = buildCrossPlatformCompare(input);
  assert.equal(vm.visible, true);
  assert.equal(vm.rows.length, 3);
  assert.equal(JSON.stringify(input), snapshot);
});
