import test from 'node:test';
import assert from 'node:assert/strict';
import {shelfVoucherScope} from '../scripts/export-studio-bundle.mjs';

test('mã shop không bao giờ thành toàn sàn (02/12: SKYT3000 −300.000đ bị gắn toàn sàn)', () => {
 assert.equal(shelfVoucherScope({title: '[SKY_TOOLS VIỆT NAM]-Giảm 300,000 VNĐ cho đơn tối thiểu 0 VNĐ', terms: 'Chỉ áp cho shop này. Giảm 300,000 VNĐ'}), 'shop');
 assert.equal(shelfVoucherScope({terms: 'Chỉ áp tại gian hàng Điện Tử Vũ Gia. Đơn tối thiểu 30.000đ.'}), 'shop');
 assert.equal(shelfVoucherScope({shop_id: '125656249'}), 'shop');
 assert.equal(shelfVoucherScope({title: '[Cửa hàng A] - Giảm 10K'}), 'shop');
});

test('scope có sẵn được giữ; toàn sàn thật vẫn là toàn sàn', () => {
 assert.equal(shelfVoucherScope({scope: 'category', terms: 'Chỉ áp cho shop này.'}), 'category');
 assert.equal(shelfVoucherScope({title: 'Giảm 15K đơn 99K', terms: 'Áp toàn sàn Shopee.'}), 'platform_wide');
 assert.equal(shelfVoucherScope({title: '[Shopee]-Mã toàn sàn 20K'}), 'platform_wide');
});

test('biên: null, rỗng, fallback', () => {
 assert.equal(shelfVoucherScope(null), 'platform_wide');
 assert.equal(shelfVoucherScope({}), 'platform_wide');
 assert.equal(shelfVoucherScope({}, 'shop'), 'shop');
 assert.equal(shelfVoucherScope({title: 'Giảm [10K]'}), 'platform_wide');
});
