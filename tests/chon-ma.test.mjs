import test from 'node:test';
import assert from 'node:assert/strict';
import {chonMaChoMon} from '../lib/chon-ma.mjs';

const now = Date.parse('2026-12-12T12:00:00Z'), gio = h => new Date(now - h * 3600000).toISOString();
const ma = them => ({id: 'm1', status: 'AVAILABLE', title: 'Giảm 10.000đ', kind: 'AMOUNT', discount_vnd: 10000, don_toi_thieu: 100000, pham_vi: 'toan_san', code: 'ABC', expiresAt: gio(-48), source: {label: 'shopee.vn', checkedAt: gio(1), goPath: '/go/a'}, ...them});
const mon = them => ({id: 'x', platform: 'shopee', title: 'Món', priceVnd: 120000, ...them});

test('du don: chon MOT ma bot nhieu tien nhat, co don tu, han that, ma chep', () => {
 const r = chonMaChoMon(mon(), [ma(), ma({id: 'm2', kind: 'PERCENT', value: 20, max_discount: 15000, code: 'XYZ'})], now);
 assert.deepEqual(r.chon, {voucher_id: 'm2', code: 'XYZ', cach: 'chep_ma', bot_vnd: 15000, don_tu: 100000, han: gio(-48), chi_shop: null, nguon: 'shopee.vn', goPath: '/go/a', gia_sau_du_kien: 105000});
 assert.equal(r.thieu, null);
});
test('thieu don: noi con thieu bao nhieu, khong co gia sau ma', () => {
 const r = chonMaChoMon(mon({priceVnd: 80000}), [ma()], now);
 assert.equal(r.chon, null); assert.equal(r.thieu.thieu_vnd, 20000); assert.equal('gia_sau_du_kien' in r.thieu, false);
 assert.equal(chonMaChoMon(mon({priceVnd: 60000}), [ma()], now).thieu, null); // thiếu quá nửa giá món thì không gợi ý
});
test('Lazada, TikTok: luu ma trong app, khong dua ma chep', () => {
 for (const platform of ['lazada', 'TikTok', 'tiktokshop']) { const r = chonMaChoMon(mon({platform}), [ma({source: {label: platform === 'lazada' ? 'lazada.vn' : 'shop.tiktok.com', checkedAt: gio(1), goPath: '/go/a'}})], now); assert.equal(r.chon.cach, 'luu_trong_app'); assert.equal(r.chon.code, null); }
});
test('uu dai theo the ngan hang: chi ghi dieu kien, khong chon san', () => {
 const r = chonMaChoMon(mon({platform: 'CellphoneS', priceVnd: 5000000}), [ma({title: 'Giảm 600.000đ khi thanh toán bằng thẻ Techcombank', pham_vi: 'chuong_trinh', don_toi_thieu: 4000000}), ma({id: 'i', title: 'Giảm 1 triệu iPhone 18 Pro bằng thẻ Vikki Bank', don_toi_thieu: 4000000})], now);
 assert.equal(r.chon, null); assert.equal(r.thieu, null); assert.equal(r.the.length, 1); assert.match(r.the[0].dieu_kien, /thẻ Techcombank/);
});
test('khong chon: het han, kiem qua 48 gio, khach moi, freeship, chuong trinh rieng, phan tram khong tran, khong ro don toi thieu', () => {
 const xau = [ma({expiresAt: gio(1)}), ma({source: {checkedAt: gio(50)}}), ma({title: 'Khách mới giảm 10.000đ'}), ma({pham_vi: 'freeship'}), ma({pham_vi: 'chuong_trinh'}), ma({kind: 'PERCENT', value: 50}), ma({don_toi_thieu: null}), ma({new_user_only: true})];
 for (const x of xau) assert.deepEqual(chonMaChoMon(mon(), [x], now), {chon: null, thieu: null, the: []});
});
test('ma rieng shop chi ap dung dung shop do', () => {
 const x = ma({pham_vi: 'rieng_shop', scope: 'shop', shop_id: '77', shop_ten: 'Lá Tre'});
 assert.equal(chonMaChoMon(mon({shop_id: 77}), [x], now).chon.chi_shop, 'Lá Tre');
 assert.equal(chonMaChoMon(mon({shop_id: 78}), [x], now).chon, null); assert.equal(chonMaChoMon(mon(), [x], now).chon, null);
});
test('ma da gan san cho mon (best_coupon) duoc tinh lai theo gia va han', () => {
 const b = {voucher_id: 'tiki:rule-1', code: 'BRITA', save_vnd: 10000, discount_vnd: 10000, min_spend: 0, expires_at: gio(-5), checked_at: gio(3)};
 assert.equal(chonMaChoMon(mon({platform: 'tiki', best_coupon: b}), [], now).chon.bot_vnd, 10000);
 assert.equal(chonMaChoMon(mon({platform: 'tiki', best_coupon: {...b, expires_at: gio(1)}}), [], now).chon, null);
});
