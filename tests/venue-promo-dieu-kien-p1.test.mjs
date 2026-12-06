import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPromoBadge, normalizePromo, promoWhoShort } from '../lib/venue-promos.mjs';

const NOW_VN = Date.parse('2026-12-06T10:00:00+07:00');
const base = (o = {}) => ({
  chain_id: 'highlands',
  chain_name: 'Highlands Coffee',
  title: 'Mua 1 Trà size L tặng 1 PhinĐI size S',
  promo_type: 'bogo',
  conditions: 'Đơn tối thiểu 1 ly size L tại quầy, lấy mã trên Zalo mini app Highlands.',
  starts_at: '2026-12-01',
  expires_at: '2026-12-30',
  source: '2ly.vn',
  source_url: 'https://2ly.vn/highlands-coffee#ma-21',
  observed_at: '2026-12-06T02:00:00Z',
  ...o,
});
const badge = (o) => {
  const r = normalizePromo(base(o), { now: NOW_VN });
  assert.equal(r.ok, true, JSON.stringify(r));
  return r.item.promo_badge;
};

test('100.000đ và tên miền không bị cắt ngang câu', () => {
  assert.equal(promoWhoShort('Giảm 20K', 'Không áp dụng đơn dưới 100.000đ khi thanh toán thẻ VIB.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Thanh toán đơn từ 100.000đ qua MoMo.'), 'trả qua MoMo');
  assert.equal(promoWhoShort('Giảm 20K', 'Đặt qua 2ly.vn và thanh toán thẻ VIB.'), 'thẻ VIB');
});

test('chữ "The " không dính nhầm từ khóa thẻ; bắt thẻ trước dấu câu và Samsung/Google Pay', () => {
  assert.equal(promoWhoShort('Giảm 20K', 'Áp dụng tại The Coffee House song song ưu đãi VIB và MoMo.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Áp dụng tại The Alley, cộng dồn ưu đãi ZaloPay.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Ưu đãi cho chủ thẻ, chỉ áp dụng VIB.'), 'thẻ VIB');
  assert.equal(promoWhoShort('Giảm 20K với Samsung Pay', 'Áp dụng tại quầy.'), 'trả qua Samsung Pay');
  assert.equal(promoWhoShort('Giảm 20K với Google Pay', 'Áp dụng tại quầy.'), 'trả qua Google Pay');
});

test('giữ vế điều kiện trước dấu phẩy ở câu ghép phủ định; loại phủ định "không dành cho"', () => {
  assert.equal(promoWhoShort('Giảm 40K', 'Áp dụng khi thanh toán bằng thẻ VIB, không áp dụng đồng thời CTKM khác.'), 'thẻ VIB');
  assert.equal(promoWhoShort('Giảm 20K', 'Chỉ dành cho khách hàng mới, không áp dụng ngày lễ.'), 'khách mới');
  assert.equal(promoWhoShort('Giảm 20K', 'Không dành cho thành viên.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Không áp dụng cho thẻ VIB, thẻ Techcombank.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Áp dụng cho cả khách cũ và khách mới.'), '');
});

test('badge_text viết gọn không bị lặp nhãn', () => {
  assert.equal(
    badge({
      chain_id: 'katinat',
      chain_name: 'Katinat',
      promo_type: 'vnd',
      title: 'Ưu đãi thẻ VIB giảm 40K',
      conditions: 'Thanh toán bằng thẻ tín dụng VIB, không áp dụng cùng CTKM khác.',
      official_source: true,
      badge_text: 'Ưu đãi VIB giảm 40K',
      expires_at: '2026-12-31',
      source_url: 'https://2ly.vn/katinat#ma-90',
    }),
    'Ưu đãi VIB giảm 40K · hạn 31/12'
  );
  assert.equal(
    badge({
      promo_type: 'vnd',
      title: 'Khách mới giảm 30K',
      conditions: 'Chỉ dành cho khách hàng mới tại quầy.',
      official_source: true,
      badge_text: 'Khách hàng mới giảm 30K',
    }),
    'Khách hàng mới giảm 30K · hạn 30/12'
  );
  assert.equal(
    badge({
      promo_type: 'pct',
      title: 'Ưu đãi HSSV giảm 10%',
      conditions: 'Áp dụng cho học sinh, sinh viên.',
      official_source: true,
      badge_text: 'HSSV giảm 10%',
    }),
    'HSSV giảm 10% · hạn 30/12'
  );
  assert.equal(
    badge({
      promo_type: 'vnd',
      title: 'Giảm 20K khi trả qua MoMo',
      conditions: 'Thanh toán qua ví MoMo.',
      official_source: true,
      badge_text: 'MoMo giảm 20K',
    }),
    'MoMo giảm 20K · hạn 30/12'
  );
});

test('recheck_daily=true cho cùng kết quả với nhánh thường và an toàn khi thiếu dữ liệu', () => {
  const common = {
    chain_id: 'pizza-hut',
    chain_name: 'Pizza Hut',
    promo_type: 'vnd',
    title: 'Giảm 40K pizza cuối tuần',
    conditions: 'Thanh toán bằng thẻ VIB tại cửa hàng.',
    official_source: true,
    badge_text: 'Giảm 40K pizza',
    source_url: 'https://pizzahut.vn/',
  };
  const daily = badge({ ...common, recheck_daily: true });
  const norm = normalizePromo(base({ ...common, recheck_daily: false }), { now: NOW_VN });
  assert.equal(norm.ok, true);
  const regularNoExp = buildPromoBadge({ ...norm.item, expires_at: null });
  assert.equal(daily, 'Giảm 40K pizza · thẻ VIB · JayT xem lại mỗi ngày');
  assert.equal(daily, `${regularNoExp} · JayT xem lại mỗi ngày`);
  assert.equal(
    badge({ ...common, badge_text: 'Ưu đãi VIB giảm 40K', recheck_daily: true }),
    'Ưu đãi VIB giảm 40K · JayT xem lại mỗi ngày'
  );
  assert.equal(promoWhoShort(null, undefined), '');
  assert.equal(buildPromoBadge(null), 'Ưu đãi quán');
});
