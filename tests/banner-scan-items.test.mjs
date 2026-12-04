// 04/12 TĐH: nhãn ảnh băng rôn phải gắn vào kệ deals mà bundle thật ghi ra.
// Lỗi cũ: lấy dealsShelf trước khi snapshot.shelves bị thay bằng bản sao -> bundle deals 0 nhãn (liveDealsMulti 52 nhãn),
// ảnh "HOÀN TIỀN 20% / GIAO HỎA TỐC 2H" lên đầu trang chủ, cổng quy chuẩn OCR trượt.
import test from 'node:test';
import assert from 'node:assert/strict';
import { bannerScanItems } from '../scripts/export-studio-bundle.mjs';

const mkSnapshot = () => ({ shelves: [
 { id: 'books', items: [{ id: 'b1', image: '/assets/deals/b1.webp' }] },
 { id: 'deals', items: [{ id: 'd1', image: '/assets/deals/d1.webp' }, { id: 'd2', image: '/assets/deals/d2.webp' }] }
] });

test('dương: sau khi kệ bị thay bằng bản sao, quét đúng món của kệ mới (cùng đối tượng bundle ghi ra)', () => {
 const snapshot = mkSnapshot();
 const stale = snapshot.shelves.find(s => s.id === 'deals');
 snapshot.shelves = snapshot.shelves.map(sh => sh.id === 'deals' ? { ...sh, items: sh.items.map(it => ({ ...it, final_price_view: {} })) } : sh);
 const items = bannerScanItems(snapshot);
 for (const it of items) it.imageKind = 'banner';
 const fresh = snapshot.shelves.find(s => s.id === 'deals');
 assert.equal(fresh.items.every(it => it.imageKind === 'banner'), true);
 assert.equal(stale.items.some(it => it.imageKind === 'banner'), false);
});

test('dương: gộp thêm liveDealsMulti sau kệ deals', () => {
 const live = [{ id: 'l1', image: '/assets/deals/l1.webp' }];
 assert.deepEqual(bannerScanItems(mkSnapshot(), live).map(it => it.id), ['d1', 'd2', 'l1']);
});

test('âm: không quét kệ khác (sách giữ bìa có chữ)', () => {
 assert.equal(bannerScanItems(mkSnapshot()).some(it => it.id === 'b1'), false);
});

test('biên: thiếu kệ deals / snapshot rỗng / live không phải mảng -> không lỗi', () => {
 assert.deepEqual(bannerScanItems({ shelves: [{ id: 'books', items: [] }] }), []);
 assert.deepEqual(bannerScanItems(null, null), []);
 assert.deepEqual(bannerScanItems({}, [{ id: 'x' }]).map(it => it.id), ['x']);
});
