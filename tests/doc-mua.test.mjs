import test from 'node:test';
import assert from 'node:assert/strict';
import {docNut, docTieuDe, ghepBam} from '../scripts/doc-mua.mjs';

test('tiêu đề: giao diện đang chạy và go-live-3 đều đọc được; câu khác không nhận bừa', () => {
  assert.deepEqual(docTieuDe('1042 món giá thật · Hiển thị 24/1042'), {kieu: 'cu', tong: 1042, hien: 1042});
  assert.deepEqual(docTieuDe('1.567 món vừa túi tiền'), {kieu: 'moi', tong: 1567, hien: null});
  assert.equal(docTieuDe('Món không kèm mã: giá trên thẻ là giá cuối').tong, -1);
  assert.equal(docTieuDe('').tong, -1);
});
test('nút sàn: đủ 5 sàn, số có dấu chấm, nút không có số thì bỏ', () => {
  assert.deepEqual(docNut(['Shopee (1.416)', 'CellphoneS (253)', 'TikTok (217)', 'Lazada (339)', 'Tiki (342)']), {Shopee: 1416, CellphoneS: 253, TikTok: 217, Lazada: 339, Tiki: 342});
  assert.deepEqual(docNut(['Shopee', 'Tất cả (9)']), {});
});
test('bấm sàn: nhãn có số nhưng khách không thấy thẻ, sai sàn hoặc tiêu đề lệch thì tính 0 và báo lỗi', () => {
  const t = (the, tieuDe = 339) => ghepBam([{san: 'Lazada', nhan: 339, tieuDe, the}]);
  assert.deepEqual(t({lazada: 24}), {san: {Lazada: 339}, loiDoc: []});
  for (const x of [t({}), t({lazada: 20, tiki: 4}), t({lazada: 24}, 1567)]) { assert.equal(x.san.Lazada, 0); assert.equal(x.loiDoc.length, 1); }
});