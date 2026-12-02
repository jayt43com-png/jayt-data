import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bestFinalPrice } from '../lib/best-final-price.mjs';

const RULES = JSON.parse(
  readFileSync(new URL('../fixtures/stacking-rules-test.json', import.meta.url), 'utf8') /* 02/12 TĐH: bản mẫu cố định; luật thật config/stacking-rules.json được cập nhật khi xác minh */
);

const BASE_NOW = '2026-12-01T10:00:00+07:00';

function makeItem(overrides = {}) {
  return {
    platform: 'Shopee',
    shopId: 'SHOP_A',
    categoryId: 'dien-thoai',
    priceVnd: 300000,
    shipFeeVnd: null,
    ...overrides,
  };
}

function makeVoucher(overrides = {}) {
  return {
    code: 'M1',
    scope: 'shop',
    scopeId: 'SHOP_A',
    type: 'fixed',
    value: 30000,
    capVnd: null,
    minSpendVnd: 0,
    expiresAt: '2026-12-31T23:59:59+07:00',
    remaining: 10,
    newOnly: false,
    window: null,
    ...overrides,
  };
}

function makeWallet(overrides = {}) {
  return {
    id: 'W1',
    needs: 'Ví X',
    platforms: ['Shopee'],
    type: 'fixed',
    value: 20000,
    capVnd: null,
    minSpendVnd: 0,
    tiers: null,
    ...overrides,
  };
}

function makeCtx(overrides = {}) {
  return {
    now: BASE_NOW,
    customer: 'old',
    ownedWallets: null,
    median30Vnd: null,
    extraItems: [],
    ...overrides,
  };
}

test('01. Giá 300.000 với mã shop 30K/300K còn 270.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ code: 'S30', scope: 'shop', value: 30000, minSpendVnd: 300000 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 270000);
  assert.equal(res.allowed_to_display, false);
  assert.equal(res.steps.length, 1);
  assert.deepEqual(res.steps[0], { loai: 'shop', ma: 'S30', bot: 30000 });
});

test('02. Giá 280.000 dưới ngưỡng 300.000 không áp mã', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 280000 }),
    [makeVoucher({ code: 'S30', value: 30000, minSpendVnd: 300000 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 280000);
  assert.deepEqual(res.steps, []);
});

test('03. Giá đúng bằng ngưỡng 300.000 (so sánh >=) áp được', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ code: 'S30_EQ', value: 30000, minSpendVnd: 300000 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 270000);
});

test('04. Mã có minSpendVnd = null không cộng, đưa vào maybe', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 200000 }),
    [makeVoucher({ code: 'S30_NULL', value: 30000, minSpendVnd: null })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 200000);
  assert.deepEqual(res.steps, []);
  assert.equal(res.maybe.length, 1);
  assert.equal(res.maybe[0].ma, 'S30_NULL');
});

test('05. Sau mã shop 30K còn 490.000 nên mã sàn 50K/500K không áp', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 520000 }),
    [
      makeVoucher({ code: 'S30', scope: 'shop', value: 30000, minSpendVnd: 300000 }),
      makeVoucher({ code: 'P50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 500000 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 490000);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].ma, 'S30');
});

test('06. Sau mã shop 10K còn 510.000 nên mã sàn 50K/500K áp được, còn 460.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 520000 }),
    [
      makeVoucher({ code: 'S10', scope: 'shop', value: 10000, minSpendVnd: 300000 }),
      makeVoucher({ code: 'P50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 500000 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 460000);
  assert.equal(res.steps.length, 2);
});

test('07. Mã đã hết hạn không áp', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 400000 }),
    [makeVoucher({ code: 'EXP', value: 30000, minSpendVnd: 0, expiresAt: '2026-12-01T09:59:59+07:00' })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 400000);
  assert.deepEqual(res.steps, []);
  assert.deepEqual(res.maybe, []);
});

test('08. Mã có remaining = 0 không áp', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 400000 }),
    [makeVoucher({ code: 'ZERO', value: 30000, minSpendVnd: 0, remaining: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 400000);
  assert.deepEqual(res.steps, []);
});

test('09. Mã phần trăm 10% trần 50K trên giá 1.000.000 chạm trần còn 950.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 1000000 }),
    [makeVoucher({ code: 'P10', scope: 'platform', scopeId: null, type: 'percent', value: 10, capVnd: 50000, minSpendVnd: 100000 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 950000);
});

test('10. Mã phần trăm 10% trần 50K trên giá 300.000 dưới trần còn 270.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ code: 'P10', scope: 'platform', scopeId: null, type: 'percent', value: 10, capVnd: 50000, minSpendVnd: 100000 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 270000);
});

test('11. Mã phần trăm 10% trần 50K trên giá 500.000 đúng bằng trần còn 450.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 500000 }),
    [makeVoucher({ code: 'P10', scope: 'platform', scopeId: null, type: 'percent', value: 10, capVnd: 50000, minSpendVnd: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 450000);
});

test('12. Mã % tính trên giá sau mã shop: 1.000.000 - 100K -> 900.000, trừ 10% còn 810.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 1000000 }),
    [
      makeVoucher({ code: 'S100', scope: 'shop', value: 100000, minSpendVnd: 500000 }),
      makeVoucher({ code: 'P10', scope: 'platform', scopeId: null, type: 'percent', value: 10, capVnd: 200000, minSpendVnd: 0 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 810000);
});

test('13. Mã % có capVnd = null không cộng, đưa vào maybe', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 400000 }),
    [makeVoucher({ code: 'P10_NULL', scope: 'platform', scopeId: null, type: 'percent', value: 10, capVnd: null, minSpendVnd: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 400000);
  assert.equal(res.maybe.length, 1);
  assert.equal(res.maybe[0].ma, 'P10_NULL');
});

test('14. Làm tròn xuống đồng nguyên: 199.990 * 15% = 29.998,5 -> trừ 29.998 còn 169.992', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 199990 }),
    [makeVoucher({ code: 'P15', scope: 'platform', scopeId: null, type: 'percent', value: 15, capVnd: 40000, minSpendVnd: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 169992);
  assert.equal(res.steps[0].bot, 29998);
});

test('15. Giá cuối không âm khi mã giảm lớn hơn giá món', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 80000 }),
    [makeVoucher({ code: 'S100', scope: 'shop', value: 100000, minSpendVnd: 50000 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 0);
  assert.equal(res.steps[0].bot, 80000);
});

test('16. Shopee chỉ chọn 1 mã shop giảm nhiều nhất (30K thay vì 20K)', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 400000 }),
    [
      makeVoucher({ code: 'S20', scope: 'shop', value: 20000, minSpendVnd: 0 }),
      makeVoucher({ code: 'S30', scope: 'shop', value: 30000, minSpendVnd: 0 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 370000);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].ma, 'S30');
});

test('17. Shopee ghép đủ 3 loại: shop + sàn + freeship còn 325.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 400000, shipFeeVnd: 25000 }),
    [
      makeVoucher({ code: 'S20', scope: 'shop', value: 20000, minSpendVnd: 300000 }),
      makeVoucher({ code: 'P40', scope: 'platform', scopeId: null, value: 40000, minSpendVnd: 350000 }),
      makeVoucher({ code: 'FS15', scope: 'freeship', scopeId: null, value: 15000, minSpendVnd: 0 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 325000);
  assert.equal(res.steps.length, 3);
  assert.deepEqual(res.steps.map((s) => s.ma), ['S20', 'P40', 'FS15']);
});

test('18. Freeship chặn theo shipFeeVnd (15K), và khi ship = null thì đưa vào maybe', () => {
  const fsCoupons = [
    makeVoucher({ code: 'FS10', scope: 'freeship', scopeId: null, value: 10000, minSpendVnd: 0 }),
    makeVoucher({ code: 'FS20', scope: 'freeship', scopeId: null, value: 20000, minSpendVnd: 0 }),
  ];

  const withShip = bestFinalPrice(
    makeItem({ priceVnd: 200000, shipFeeVnd: 15000 }),
    fsCoupons,
    [],
    RULES,
    makeCtx()
  );
  assert.equal(withShip.priceVnd, 185000);
  assert.equal(withShip.steps[0].ma, 'FS20');
  assert.equal(withShip.steps[0].bot, 15000);

  const withoutShip = bestFinalPrice(
    makeItem({ priceVnd: 200000, shipFeeVnd: null }),
    fsCoupons,
    [],
    RULES,
    makeCtx()
  );
  assert.equal(withoutShip.priceVnd, 200000);
  assert.deepEqual(withoutShip.steps, []);
  assert.equal(withoutShip.maybe.length, 2);
});

test('19. Lazada: Bonus tính cùng nhóm platform nên chỉ lấy P 30K (cùng S 20K còn 250.000)', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'Lazada', priceVnd: 300000 }),
    [
      makeVoucher({ code: 'S20', scope: 'shop', value: 20000, minSpendVnd: 0 }),
      makeVoucher({ code: 'P30', scope: 'platform', scopeId: null, value: 30000, minSpendVnd: 0 }),
      makeVoucher({ code: 'BONUS25', scope: 'bonus', scopeId: null, value: 25000, minSpendVnd: 0 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 250000);
  assert.equal(res.allowed_to_display, false);
  assert.deepEqual(res.steps.map((s) => s.ma), ['S20', 'P30']);
});

test('20. Tiki: tối đa 1 mã (maxAny=1), chọn mã 40K thay vì 25K', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'Tiki', priceVnd: 500000 }),
    [
      makeVoucher({ code: 'T40', scope: 'platform', scopeId: null, value: 40000, minSpendVnd: 0 }),
      makeVoucher({ code: 'T25', scope: 'shop', value: 25000, minSpendVnd: 0 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 460000);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].ma, 'T40');
});

test('21. Tiki: ghép 1 mã 40K và ví X 20K/200K còn 440.000, ghi needs', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'Tiki', priceVnd: 500000 }),
    [makeVoucher({ code: 'T40', scope: 'platform', scopeId: null, value: 40000, minSpendVnd: 0 })],
    [makeWallet({ id: 'VI_X', needs: 'ví X', platforms: ['Tiki'], value: 20000, minSpendVnd: 200000 })],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 440000);
  assert.deepEqual(res.needs, ['ví X']);
});

test('22. Lazada không áp ưu đãi ví chỉ dành cho Shopee', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'Lazada', priceVnd: 300000 }),
    [],
    [makeWallet({ id: 'SPP', needs: 'ShopeePay', platforms: ['Shopee'], value: 10000, minSpendVnd: 0 })],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 300000);
  assert.deepEqual(res.needs, []);
});

test('23. Ưu đãi ALL_VIA_GATEWAY áp được cho mọi sàn cho phép ví', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'Shopee', priceVnd: 300000 }),
    [],
    [makeWallet({ id: 'GW_G', needs: 'cổng G', platforms: 'ALL_VIA_GATEWAY', value: 15000, minSpendVnd: 0 })],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 285000);
  assert.deepEqual(res.needs, ['cổng G']);
});

test('24. Mã shop khác shopId không áp', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000, shopId: 'A' }),
    [makeVoucher({ code: 'SB', scope: 'shop', scopeId: 'B', value: 30000, minSpendVnd: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 300000);
  assert.deepEqual(res.steps, []);
});

test('25. Mã sàn chỉ áp ngành điện thoại không áp cho món ẩm thực', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000, categoryId: 'am-thuc' }),
    [makeVoucher({ code: 'P_DT', scope: 'platform', scopeId: 'dien-thoai', value: 30000, minSpendVnd: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 300000);
  assert.deepEqual(res.steps, []);
});

test('26. Mã sàn toàn sàn (scopeId = null) áp cho mọi ngành', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000, categoryId: 'am-thuc' }),
    [makeVoucher({ code: 'P_ALL', scope: 'platform', scopeId: null, value: 20000, minSpendVnd: 0 })],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 280000);
});

test('27. Hai mã cùng mức giảm 30K: ưu tiên mã ngưỡng thấp hơn (0 thay vì 200K)', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 500000 }),
    [
      makeVoucher({ code: 'S30_200', scope: 'shop', value: 30000, minSpendVnd: 200000 }),
      makeVoucher({ code: 'S30_0', scope: 'shop', value: 30000, minSpendVnd: 0 }),
    ],
    [],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 470000);
  assert.equal(res.steps[0].ma, 'S30_0');
});

test('28. Mã newOnly: áp cho new, bỏ qua cho old, đưa vào maybe cho null', () => {
  const v = [makeVoucher({ code: 'NEW30', value: 30000, minSpendVnd: 100000, newOnly: true })];

  const rNew = bestFinalPrice(makeItem({ priceVnd: 300000 }), v, [], RULES, makeCtx({ customer: 'new' }));
  assert.equal(rNew.priceVnd, 270000);

  const rOld = bestFinalPrice(makeItem({ priceVnd: 300000 }), v, [], RULES, makeCtx({ customer: 'old' }));
  assert.equal(rOld.priceVnd, 300000);
  assert.deepEqual(rOld.maybe, []);

  const rNull = bestFinalPrice(makeItem({ priceVnd: 300000 }), v, [], RULES, makeCtx({ customer: null }));
  assert.equal(rNull.priceVnd, 300000);
  assert.equal(rNull.maybe.length, 1);
  assert.equal(rNull.maybe[0].ma, 'NEW30');
});

test('29. Khung giờ 0h-2h áp được khi now là 01:00 giờ Việt Nam', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ code: 'FLASH20', value: 20000, minSpendVnd: 0, window: { fromHour: 0, toHour: 2 } })],
    [],
    RULES,
    makeCtx({ now: '2026-12-01T01:00:00+07:00' })
  );
  assert.equal(res.priceVnd, 280000);
});

test('30. Khung giờ 0h-2h không áp lúc 10:00 và ghi "từ 0h" vào maybe', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ code: 'FLASH20', value: 20000, minSpendVnd: 0, window: { fromHour: 0, toHour: 2 } })],
    [],
    RULES,
    makeCtx({ now: '2026-12-01T10:00:00+07:00' })
  );
  assert.equal(res.priceVnd, 300000);
  assert.equal(res.maybe.length, 1);
  assert.equal(res.maybe[0].ghiChu, 'từ 0h');
});

test('31. Khung giờ [0, 2) không áp tại đúng 02:00', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ code: 'FLASH20', value: 20000, minSpendVnd: 0, window: { fromHour: 0, toHour: 2 } })],
    [],
    RULES,
    makeCtx({ now: '2026-12-01T02:00:00+07:00' })
  );
  assert.equal(res.priceVnd, 300000);
  assert.equal(res.maybe.length, 1);
  assert.equal(res.maybe[0].ghiChu, 'từ 0h');
});

test('32. Thẻ có bậc: giá 700.000 đạt bậc >=500K giảm 50K còn 650.000', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 700000 }),
    [],
    [
      makeWallet({
        id: 'THE_A',
        needs: 'Thẻ A',
        platforms: ['Shopee'],
        value: null,
        minSpendVnd: null,
        tiers: [
          { minSpendVnd: 500000, value: 50000 },
          { minSpendVnd: 1000000, value: 100000 },
        ],
      }),
    ],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 650000);
  assert.deepEqual(res.needs, ['Thẻ A']);
});

test('33. Thẻ "giảm đến 100K" không ghi bậc: không cộng, đưa vào maybe', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 700000 }),
    [],
    [
      makeWallet({
        id: 'THE_UPTO',
        needs: 'Thẻ B',
        platforms: ['Shopee'],
        type: 'up_to',
        upTo: true,
        value: 100000,
        minSpendVnd: 0,
        tiers: null,
      }),
    ],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 700000);
  assert.deepEqual(res.needs, []);
  assert.equal(res.maybe.length, 1);
  assert.equal(res.maybe[0].ma, 'Thẻ B');
});

test('34. Ví so ngưỡng sau mã shop: 200K - 20K = 180K < 200K nên ví không áp', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 200000 }),
    [makeVoucher({ code: 'S20', scope: 'shop', value: 20000, minSpendVnd: 0 })],
    [makeWallet({ id: 'W10', needs: 'Ví Z', platforms: ['Shopee'], value: 10000, minSpendVnd: 200000 })],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 180000);
  assert.deepEqual(res.needs, []);
});

test('35. Khách chỉ có ownedWallets = [Thẻ Y] không cộng ưu đãi cần ShopeePay', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 300000 }),
    [],
    [makeWallet({ id: 'SPP', needs: 'ShopeePay', platforms: ['Shopee'], value: 20000, minSpendVnd: 0 })],
    RULES,
    makeCtx({ ownedWallets: ['Thẻ Y'] })
  );
  assert.equal(res.priceVnd, 300000);
  assert.deepEqual(res.needs, []);
});

test('36. Giá niêm yết đúng 1,3x median30 (260K / 200K) -> anchorUsed = true', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 200000, listPriceVnd: 260000 }),
    [],
    [],
    RULES,
    makeCtx({ median30Vnd: 200000 })
  );
  assert.equal(res.anchorUsed, true);
});

test('37. Giá niêm yết vượt 1,3x median30 (261K / 200K) -> anchorUsed = false, giá cuối không đổi', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 200000, listPriceVnd: 261000 }),
    [],
    [],
    RULES,
    makeCtx({ median30Vnd: 200000 })
  );
  assert.equal(res.anchorUsed, false);
  assert.equal(res.priceVnd, 200000);
});

test('38. Gợi ý hint khi mua thêm món X 25K giúp tổng giỏ 275K < 280K', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 280000 }),
    [makeVoucher({ code: 'S30', scope: 'shop', value: 30000, minSpendVnd: 300000 })],
    [],
    RULES,
    makeCtx({
      extraItems: [{ id: 'X', name: 'Món X', shopId: 'SHOP_A', priceVnd: 25000 }],
    })
  );
  assert.equal(res.priceVnd, 280000);
  assert.ok(res.hint !== null);
  assert.equal(res.hint.cartPriceVnd, 275000);
  assert.equal(res.hint.savedVnd, 5000);
  assert.equal(res.hint.addPriceVnd, 25000);
});

test('39. Không gợi ý hint khi tổng giỏ 295K > 280K', () => {
  const res = bestFinalPrice(
    makeItem({ priceVnd: 280000 }),
    [makeVoucher({ code: 'S10', scope: 'shop', value: 10000, minSpendVnd: 300000 })],
    [],
    RULES,
    makeCtx({
      extraItems: [{ id: 'X', name: 'Món X', shopId: 'SHOP_A', priceVnd: 25000 }],
    })
  );
  assert.equal(res.priceVnd, 280000);
  assert.equal(res.hint, null);
});

test('40. Giá null, 0 hoặc NaN trả về null', () => {
  assert.equal(bestFinalPrice(makeItem({ priceVnd: null }), [], [], RULES, makeCtx()), null);
  assert.equal(bestFinalPrice(makeItem({ priceVnd: 0 }), [], [], RULES, makeCtx()), null);
  assert.equal(bestFinalPrice(makeItem({ priceVnd: Number.NaN }), [], [], RULES, makeCtx()), null);
});

test('41. TikTok: tối đa 1 mã (maxAny=1), không cộng ví (walletOffer=false), chặn hiển thị', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'TikTok', priceVnd: 400000 }),
    [
      makeVoucher({ code: 'TT30', scope: 'platform', scopeId: null, value: 30000, minSpendVnd: 0 }),
      makeVoucher({ code: 'TT20', scope: 'shop', value: 20000, minSpendVnd: 0 }),
    ],
    [makeWallet({ id: 'W_TT', needs: 'Ví TikTok', platforms: ['TikTok'], value: 50000, minSpendVnd: 0 })],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 370000);
  assert.equal(res.steps.length, 1);
  assert.equal(res.steps[0].ma, 'TT30');
  assert.deepEqual(res.needs, []);
  assert.equal(res.allowed_to_display, false);
});

test('42. CellphoneS: tối đa 1 mã (maxAny=1) ghép ví 100K, chặn hiển thị vì verified=false', () => {
  const res = bestFinalPrice(
    makeItem({ platform: 'CellphoneS', priceVnd: 1000000 }),
    [
      makeVoucher({ code: 'CPS50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 0 }),
      makeVoucher({ code: 'CPS30', scope: 'shop', value: 30000, minSpendVnd: 0 }),
    ],
    [makeWallet({ id: 'THE_CPS', needs: 'Thẻ CPS', platforms: ['CellphoneS'], value: 100000, minSpendVnd: 500000 })],
    RULES,
    makeCtx()
  );
  assert.equal(res.priceVnd, 850000);
  assert.equal(res.steps.length, 2);
  assert.deepEqual(res.needs, ['Thẻ CPS']);
  assert.equal(res.allowed_to_display, false);
});

test('43. Chặn hiển thị 100% khi verified !== true trên cả 5 sàn và các giá trị không phải boolean true', () => {
  const platforms = ['Shopee', 'Lazada', 'Tiki', 'CellphoneS', 'TikTok'];
  for (const platform of platforms) {
    assert.equal(RULES.platforms[platform].verified, false);
    const res = bestFinalPrice(makeItem({ platform, priceVnd: 300000 }), [], [], RULES, makeCtx());
    assert.equal(res.allowed_to_display, false, `Phải chặn hiển thị trên ${platform}`);
  }

  for (const fakeVerified of [false, null, undefined, 'true', 1, 'yes']) {
    const fakeRules = {
      Shopee: { ...RULES.platforms.Shopee, verified: fakeVerified },
    };
    const res = bestFinalPrice(makeItem({ platform: 'Shopee' }), [], [], fakeRules, makeCtx());
    assert.equal(res.allowed_to_display, false);
  }

  const missingPlatformRes = bestFinalPrice(makeItem({ platform: 'SanLa' }), [], [], RULES, makeCtx());
  assert.equal(missingPlatformRes.allowed_to_display, false);

  const nullRulesRes = bestFinalPrice(makeItem({ platform: 'Shopee' }), [], [], null, makeCtx());
  assert.equal(nullRulesRes.allowed_to_display, false);
});

test('44. Chỉ cho phép allowed_to_display = true khi verified === true (cả 2 dạng cấu trúc rules)', () => {
  const wrappedVerified = {
    platforms: {
      Shopee: { ...RULES.platforms.Shopee, verified: true },
    },
  };
  const directVerified = {
    Shopee: { ...RULES.platforms.Shopee, verified: true },
  };

  const r1 = bestFinalPrice(makeItem({ platform: 'Shopee' }), [], [], wrappedVerified, makeCtx());
  const r2 = bestFinalPrice(makeItem({ platform: 'Shopee' }), [], [], directVerified, makeCtx());
  assert.equal(r1.allowed_to_display, true);
  assert.equal(r2.allowed_to_display, true);
});

test('45. Dữ liệu null, âm, Infinity và phần tử rác không gây lỗi và không tạo giá âm', () => {
  assert.equal(bestFinalPrice(null, [], [], RULES, makeCtx()), null);
  assert.equal(bestFinalPrice(undefined, [], [], RULES, makeCtx()), null);
  assert.equal(bestFinalPrice(makeItem({ priceVnd: -50000 }), [], [], RULES, makeCtx()), null);
  assert.equal(bestFinalPrice(makeItem({ priceVnd: Number.POSITIVE_INFINITY }), [], [], RULES, makeCtx()), null);

  const res = bestFinalPrice(
    makeItem({ priceVnd: 200000, shipFeeVnd: -10000 }),
    [
      null,
      undefined,
      makeVoucher({ code: 'NEG_VAL', value: -50000, minSpendVnd: 0 }),
      makeVoucher({ code: 'NEG_MIN', value: 20000, minSpendVnd: -100 }),
      makeVoucher({ code: 'FS_NEG_SHIP', scope: 'freeship', scopeId: null, value: 15000, minSpendVnd: 0 }),
    ],
    [null, makeWallet({ value: -10000, minSpendVnd: 0 })],
    RULES,
    null
  );
  assert.equal(res.priceVnd, 200000);
  assert.deepEqual(res.steps, []);
  assert.equal(res.allowed_to_display, false);

  const minimalRes = bestFinalPrice(makeItem({ priceVnd: 150000 }), null, undefined, RULES);
  assert.equal(minimalRes.priceVnd, 150000);
  assert.equal(minimalRes.allowed_to_display, false);
});
