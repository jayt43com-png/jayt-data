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
  assert.equal(demandGroupOf('Dầu gội Clear 630g', compiled, 120000), 'do-tieu-dung');
  assert.equal(demandGroupOf('Giấy vệ sinh 10 cuộn', compiled, 60000), 'do-tieu-dung');
  assert.equal(demandGroupOf('Sách Đắc Nhân Tâm', compiled, 80000), 'sach');
});

test('an vat: bo mon noi cong dung chua benh, giu tra uong thuong', () => {
  assert.equal(demandGroupOf('Trà dây Lava túi lọc hỗ trợ giảm đau dạ dày', compiled, 90000), null);
  assert.equal(demandGroupOf('Cà phê hữu cơ thải độc đại tràng', compiled, 150000), null);
  assert.equal(demandGroupOf('Trà giảm cân Slim 30 gói', compiled, 120000), null);
  assert.equal(demandGroupOf('Trà xanh Thái Nguyên 200g', compiled, 80000), 'an-vat-do-uong');
});

test('demandTable: bang san x nhom, cong >= 10 mon giam >= 30% tren >= 2 san', async () => {
  const {demandTable} = await import('../scripts/demand-report.mjs');
  const items = [];
  for (let i = 0; i < 6; i++) items.push({platform: 'Tiki', id: 't' + i, name: 'Bánh quy bơ ' + i, priceVnd: 50000, discountRate: 0.4});
  for (let i = 0; i < 6; i++) items.push({platform: 'Shopee', id: 's' + i, name: 'Kẹo dẻo ' + i, priceVnd: 30000, discountRate: 35});
  items.push({platform: 'Shopee', id: 's0', name: 'Kẹo dẻo 0', priceVnd: 30000, discountRate: 35}); // trùng: không đếm 2 lần
  const r = demandTable(items, compiled);
  assert.deepEqual(r.table['an-vat-do-uong'].Tiki, {n: 6, deep30: 6, le500: 6, duoi100: 6});
  assert.equal(r.gate['an-vat-do-uong'].deep30, 12);
  // 15/12 S66 (TĐH đổi luật): 12 món ăn vặt không còn là ĐẠT; cần >= 100 món, >= 50 món dưới 100.000đ, >= 3 sàn.
  assert.equal(r.gate['an-vat-do-uong'].dat, false);
  assert.equal(r.thieu.length, 2);
  const du = demandTable(Array.from({length: 102}, (_, i) => ({platform: ['Tiki', 'Shopee', 'Lazada'][i % 3], id: 'x' + i, name: 'Nước giặt loại ' + i, priceVnd: i < 60 ? 80000 : 150000, discountRate: 20})), compiled);
  assert.equal(du.gate['do-tieu-dung'].dat, true); assert.equal(du.gate['an-vat-do-uong'].dat, false);
  assert.equal(r.verdict, 'CHUA_DAT');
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
