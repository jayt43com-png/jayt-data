// 06/12 TĐH (Chủ tịch: khách phải thấy lợi ích, và tin được): nhãn ưu đãi quán mang điều kiện ai được hưởng / trả bằng gì.
// Trước: Katinat "Giảm 40.000đ đơn từ 120.000đ · hạn 31/12" (thiếu "thẻ VIB"), Highlands "Mua 1 tặng 1 · hạn 30/12" (thiếu "khách mới"),
// Phúc Long "Hoàn đến 105.000đ" (thiếu "thẻ Vietcombank") -> khách tới quán không được giảm.
import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPromoBadge, normalizePromo, promoWhoShort } from '../lib/venue-promos.mjs';

const NOW_VN = Date.parse('2026-12-06T10:00:00+07:00');
const base = (o = {}) => ({
  chain_id: 'highlands', chain_name: 'Highlands Coffee', title: 'Mua 1 Trà size L tặng 1 PhinĐI size S', promo_type: 'bogo',
  conditions: 'Đơn tối thiểu 1 ly size L tại quầy, lấy mã trên Zalo mini app Highlands.', starts_at: '2026-12-01', expires_at: '2026-12-30',
  source: '2ly.vn', source_url: 'https://2ly.vn/highlands-coffee#ma-21', observed_at: '2026-12-06T02:00:00Z', ...o,
});
const badge = (o) => { const r = normalizePromo(base(o), { now: NOW_VN }); assert.equal(r.ok, true, JSON.stringify(r)); return r.item.promo_badge; };

test('dương: thẻ tín dụng VIB vào nhãn, trước hạn', () => {
  assert.equal(badge({ chain_id: 'katinat', chain_name: 'Katinat', title: 'Giảm 40K cho đơn từ 120K khi trả bằng thẻ tín dụng VIB', promo_type: 'vnd',
    conditions: 'Đơn tối thiểu 120.000đ. Nhận voucher trên app MAX của VIB lúc 9h sáng thứ Sáu hằng tuần, thanh toán bằng thẻ tín dụng VIB.',
    expires_at: '2026-12-31', source_url: 'https://2ly.vn/katinat#ma-12' }), 'Giảm 40.000đ đơn từ 120.000đ · thẻ VIB · hạn 31/12');
});

test('dương: chỉ khách hàng mới -> "khách mới"', () => {
  assert.equal(badge({ title: 'Khách mới: mua 1 Trà hoặc Freeze size L tặng 1 Chanh Đá Xay size M',
    conditions: 'Đơn tối thiểu 1 ly size L. Chỉ dành cho khách hàng mới. Lấy mã qua Zalo mini app Highlands.' }), 'Mua 1 tặng 1 · khách mới · hạn 30/12');
});

test('dương: ngân hàng đứng trước ví (Vietcombank chạm Apple Pay)', () => {
  const b = badge({ chain_id: 'phuc-long', chain_name: 'Phúc Long Coffee & Tea', promo_type: 'vnd',
    title: 'CÙNG VIETCOMBANK CHẠM APPLE PAY TẠI PHÚC LONG, NHẬN HOÀN TIỀN ĐẾN 105.000Đ',
    conditions: 'Hoàn tiền dành cho khách hàng thanh toán bằng thẻ Vietcombank Visa/JCB qua Apple Pay.', expires_at: '2027-02-17',
    source_url: 'https://phuclong.com.vn/khuyen-mai/apple-pay' });
  assert.match(b, /^Hoàn đến 105\.000đ/);
  assert.match(b, / · thẻ Vietcombank · hạn 17\/02$/);
});

test('dương: ví điện tử -> "trả qua <ví>"', () => {
  assert.equal(badge({ chain_id: 'katinat', chain_name: 'Katinat', promo_type: 'vnd', title: 'Giảm 20K khi thanh toán qua ZaloPay',
    conditions: 'Áp dụng đơn từ 60.000đ.', expires_at: '2026-12-31', source_url: 'https://2ly.vn/katinat#ma-13' }), 'Giảm 20.000đ đơn từ 60.000đ · trả qua ZaloPay · hạn 31/12');
});

test('âm: không có điều kiện người hưởng -> nhãn giữ nguyên', () => {
  assert.equal(badge({ title: 'Mua 2 ly Trà, Freeze hoặc MatchaĐI size L tặng 1 ly size S', conditions: 'Áp dụng tại cửa hàng Highlands Coffee Đà Nẵng đến hết 30/12/2026.' }), 'Mua 2 tặng 1 · hạn 30/12');
  assert.equal(badge({}), 'Mua 1 tặng 1 · hạn 30/12', '"Zalo mini app" là cách lấy mã, không phải ví trả tiền');
});

test('âm: tên món chứa chữ giống ngân hàng/ví không thành điều kiện', () => {
  assert.equal(promoWhoShort('Giảm 20.000đ bánh Cheese Cake, Vibe Sundae', ''), '');
  assert.equal(promoWhoShort('Combo Momotaro 99K', 'Áp dụng mọi ngày.'), '');
});

test('âm: chữ "thành viên" ở câu tích điểm / cộng dồn coupon không phải điều kiện (Kichi-Kichi thật)', () => {
  assert.equal(promoWhoShort('Giảm 30K giá buffet', 'Giảm 30K trên mỗi suất Buffet Kichi, áp dụng cho nhóm 2-5 khách. Được áp dụng song song với các coupon tương đương tiền mặt (50.000VND) của thành viên Golden Gate, với điều kiện tổng giá trị ưu đãi không vượt quá 50% hoá đơn. Tỉ lệ tích luỹ theo quy định từng hạng thành viên.'), '');
  assert.equal(promoWhoShort('Giảm 8% đoàn đông', 'Ưu đãi áp dụng cho khách hàng là thành viên ứng dụng Golden Gate.'), 'thành viên');
});

test('âm: tên ngân hàng không kèm chữ trả tiền (cộng dồn ưu đãi) không thành điều kiện', () => {
  assert.equal(promoWhoShort('Giảm 20K combo', 'Được áp dụng song song với ưu đãi của VIB và MoMo.'), '');
  assert.equal(promoWhoShort('Giảm 20K combo', 'Không áp dụng khi thanh toán bằng thẻ VIB.'), '');
});

test('biên: nhãn chính thức đã có "Thành viên" thì không lặp', () => {
  const b = badge({ chain_id: 'lotteria', chain_name: 'Lotteria', promo_type: 'pct', title: '[memberday] thứ 4 ngập deal- vip giảm 20%, member giảm 10%',
    conditions: 'Thành viên Lotteria giảm 10%, VIP giảm 20% mỗi thứ 4.', official_source: true, badge_text: 'Thành viên giảm 10–20% thứ 4',
    expires_at: '2026-12-31', source_url: 'https://www.lotteria.vn/khuyen-mai' });
  assert.equal(b, 'Thành viên giảm 10–20% thứ 4 · hạn 31/12');
});

test('biên: học sinh, sinh viên; giữ tối đa một điều kiện', () => {
  assert.equal(promoWhoShort('Giảm 10% cho HSSV', ''), 'học sinh, sinh viên');
  assert.equal(promoWhoShort('Khách mới thanh toán thẻ Techcombank giảm 30K', ''), 'thẻ Techcombank');
  assert.equal(promoWhoShort('', ''), '');
});

test('P1: dấu chấm trong số tiền 100.000đ và tên miền không làm cắt ngang câu', () => {
  assert.equal(promoWhoShort('Giảm 20K', 'Không áp dụng đơn dưới 100.000đ khi thanh toán thẻ VIB.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Thanh toán đơn từ 100.000đ qua MoMo.'), 'trả qua MoMo');
  assert.equal(promoWhoShort('Giảm 20K', 'Đặt qua 2ly.vn và thanh toán thẻ VIB.'), 'thẻ VIB');
});

test('P1: chữ "The " trong tên quán không dính nhầm từ khóa thẻ; hỗ trợ dấu câu và Samsung/Google Pay', () => {
  assert.equal(promoWhoShort('Giảm 20K', 'Áp dụng tại The Coffee House song song ưu đãi VIB và MoMo.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Áp dụng tại The Alley, cộng dồn ưu đãi ZaloPay.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Ưu đãi cho chủ thẻ, chỉ áp dụng VIB.'), 'thẻ VIB');
  assert.equal(promoWhoShort('Giảm 20K với Samsung Pay', 'Áp dụng tại quầy.'), 'trả qua Samsung Pay');
  assert.equal(promoWhoShort('Giảm 20K với Google Pay', 'Áp dụng tại quầy.'), 'trả qua Google Pay');
});

test('P1: câu ghép phủ định giữ vế điều kiện trước dấu phẩy; loại "không dành cho" và khách cũ + mới', () => {
  assert.equal(promoWhoShort('Giảm 40K', 'Áp dụng khi thanh toán bằng thẻ VIB, không áp dụng đồng thời CTKM khác.'), 'thẻ VIB');
  assert.equal(promoWhoShort('Giảm 20K', 'Chỉ dành cho khách hàng mới, không áp dụng ngày lễ.'), 'khách mới');
  assert.equal(promoWhoShort('Giảm 20K', 'Không dành cho thành viên.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Không áp dụng cho thẻ VIB, thẻ Techcombank.'), '');
  assert.equal(promoWhoShort('Giảm 20K', 'Áp dụng cho cả khách cũ và khách mới.'), '');
});

test('P1: badge_text viết gọn không bị lặp nhãn điều kiện', () => {
  assert.equal(badge({ chain_id: 'katinat', chain_name: 'Katinat', promo_type: 'vnd', title: 'Ưu đãi thẻ VIB giảm 40K',
    conditions: 'Thanh toán bằng thẻ tín dụng VIB, không áp dụng cùng CTKM khác.', official_source: true,
    badge_text: 'Ưu đãi VIB giảm 40K', expires_at: '2026-12-31', source_url: 'https://2ly.vn/katinat#ma-90' }), 'Ưu đãi VIB giảm 40K · hạn 31/12');
  assert.equal(badge({ promo_type: 'vnd', title: 'Khách mới giảm 30K', conditions: 'Chỉ dành cho khách hàng mới tại quầy.',
    official_source: true, badge_text: 'Khách hàng mới giảm 30K' }), 'Khách hàng mới giảm 30K · hạn 30/12');
  assert.equal(badge({ promo_type: 'pct', title: 'Ưu đãi HSSV giảm 10%', conditions: 'Áp dụng cho học sinh, sinh viên.',
    official_source: true, badge_text: 'HSSV giảm 10%' }), 'HSSV giảm 10% · hạn 30/12');
  assert.equal(badge({ promo_type: 'vnd', title: 'Giảm 20K khi trả qua MoMo', conditions: 'Thanh toán qua ví MoMo.',
    official_source: true, badge_text: 'MoMo giảm 20K' }), 'MoMo giảm 20K · hạn 30/12');
});

test('P1: recheck_daily=true cho cùng phần đầu và điều kiện như nhánh thường; an toàn khi thiếu dữ liệu', () => {
  const common = { chain_id: 'pizza-hut', chain_name: 'Pizza Hut', promo_type: 'vnd', title: 'Giảm 40K pizza cuối tuần',
    conditions: 'Thanh toán bằng thẻ VIB tại cửa hàng.', official_source: true, badge_text: 'Giảm 40K pizza',
    source_url: 'https://pizzahut.vn/' };
  const daily = badge({ ...common, recheck_daily: true });
  const norm = normalizePromo(base({ ...common, recheck_daily: false }), { now: NOW_VN });
  assert.equal(norm.ok, true);
  const regularNoExp = buildPromoBadge({ ...norm.item, expires_at: null });
  assert.equal(daily, 'Giảm 40K pizza · thẻ VIB · JayT xem lại mỗi ngày');
  assert.equal(daily, `${regularNoExp} · JayT xem lại mỗi ngày`);
  assert.equal(badge({ ...common, badge_text: 'Ưu đãi VIB giảm 40K', recheck_daily: true }), 'Ưu đãi VIB giảm 40K · JayT xem lại mỗi ngày');
  assert.equal(promoWhoShort(null, undefined), '');
  assert.equal(buildPromoBadge(null), 'Ưu đãi quán');
});
