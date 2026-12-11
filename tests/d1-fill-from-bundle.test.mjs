import test from 'node:test';
import assert from 'node:assert/strict';
import {fillD1FromBundle, validSnapshotRoute} from '../lib/d1-fill-from-bundle.mjs';

// 06/12 TĐH (V2-11717): D1 47/0/0/0/0 mã so với gói 150/10/23/22/25, 0 mẹo so với 10 -> khách production chỉ thấy mã Shopee.
const NOW = Date.parse('2026-12-05T18:00:00Z');
const hx = (n) => n.toString(16).padStart(24, '0');
const go = (n) => '/go/snapshot-' + hx(n);
const route = (n, dest = 'https://www.lazada.vn/voucher/') => ({goPath: go(n), status: 'verified', fixtureOnly: false, platform: 'lazada',
  aff_link: 'https://go.isclix.com/deep_link/7056405346456083290/508715308950367350?url=' + encodeURIComponent(dest), destination_url: dest});
const v = (id, n, over = {}) => ({id, platform: 'lazada', title: 'Mã ' + id, image: null, goPath: go(n), expires_at: '2026-12-31T05:00:00.000Z', status: 'AVAILABLE', ...over});
const deal = (id, n, img, price = 100000) => ({id, platform: 'shopee', title: id, priceVnd: price, image: img, goPath: go(n), expiresAt: '2026-12-08T00:00:00.000Z'});
const empty = (id) => ({id, title: 'Voucher', status: 'EMPTY', emptyReason: 'Kệ này tạm trống, xem gợi ý ở kệ khác.', items: []});
const tip = (id, sources) => ({id, template: 'tip-v2:x', text: 'mẹo ' + id, sources, checkedAt: '2026-12-05T17:21:24.857Z', expiresAt: '2026-12-05T20:21:24.857Z'});

function d1() {
  return {snapshot: {schema: 'site-snapshot-v1', generatedAt: '2026-12-05T17:04:35.508Z', copy: {tips: []}, shelves: [
    {id: 'deals', title: 'Deal', status: 'READY', items: [deal('d1', 900, 'https://cf.shopee.vn/file/a')]},
    {id: 'vouchers-shopee', title: 'Voucher Shopee', status: 'READY', items: [v('s1', 1, {platform: 'shopee'})]},
    empty('vouchers-lazada')]}, routes: [route(900, 'https://shopee.vn/a'), route(1, 'https://shopee.vn/')], resolver: {links: []}, input: {}};
}
function goi() {
  return {snapshot: {schema: 'site-snapshot-v1', generatedAt: '2026-12-05T17:21:24.857Z', copy: {tips: []}, shelves: [
    {id: 'deals', items: [deal('d1', 900, '/assets/deals/shopee-1.webp')]},
    {id: 'vouchers-shopee', status: 'READY', items: [v('s1', 1, {platform: 'shopee'}), v('s2', 2, {platform: 'shopee'})]},
    {id: 'vouchers-lazada', title: 'Voucher Lazada', status: 'READY', emptyReason: null, items: [v('l1', 10), v('l2', 10), v('l3', 11)]},
    {id: 'vouchers-tiki', title: 'Voucher Tiki', status: 'READY', emptyReason: null, items: [v('t1', 20, {platform: 'tiki'})]}]},
    routes: [route(900, 'https://shopee.vn/a'), route(1, 'https://shopee.vn/'), route(2, 'https://shopee.vn/'), route(10), route(11), route(20, 'https://tiki.vn/khuyen-mai')]};
}
const shelf = (p, id) => p.snapshot.shelves.find((s) => s.id === id);

test('mã thiếu của mọi sàn sang D1 kèm route; kệ trống đổi sang READY; không trùng goPath', () => {
  const p = d1(), r = fillD1FromBundle(p, goi(), {now: NOW});
  assert.deepEqual(shelf(p, 'vouchers-lazada').items.map((x) => x.id), ['l1', 'l2', 'l3']);
  assert.equal(shelf(p, 'vouchers-lazada').status, 'READY');
  assert.equal(shelf(p, 'vouchers-lazada').emptyReason, null);
  assert.deepEqual(shelf(p, 'vouchers-shopee').items.map((x) => x.id), ['s1', 's2']);
  assert.deepEqual(shelf(p, 'vouchers-tiki').items.map((x) => x.id), ['t1']); // kệ D1 chưa có -> tạo theo gói
  const paths = p.routes.map((x) => x.goPath);
  assert.equal(new Set(paths).size, paths.length);
  assert.ok([go(2), go(10), go(11), go(20)].every((g) => paths.includes(g)));
  assert.deepEqual(r.vouchers, {lazada: 3, tiki: 1, shopee: 1});
  assert.equal(r.routes, 4);
});

test('mã hết hạn, mã không có route hợp lệ, mã có ảnh cục bộ -> không mang', () => {
  const g = goi();
  shelf(g, 'vouchers-lazada').items = [v('het', 10, {expires_at: '2026-12-05T17:00:00.000Z', expiresAt: '2026-12-05T17:00:00.000Z'}), v('khong-route', 77), v('anh', 11, {image: '/assets/x.webp'}), v('ok', 11)];
  g.routes.push({...route(77), status: 'pending'});
  const p = d1(); fillD1FromBundle(p, g, {now: NOW});
  assert.deepEqual(shelf(p, 'vouchers-lazada').items.map((x) => x.id), ['ok']);
  assert.ok(!p.routes.some((x) => x.goPath === go(77)));
});

test('validSnapshotRoute theo luật Worker: sai tiền tố, url lệch đích, máy chủ lạ, trạng thái -> sai', () => {
  assert.equal(validSnapshotRoute(route(5)), true);
  assert.equal(validSnapshotRoute({...route(5), aff_link: 'https://evil.example/deep_link/7056405346456083290?url=' + encodeURIComponent('https://www.lazada.vn/voucher/')}), false);
  assert.equal(validSnapshotRoute({...route(5), destination_url: 'https://www.lazada.vn/khac/'}), false);
  assert.equal(validSnapshotRoute(route(5, 'https://example.com/')), false);
  assert.equal(validSnapshotRoute({...route(5), fixtureOnly: true}), false);
  assert.equal(validSnapshotRoute({...route(5), goPath: '/go/brand-x'}), false);
  assert.equal(validSnapshotRoute(null), false);
});

test('mẹo: D1 < 3 mẹo -> mang mẹo có đủ nguồn trong D1; ảnh nguồn lấy theo món D1; nguồn thiếu hoặc lệch giá thì bỏ', () => {
  const g = goi();
  g.snapshot.copy.tips = [
    tip('ok', [{shelfId: 'vouchers-lazada', itemId: 'l1', image: null}, {shelfId: 'deals', itemId: 'd1', image: '/assets/deals/shopee-1.webp', priceVnd: 100000}]),
    tip('thieu-nguon', [{shelfId: 'deals', itemId: 'khong-co', image: null}]),
    tip('lech-gia', [{shelfId: 'deals', itemId: 'd1', priceVnd: 90000}])];
  const p = d1(), r = fillD1FromBundle(p, g, {now: NOW});
  assert.deepEqual(p.snapshot.copy.tips.map((t) => t.id), ['ok']);
  assert.equal(p.snapshot.copy.tips[0].sources[1].image, 'https://cf.shopee.vn/file/a');
  assert.equal(r.tips, 1);
  assert.deepEqual(Object.keys(p.snapshot.copy.tips[0]).sort(), Object.keys(g.snapshot.copy.tips[0]).sort()); // không thêm khóa mới
});

test('mẹo: D1 đã có >= 3 mẹo -> giữ nguyên; mẹo hết hạn không mang', () => {
  const g = goi(); g.snapshot.copy.tips = [tip('ok', [{shelfId: 'deals', itemId: 'd1'}])];
  const p = d1(); p.snapshot.copy.tips = [tip('a', []), tip('b', []), tip('c', [])];
  fillD1FromBundle(p, g, {now: NOW});
  assert.deepEqual(p.snapshot.copy.tips.map((t) => t.id), ['a', 'b', 'c']);
  const p2 = d1(); fillD1FromBundle(p2, g, {now: Date.parse('2026-12-05T21:00:00Z')});
  assert.deepEqual(p2.snapshot.copy.tips, []);
});

test('ngân sách byte: không vượt maxBytes, sàn ít mã nhất được mang trước, phần thừa đếm held', () => {
  const p = d1(), base = JSON.stringify(p).length;
  const r = fillD1FromBundle(p, goi(), {now: NOW, maxBytes: base + 700});
  assert.ok(JSON.stringify(p).length <= base + 700);
  assert.ok(r.held > 0);
  assert.ok((r.vouchers.tiki || 0) + (r.vouchers.lazada || 0) >= 1);
  assert.equal(r.vouchers.shopee || 0, 0);
});

test('đầu vào hỏng -> không đổi gì', () => {
  const p = d1(), before = JSON.stringify(p);
  assert.deepEqual(fillD1FromBundle(p, null, {now: NOW}), {vouchers: {}, tips: 0, routes: 0, held: 0});
  assert.deepEqual(fillD1FromBundle({snapshot: {}}, goi(), {now: NOW}), {vouchers: {}, tips: 0, routes: 0, held: 0});
  assert.equal(JSON.stringify(p), before);
});

test('11/12 M2: mã cùng id đã có trên D1 được thay bằng bản gói đọc nguồn mới hơn; bản gói cũ hơn thì giữ', () => {
 const old = '2026-12-05T08:00:00.000Z', fresh = '2026-12-05T17:30:00.000Z';
 const payload = {snapshot: {shelves: [{id: 'vouchers-lazada', title: 'V', status: 'READY', items: [v('a', 1, {source: {checkedAt: old}}), v('b', 2, {source: {checkedAt: fresh}})]}]}, routes: [route(1), route(2)]};
 const bundle = {snapshot: {shelves: [{id: 'vouchers-lazada', title: 'V', status: 'READY', items: [v('a', 1, {source: {checkedAt: fresh}}), v('b', 2, {source: {checkedAt: old}})]}]}, routes: [route(1), route(2)]};
 const out = fillD1FromBundle(payload, bundle, {now: NOW});
 const items = payload.snapshot.shelves[0].items;
 assert.equal(items.length, 2);
 assert.equal(items.find(x => x.id === 'a').source.checkedAt, fresh);
 assert.equal(items.find(x => x.id === 'b').source.checkedAt, fresh);
 assert.equal(out.refreshed, 1);
});
