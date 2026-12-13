// 12/12 M4 (A2): món của chính gian đang live, ghép shop_id với deals:shopee. Chạy câu SQL thật trên SQLite (node:sqlite).
import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {SHOP_DEALS_SQL, SHOP_DEALS_LABEL, attachShopDeals, shopDealRows, shopDealItem, shopsForDeals} from '../workers/san-live/worker.mjs';

const NOW = Date.UTC(2026, 11, 12, 3, 0, 0);
const OBS = new Date(NOW - 3600e3).toISOString();
const item = (id, over = {}) => ({id: 'shopee:' + id, name: 'Son ' + id, image: 'https://cf.shopee.vn/file/vn-' + id, salePrice: 99000, discountRate: 0.4,
  goPath: '/go/sp-' + id, observed_at: OBS, ...over});
const items = [
  item(1, {product_url: 'https://shopee.vn/product/146369071/2001'}),
  item(2, {route: {aff_link: 'https://go.isclix.com/deep_link/1?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F146369071%2F2002'}, discountRate: 0.55}),
  item(3, {url: 'https://shopee.vn/Ten-mon-i.146369071.2003', discountRate: 0.3}),
  item(4, {shop_id: 146369071, discountRate: 0.2}),
  item(5, {product_url: 'https://shopee.vn/product/999/146369071'}), // số shop là mã món, không phải shop
  item(6, {product_url: 'https://shopee.vn/product/71080167/3001'}),
];
function bang(items) {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE jayt_kv (key TEXT PRIMARY KEY, payload TEXT)');
  db.prepare('INSERT INTO jayt_kv VALUES (?, ?)').run('deals:shopee', JSON.stringify({items}));
  return db;
}
const moi = (ds, shops) => shopDealRows(bang(ds).prepare(SHOP_DEALS_SQL).get()?.payload, shops);
const rows = (shops) => moi(items, shops);
/* câu đang chạy trước 13/12 (tính món × gian, ~3.000 dòng/lượt), giữ để so kết quả */
const SQL_CU = `SELECT s.value AS shop, e.value AS item FROM jayt_kv k, json_each(k.payload, '$.items') e, json_each(?1) s
 WHERE k.key = 'deals:shopee' AND (
  CAST(COALESCE(json_extract(e.value, '$.shop_id'), json_extract(e.value, '$.shopid'), json_extract(e.value, '$.shopId'), '') AS TEXT) = s.value
  OR (COALESCE(json_extract(e.value, '$.product_url'), '') || ' ' || COALESCE(json_extract(e.value, '$.productUrl'), '') || ' ' || COALESCE(json_extract(e.value, '$.url'), '')
   || ' ' || COALESCE(json_extract(e.value, '$.route.url'), '') || ' ' || COALESCE(json_extract(e.value, '$.route.aff_link'), '') || ' ' || COALESCE(json_extract(e.value, '$.affiliate_url'), '')) GLOB ('*[/.F%]' || s.value || '[/.F%]*'))`;
const cu = (ds, shops) => bang(ds).prepare(SQL_CU).all(JSON.stringify(shops));
const doc = () => ({counts: {}, sessions: [
  {id: 'a', shop_id: '146369071', is_live: true, day_vn: '2026-12-12'},
  {id: 'b', shop_id: '71080167', is_live: false, day_vn: '2026-12-12'},
  {id: 'c', shop_id: '555', is_live: false, day_vn: '2026-12-14'},
  {id: 'd', shop_id: null, is_live: true, day_vn: '2026-12-12'},
]});

test('SQL ghép theo shop trong link thường, link mã hóa, -i.shop.món và trường shop_id; không nhầm mã món', () => {
  const got = rows(['146369071']).map((r) => r.item.id).sort();
  assert.deepEqual(got, ['shopee:1', 'shopee:2', 'shopee:3', 'shopee:4']);
});

test('tối đa 3 món, giảm sâu trước, nhãn đúng, chỉ phiên đang live hoặc hôm nay', () => {
  const d = doc();
  assert.deepEqual(shopsForDeals(d, NOW), ['146369071', '71080167']);
  attachShopDeals(d, rows(shopsForDeals(d, NOW)), NOW);
  const a = d.sessions[0];
  assert.equal(a.shop_deals.length, 3);
  assert.deepEqual(a.shop_deals.map((x) => x.discount_pct), [55, 40, 30]);
  assert.equal(a.shop_deals_label, SHOP_DEALS_LABEL);
  assert.equal(a.shop_deals[0].go_url, 'https://jayt43.com/go/sp-2');
  assert.equal(a.shop_deals[0].observed_at, OBS);
  assert.equal(d.sessions[1].shop_deals.length, 1);
  assert.equal(d.sessions[2].shop_deals, undefined);
  assert.equal(d.counts.shop_deals, 2); assert.equal(d.counts.shop_deals_asked, 2);
});

test('món thiếu ảnh/giá/giảm/link /go hoặc cũ > 24 giờ thì bỏ; không có trường giá trong live', () => {
  assert.equal(shopDealItem(item(9, {image: ''}), NOW), null);
  assert.equal(shopDealItem(item(9, {salePrice: 0}), NOW), null);
  // Dạng thật của deals:shopee: giá ở priceVnd, giờ ở observedAt, không có salePrice.
  const real = shopDealItem({name: 'Bình nước', image: 'https://cf.shopee.vn/file/vn-x', priceVnd: 59000, discountRate: 0.35, goPath: '/go/snapshot-16809f91aa7144009caa8c42', observedAt: OBS}, NOW);
  assert.equal(real.price, 59000); assert.equal(real.discount_pct, 35); assert.equal(real.observed_at, OBS);
  assert.equal(shopDealItem(item(9, {discountRate: 0}), NOW), null);
  assert.equal(shopDealItem(item(9, {goPath: 'https://evil.example/x'}), NOW), null);
  assert.equal(shopDealItem(item(9, {observed_at: new Date(NOW - 25 * 3600e3).toISOString()}), NOW), null);
  const ok = shopDealItem(item(9), NOW);
  assert.deepEqual(Object.keys(ok).sort(), ['discount_pct', 'go_url', 'image', 'name', 'observed_at', 'price', 'source']);
});

test('13/12: đọc 1 dòng rồi lọc trong Worker cho kết quả giống hệt câu SQL cũ', () => {
  let h = 7; const r = (n) => (h = (h * 1103515245 + 12345) % 2147483648) % n;
  const shops = ['146369071', '71080167', '999', '14636907', '555', '88201679'];
  const mau = [(s, i) => ({product_url: `https://shopee.vn/product/${s}/${i}`}), (s, i) => ({route: {aff_link: `https://go.isclix.com/x?url=https%3A%2F%2Fshopee.vn%2Fproduct%2F${s}%2F${i}`}}),
    (s, i) => ({url: `https://shopee.vn/a-i.${s}.${i}`}), (s) => ({shop_id: Number(s)}), (s) => ({shopid: s}), (s) => ({shopId: s, shop_id: null}), (s, i) => ({affiliate_url: `https://shopee.vn/product/${i}/${s}`}),
    (s, i) => ({productUrl: `https://shopee.vn/product/1${s}/${i}`, route: {url: `https://shopee.vn/${s}/`}}), (s, i) => ({shop_id: '', shopid: s, url: null}), () => ({route: null})];
  const ds = Array.from({length: 1500}, (_, i) => item(i, {...mau[r(mau.length)](shops[r(shops.length)], 1000 + i), discountRate: (10 + r(60)) / 100}));
  const gon = (x) => x.map((y) => y.shop + '|' + (typeof y.item === 'string' ? JSON.parse(y.item) : y.item).id).sort();
  const a = cu(ds, shops), b = moi(ds, shops);
  assert.ok(a.length > 500); assert.deepEqual(gon(b), gon(a));
  const d = {counts: {}, sessions: shops.map((s) => ({id: s, shop_id: s, is_live: true, day_vn: '2026-12-12'}))};
  assert.deepEqual(attachShopDeals(structuredClone(d), b, NOW), attachShopDeals(structuredClone(d), a, NOW));
  assert.deepEqual(shopDealRows(undefined, shops), []); assert.deepEqual(shopDealRows('không phải JSON', ['123']), []);
  assert.doesNotMatch(SHOP_DEALS_SQL, /json_each/);
});
