import test from 'node:test';
import assert from 'node:assert/strict';
import {inferShopeeCategory} from '../scripts/shopee-product-job.mjs';
test('inferShopeeCategory: chỉ suy ra ngành khi TÊN nói rõ; còn lại để trống', () => {
 assert.equal(inferShopeeCategory('Sách Collins IELTS'), 'Sách');
 assert.equal(inferShopeeCategory('Tai nghe Bluetooth Sony'), 'Công nghệ');
 assert.equal(inferShopeeCategory('Bình giữ nhiệt Lock&Lock 500ml'), 'Gia dụng');
 assert.equal(inferShopeeCategory('Balo laptop chống nước'), 'Phụ kiện');
 for (const n of ['Váy bầu thiết kế', 'Sữa dưỡng thể trắng da', 'Đồ chơi xếp hình', '', null]) assert.equal(inferShopeeCategory(n), '', String(n));
});