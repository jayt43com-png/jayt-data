import test from 'node:test';
import assert from 'node:assert/strict';
import {khopChac, laCombo, chuan} from '../scripts/sach-nguon.mjs';

test('khopChac: dương - cùng tên, khác ngoặc tái bản và chữ "Sách"', () => {
  assert.equal(khopChac('Doraemon Tập 1: Chú Khủng Long Của Nobita', 'Sách Doraemon Tập 1: Chú Khủng Long Của Nobita [Tái Bản 2023]'), true);
});
test('khopChac: âm - khác tập, khác bộ (Plus), tên quá ngắn', () => {
  assert.equal(khopChac('Doraemon Tập 1', 'Doraemon Tập 10'), false);
  assert.equal(khopChac('Doraemon Tập 1', 'Doraemon Plus Tập 1'), false);
  assert.equal(khopChac('Abc', 'Abc'), false);
});
test('khopChac/laCombo: biên - dấu tiếng Việt và đ; combo nhận đúng', () => {
  assert.equal(chuan('Đội Quân'), 'doi quan');
  assert.equal(laCombo('Combo Thám Tử Lừng Danh Conan 5 tập'), true);
  assert.equal(laCombo('Trọn bộ Shin cậu bé bút chì'), true);
  assert.equal(laCombo('Bộ 3 cuốn Dế Mèn'), true);
  assert.equal(laCombo('Doraemon Tập 1'), false);
});

// 12/12 TĐH: combo Kim Đồng thêm vào kệ Sách, không rớt 48 cuốn Tiki; so 2 nơi chỉ cặp khớp chắc.
test('banGhiKimDong: dương - combo có link AccessTrade thành bản ghi đối tác kimdong -> kệ Sách, qua guard', async () => {
  const {banGhiKimDong} = await import('../scripts/sach-nguon.mjs');
  const {partnerOfferIdentity} = await import('../lib/partner-offer-filter.mjs');
  const {guardRecord} = await import('../lib/truth-and-affiliate-guard.mjs');
  const at = '2026-12-12T00:00:00.000Z';
  const [r] = banGhiKimDong([{id: '123', ten: 'Combo Nhà khoa học nhí (5 quyển)', gia: 165000, gia_niem_yet: 200000, anh: 'https://cdn.x/a.jpg', url: 'https://nxbkimdong.com.vn/products/a',
    aff_link: 'https://go.isclix.com/deep_link/7056405346456083290?url=https%3A%2F%2Fnxbkimdong.com.vn%2Fproducts%2Fa', combo: true}], {at});
  assert.deepEqual(partnerOfferIdentity(r), {partner: 'kimdong', shelf: 'books'});
  assert.equal(guardRecord(r, {now: Date.parse(at)}).status, 'AVAILABLE');
  assert.equal(r.listing_price_vnd, 200000);
});
test('banGhiKimDong: âm - sách lẻ, link không https, giá 0 thì bỏ; giá niêm yết không lớn hơn giá bán thì không có giá gốc', async () => {
  const {banGhiKimDong} = await import('../scripts/sach-nguon.mjs');
  const base = {id: '1', ten: 'Combo A (2 tập)', gia: 50000, url: 'https://nxbkimdong.com.vn/a', aff_link: 'https://go.isclix.com/deep_link/1', combo: true};
  assert.equal(banGhiKimDong([{...base, combo: false}, {...base, aff_link: 'http://x'}, {...base, gia: 0}], {at: '2026-12-12T00:00:00Z'}).length, 0);
  assert.equal(banGhiKimDong([{...base, gia_niem_yet: 50000}], {at: '2026-12-12T00:00:00Z'})[0].listing_price_vnd, undefined);
});
test('capBooksShelf + ganSoNoiKhac: biên - 48 Tiki giữ đủ, Kim Đồng tối đa 24 thêm vào; so 2 nơi gắn đúng món, món khác không đổi', async () => {
  const {capBooksShelf, ganSoNoiKhac} = await import('../scripts/build-snapshot.mjs');
  const tiki = Array.from({length: 60}, (_, i) => ({id: 'tiki:book-tiki-' + i, platform: 'tiki'}));
  const kd = Array.from({length: 30}, (_, i) => ({id: 'kimdong:kd-' + i, platform: 'kimdong'}));
  const out = capBooksShelf([...kd.slice(0, 5), ...tiki, ...kd.slice(5)]);
  assert.equal(out.filter(x => x.platform === 'tiki').length, 48);
  assert.equal(out.filter(x => x.platform === 'kimdong').length, 24);
  const g = ganSoNoiKhac([{id: 'tiki:book-tiki-7'}, {id: 'kimdong:kd-9'}, {id: 'tiki:book-tiki-8'}], [{tiki_id: '7', kd_id: '9', gia_kimdong: 26000, gia_tiki: 35000, observed_at: 'x'}]);
  assert.deepEqual(g[0].so_noi_khac, {noi: 'NXB Kim Đồng', gia_vnd: 26000, khop: 'cung-cuon', observed_at: 'x'});
  assert.equal(g[1].so_noi_khac.noi, 'Tiki');
  assert.equal(g[2].so_noi_khac, undefined);
});
