import test from 'node:test';
import assert from 'node:assert/strict';
import {collectAtDeepDeals, isUsedCellphonesItem} from '../scripts/at-deep-deals-job.mjs';

test('nhận hàng cũ CellphoneS, không nhầm củ sạc, đầm cũ sàn khác', () => {
 const used = ['Cáp Anker 322 - Cũ', 'iPhone XS Max 256GB Cũ đẹp', 'Apple iPhone 8 Plus 64GB cũ', 'Tai nghe (Cũ)', 'MacBook Air - Đã kích hoạt'];
 for (const title of used) assert.equal(isUsedCellphonesItem('cellphones', title, ''), true, title);
 for (const title of ['Củ sạc Anker 20W', 'Robot hút bụi Ecovacs X2', 'Cục sạc nhanh']) assert.equal(isUsedCellphonesItem('cellphones', title, ''), false, title);
 assert.equal(isUsedCellphonesItem('cellphones', 'iPhone 13', 'https://cellphones.com.vn/iphone-13-cu.html'), true);
 assert.equal(isUsedCellphonesItem('cellphones', 'Củ sạc', 'https://cellphones.com.vn/cu-sac-anker.html'), false);
 assert.equal(isUsedCellphonesItem('tiki', 'Ngôi nhà cũ', ''), false);
});

test('hàng cũ giảm sâu hơn không chiếm chỗ hàng mới', () => {
 const item = (id, name, sale, url) => ({product_id: id, name, price: 1000000, discount: sale, url: `https://cellphones.com.vn/${url}.html`,
  image: 'https://cdn2.cellphones.com.vn/a.jpg', aff_link: `https://go.isclix.com/deep_link/7056405346456083290?url=https%3A%2F%2Fcellphones.com.vn%2F${url}.html`, domain: 'cellphones.com.vn'});
 const out = collectAtDeepDeals({'cellphones.com.vn.json': {schema: 'jayt-at-scan-v1', at: '2026-12-08T00:00:00.000Z', items: [
  item('1', 'Tai nghe A - Cũ', 200000, 'tai-nghe-a-cu'), item('2', 'Tai nghe B', 600000, 'tai-nghe-b')]}}, {now: '2026-12-08T01:00:00.000Z', capPerPlatform: 1});
 assert.deepEqual(out.records.filter(r => r.platform === 'cellphones').map(r => r.product_id), ['2']);
});