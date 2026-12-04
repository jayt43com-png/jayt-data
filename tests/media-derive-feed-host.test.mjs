import test from 'node:test';
import assert from 'node:assert/strict';
import {deriveMedia, canonFeedImage} from '../lib/media-derive.mjs';

// 04/12 TĐH: dữ liệu sống có 136 ảnh Shopee ở cf.shopee.vn (ngoài CSP và ngoài danh sách máy chủ của giao diện) nên cả kệ Shopee bị loại.
// cf.shopee.vn/file/X và down-vn.img.susercontent.com/file/X trả cùng một tệp (đã so mã băm 04/12).
const feed = url => deriveMedia({kind: 'product', title: 'Sốt Mapo', platform: 'shopee', image: {aiGenerated: false, feedUrl: url}});

test('dương: ảnh Shopee cf.shopee.vn đổi về down-vn.img.susercontent.com cùng mã tệp', () => {
 assert.equal(feed('https://cf.shopee.vn/file/sg-11134201-8262p-mme6aa9d9s792a').src, 'https://down-vn.img.susercontent.com/file/sg-11134201-8262p-mme6aa9d9s792a');
 assert.equal(canonFeedImage('https://cf.shopee.vn/file/vn-11134207-7ra0g-abc_tn'), 'https://down-vn.img.susercontent.com/file/vn-11134207-7ra0g-abc_tn');
});

test('dương: ảnh Lazada vn-live-0N.slatic.net/p/ đổi về lzd-img-global.slatic.net/g/p/', () => {
 assert.equal(feed('https://vn-live-01.slatic.net/p/abc123.jpg').src, 'https://lzd-img-global.slatic.net/g/p/abc123.jpg');
});

test('âm: máy chủ khác giữ nguyên, không bịa địa chỉ', () => {
 for (const u of ['https://down-vn.img.susercontent.com/file/x1', 'https://salt.tikicdn.com/cache/a.jpg', 'https://cdn2.cellphones.com.vn/x.jpg', 'https://p16-oec-sg.ibyteimg.com/a~tplv.jpeg']) {
  assert.equal(feed(u).src, u);
 }
 assert.equal(canonFeedImage('https://cf.shopee.vn/other/x'), 'https://cf.shopee.vn/other/x');
 assert.equal(canonFeedImage('https://evil.cf.shopee.vn.example.com/file/x'), 'https://evil.cf.shopee.vn.example.com/file/x');
});

test('biên: đuôi truy vấn bị bỏ, giá trị rỗng/không phải chuỗi giữ nguyên, http không nhận', () => {
 assert.equal(canonFeedImage('https://cf.shopee.vn/file/abc?x=1'), 'https://down-vn.img.susercontent.com/file/abc');
 assert.equal(canonFeedImage(''), '');
 assert.equal(canonFeedImage(null), null);
 assert.equal(canonFeedImage('http://cf.shopee.vn/file/abc'), 'http://cf.shopee.vn/file/abc');
 assert.equal(feed('http://cf.shopee.vn/file/abc').src, null);
});
