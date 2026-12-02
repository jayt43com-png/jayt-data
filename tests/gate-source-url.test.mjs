import test from 'node:test';
import assert from 'node:assert/strict';
import {gateSourceUrl} from '../scripts/export-studio-bundle.mjs';

test('lấy URL trang sàn thật cho Tiki và CellphoneS', () => {
 assert.equal(gateSourceUrl({product_url: 'https://tiki.vn/p123.html'}, 'tiki'), 'https://tiki.vn/p123.html');
 assert.equal(gateSourceUrl({}, 'cellphones', {destination_url: 'https://cellphones.com.vn/tu-chong-am.html'}), 'https://cellphones.com.vn/tu-chong-am.html');
 assert.equal(gateSourceUrl({url: 'https://www.cellphones.com.vn/a'}, 'cellphones'), 'https://www.cellphones.com.vn/a');
 // dạng feed AccessTrade thật: URL sàn nằm trong tham số url của link trung gian
 assert.equal(gateSourceUrl({affiliate_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Ftiki.vn%2Fsach-p415822.html%3Fspid%3D118954'}, 'tiki'), 'https://tiki.vn/sach-p415822.html?spid=118954');
 assert.equal(gateSourceUrl({discountEvidence: {source_url: 'https://cellphones.com.vn/x.html'}}, 'cellphones'), 'https://cellphones.com.vn/x.html');
 assert.equal(gateSourceUrl({affiliate_url: 'https://go.isclix.com/deep_link/1/2?url=https%3A%2F%2Fevil.com%2Ftiki.vn'}, 'tiki'), null);
});

test('không nhận URL sai sàn, http, hay link trung gian', () => {
 assert.equal(gateSourceUrl({product_url: 'http://tiki.vn/p1'}, 'tiki'), null);
 assert.equal(gateSourceUrl({product_url: 'https://go.isclix.com/deep_link/x'}, 'tiki'), null);
 assert.equal(gateSourceUrl({product_url: 'https://eviltiki.vn/p'}, 'tiki'), null);
 assert.equal(gateSourceUrl({product_url: 'https://tiki.vn/p'}, 'cellphones'), null);
});

test('biên: null, rỗng, sàn lạ, URL hỏng', () => {
 assert.equal(gateSourceUrl(null, 'tiki'), null);
 assert.equal(gateSourceUrl({}, 'tiki', null), null);
 assert.equal(gateSourceUrl({product_url: 'https://shopee.vn/x'}, 'shopee'), null);
 assert.equal(gateSourceUrl({product_url: 'not a url'}, 'tiki'), null);
});
