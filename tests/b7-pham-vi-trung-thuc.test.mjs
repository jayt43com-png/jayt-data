import test from 'node:test';
import assert from 'node:assert/strict';
import {themPhamVi, phamViNhan, nguonGhi} from '../lib/ma-pham-vi.mjs';
import {viGate, copyGate} from '../lib/copy-gate.mjs';

// 17/12 TĐH B7 việc 1: mã chưa có căn cứ (dat_noi_bat false) không được ghi "dùng mọi shop" như cam kết của JayT.
// Câu phạm vi nói đúng điều nguồn ghi, có tên nguồn; không dùng chữ "chưa xác nhận".
const yeu = {id: 'y', platform: 'shopee', code: '7311250K', title: 'Mã Shopee 7311250K · Giảm 30% tối đa 50.000đ đơn từ 0đ', kind: 'PERCENT', value: 30, max_discount: 50000, min_spend: 0, scope: 'platform_wide', source: {label: 'bloggiamgia.vn (tổng hợp)'}};
const lz = {id: 'l', platform: 'lazada', title: 'Voucher Lazada Max giảm 10% tối đa 75K đơn hàng từ 250K', kind: 'PERCENT', value: 10, max_discount: 75000, min_spend: 250000, scope: 'platform_wide', source: {label: 'iprice.vn'}};
const chac = {id: 'c', platform: 'lazada', code: 'LZ1', title: 'Giảm 20.000đ', kind: 'AMOUNT', value: 20000, discount_vnd: 20000, min_spend: 0, scope: 'platform_wide', may_xac_nhan: true};

test('mã toàn sàn chưa có căn cứ: không "mọi shop", ghi theo nguồn có tên nguồn', () => {
  const r = themPhamVi([yeu, lz, chac]);
  for (const id of ['y', 'l']) {
    const x = r.items.find(i => i.id === id);
    assert.equal(x.dat_noi_bat, false);
    assert.doesNotMatch(`${x.pham_vi_nhan} ${x.mo_ta}`, /mọi shop/i, id);
    assert.doesNotMatch(`${x.pham_vi_nhan} ${x.mo_ta}`, /chưa xác nhận/i, id);
  }
  assert.equal(r.items.find(i => i.id === 'y').pham_vi_nhan, 'bloggiamgia.vn ghi áp toàn sàn Shopee');
  assert.equal(r.items.find(i => i.id === 'l').pham_vi_nhan, 'iprice.vn ghi áp toàn sàn Lazada');
  assert.equal(r.items.find(i => i.id === 'c').pham_vi_nhan, 'dùng mọi shop');
});

test('không có tên nguồn thì vẫn nói là nguồn ghi, không khẳng định thay JayT', () => {
  assert.equal(nguonGhi({platform: 'tiki'}), 'nguồn ghi áp toàn sàn Tiki');
  assert.equal(phamViNhan({platform: 'tiki', dat_noi_bat: false}, 'toan_san'), 'nguồn ghi áp toàn sàn Tiki');
  assert.equal(phamViNhan({platform: 'tiki'}, 'toan_san'), 'dùng mọi shop');
});

test('câu mới qua cổng chữ (viGate, copyGate)', () => {
  for (const s of ['bloggiamgia.vn ghi áp toàn sàn Shopee', 'nguồn ghi áp toàn sàn Tiki']) {
    const v = viGate(s); assert.ok(v === true || v?.ok !== false, JSON.stringify(v));
    const c = copyGate(s); assert.ok(c === true || c?.ok !== false, JSON.stringify(c));
  }
});
