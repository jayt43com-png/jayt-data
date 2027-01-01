import test from 'node:test';
import assert from 'node:assert/strict';
import {ganKe, chonQuanOsm} from '../lib/dn-ke-hop-tui.mjs';

const now = Date.parse('2026-12-11T12:00:00Z');
const han = '2026-12-17T07:00:00Z';
const q = (id, ten, ke, gia) => ({id, name_vi: ten, shelf: ke, image: 'https://a/x.jpg', imageSource: 'https://foody.vn/x', price_range: {min_vnd: gia, max_vnd: gia * 3}, open_label: '07:00 - 22:00', hours: [['07:00', '22:00']], district: 'Hải Châu', expires_at: han, observed_at: '2026-12-10T07:00:00Z'});
const snap = () => ({
 shelves: [{id: 'danang-coffee', items: [{id: 'c1', title: 'Highlands Coffee', name_vi: 'Highlands Coffee'}, {id: 'c2', title: 'Trình cà phê'}]},
  {id: 'danang-places', items: [{id: 'p1', title: 'Bếp Hên'}]}],
 dnQuan: {items: [q('f1', 'EZI Coffee', 'danang-coffee', 12000), q('f0', 'MiLan Milktea', 'danang-coffee', 9000), q('f2', 'Bún Mắm Ngọc', 'danang-places', 20000), q('f3', 'Trình cà phê - 12 Lê Lợi', 'danang-coffee', 20000), {...q('f4', 'Hết hạn', 'danang-places', 1000), expires_at: '2026-12-01T00:00:00Z'}]},
 dnUuDaiChuoi: {items: [{chain: 'highlands', name: 'Highlands Coffee', badge: 'Mua 1 tặng 1 · khách mới · hạn 30/12', line: 'Mua 1 tặng 1', dk: ['Khách mới.'], han: '2026-12-30', go: '/go/brand-highlands-zalo'},
  {chain: 'katinat', name: 'Katinat', badge: 'Cũ', han: '2026-12-01', go: '/go/x'}]}
});

test('quan co gia len dau ke, re truoc, khong bot quan cu', () => {
 const s = snap();
 assert.equal(ganKe(s, now), 2);
 const cf = s.shelves[0].items;
 assert.deepEqual(cf.map(i => i.title_short || i.title), ['Highlands Coffee', 'MiLan Milktea', 'EZI Coffee', 'Trình cà phê']);
 assert.equal(cf[1].price_range.min_vnd, 9000);
 // Worker loc: source.checkedAt <= now va expiresAt > now
 assert.ok(Date.parse(cf[1].source.checkedAt) <= now && Date.parse(cf[1].expiresAt) > now);
 assert.equal(cf.length, 4); // Trinh ca phe da co tren ke -> khong them trung
 const pl = s.shelves[1].items;
 assert.deepEqual(pl.map(i => i.title_short || i.title), ['Bún Mắm Ngọc', 'Hết hạn', 'Bếp Hên']); // 18/12: quan qua han doc lai con 30 ngay, KHONG kem gia
 assert.equal(pl[1].price_range, undefined); assert.equal(pl[1].source.checkedAt, '2026-12-10T07:00:00Z'); assert.ok(Date.parse(pl[1].expiresAt) - now < 30 * 864e5);
});

test('Highlands nhan uu dai Zalo con han, chuoi het han bo qua', () => {
 const s = snap(); ganKe(s, now);
 const hl = s.shelves[0].items.find(i => i.title === 'Highlands Coffee');
 assert.equal(hl.venue_promos.length, 1);
 assert.equal(hl.venue_promos[0].goPath, '/go/brand-highlands-zalo');
 assert.match(hl.venue_promos[0].promo_badge, /Mua 1 tặng 1/);
 assert.match(hl.venue_promos[0].conditions, /Zalo mini app/);
});

test('quan chuoi co uu dai chua co gia nhan gia Foody da kiem', async () => {
 const {giaTuCafe28} = await import('../lib/dn-ke-hop-tui.mjs');
 const gia = giaTuCafe28([{name: 'Highlands Coffee Điện Biên Phủ', verified: true, price_per_cup_min_vnd: 9000, price_per_cup_max_vnd: 65000, source_url: 'https://foody.vn/hl'}, {name: 'Highlands Coffee X', verified: false, price_per_cup_min_vnd: null}]);
 assert.equal(gia.length, 1);
 const s = snap(); ganKe(s, now, {giaChuoi: gia});
 const hl = s.shelves[0].items.find(i => i.title === 'Highlands Coffee');
 // 13/12: khoảng 'Giá' Foody là giá cả quán; Highlands dùng giá đồ uống chính hãng 29.000–59.000đ
 assert.deepEqual([hl.price_range.min_vnd, hl.price_range.max_vnd, hl.gia_tu], [29000, 59000, 'chinh_hang']);
 assert.equal(s.shelves[0].items.find(i => i.title === 'Trình cà phê').price_range, undefined);
 // món đã kẹt 9.000đ từ vòng trước được tính lại
 hl.price_range = {min_vnd: 9000, max_vnd: 65000, unit: 'cup', source_url: 'https://foody.vn/hl'}; hl.gia_tu = 'cafe_28';
 ganKe(s, now, {giaChuoi: gia});
 assert.equal(s.shelves[0].items.find(i => i.title === 'Highlands Coffee').price_range.min_vnd, 29000);
});

test('chay lai khong nhan doi, tra 0 khi khong doi', () => {
 const s = snap(); ganKe(s, now);
 const n = s.shelves[0].items.length;
 assert.equal(ganKe(s, now), 0);
 assert.equal(s.shelves[0].items.length, n);
 assert.equal(s.shelves[0].items.find(i => i.title === 'Highlands Coffee').venue_promos.length, 1);
});

test('khong co ke hoac khong co dnQuan thi khong loi', () => {
 assert.equal(ganKe({}, now), 0);
 assert.equal(ganKe(null, now), 0);
 const s = {shelves: [{id: 'danang-coffee', items: [{id: 'a', title: 'A'}]}]};
 assert.equal(ganKe(s, now), 0);
});

test('DN-02: open_label dong bang "Mo den 23:30" ghi lai thanh khung de giao dien tinh song', async () => {
  const { khungMoiNgay, ganKe } = await import('../lib/dn-ke-hop-tui.mjs');
  assert.equal(khungMoiNgay('06:30-23:30'), '06:30 - 23:30');
  assert.equal(khungMoiNgay('Mo-Su 07:00-23:30'), '07:00 - 23:30');
  assert.equal(khungMoiNgay('07:00-14:00,17:00-22:00'), '07:00 - 14:00, 17:00 - 22:00');
  assert.equal(khungMoiNgay('Mo-Fr 07:00-17:00'), null);
  assert.equal(khungMoiNgay(''), null);
  const snap = { shelves: [{ id: 'danang-coffee', items: [{ id: 'hl', title: 'Highlands Coffee', opening_hours: '06:30-23:30', open_label: 'Mở đến 23:30', open_now: true, open_until: '23:30' }] }],
    dnUuDaiChuoi: { items: [{ chain: 'highlands', name: 'Highlands Coffee', badge: 'Mua 1 tặng 1', han: '2099-12-30', go: '/go/brand-highlands-zalo' }] } };
  ganKe(snap, Date.parse('2026-12-12T00:00:00Z'));
  const it = snap.shelves[0].items.find((x) => x.id === 'hl');
  assert.equal(it.open_label, '06:30 - 23:30');
  assert.equal(it.open_now, undefined);
});

test('12/12 TDH: diem Foody cua quan dnq KHONG len ke (giao dien tu an dong diem)', () => {
 const s = snap(), url = 'https://www.foody.vn/da-nang/ezi-coffee';
 const diem = {rating_avg: 8.1, rating_scale: 10, review_count: 37, rating_source_url: url, rating_observed_at: '2026-12-10T07:00:00Z'};
 Object.assign(s.dnQuan.items[0], diem);
 Object.assign(s.dnQuan.items[1], diem, {review_count: 0});
 Object.assign(s.dnQuan.items[2], diem, {rating_source_url: 'https://vi-du.vn/da-nang/x'});
 ganKe(s, now);
 const tim = ten => s.shelves.flatMap(k => k.items).find(i => i.title === ten);
 assert.equal(tim('EZI Coffee').review, undefined); assert.equal(tim('EZI Coffee').rating_avg, undefined);
 assert.equal(tim('MiLan Milktea').review, undefined);
 assert.equal(tim('Bún Mắm Ngọc').review, undefined);
});

// 12/12 TĐH: điểm Foody không vào gói production; quán vẫn giữ ảnh, giá, giờ, nguồn.
test('Foody scores are removed from dnQuan and both shop shelves, old items included', async () => {
 const {ganKe: gk, boDiemFoody} = await import('../lib/dn-ke-hop-tui.mjs');
 const rv = {provider: 'FOODY', score: 8, scale: 10, count: 157, url: 'https://www.foody.vn/da-nang/x'};
 const snap = {dnQuan: {luc: '2026-12-12T00:00:00Z', items: [{id: 'foody:1', rating_avg: 9.2, rating_scale: 10, review_count: 224, rating_source_url: 'https://www.foody.vn/da-nang/a', review_note: 'Foody 9,2/10 từ 224 lượt đánh giá', image: 'https://x/a.jpg', price_range: {min_vnd: 20000}, expires_at: '2099-01-01T00:00:00Z', shelf: 'danang-places', name: 'Quán A', source_url: 'https://www.foody.vn/da-nang/a'}]},
  shelves: [{id: 'danang-places', items: [{id: 'old', title: 'Quán Cũ', review: rv, review_note: 'Foody 7,6/10 từ 155 lượt đánh giá'}, {id: 'mine', title: 'Quán JayT', review: {provider: 'JAYT', score: 4}, review_note: 'Bàn rộng, giữ xe miễn phí'}]}, {id: 'danang-coffee', items: [{id: 'c', title: 'Cà phê', review: rv}]}]};
 assert.ok(gk(snap, Date.parse('2026-12-12T12:00:00Z')) > 0);
 const s = JSON.stringify(snap);
 assert.ok(!/rating_avg|review_count|rating_source_url|"FOODY"|Foody \d/.test(s), s);
 assert.match(s, /Bàn rộng, giữ xe miễn phí/); assert.match(s, /"JAYT"/); assert.match(s, /foody\.vn\/da-nang\/a/);
 const it = {id: 'z', title: 'Z'}; assert.equal(boDiemFoody(it), it, 'item without Foody score is untouched');
});

// 13/12 TĐH P0 (vòng 49064731977 "quan co gia 31 < 32"): Highlands giữ chỗ ở mỗi kệ dù vòng chạy giờ nào
test('chonQuanOsm: ban ngày nhiều quán mở hơn 24, chuỗi giá chính hãng vẫn giữ một chỗ mỗi kệ; đêm đóng cửa cũng giữ', async () => {
 const {chonQuanOsm} = await import('../lib/dn-ke-hop-tui.mjs');
 const mo = (id, name, open, cat = 'food') => ({id, name, cat, hours: open ? {closesAt: '2026-12-13T16:00:00Z'} : {}});
 const ds = [];
 for (let i = 0; i < 40; i++) ds.push(mo('osm-node-1' + String(i).padStart(3, '0'), 'Quán ' + i, true));
 for (let i = 0; i < 30; i++) ds.push(mo('osm-node-2' + String(i).padStart(3, '0'), 'Cà phê ' + i, true, 'cafe'));
 ds.push(mo('osm-node-5301723622', 'Highlands Coffee', true), mo('osm-node-9000', 'Highlands Coffee', true), mo('osm-node-12165826954', 'Highlands Coffee', true, 'cafe'));
 const ke = v => v.cat === 'cafe' ? 'danang-coffee' : 'danang-places';
 for (const open of [true, false]) {
  const r = chonQuanOsm(ds.map(v => /Highlands/.test(v.name) ? {...v, hours: open ? v.hours : {}} : v), ke);
  for (const k of ['danang-places', 'danang-coffee']) {
   assert.equal(r[k].length, 24);
   assert.equal(r[k].filter(v => /Highlands/.test(v.name)).length, 1, k + ' mở=' + open);
   assert.equal(new Set(r[k].map(v => v.id)).size, 24);
  }
 }
 // không có chuỗi: như cũ, đang mở trước rồi theo mã
 const r = chonQuanOsm([mo('b', 'B', false), mo('c', 'C', true), mo('a', 'A', true)], ke, 2);
 assert.deepEqual(r['danang-places'].map(v => v.id), ['a', 'c']);
});

test('ganKe: ảnh chuỗi cùng ảnh gốc dùng tệp đã soát trong sổ (đang có trên web); ảnh nguồn khác giữ nguyên', () => {
 const now = Date.parse('2026-12-13T10:00:00Z'), goc = 'https://commons.wikimedia.org/wiki/File:Highlands_Coffee_storefront_DN.JPG';
 const quan = (id, src) => ({id, name_vi: 'Highlands Coffee', image: '/img/19ff3f323b.webp', media: {src: '/img/19ff3f323b.webp', width: 480}, photo_credit: {source_url: src}});
 const snap = {shelves: [{id: 'danang-places', items: [quan('a', goc), quan('b', 'https://khac.vn/anh')]}],
  dnUuDaiChuoi: {items: [{id: 'vp:highlands:x', chain: 'highlands', name: 'Highlands Coffee', val: 'Mua 1 tặng 1', line: 'Mua 1 tặng 1', badge: 'Mua 1 tặng 1', han: '2026-12-30', go: '/go/brand-highlands-zalo', anh: '/img/1d4e23ae9a.webp', nguon_anh: goc}]}};
 ganKe(snap, now);
 const [a, b] = ['a', 'b'].map(id => snap.shelves[0].items.find(x => x.id === id));
 assert.equal(a.venue_promos?.length, 1); assert.equal(a.image, '/img/1d4e23ae9a.webp'); assert.equal(a.media.src, '/img/1d4e23ae9a.webp'); assert.equal(a.media.width, 480);
 assert.equal(b.image, '/img/19ff3f323b.webp');
});

test('chonQuanOsm: hai điểm OSM cùng tên chỉ chiếm một chỗ, chỗ còn lại cho quán khác', () => {
 const v = (id, name) => ({id, name, hours: {closesAt: '22:00'}});
 const out = chonQuanOsm([v('a1', 'Olivia Pizza'), v('a2', 'Olivia  pizza'), v('b', 'Bếp Quê'), v('c', 'Lẩu Thái')], () => 'danang-places', 3);
 assert.deepEqual(out['danang-places'].map(x => x.id).sort(), ['a1', 'b', 'c']);
});

test('18/12 P0: quan Foody cung qua han -> ke khong roi, khong in gia cu; gia lay tu quan con thay gia tren nguon', async () => {
 const {quanConGiu} = await import('../lib/dn-ke-hop-tui.mjs'), n = Date.parse('2026-12-18T08:00:00Z');
 const m = (id, name, o = {}) => ({id: 'menu:' + id, name, address: '1 Lê Lợi, Đà Nẵng', place_type: 'Quán ăn', shelf: 'danang-places', verified: true, source_url: 'https://mia.vn/a', observed_at: '2026-12-18T07:00:00Z', expires_at: '2027-01-01T07:00:00Z',
  price_range: {min_vnd: 25000, max_vnd: null, unit: 'person', source_url: 'https://mia.vn/a', observedAt: '2026-12-18T07:00:00Z'}, ...o});
 const giaSoat = new Map(['a', 'b', 'd', 'e'].map(k => ['menu:' + k, '2026-12-18T07:00:00Z']));
 const s = {shelves: [{id: 'danang-coffee', items: []}, {id: 'danang-places', items: [{id: 'p1', title: 'Bếp Hên'}]}],
  dnQuan: {items: [q('f1', 'Quán Một', 'danang-places', 20000), q('f2', 'Quán Hai', 'danang-coffee', 20000)]},
  danangMenu: [m('a', 'Cơm Gà A'), m('b', 'Bếp Hên'), m('c', 'Chưa Soát Giá'), m('d', 'Nguồn Cũ', {reference_only: true}), m('e', 'Quá Hạn', {expires_at: '2026-12-18T07:30:00Z'})]};
 ganKe(s, n, {giaSoat});
 const pl = s.shelves[1].items;
 assert.deepEqual(pl.map(i => i.title), ['Quán Một', 'Cơm Gà A', 'Bếp Hên']); // co anh truoc
 assert.deepEqual(pl.map(i => i.price_range?.min_vnd ?? null), [null, 25000, null]);
 assert.equal(pl[1].source.checkedAt, '2026-12-18T07:00:00Z'); assert.equal(pl[1].price_range.max_vnd, null);
 assert.equal(s.shelves[0].items.length, 1);
 assert.equal(ganKe(s, n, {giaSoat}), 0); // chay lai khong nhan doi
 assert.equal(quanConGiu(q('x', 'X', 'danang-places', 1000), n + 40 * 864e5), null); // qua 30 ngay thi bo han
});

test('18/12 chonQuanOsm: quan trung ten voi quan sap gan thi nhuong cho, tong so khong doi theo gio', async () => {
 const {tenKe} = await import('../lib/dn-ke-hop-tui.mjs');
 const vs = ['Highlands Coffee', 'Bánh mì Bà Lan', 'Quán B', 'Quán C', 'Quán D'].map((name, i) => ({id: 'v' + i, name, hours: {closesAt: 'x'}}));
 const k = chonQuanOsm(vs, () => 'danang-places', 3, new Set([tenKe('Bánh mì Bà Lan - 62 Trưng Nữ Vương'), tenKe('Highlands Coffee')]))['danang-places'].map(v => v.name);
 assert.deepEqual(k, ['Highlands Coffee', 'Quán B', 'Quán C']); // chuoi co gia chinh hang van giu cho
});

test('January rollover keeps sourced list prices and removes only expired attached promos',()=>{
 const stamp=Date.parse('2027-01-01T01:01:00Z');
 const stale={ganTu:'dnUuDaiChuoi',name:'stale'}, other={ganTu:'other'};
 const snap={shelves:['danang-places','danang-coffee'].map(id=>({id,items:[
  {id:id+':osm-node-1:hours',title:'Highlands Coffee',venue_promos:[other,stale]},
  {id:id+':osm-node-2:hours',title:'Highlands Coffee Shop'},
  {id:id+':osm-node-3:hours',title:'Highlands Coffee',priceVnd:42000},
  {id:id+':unverified',title:'Highlands Coffee'}
 ]})),dnUuDaiChuoi:{items:[{name:'Highlands Coffee',han:'2026-12-31'}]}};
 assert.ok(ganKe(snap,stamp)>0);
 for(const {items:[a,b,c,d]} of snap.shelves){
  assert.deepEqual(a.venue_promos,[other]);assert.equal(a.gia_tu,'chinh_hang');
  assert.equal(a.price_range.min_vnd,29000);assert.match(a.price_range.source_url,/highlandscoffee\.com\.vn/);
  assert.ok(!b.price_range && !c.price_range && !d.price_range);assert.equal(c.priceVnd,42000);
 }
 assert.equal(ganKe(snap,stamp),0);
});
