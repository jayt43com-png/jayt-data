'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const { chamKC04, chamGC06, docChuHan } = require('../opc-qa/lib/y-tuong-han.cjs');
const NOW = Date.parse('2026-12-14T06:00:00Z'), NGAY = 864e5;
const ma = [{ code: 'AFFDSHOPEE', expires_at: new Date(NOW + 17 * NGAY + 3 * 36e5).toISOString() }, { code: 'NOEXP1', expires_at: null }];

test('KC-04 duong: "Con 17 ngay" khop expires_at cua chinh ma', () => {
  const r = chamKC04([{ chu: 'Còn 17 ngày', the: 'Shopee Bớt 30K AFFDSHOPEE Còn 17 ngày' }], ma, NOW);
  assert.equal(r.s, 'PASS', r.ev);
});
test('KC-04 am (ca 2): ve han lech expires_at 3 ngay -> FAIL', () => {
  const r = chamKC04([{ chu: 'Còn 20 ngày', the: 'AFFDSHOPEE Còn 20 ngày' }], ma, NOW);
  assert.equal(r.s, 'FAIL'); assert.match(r.ev, /lech expires_at 2\.9|lech expires_at 3/);
});
test('KC-04 am: ve co han ma ma khong co expires_at -> FAIL', () => {
  assert.equal(chamKC04([{ chu: 'Còn 5 ngày', the: 'NOEXP1 Còn 5 ngày' }], ma, NOW).s, 'FAIL');
});
test('KC-04 am: ve co han ma khong tim duoc ma -> FAIL', () => {
  assert.equal(chamKC04([{ chu: 'Còn 5 ngày', the: 'Bớt 10K Còn 5 ngày' }], ma, NOW).s, 'FAIL');
});
test('KC-04 bien: lech dung 1 ngay van dat; khong co ve -> khong ap dung', () => {
  assert.equal(chamKC04([{ chu: 'Còn 16 ngày', the: 'AFFDSHOPEE' }], ma, NOW).s, 'PASS');
  assert.equal(chamKC04([], ma, NOW).s, 'PASS');
});
test('KC-04 doc chu "Han HH:MM mai" va "Het HH:MM"', () => {
  assert.equal(docChuHan('Hạn 23:59 mai', NOW).kieu, 'mai');
  assert.equal(docChuHan('Hết 21:00', NOW).kieu, 'homnay');
});

const moc = [{ date: new Date(NOW + 2 * NGAY).toISOString(), platform: 'shopee', source: 'shopee.vn/m/...' }];
test('GC-06 am (ca 1): huy hieu sale khong co moc co nguon -> FAIL', () => {
  const r = chamGC06('Giờ vàng Còn 2 ngày · Shopee (16/12)', false, [{ date: new Date(NOW + 2 * NGAY).toISOString() }], NOW);
  assert.equal(r.s, 'FAIL', r.ev);
});
test('GC-06 duong: huy hieu khop moc co nguon', () => {
  assert.equal(chamGC06('Còn 2 ngày · Shopee (16/12)', false, moc, NOW).s, 'PASS');
});
test('GC-06 am: huy hieu lech moc co nguon -> FAIL', () => {
  assert.equal(chamGC06('Còn 9 ngày · Shopee', false, moc, NOW).s, 'FAIL');
});
test('GC-06: chi ve ma "Con 17 ngay" (khong phai huy hieu sale) -> khong ap dung', () => {
  assert.equal(chamGC06('AFFDSHOPEE Còn 17 ngày', false, [], NOW).s, 'PASS');
});
test('GC-06 am: co lich 14 ngay ma 0 moc co nguon -> FAIL', () => {
  assert.equal(chamGC06('', true, [], NOW).s, 'FAIL');
});

const maLz = [{ platform: 'lazada', value: 10, min_spend: 250000, giam_toi_da: 75000, expires_at: new Date(NOW + 16 * NGAY + 5 * 36e5).toISOString() }, { platform: 'tiktokshop', value: 30, min_spend: 100000, giam_toi_da: 120000, expires_at: null }];
test('KC-04 ve khong in ma: khop theo san + don tu + % + toi da', () => {
  const r = chamKC04([{ chu: 'Còn 16 ngày', san: 'lazada', the: 'LazadaBớt 30.000đDùng ở mọi shop LazadaĐơn từ 250.000đ · 10%, tối đa 75.000đCòn 16 ngày' }], maLz, NOW);
  assert.equal(r.s, 'PASS', r.ev);
});
test('KC-04 am: ve khop noi dung nhung lech 3 ngay -> FAIL', () => {
  assert.equal(chamKC04([{ chu: 'Còn 19 ngày', san: 'lazada', the: 'Đơn từ 250.000đ · 10%, tối đa 75.000đ' }], maLz, NOW).s, 'FAIL');
});
test('KC-04 am: ve khop noi dung ma ma khong co expires_at -> FAIL', () => {
  assert.equal(chamKC04([{ chu: 'Còn 5 ngày', san: 'tiktok', the: 'TikTokBớt 30.000đ Đơn từ 100.000đ · 30%, tối đa 120.000đ' }], maLz, NOW).s, 'FAIL');
});
test('KC-04 am: ve khong khop ma nao (don tu khac) -> FAIL', () => {
  assert.equal(chamKC04([{ chu: 'Còn 16 ngày', san: 'lazada', the: 'Đơn từ 999.000đ · 10%' }], maLz, NOW).s, 'FAIL');
});

test('KC-04 ve trang chu khong co san: khop theo so tren ve o moi san', () => {
  assert.equal(chamKC04([{ chu: 'Còn 16 ngày', san: '', the: '75.000đTối đaGiảm 10%, tối đa 75.000đĐơn từ 250.000đCòn 16 ngàyLưu mã' }], maLz, NOW).s, 'PASS');
});
test('KC-04 uu dai khong in so: khop ten rieng trong tieu de; lech -> FAIL', () => {
  const mb = [{ platform: 'cellphones', title: 'Giảm thêm khi thanh toán thẻ VPBank', expires_at: new Date(NOW + 17 * NGAY + 36e5).toISOString() }];
  assert.equal(chamKC04([{ chu: 'Còn 17 ngày', san: 'cellphones', the: 'CellphoneSƯu đãi tự ápThẻ VPBank · Còn 17 ngàyXem cách dùng' }], mb, NOW).s, 'PASS');
  assert.equal(chamKC04([{ chu: 'Còn 25 ngày', san: 'cellphones', the: 'Thẻ VPBank · Còn 25 ngày' }], mb, NOW).s, 'FAIL');
  assert.equal(chamKC04([{ chu: 'Còn 17 ngày', san: 'cellphones', the: 'Thẻ TPBank · Còn 17 ngày' }], mb, NOW).s, 'FAIL');
});
