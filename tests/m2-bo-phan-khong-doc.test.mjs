// 13/12 M2: gói vượt trần 3,3 MiB -> bỏ phần không trang nào đọc, không bỏ món, mã, đường mua, ảnh, giá hay điều kiện.
import test from 'node:test';
import assert from 'node:assert/strict';
import {boPhanKhongDoc} from '../lib/payload-compact.mjs';

const media = (o = {}) => ({ratio: '1:1', width: 480, height: 480, fit: 'contain', padding: 0.08, background: '#FFFFFF', src: 'https://x/a.jpg', srcset: '', sizes: '100vw', placeholderColor: '#FFFFFF', focal: {x: 0.5, y: 0.5}, fallback: {type: 'initial', text: 'P', background: '#F5F5F7', color: '#1D1D1F', platform: 'tiki', excludeFromImageRow: false, active: false}, ...o});
const mon = (id, o = {}) => ({id, title: id, platform: 'tiki', priceVnd: 1000, listingPriceVnd: 2000, goPath: '/go/snapshot-' + id, stock_left: 5, stock_read_at: 't', sold: 9, sold_read_at: 't', refresh_by: 't', statusReason: 'R', best_coupon: {voucher_id: 'v1', code: 'ABC', min_spend: 99000}, final_price_view: {disclaimer: 'd'}, ...o});

test('giu du mon, ma, duong mua, gia, dieu kien; bo phan khong doc', () => {
 const goc = {routes: [{goPath: '/go/snapshot-a'}], snapshot: {shelves: [{id: 'deals', items: [mon('a', {added_by: 'd1-enrich', coupon_ids: ['v1', 'v2'], media: media()}), mon('b', {coupon_ids: ['v1']})]}]}};
 const g = structuredClone(goc); assert.equal(boPhanKhongDoc(g), g);
 const [a, b] = g.snapshot.shelves[0].items;
 assert.equal(g.snapshot.shelves[0].items.length, 2); assert.deepEqual(g.routes, goc.routes);
 for (const k of ['id', 'title', 'priceVnd', 'listingPriceVnd', 'goPath', 'stock_left', 'stock_read_at', 'sold', 'best_coupon', 'final_price_view']) assert.deepEqual(a[k], goc.snapshot.shelves[0].items[0][k], k);
 for (const k of ['coupon_ids', 'refresh_by', 'statusReason', 'sold_read_at']) assert.equal(k in a, false, k);
 assert.deepEqual(b.coupon_ids, []); // vong-cloud-gate nhận ra món chèn bằng mảng này
 assert.deepEqual(a.media, {ratio: '1:1', width: 480, height: 480, fit: 'contain', padding: 0.08, src: 'https://x/a.jpg', fallback: {text: 'P', background: '#F5F5F7', color: '#1D1D1F', active: false}});
});
test('srcset that, tieu diem lech va mon thieu anh giu nguyen; chay lai khong doi', () => {
 const thieu = media({src: '', fallback: {type: 'initial', text: 'K', active: true}}), that = media({srcset: 'a 1x', focal: {x: 0.2, y: 0.5}});
 const g = {shelves: [{id: 'x', items: [{id: 1, media: structuredClone(thieu)}, {id: 2, media: that}, null]}, {id: 'rong'}]};
 boPhanKhongDoc(g);
 assert.deepEqual(g.shelves[0].items[0].media, thieu);
 assert.equal(g.shelves[0].items[1].media.srcset, 'a 1x'); assert.equal(g.shelves[0].items[1].media.sizes, '100vw'); assert.deepEqual(g.shelves[0].items[1].media.focal, {x: 0.2, y: 0.5});
 const lan1 = JSON.stringify(g); boPhanKhongDoc(g); assert.equal(JSON.stringify(g), lan1);
 assert.doesNotThrow(() => boPhanKhongDoc({})); assert.doesNotThrow(() => boPhanKhongDoc(null));
});