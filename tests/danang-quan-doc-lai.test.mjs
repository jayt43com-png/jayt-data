import test from 'node:test';
import assert from 'node:assert/strict';
import {pageText, refresh, stillListed, giaTrenTrang} from '../scripts/danang-quan-doc-lai.mjs';
import {menuShelfRows} from '../lib/danang-menu.mjs';

const now = Date.parse('2026-12-09T00:00:00Z');
const row = {name: 'Mì Quảng Cô A', address: '12 Lê Lợi, Đà Nẵng', verified: true, source_url: 'https://a.vn/x', source_quote: 'ngon nhất xóm nhỏ', observed_at: '21/11/2026', price_per_person_min_vnd: 25000};
test('con ten va dia chi tren nguon thi gia han, khong thi giu ngay cu', () => {
 assert.equal(stillListed(row, pageText('<p>Mì Quảng Cô A</p> 12 Lê Lợi')), true);
 assert.equal(stillListed(row, pageText('<p>Mì Quảng Cô A</p> chỗ khác')), false);
 assert.equal(refresh([row], new Map([['https://a.vn/x', pageText('Mì Quảng Cô A, 12 Lê Lợi')]]), now).rows[0].observed_at, new Date(now).toISOString());
 assert.equal(refresh([row], new Map(), now).rows[0].observed_at, '21/11/2026');
});
const cafe = {id: 'c', name: 'Quán C', address_approx: '1 Trần Phú', verification_status: 'DA_XAC_MINH', source_url: 'https://c.vn/', price_range_per_cup: '30.000đ - 50.000đ', verified_hours: '07:00 - 22:00', verified_at: '2026-11-01T00:00:00Z', expires_at: '2026-12-01T00:00:00Z'};
test('quan ca phe qua han doc: con 30 ngay chi giu ten, dia chi, gio, khong gia', () => {
 const kept = menuShelfRows({cafeArgon: [cafe]}, [], now);
 assert.equal(kept.length, 1);
 assert.equal(kept[0].row.price_range, undefined);
 assert.ok(Date.parse(kept[0].options.expiresAt) > now);
 assert.equal(menuShelfRows({cafeArgon: [cafe]}, [], now + 40 * 86400000).length, 0);
});
test('18/12 gia phai con tren trang nguon moi co moc gio do gia: so nha, gia quan khac khong tinh', () => {
 const q = {...row, price_per_person_max_vnd: 40000}, co = (h, khac) => giaTrenTrang(q, pageText(h), khac);
 assert.equal(co('Mì Quảng Cô A, 12 Lê Lợi. Giá: 25.000đ - 40.000đ'), true);
 assert.equal(co('Mì Quảng Cô A giá 25k đến 40k'), true);
 assert.equal(co('Mì Quảng Cô A giá 25 - 40.000 đồng'), true);
 assert.equal(co('Mì Quảng Cô A, 25 Lê Lợi, giá 40.000đ'), false);
 assert.equal(co('Mì Quảng Cô A, 12 Lê Lợi'), false);
 assert.equal(co('Mì Quảng Cô A, 12 Lê Lợi. Bún Bà Tư giá 25.000đ - 40.000đ', ['bun ba tu']), false);
 const p = h => refresh([{...q, price_checked_at: 'cu'}], new Map([['https://a.vn/x', pageText(h)]]), now).rows[0];
 assert.equal(p('Mì Quảng Cô A, 12 Lê Lợi giá 25.000đ - 40.000đ').price_checked_at, new Date(now).toISOString());
 assert.equal('price_checked_at' in p('Mì Quảng Cô A, 12 Lê Lợi'), false);
});
