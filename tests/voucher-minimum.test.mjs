import assert from 'node:assert/strict';
import {test} from 'node:test';
import {voucherMinimumSpend} from '../scripts/build-snapshot.mjs';
import {voucherBasketHint} from '../lib/voucher-basket-hint.mjs';

test('voucher minimum: the feed field first, else the amount the code text names, else unknown', () => {
 assert.equal(voucherMinimumSpend({minimum_spend: 120000, description: 'cho đơn hàng từ ₫50.000'}), 120000);
 assert.equal(voucherMinimumSpend({description: 'Giảm ngay 10%, tối đa ₫50.000, cho đơn hàng từ ₫50.000'}), 50000);
 assert.equal(voucherMinimumSpend({title: 'Giảm ngay ₫5.000 cho đơn hàng từ ₫110.000'}), 110000);
 assert.equal(voucherMinimumSpend({description: 'Giảm 10%-tối đa 50,000 VNĐ cho đơn tối thiểu 0 VNĐ'}), undefined);   // 17/11: feed zero = unknown (freeship FSV rows carry 0 while their text says 45K)
 assert.equal(voucherMinimumSpend({description: 'Giảm 15K cho đơn từ 45K'}), 45000);
 assert.equal(voucherMinimumSpend({description: 'Mã giảm giá của shop'}), undefined);
 assert.equal(voucherMinimumSpend({}), undefined);
});
test('a code whose threshold is unknown never gets a "no minimum" sentence', () => {
 const minimum = voucherMinimumSpend({description: 'Mã giảm giá của shop', discount_value: 5000});
 assert.equal(minimum, undefined);
 assert.equal(voucherBasketHint({minimum_spend: 110000, discount_value: 5000}).label, 'Mua từ 110.000đ, giảm 5.000đ');
});