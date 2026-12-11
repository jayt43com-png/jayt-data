import test from 'node:test';
import assert from 'node:assert/strict';
import {compileGroups, demandGroupOf, pickDemandExtra, loadDemandConfig} from '../lib/demand-groups.mjs';

const compiled = compileGroups(loadDemandConfig().groups);

test('demandGroupOf: nhom theo khach JayT, so co dau, loai tru dung loai', () => {
  assert.equal(demandGroupOf('Sữa rửa mặt Cetaphil 125ml', compiled, 180000), 'cham-soc-da-ca-nhan');
  assert.equal(demandGroupOf('Sữa tươi TH true milk 1L', compiled, 35000), 'an-vat-do-uong');
  assert.equal(demandGroupOf('Cáp sạc Type-C 1m', compiled, 59000), 'phu-kien-dien-thoai');
  assert.equal(demandGroupOf('Bộ chuyển cấp điện', compiled, 59000), null);
  assert.equal(demandGroupOf('Bẫy chuột thông minh', compiled, 90000), null);
  assert.equal(demandGroupOf('Chuột không dây Logitech', compiled, 250000), 'cong-nghe-phu');
  assert.equal(demandGroupOf('Bình giữ nhiệt Lock&Lock 500ml', compiled, 290000), 'phong-tro-gia-dung-nho');
  assert.equal(demandGroupOf('Sách Đắc Nhân Tâm', compiled, 80000), 'sach');
});

test('demandGroupOf: vuot tran gia vua tui thi khong vao nhom', () => {
  assert.equal(demandGroupOf('Giày chạy bộ Nike', compiled, 2500000), null);
  assert.equal(demandGroupOf('Giày chạy bộ Nike', compiled, 450000), 'thoi-trang-giay-tui');
});

test('pickDemandExtra: chi them mon bi tran loai, nhom trong so cao truoc, khong qua extra', () => {
  const mk = (t, i) => ({title: t, price: 100000, i});
  const kept = [mk('Laptop', 0)];
  const qualified = [kept[0], mk('Sữa rửa mặt A', 1), mk('Sữa rửa mặt B', 2), mk('Bánh quy', 3), mk('Áo dài cưới', 4)];
  assert.deepEqual(pickDemandExtra(qualified, kept, {extra: 2, compiled}).map(x => x.i), [3, 1]);
  assert.deepEqual(pickDemandExtra(qualified, kept, {extra: 0, compiled}), []);
});
