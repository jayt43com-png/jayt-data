import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  BASKET_DEFAULT,
  MISSED_RUNS_DEAD,
  giaTriQuyTien,
  khan,
  moi,
  couponHeat,
  xepHang,
} from '../lib/coupon-heat.mjs';

const H = 3600000;
const NOW = Date.UTC(2026, 11, 1, 12, 0, 0);
const CTX = {
  now: NOW,
  basket: BASKET_DEFAULT,
  valueMax: 100000,
  minOrderMax: 500000,
};

function assertClose(actual, expected, digits = 6) {
  assert.equal(typeof actual, 'number', `Kỳ vọng số, nhận ${typeof actual}`);
  assert.ok(Number.isFinite(actual), `Kỳ vọng số hữu hạn, nhận ${actual}`);
  const eps = 10 ** -digits / 2;
  assert.ok(
    Math.abs(actual - expected) <= eps,
    `Kỳ vọng ${actual} xấp xỉ ${expected} (sai số <= ${eps})`
  );
}

function makeCouponA(hoursLeft, hoursNew, extra = {}) {
  return {
    type: 'fixed',
    value: 50000,
    minOrder: 150000,
    allPlatform: true,
    expiresAt: NOW + hoursLeft * H,
    firstSeen: NOW - hoursNew * H,
    copies24h: 0,
    ...extra,
  };
}

describe('giaTriQuyTien (ca 1-6)', () => {
  it('1. fixed 50.000 -> 50000', () => {
    assert.equal(giaTriQuyTien({ type: 'fixed', value: 50000 }), 50000);
  });

  it('2. 10%, trần 30.000, giỏ 300.000 -> 30000', () => {
    assert.equal(giaTriQuyTien({ type: 'percent', percent: 10, cap: 30000 }), 30000);
  });

  it('3. 5%, trần 100.000 -> 15000 (không chạm trần)', () => {
    assert.equal(giaTriQuyTien({ type: 'percent', percent: 5, cap: 100000 }), 15000);
  });

  it('4. 20%, trần 40.000 -> 40000 (chạm trần)', () => {
    assert.equal(giaTriQuyTien({ type: 'percent', percent: 20, cap: 40000 }), 40000);
  });

  it('5. 10%, không trần, giỏ 500.000 -> 50000', () => {
    assert.equal(giaTriQuyTien({ type: 'percent', percent: 10 }, 500000), 50000);
  });

  it('6. type lạ hoặc value âm -> 0', () => {
    assert.equal(giaTriQuyTien({ type: 'freeship', value: 50000 }), 0);
    assert.equal(giaTriQuyTien({ type: 'fixed', value: -20000 }), 0);
    assert.equal(giaTriQuyTien({ type: 'percent', percent: -15, cap: 50000 }), 0);
  });
});

describe('khan & moi (ca 7-12)', () => {
  it('7. khan(5.99) -> 1', () => {
    assert.equal(khan(5.99), 1);
  });

  it('8. khan(6) -> 0.6', () => {
    assert.equal(khan(6), 0.6);
  });

  it('9. khan(24) -> 0', () => {
    assert.equal(khan(24), 0);
  });

  it('10. moi(5.99) -> 1', () => {
    assert.equal(moi(5.99), 1);
  });

  it('11. moi(6) -> 0.5', () => {
    assert.equal(moi(6), 0.5);
  });

  it('12. moi(24) -> 0', () => {
    assert.equal(moi(24), 0);
  });
});

describe('couponHeat điểm và lý do (ca 13-26)', () => {
  it('13. mã A còn 4h, thấy 2h trước -> 0.715', () => {
    const res = couponHeat(makeCouponA(4, 2), CTX);
    assert.equal(res.expired, false);
    assertClose(res.score, 0.715);
  });

  it('14. mã A còn 10h, thấy 10h trước -> 0.625', () => {
    const res = couponHeat(makeCouponA(10, 10), CTX);
    assertClose(res.score, 0.625);
  });

  it('15. mã A còn 30h, thấy 30h trước -> 0.515', () => {
    const res = couponHeat(makeCouponA(30, 30), CTX);
    assertClose(res.score, 0.515);
  });

  it('16. như #15 nhưng không toàn sàn -> 0.425', () => {
    const res = couponHeat(makeCouponA(30, 30, { allPlatform: false }), CTX);
    assertClose(res.score, 0.425);
  });

  it('17. 10% trần 30k, đơn từ 0, toàn sàn, hạn 30h, thấy 30h trước -> 0.485', () => {
    const res = couponHeat(
      {
        type: 'percent',
        percent: 10,
        cap: 30000,
        minOrder: 0,
        allPlatform: true,
        expiresAt: NOW + 30 * H,
        firstSeen: NOW - 30 * H,
      },
      CTX
    );
    assertClose(res.score, 0.485);
  });

  it('18. 20% trần 40k, đơn từ 200k, toàn sàn, hạn 30h, thấy 30h trước -> 0.45', () => {
    const res = couponHeat(
      {
        type: 'percent',
        percent: 20,
        cap: 40000,
        minOrder: 200000,
        allPlatform: true,
        expiresAt: NOW + 30 * H,
        firstSeen: NOW - 30 * H,
      },
      CTX
    );
    assertClose(res.score, 0.45);
  });

  it('19. fixed 200k, đơn từ 1.000k, toàn sàn, hạn 30h, thấy 30h trước -> 0.6', () => {
    const res = couponHeat(
      {
        type: 'fixed',
        value: 200000,
        minOrder: 1000000,
        allPlatform: true,
        expiresAt: NOW + 30 * H,
        firstSeen: NOW - 30 * H,
      },
      CTX
    );
    assertClose(res.score, 0.6);
  });

  it('20. như #15, 100 lượt chép -> 0.665 (chạm trần thưởng 0.15)', () => {
    const res = couponHeat(makeCouponA(30, 30, { copies24h: 100 }), CTX);
    assertClose(res.score, 0.665);
  });

  it('21. như #15, 20 lượt chép -> 0.575', () => {
    const res = couponHeat(makeCouponA(30, 30, { copies24h: 20 }), CTX);
    assertClose(res.score, 0.575);
  });

  it('22. expiresAt <= now -> score=null, expired=true', () => {
    const atNow = couponHeat(makeCouponA(0, 2), CTX);
    assert.equal(atNow.score, null);
    assert.equal(atNow.expired, true);
    assert.deepEqual(atNow.reasons, []);

    const past = couponHeat(makeCouponA(-2, 5), CTX);
    assert.equal(past.score, null);
    assert.equal(past.expired, true);
  });

  it('23. expiresAt=null -> khan=0, không lỗi', () => {
    const res = couponHeat(makeCouponA(30, 30, { expiresAt: null }), CTX);
    assert.equal(res.expired, false);
    assertClose(res.score, 0.515);
  });

  it('24. lý do của mã #13 đủ 3 dòng đúng văn phong tiếng Việt', () => {
    const res = couponHeat(makeCouponA(4, 2), CTX);
    assert.deepEqual(res.reasons, [
      'Bớt 50.000đ cho đơn từ 150.000đ',
      'Còn 4 giờ',
      'Mới 2 giờ trước',
    ]);
  });

  it('25. lý do của mã #17 cho mọi đơn', () => {
    const res = couponHeat(
      {
        type: 'percent',
        percent: 10,
        cap: 30000,
        minOrder: 0,
        allPlatform: true,
        expiresAt: NOW + 30 * H,
        firstSeen: NOW - 30 * H,
      },
      CTX
    );
    assert.deepEqual(res.reasons, ['Giảm 10% tối đa 30.000đ cho mọi đơn']);
  });

  it('26. mã #15 chỉ có 1 lý do, không có Còn hay Mới', () => {
    const res = couponHeat(makeCouponA(30, 30), CTX);
    assert.equal(res.reasons.length, 1);
    assert.ok(!res.reasons.some((r) => r.startsWith('Còn') || r.startsWith('Mới')));
  });
});

describe('xepHang (ca 27-30)', () => {
  it('27. 40 mã cùng sàn -> 2 DANG_CHOT_NHAT, 6 DANG_DUOC_SAN, 32 null', () => {
    const list = Array.from({ length: 40 }, (_, i) => ({
      id: `c-${i}`,
      score: (i + 1) * 0.02,
    }));
    const ranked = xepHang(list);
    assert.equal(ranked.length, 40);
    assert.equal(ranked.filter((x) => x.tier === 'DANG_CHOT_NHAT').length, 2);
    assert.equal(ranked.filter((x) => x.tier === 'DANG_DUOC_SAN').length, 6);
    assert.equal(ranked.filter((x) => x.tier === null).length, 32);
    assert.ok(ranked[0].score > ranked[39].score);
  });

  it('28. 1 mã duy nhất trên sàn -> DANG_CHOT_NHAT', () => {
    const ranked = xepHang([{ id: 'only', score: 0.4 }]);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].tier, 'DANG_CHOT_NHAT');
  });

  it('29. 40 mã, mã điểm cao nhất là newUserOnly -> vào DANG_DUOC_SAN và có dieuKien', () => {
    const list = Array.from({ length: 40 }, (_, i) => ({
      id: `c-${i}`,
      score: (i + 1) * 0.02,
      newUserOnly: i === 39,
    }));
    const ranked = xepHang(list);
    assert.equal(ranked[0].id, 'c-39');
    assert.equal(ranked[0].tier, 'DANG_DUOC_SAN');
    assert.equal(ranked[1].tier, 'DANG_CHOT_NHAT');
    assert.equal(ranked.filter((x) => x.tier === 'DANG_CHOT_NHAT').length, 1);

    const heat = couponHeat(makeCouponA(4, 2, { newUserOnly: true }), CTX);
    assert.deepEqual(heat.dieuKien, ['Chỉ cho khách mới']);
  });

  it('30. 2 sàn độc lập, mỗi sàn 20 mã -> mỗi sàn đúng 1 DANG_CHOT_NHAT', () => {
    const shopee = Array.from({ length: 20 }, (_, i) => ({
      id: `s-${i}`,
      score: 0.5 + i * 0.01,
    }));
    const lazada = Array.from({ length: 20 }, (_, i) => ({
      id: `l-${i}`,
      score: 0.2 + i * 0.01,
    }));
    const rShopee = xepHang(shopee);
    const rLazada = xepHang(lazada);
    assert.equal(rShopee.filter((x) => x.tier === 'DANG_CHOT_NHAT').length, 1);
    assert.equal(rLazada.filter((x) => x.tier === 'DANG_CHOT_NHAT').length, 1);
    assert.equal(rShopee.filter((x) => x.tier === 'DANG_DUOC_SAN').length, 3);
    assert.equal(rLazada.filter((x) => x.tier === 'DANG_DUOC_SAN').length, 3);
  });
});

describe('biên an toàn: null, số âm, mã bị báo chết, giảm giá cao/thấp (ca 31-38)', () => {
  it('31. an toàn khi đầu vào null hoặc undefined', () => {
    assert.equal(giaTriQuyTien(null), 0);
    assert.equal(giaTriQuyTien(undefined), 0);

    const rNull = couponHeat(null, CTX);
    assert.equal(rNull.score, null);
    assert.equal(rNull.expired, true);
    assert.deepEqual(rNull.reasons, []);

    const rNoCtx = couponHeat(
      { type: 'fixed', value: 30000, expiresAt: null, firstSeen: null },
      null
    );
    assert.equal(rNoCtx.expired, false);
    assert.ok(Number.isFinite(rNoCtx.score) && rNoCtx.score > 0);
  });

  it('32. an toàn với số âm và ctx thiếu/bằng 0', () => {
    const res = couponHeat(
      {
        type: 'fixed',
        value: -50000,
        minOrder: -100000,
        copies24h: -50,
        allPlatform: false,
        expiresAt: NOW + 30 * H,
        firstSeen: NOW - 30 * H,
      },
      CTX
    );
    assert.equal(res.expired, false);
    assertClose(res.score, 0.26);
    assert.deepEqual(res.reasons, ['Bớt 0đ cho mọi đơn']);

    const zeroCtx = couponHeat(makeCouponA(30, 30), {
      now: NOW,
      basket: -1000,
      valueMax: 0,
      minOrderMax: -10,
    });
    assert.equal(zeroCtx.expired, false);
    assertClose(zeroCtx.score, 0.35);
  });

  it('33. mã bị báo chết hoặc missed_runs >= 2 luôn trả score=null, expired=true', () => {
    const deadCases = [
      makeCouponA(10, 2, { missed_runs: MISSED_RUNS_DEAD }),
      makeCouponA(10, 2, { missed_runs: 5 }),
      makeCouponA(10, 2, { missedRuns: 2 }),
      makeCouponA(10, 2, { dead: true }),
      makeCouponA(10, 2, { expired: true }),
    ];
    for (const c of deadCases) {
      const res = couponHeat(c, CTX);
      assert.equal(res.score, null);
      assert.equal(res.expired, true);
      assert.deepEqual(res.reasons, []);
    }

    const missedOnce = couponHeat(makeCouponA(30, 30, { missed_runs: 1 }), CTX);
    assert.equal(missedOnce.expired, false);
    assertClose(missedOnce.score, 0.515);
  });

  it('34. nhãn dưới 1 giờ và mã appOnly không vào DANG_CHOT_NHAT', () => {
    const res = couponHeat(makeCouponA(0.5, 0.2, { appOnly: true }), CTX);
    assert.deepEqual(res.reasons, [
      'Bớt 50.000đ cho đơn từ 150.000đ',
      'Còn dưới 1 giờ',
      'Mới vài phút trước',
    ]);
    assert.deepEqual(res.dieuKien, ['Chỉ dùng trong app']);

    const ranked = xepHang([{ id: 'app-only', score: res.score, appOnly: true }]);
    assert.equal(ranked[0].tier, 'DANG_DUOC_SAN');
  });

  it('35. giảm giá cao hơn và đơn tối thiểu thấp hơn có điểm cao hơn', () => {
    const high = couponHeat(makeCouponA(30, 30, { value: 90000 }), CTX);
    const low = couponHeat(makeCouponA(30, 30, { value: 10000 }), CTX);
    assert.ok(high.score > low.score);

    const easyMin = couponHeat(makeCouponA(30, 30, { minOrder: 0 }), CTX);
    const hardMin = couponHeat(makeCouponA(30, 30, { minOrder: 400000 }), CTX);
    assert.ok(easyMin.score > hardMin.score);
  });

  it('36. xepHang loại mã chết/hết hạn, an toàn với rỗng/null và không đột biến mảng gốc', () => {
    assert.deepEqual(xepHang(null), []);
    assert.deepEqual(xepHang([]), []);

    const input = [
      { id: 'live-low', score: 0.3 },
      { id: 'dead-flag', score: 0.99, dead: true },
      { id: 'dead-missed', score: 0.98, missed_runs: 2 },
      { id: 'expired', score: null, expired: true },
      { id: 'live-high', score: 0.8 },
    ];
    const snapshot = input.map((x) => x.id);
    const ranked = xepHang(input);

    assert.deepEqual(
      input.map((x) => x.id),
      snapshot
    );
    assert.deepEqual(
      ranked.map((x) => x.id),
      ['live-high', 'live-low']
    );
    assert.equal(ranked[0].tier, 'DANG_CHOT_NHAT');
  });

  it('37. 0 mã hết hạn hoặc báo chết được chấm điểm nóng > 0', () => {
    const expiredOrDead = [
      makeCouponA(0, 1),
      makeCouponA(-0.001, 1),
      makeCouponA(-48, 72),
      makeCouponA(12, 1, { missed_runs: 2 }),
      makeCouponA(12, 1, { missed_runs: 4 }),
      makeCouponA(12, 1, { missedRuns: 3 }),
      makeCouponA(12, 1, { dead: true }),
      makeCouponA(12, 1, { expired: true }),
      makeCouponA(12, 1, { expiresAt: 'khong-hop-le' }),
      null,
    ];
    const positiveCount = expiredOrDead.filter((c) => {
      const r = couponHeat(c, CTX);
      return r.score !== null && r.score > 0;
    }).length;
    assert.equal(positiveCount, 0);
  });

  it('38. khan/moi an toàn với giá trị biên và couponHeat nhận mốc ISO UTC', () => {
    assert.equal(khan(0), 0);
    assert.equal(khan(-5), 0);
    assert.equal(khan(Number.NaN), 0);
    assert.equal(khan(Infinity), 0);

    assert.equal(moi(0), 1);
    assert.equal(moi(-1), 0);
    assert.equal(moi(Number.NaN), 0);
    assert.equal(moi(Infinity), 0);

    const isoCoupon = {
      type: 'fixed',
      value: 50000,
      minOrder: 150000,
      allPlatform: true,
      expiresAt: '2026-12-01T16:00:00Z',
      first_seen: '2026-12-01T10:00:00Z',
    };
    const res = couponHeat(isoCoupon, CTX);
    assert.equal(res.expired, false);
    assertClose(res.score, 0.715);
  });
});
