import test from 'node:test';
import assert from 'node:assert/strict';
import {selectWalletPromos, vnToday, cleanText} from '../lib/wallet-promos-bundle.mjs';

const NOW = Date.parse('2026-12-02T05:00:00Z');
const row = o => ({vi: 'zalopay', san: 'Vinpearl', giam_vnd: 2000000, han: '2026-12-31', url_nguon: 'https://zalopay.vn/x', ten: 'Ưu đãi Vinpearl', ...o});

test('giữ ưu đãi thật còn hạn, đổi tên ví', () => {
 const r = selectWalletPromos([{offers: [row()]}], {now: NOW});
 assert.equal(r.length, 1); assert.equal(r[0].wallet, 'ZaloPay'); assert.equal(r[0].giam_vnd, 2000000);
});
test('loại hết hạn, không số tiền, không link https, bài thông báo/danh sách', () => {
 const r = selectWalletPromos([{items: [row({han: '2026-12-01'}), row({giam_vnd: 0}), row({url_nguon: 'http://x'}), row({ten: 'Thông báo danh sách khách hàng nhận hỗ trợ'}), row({vi: 'paypal'})]}], {now: NOW});
 assert.equal(r.length, 0);
});
test('bỏ chữ cấm trong tên, mỗi ví tối đa 2, giảm nhiều trước', () => {
 const items = [row({ten: 'Giảm sốc Đừng bỏ lỡ', san: 'A', giam_vnd: 10000}), row({san: 'B', giam_vnd: 50000}), row({san: 'C', giam_vnd: 30000}), row({vi: 'momo', san: 'D', giam_vnd: 20000})];
 const r = selectWalletPromos([{offers: items}], {now: NOW});
 assert.deepEqual(r.map(x => x.san), ['B', 'C', 'D']);
 assert.ok(!/đừng bỏ lỡ|sốc/i.test(r.map(x => x.ten).join(' ')));
});
test('dữ liệu rỗng/sai -> mảng rỗng, ngày VN đúng', () => {
 assert.deepEqual(selectWalletPromos(null), []);
 assert.deepEqual(selectWalletPromos([{}, null]), []);
 assert.equal(vnToday(Date.parse('2026-12-01T18:00:00Z')), '2026-12-02');
 assert.equal(cleanText('  a   b  '), 'a b');
});
