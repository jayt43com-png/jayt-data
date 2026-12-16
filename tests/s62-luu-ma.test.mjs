// S62 (15/12, TĐH): ưu đãi không có mã để chép KHÔNG phải "sàn tự trừ". Khách phải lưu mã trong app,
// trừ khi nguồn ghi rõ tự áp. Không bỏ ưu đãi nào; ưu đãi cần thẻ ngân hàng ghi rõ điều kiện.
import test from 'node:test';
import assert from 'node:assert/strict';
import {matchItemCoupons, TU_AP_RE, cachDung} from '../lib/item-coupon-matcher.mjs';
import {schemaErrors} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

const HOUR = 3600000, DAY = 24 * HOUR;
const NOW = Date.parse('2026-12-15T05:00:00.000Z');
const GO = '/go/snapshot-0123456789abcdef01234567';
const uuDai = (o) => ({
  platform: 'lazada', code: null, kind: 'AMOUNT', scope: 'platform_wide', value: 50000, discount_vnd: 50000, min_spend: 0, status: 'AVAILABLE',
  expiresAt: new Date(NOW + 5 * DAY).toISOString(), goPath: GO,
  source: {label: 'lazada.vn', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO}, ...o
});
const mon = (platform = 'lazada') => ({id: platform + ':1', title: 'Túi Leacat', platform, priceVnd: 273884, status: 'AVAILABLE'});
const ghep = (m, l) => matchItemCoupons(m, l, {now: NOW, includeAutoApply: true});

test('S62 dương: ưu đãi Lazada không mã -> phải lưu mã, KHÔNG auto_apply; giá sau mã vẫn giữ', () => {
  const r = ghep(mon(), [uuDai({id: 'lazada:leacat-50k', title: 'Giảm 50.000đ', terms: 'Mở app Lazada, lưu mã trước khi thanh toán'})]);
  assert.ok(r.best_coupon, 'không được bỏ ưu đãi');
  assert.equal(r.best_coupon.auto_apply, false);
  assert.equal(r.best_coupon.needs_save, true);
  assert.equal(r.best_coupon.offer_kind, 'SAVE_IN_APP');
  assert.match(r.best_coupon.cach_dung, /Mở app Lazada, lưu mã trước khi thanh toán/);
  assert.equal(r.best_coupon.code, null);
  assert.equal(r.price_after_coupon, 223884);
});

test('S62 dương: TikTok không mã, không ghi gì -> mặc định phải lưu mã (không đoán là tự trừ)', () => {
  const r = ghep(mon('tiktokshop'), [uuDai({id: 'tiktokshop:x', platform: 'tiktokshop', title: 'Giảm 50.000đ toàn sàn', terms: '', source: {label: 'shop.tiktok.com', checkedAt: new Date(NOW - HOUR).toISOString(), goPath: GO}})]);
  assert.equal(r.best_coupon.auto_apply, false);
  assert.equal(r.best_coupon.needs_save, true);
  assert.match(r.best_coupon.cach_dung, /TikTok Shop/);
});

test('S62 biên: nguồn ghi rõ tự áp -> mới được auto_apply = true, không needs_save', () => {
  for (const terms of ['Tự động áp dụng khi thanh toán', 'Không cần lưu mã, giảm ngay', 'tự áp dụng cho đơn đủ điều kiện']) {
    const r = ghep(mon(), [uuDai({id: 'lazada:tu-ap', title: 'Giảm 50.000đ', terms})]);
    assert.equal(r.best_coupon.auto_apply, true, terms);
    assert.equal(r.best_coupon.needs_save, undefined, terms);
    assert.equal(r.best_coupon.offer_kind, 'AUTO_APPLY', terms);
  }
  assert.ok(!TU_AP_RE.test('Mở app Lazada, lưu mã trước khi thanh toán'));
  assert.ok(!TU_AP_RE.test('Lưu và áp trực tiếp trên TikTok Shop'));
});

test('S62 âm: có mã để chép -> không thêm auto_apply/needs_save; thẻ ngân hàng -> can_the + điều kiện thẻ', () => {
  const coMa = ghep(mon(), [uuDai({id: 'lazada:code', code: 'LAZ50', title: 'Mã LAZ50'})]).best_coupon;
  assert.equal(coMa.code, 'LAZ50');
  assert.equal(coMa.auto_apply, undefined);
  assert.equal(coMa.needs_save, undefined);
  const the = cachDung('lazada', {can_the: true});
  assert.match(the, /thẻ/); assert.match(the, /lưu mã/);
  assert.equal(cachDung('tiki', {}), 'Mở app Tiki, lưu mã trước khi thanh toán');
});

test('S62 schema: best_coupon lưu mã / tự áp / thẻ / có mã đều qua schema gói (không làm chặn vòng)', () => {
  const ca = [
    uuDai({id: 'lazada:luu', title: 'Giảm 50.000đ'}),
    uuDai({id: 'lazada:tu-ap', title: 'Giảm 50.000đ', terms: 'Tự động áp dụng khi thanh toán'}),
    uuDai({id: 'lazada:the', title: 'Giảm 50.000đ khi thanh toán thẻ VPBank Mastercard', partner: 'VPBank Mastercard'}),
    uuDai({id: 'lazada:code', code: 'LAZ50', title: 'Mã LAZ50'})
  ];
  for (const u of ca) {
    const r = ghep(mon(), [u]);
    if (!r.best_coupon) continue;
    assert.deepEqual(schemaErrors(r.best_coupon, schema.$defs.bestCoupon, schema, 'best_coupon'), [], u.id);
    for (const x of r.coupons_applicable) assert.deepEqual(schemaErrors(x, schema.$defs.bestCoupon, schema, 'coupons_applicable'), [], u.id);
  }
});