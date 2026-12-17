import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {themPhamVi, xepNoiBat, tomToanSan} from '../lib/ma-pham-vi.mjs';

// 17/12 TĐH B7 (S69, Chủ tịch 15/12): mã đưa lên đầu (cửa sổ mã, dải vé, banner) phải là mã TOÀN SÀN có căn cứ giảm nhiều nhất,
// không phải mã tổng hợp chưa xác nhận, không phải mã một shop/một hãng.
const yeu = {id: 'y', platform: 'shopee', code: '7311250K', title: 'Mã Shopee 7311250K · Giảm 30% tối đa 50.000đ đơn từ 0đ', kind: 'PERCENT', value: 30, max_discount: 50000, min_spend: 0, scope: 'platform_wide', source: {label: 'bloggiamgia.vn (tổng hợp)'}};
const chac = (id, max, extra = {}) => ({id, platform: 'shopee', code: id.toUpperCase(), title: `Giảm ${max}đ`, kind: 'AMOUNT', value: max, discount_vnd: max, min_spend: 0, scope: 'platform_wide', may_xac_nhan: true, ...extra});
const shop = {id: 's', platform: 'shopee', code: 'ORIC', title: '[Orico Official Mall.VN]-Giảm 200,000 VNĐ', kind: 'AMOUNT', value: 200000, discount_vnd: 200000, scope: 'shop', shop_id: '1', source: {label: 'shopee.vn'}};

test('mã toàn sàn có căn cứ giảm nhiều nhất đứng đầu, trước mã tổng hợp và mã shop', () => {
  const r = themPhamVi([yeu, shop, chac('a', 20000), chac('b', 40000)]);
  assert.deepEqual(r.items.map(x => x.id).slice(0, 2), ['b', 'a']);
  assert.equal(r.items[0].dat_noi_bat, true);
  assert.equal(r.items.find(x => x.id === 'y').dat_noi_bat, false);
  assert.deepEqual(r.items.map(x => x.rank), [1, 2, 3, 4]);
});

test('không có mã toàn sàn có căn cứ: không mã nào gắn nổi bật, tóm tắt nói rõ 0', () => {
  const r = themPhamVi([yeu, shop]);
  assert.ok(r.items.every(x => x.dat_noi_bat === false));
  assert.deepEqual(r.toan_san, {so_ma: 1, co_can_cu: 0, so_freeship_can_cu: 0, loai_dau: null, dau_id: null, dau_code: null, giam_toi_da: null, nhan_dau: null});
});

test('ô "dùng mọi shop" của lợi nhất cho giỏ chỉ lấy mã toàn sàn có căn cứ', () => {
  const r = themPhamVi([yeu, shop]);
  assert.ok(r.loi_nhat_gio.every(g => !g.dung_moi_shop));
  const r2 = themPhamVi([yeu, chac('a', 20000)]);
  assert.equal(r2.loi_nhat_gio.find(g => g.gio === 100000).dung_moi_shop.id, 'a');
});

test('xepNoiBat: chỉ kéo mã nổi bật lên đầu theo mức giảm, giữ nguyên thứ tự phần còn lại, đánh lại rank', () => {
  const items = [{id: 'x', rank: 1}, {id: 'n1', dat_noi_bat: true, giam_toi_da: 10000, rank: 2}, {id: 'z', rank: 3}, {id: 'n2', dat_noi_bat: true, discount_vnd: 30000, kind: 'AMOUNT', rank: 4}];
  assert.deepEqual(xepNoiBat(items).map(x => [x.id, x.rank]), [['n2', 1], ['n1', 2], ['x', 3], ['z', 4]]);
  assert.deepEqual(tomToanSan([{pham_vi: 'toan_san', dat_noi_bat: true, id: 'n', code: 'C', giam_toi_da: 5}, {pham_vi: 'toan_san'}, {pham_vi: 'rieng_shop'}]), {so_ma: 2, co_can_cu: 1, so_freeship_can_cu: 0, loai_dau: 'giam', dau_id: 'n', dau_code: 'C', giam_toi_da: 5, nhan_dau: null});
});

test('gói khách thấy: export xếp lại kệ vouchers-* và gắn tóm tắt toan_san; ma:<san> mang tóm tắt', async () => {
  const ex = await readFile(new URL('../scripts/export-studio-bundle.mjs', import.meta.url), 'utf8');
  assert.match(ex, /sh\.items = xepNoiBat\(sh\.items/);
  assert.match(ex, /sh\.toan_san = tomToanSan\(sh\.items\)/);
  const kv = await readFile(new URL('../scripts/publish-ma-kv.mjs', import.meta.url), 'utf8');
  assert.match(kv, /p\.toan_san = pv\.toan_san/);
});
