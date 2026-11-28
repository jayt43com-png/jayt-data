import assert from 'node:assert/strict';
import {test} from 'node:test';
import {classifyDealBucket, cleanProductTitle, heroScore, isExcludedJunkSku, isNicheAccessory, pickHeroIndex, promoteHero} from '../lib/hero-pick.mjs';

const card = (id, extra = {}) => ({id, title: 'San pham ' + id, image: 'https://x/a.jpg', priceVnd: 100000, saving_vnd: 50000, sold: 0, ...extra});
test('hero score needs a picture, a price and a real saving', () => {
 assert.equal(heroScore(card('a', {image: null})), 0);
 assert.equal(heroScore(card('a', {saving_vnd: 0})), 0);
 assert.equal(heroScore(card('a', {priceVnd: 0})), 0);
 assert.ok(heroScore(card('a', {sold: 1000})) > heroScore(card('a', {sold: 0})));
});
test('hero: biggest saving x popularity wins, a book only when nothing else qualifies', () => {
 const items = [card('book-1', {title: 'Sách Tư Tưởng Việt Nam', saving_vnd: 400000}), card('b', {saving_vnd: 300000, sold: 200}), card('c', {saving_vnd: 900000, sold: 5})];
 assert.equal(pickHeroIndex(items), 2);
 assert.equal(pickHeroIndex([items[0], card('x', {image: null})]), 0);
 assert.equal(pickHeroIndex([]), -1);
});
test('promote: the chosen card goes first, the rest keep their order, an already-first hero changes nothing', () => {
 const items = [card('a', {saving_vnd: 10000}), card('b', {saving_vnd: 20000}), card('c', {saving_vnd: 900000})];
 const out = promoteHero(items);
 assert.deepEqual(out.items.map(i => i.id), ['c', 'a', 'b']);
 assert.deepEqual(out.moved, {from: 2, id: 'c'});
 assert.equal(promoteHero(out.items).moved, null);
 assert.equal(items.length, 3);
});
test('Wave 7: junk mold/teacher-gift filter, niche silver/spice/29k demotion, and classifyDealBucket', () => {
 assert.equal(isExcludedJunkSku('Khuôn silicon khuôn con gấu Bracele bear khuôn rau câu'), true);
 assert.equal(isExcludedJunkSku('Khuôn ép silicon hình gấu bông Barcelo Bear'), true);
 assert.equal(isExcludedJunkSku('khuon rau cau 4d hoa sen'), true);
 assert.equal(isExcludedJunkSku('Khuôn làm bánh sinh nhật tròn'), true);
 assert.equal(isExcludedJunkSku('Túi quà tặng mẹ tặng cô giáo nhân dịp 20.11'), true);
 assert.equal(isExcludedJunkSku('tang co giao bo qua luu niem'), true);
 assert.equal(isExcludedJunkSku('Dầu dưỡng sáng đường nét trên khuôn mặt 80ml'), false);

 assert.equal(isNicheAccessory('Lắc chân nữ bạc ta kiểu nơ nhẹ nhàng'), true);
 assert.equal(isNicheAccessory('Mặt cỏ 4 lá bạc ta đủ màu'), true);
 assert.equal(isNicheAccessory('[ XẢ HÀNG ] Túi xách nữ Túi đeo chéo nữ 29k'), true);
 assert.equal(isNicheAccessory('Gói 150gr Gia vị Lẩu cay Tứ Xuyên SANWU'), true);
 assert.equal(isNicheAccessory('Bình giữ nhiệt Lock&Lock 500ml thép không gỉ'), false);

 assert.equal(classifyDealBucket({id: 'book-1', title: 'Sách Tư Duy Nhanh Và Chậm', priceVnd: 120000}), 'book');
 assert.equal(classifyDealBucket({id: 'u1', title: 'Khăn mặt sợi tre 30x50cm', priceVnd: 35000}), 'under65k');
 assert.equal(classifyDealBucket({id: 'u2', title: 'Cọ vệ sinh tai nghe', listingPrice: 49000}), 'under65k');
 assert.equal(classifyDealBucket({id: 't1', title: 'Chuột không dây Logitech M331', category: 'Phụ kiện', priceVnd: 299000}), 'tech_150_600');
 assert.equal(classifyDealBucket({id: 'e1', title: 'Nước tẩy trang La Roche-Posay 400ml', category: 'Chăm sóc cá nhân', priceVnd: 320000}), 'essential_80_350');
 assert.equal(classifyDealBucket({id: 'f1', title: 'Áo giữ nhiệt nam cổ cao lót nỉ', category: 'Thời trang', priceVnd: 189000}), 'essential_80_350');
 assert.equal(classifyDealBucket({id: 'o1', title: 'Nồi chiên không dầu 5L', category: 'Gia dụng', priceVnd: 890000}), 'other');
});

test('Wave 8: cleanProductTitle fixes glued category suffixes and Uper typo; niche camera/lens demoted', () => {
 assert.equal(cleanProductTitle('Bộ cọ vệ sinh tai nghe 3 trong 1 tiện lợi làm sạchPhụ Kiện Điện Thoại'), 'Bộ cọ vệ sinh tai nghe 3 trong 1 tiện lợi làm sạch');
 assert.equal(cleanProductTitle('Sách Collins - English For Life - Speaking B2 Uper'), 'Sách Collins - English For Life - Speaking B2 Upper');
 assert.equal(isNicheAccessory('Ống kính Apexel Macro 100mm cho điện thoại'), true);
 assert.equal(isNicheAccessory('Camera IP ngoài trời Ezviz H8C 2K'), true);
 assert.equal(isNicheAccessory('Đèn LED trợ sáng từ tính Ulanzi M10'), true);
});
