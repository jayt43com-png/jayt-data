import test from 'node:test';
import assert from 'node:assert/strict';
import {giamChoGio, loiNhatGio, GIO_MAU} from '../lib/ma-pham-vi.mjs';

const tiktok = {id: 't', platform: 'tiktokshop', kind: 'PERCENT', value: 30, max_discount: 120000, min_spend: 100000, min_known: true, title: 'Voucher TikTok Shop giảm 30% tối đa 120.000đ cho đơn từ 100.000đ', pham_vi: 'toan_san', pham_vi_nhan: 'dùng mọi shop'};

test('dương: 4 giỏ ra đúng tiền bớt theo % và trần', () => {
 assert.deepEqual([100000, 300000, 500000, 1000000].map(g => giamChoGio(tiktok, g)), [30000, 90000, 120000, 120000]);
 assert.ok(GIO_MAU.includes(1000000));
 assert.equal(loiNhatGio([tiktok], [300000])[0].dung_moi_shop.giam, 90000);
});
test('âm: không rõ đơn tối thiểu thì không hứa số tiền', () => {
 const lzd = {platform: 'lazada', kind: 'PERCENT', value: 20, max_discount: 260000, min_known: false, title: 'Lazada 12.12 tặng voucher LazMall giảm 20% tối đa 260K', pham_vi: 'toan_san'};
 assert.equal(giamChoGio(lzd, 300000), 0);
 assert.deepEqual(loiNhatGio([lzd], [300000]), []);
});
test('âm: giỏ dưới đơn tối thiểu, hoặc % không có trần', () => {
 assert.equal(giamChoGio(tiktok, 99000), 0);
 assert.equal(giamChoGio({...tiktok, max_discount: undefined, title: 'giảm 30% đơn từ 100.000đ'}, 300000), 0);
});
test('biên: nguồn ghi rõ không cần đơn tối thiểu', () => {
 assert.equal(giamChoGio({platform: 'shopee', kind: 'AMOUNT', value: 20000, min_spend: 0, min_known: true, title: 'Giảm 20.000đ'}, 100000), 20000);
});