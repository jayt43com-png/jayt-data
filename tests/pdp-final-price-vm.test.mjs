import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildPdpFinalPriceView, formatVnd } from '../lib/pdp-final-price-vm.mjs';

const RULES = JSON.parse(
  readFileSync(new URL('../fixtures/stacking-rules-test.json', import.meta.url), 'utf8') /* 02/12 TĐH: fixture cố định; config thật đã có Shopee verified (d4e7aab5) */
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
    code: 'S30',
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

function makeVerifiedRules(platform = 'Shopee', wrapped = true) {
  const rule = { ...RULES.platforms[platform], verified: true };
  return wrapped ? { platforms: { [platform]: rule } } : { [platform]: rule };
}

function deepFreeze(obj) {
  if (!obj || typeof obj !== 'object') return obj;
  Object.freeze(obj);
  for (const key of Object.keys(obj)) {
    deepFreeze(obj[key]);
  }
  return obj;
}

test('01. Cả 5 sàn trong config/stacking-rules.json (verified:false) luôn trả visible:false và không rò giá cuối', () => {
  const platforms = ['Shopee', 'Lazada', 'Tiki', 'CellphoneS', 'TikTok'];
  for (const platform of platforms) {
    assert.equal(RULES.platforms[platform].verified, false);
    const vm = buildPdpFinalPriceView(
      makeItem({ platform, priceVnd: 400000 }),
      [makeVoucher({ code: 'V50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 0 })],
      [makeWallet({ platforms: [platform], value: 20000 })],
      RULES,
      makeCtx()
    );
    assert.deepEqual(vm, { visible: false, reason: 'UNVERIFIED_STACKING_RULES' });
    assert.equal('finalPriceVnd' in vm, false);
    assert.equal('savingsText' in vm, false);
  }
});

test('02. Mọi giá trị verified không phải boolean true, thiếu sàn, key prototype hoặc rules null đều bị chặn cứng', () => {
  const voucher = [makeVoucher({ value: 30000 })];

  for (const fakeVerified of [false, null, undefined, 'true', 1, 'yes', {}]) {
    const fakeRules = {
      Shopee: { ...RULES.platforms.Shopee, verified: fakeVerified },
    };
    const vm = buildPdpFinalPriceView(makeItem(), voucher, [], fakeRules, makeCtx());
    assert.deepEqual(vm, { visible: false, reason: 'UNVERIFIED_STACKING_RULES' });
  }

  assert.deepEqual(
    buildPdpFinalPriceView(makeItem({ platform: 'SanLa' }), voucher, [], RULES, makeCtx()),
    { visible: false, reason: 'UNVERIFIED_STACKING_RULES' }
  );
  assert.deepEqual(
    buildPdpFinalPriceView(makeItem({ platform: 'toString' }), voucher, [], makeVerifiedRules(), makeCtx()),
    { visible: false, reason: 'UNVERIFIED_STACKING_RULES' }
  );
  assert.deepEqual(
    buildPdpFinalPriceView(makeItem(), voucher, [], null, makeCtx()),
    { visible: false, reason: 'UNVERIFIED_STACKING_RULES' }
  );
  assert.deepEqual(
    buildPdpFinalPriceView(makeItem(), voucher, [], [], makeCtx()),
    { visible: false, reason: 'UNVERIFIED_STACKING_RULES' }
  );
});

test('03. Giả lập verified:true (cả 2 dạng cấu trúc rules) tính đúng giá cuối 270.000 ₫ và tiết kiệm 30.000 ₫ (10%)', () => {
  const vouchers = [makeVoucher({ code: 'S30', value: 30000, minSpendVnd: 300000 })];

  for (const wrapped of [true, false]) {
    const vm = buildPdpFinalPriceView(
      makeItem({ priceVnd: 300000 }),
      vouchers,
      [],
      makeVerifiedRules('Shopee', wrapped),
      makeCtx()
    );
    assert.equal(vm.visible, true);
    assert.equal(vm.reason, null);
    assert.equal(vm.listedPriceVnd, 300000);
    assert.equal(vm.listedPriceText, '300.000 ₫');
    assert.equal(vm.finalPriceVnd, 270000);
    assert.equal(vm.finalPriceText, '270.000 ₫');
    assert.equal(vm.savedVnd, 30000);
    assert.equal(vm.savedPercent, 10);
    assert.equal(vm.savingsText, 'Tiết kiệm 30.000 ₫ (10%)');
    assert.equal(vm.steps.length, 1);
    assert.deepEqual(vm.steps[0], {
      type: 'shop',
      label: 'Mã cửa hàng',
      code: 'S30',
      amountVnd: 30000,
      amountText: '-30.000 ₫',
    });
  }
});

test('04. Giả lập verified:true ghép mã shop + mã sàn + ví tính đúng tổng giảm và cần thanh toán qua ví', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 520000 }),
    [
      makeVoucher({ code: 'S10', scope: 'shop', value: 10000, minSpendVnd: 300000 }),
      makeVoucher({ code: 'P50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 500000 }),
    ],
    [makeWallet({ id: 'VI_X', needs: 'Ví X', value: 20000, minSpendVnd: 200000 })],
    makeVerifiedRules('Shopee'),
    makeCtx()
  );
  assert.equal(vm.visible, true);
  assert.equal(vm.finalPriceVnd, 440000);
  assert.equal(vm.finalPriceText, '440.000 ₫');
  assert.equal(vm.savedVnd, 80000);
  assert.equal(vm.savedPercent, 15);
  assert.equal(vm.savingsText, 'Tiết kiệm 80.000 ₫ (15%)');
  assert.deepEqual(
    vm.steps.map((s) => s.type),
    ['shop', 'platform', 'wallet']
  );
  assert.deepEqual(vm.needs, ['Ví X']);
  assert.equal(vm.needsText, 'Cần thanh toán qua Ví X');
});

test('05. Khi verified:true nhưng giá cuối không thấp hơn giá niêm yết thì trả visible:false (NO_DISCOUNT)', () => {
  const rules = makeVerifiedRules('Shopee');

  assert.deepEqual(
    buildPdpFinalPriceView(makeItem({ priceVnd: 300000 }), [], [], rules, makeCtx()),
    { visible: false, reason: 'NO_DISCOUNT' }
  );
  assert.deepEqual(
    buildPdpFinalPriceView(
      makeItem({ priceVnd: 280000 }),
      [makeVoucher({ value: 30000, minSpendVnd: 300000 })],
      [],
      rules,
      makeCtx()
    ),
    { visible: false, reason: 'NO_DISCOUNT' }
  );
  assert.deepEqual(
    buildPdpFinalPriceView(
      makeItem({ priceVnd: 300000 }),
      [makeVoucher({ value: 30000, expiresAt: '2026-12-01T09:00:00+07:00' })],
      [],
      rules,
      makeCtx()
    ),
    { visible: false, reason: 'NO_DISCOUNT' }
  );
  assert.deepEqual(
    buildPdpFinalPriceView(
      makeItem({ priceVnd: 300000 }),
      [makeVoucher({ value: 30000, remaining: 0 })],
      [],
      rules,
      makeCtx()
    ),
    { visible: false, reason: 'NO_DISCOUNT' }
  );
});

test('06. Định dạng tiền đứng trước phần trăm và không hiện (0%) khi mức giảm dưới 1%', () => {
  const rules = makeVerifiedRules('Shopee');

  const normalVm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 300000 }),
    [makeVoucher({ value: 30000 })],
    [],
    rules,
    makeCtx()
  );
  const moneyPos = normalVm.savingsText.indexOf('30.000 ₫');
  const pctPos = normalVm.savingsText.indexOf('10%');
  assert.ok(moneyPos >= 0 && pctPos > moneyPos);

  const tinyVm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 500000 }),
    [makeVoucher({ value: 2000 })],
    [],
    rules,
    makeCtx()
  );
  assert.equal(tinyVm.visible, true);
  assert.equal(tinyVm.savedVnd, 2000);
  assert.equal(tinyVm.savedPercent, 0);
  assert.equal(tinyVm.savingsText, 'Tiết kiệm 2.000 ₫');
  assert.equal(tinyVm.savingsText.includes('%'), false);
});

test('07. Toàn bộ câu chữ khách thấy có 0 dấu chấm than và 0 từ cấm', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 280000 }),
    [
      makeVoucher({ code: 'S10', scope: 'shop', value: 10000, minSpendVnd: 0 }),
      makeVoucher({ code: 'P50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 300000 }),
      makeVoucher({ code: 'NO_MIN', scope: 'shop', value: 20000, minSpendVnd: null }),
    ],
    [makeWallet({ needs: 'Ví X! hoa hồng', value: 5000, minSpendVnd: 0 })],
    makeVerifiedRules('Shopee'),
    makeCtx({
      extraItems: [{ id: 'X', name: 'Món phụ', shopId: 'SHOP_A', priceVnd: 35000 }],
    })
  );
  assert.equal(vm.visible, true);

  const allTexts = [
    vm.title,
    vm.listedPriceText,
    vm.finalPriceText,
    vm.savedAmountText,
    vm.savingsText,
    vm.needsText,
    vm.disclaimer,
    vm.hint?.text,
    ...vm.steps.flatMap((s) => [s.label, s.code, s.amountText]),
    ...vm.maybe.flatMap((m) => [m.code, m.note]),
  ].filter((t) => typeof t === 'string');

  const forbidden = [/!/, /hoa\s*hồng/i, /hoa\s*hong/i, /siêu\s*hời/i, /rẻ\s*nhất/i, /đảm\s*bảo/i, /cam\s*kết/i];
  for (const text of allTexts) {
    for (const pattern of forbidden) {
      assert.equal(pattern.test(text), false, `Phát hiện ký tự/từ cấm trong: ${text}`);
    }
  }
  assert.equal(vm.needsText, 'Cần thanh toán qua Ví X');
});

test('08. Mã phần trăm làm tròn xuống đồng nguyên và không làm tròn lố phần trăm tiết kiệm', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 199990 }),
    [
      makeVoucher({
        code: 'P15',
        scope: 'platform',
        scopeId: null,
        type: 'percent',
        value: 15,
        capVnd: 40000,
        minSpendVnd: 0,
      }),
    ],
    [],
    makeVerifiedRules('Shopee'),
    makeCtx()
  );
  assert.equal(vm.visible, true);
  assert.equal(vm.finalPriceVnd, 169992);
  assert.equal(vm.finalPriceText, '169.992 ₫');
  assert.equal(vm.savedVnd, 29998);
  assert.equal(vm.savedPercent, 14);
  assert.equal(vm.savingsText, 'Tiết kiệm 29.998 ₫ (14%)');
});

test('09. Mã giảm vượt giá bán vẫn chặn giá cuối ở 0 ₫, không bao giờ âm', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 80000 }),
    [makeVoucher({ code: 'S100', value: 100000, minSpendVnd: 50000 })],
    [],
    makeVerifiedRules('Shopee'),
    makeCtx()
  );
  assert.equal(vm.visible, true);
  assert.equal(vm.finalPriceVnd, 0);
  assert.equal(vm.finalPriceText, '0 ₫');
  assert.equal(vm.savedVnd, 80000);
  assert.equal(vm.savedPercent, 100);
  assert.equal(vm.savingsText, 'Tiết kiệm 80.000 ₫ (100%)');
});

test('10. Đầu vào item null, undefined, mảng hoặc giá null/0/âm/NaN/Infinity đều trả INVALID_ITEM an toàn', () => {
  const rules = makeVerifiedRules('Shopee');
  const badItems = [
    null,
    undefined,
    [],
    {},
    makeItem({ priceVnd: null }),
    makeItem({ priceVnd: 0 }),
    makeItem({ priceVnd: -50000 }),
    makeItem({ priceVnd: Number.NaN }),
    makeItem({ priceVnd: Number.POSITIVE_INFINITY }),
    makeItem({ priceVnd: '300000' }),
  ];
  for (const badItem of badItems) {
    assert.deepEqual(
      buildPdpFinalPriceView(badItem, [makeVoucher()], [], rules, makeCtx()),
      { visible: false, reason: 'INVALID_ITEM' }
    );
    assert.deepEqual(
      buildPdpFinalPriceView(badItem, [makeVoucher()], [], RULES, makeCtx()),
      { visible: false, reason: 'INVALID_ITEM' }
    );
  }
});

test('11. Mảng vouchers/walletOffers/ctx là null, undefined hoặc lẫn phần tử rác/âm không gây lỗi', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 300000 }),
    [
      null,
      undefined,
      makeVoucher({ code: 'NEG', value: -50000 }),
      makeVoucher({ code: 'S30', value: 30000 }),
    ],
    null,
    makeVerifiedRules('Shopee'),
    null
  );
  assert.equal(vm.visible, true);
  assert.equal(vm.finalPriceVnd, 270000);
  assert.equal(vm.savedVnd, 30000);
});

test('12. Freeship bị chặn theo phí ship và bật cờ includesFreeship kèm ghi chú diễn giải rõ', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 200000, shipFeeVnd: 15000 }),
    [makeVoucher({ code: 'FS20', scope: 'freeship', scopeId: null, value: 20000, minSpendVnd: 0 })],
    [],
    makeVerifiedRules('Shopee'),
    makeCtx()
  );
  assert.equal(vm.visible, true);
  assert.equal(vm.finalPriceVnd, 185000);
  assert.equal(vm.savedVnd, 15000);
  assert.equal(vm.includesFreeship, true);
  assert.equal(vm.steps[0].label, 'Mã vận chuyển');
  assert.equal(vm.disclaimer.includes('vận chuyển'), true);
});

test('13. Gợi ý hint mua thêm món phụ định dạng tiền rõ ràng khi verified:true', () => {
  const vm = buildPdpFinalPriceView(
    makeItem({ priceVnd: 280000 }),
    [
      makeVoucher({ code: 'S10', scope: 'shop', value: 10000, minSpendVnd: 0 }),
      makeVoucher({ code: 'P50', scope: 'platform', scopeId: null, value: 50000, minSpendVnd: 300000 }),
    ],
    [],
    makeVerifiedRules('Shopee'),
    makeCtx({
      extraItems: [{ id: 'X', name: 'Món X', shopId: 'SHOP_A', priceVnd: 35000 }],
    })
  );
  assert.equal(vm.visible, true);
  assert.equal(vm.finalPriceVnd, 270000);
  assert.ok(vm.hint !== null);
  assert.equal(vm.hint.addPriceVnd, 35000);
  assert.equal(vm.hint.cartPriceVnd, 255000);
  assert.equal(vm.hint.savedVnd, 15000);
  assert.equal(
    vm.hint.text,
    'Mua thêm 35.000 ₫ để tổng giỏ còn 255.000 ₫, tiết kiệm thêm 15.000 ₫'
  );
});

test('14. Hàm thuần khiết: không làm biến đổi đầu vào bị đóng băng và cho kết quả nhất quán', () => {
  const item = deepFreeze(makeItem({ priceVnd: 300000 }));
  const vouchers = deepFreeze([makeVoucher({ code: 'S30', value: 30000 })]);
  const wallets = deepFreeze([makeWallet({ value: 20000 })]);
  const rules = deepFreeze(makeVerifiedRules('Shopee'));
  const ctx = deepFreeze(makeCtx());

  const vm1 = buildPdpFinalPriceView(item, vouchers, wallets, rules, ctx);
  const vm2 = buildPdpFinalPriceView(item, vouchers, wallets, rules, ctx);
  assert.deepEqual(vm1, vm2);
  assert.equal(vm1.finalPriceVnd, 250000);
});

test('15. formatVnd định dạng chuẩn dấu chấm phân tách nghìn và xử lý an toàn số âm/NaN/thập phân', () => {
  assert.equal(formatVnd(0), '0 ₫');
  assert.equal(formatVnd(500), '500 ₫');
  assert.equal(formatVnd(30000), '30.000 ₫');
  assert.equal(formatVnd(1250000), '1.250.000 ₫');
  assert.equal(formatVnd(199990.9), '199.990 ₫');
  assert.equal(formatVnd(-500), '0 ₫');
  assert.equal(formatVnd(Number.NaN), '0 ₫');
  assert.equal(formatVnd(null), '0 ₫');
});
