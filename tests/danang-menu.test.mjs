import assert from 'node:assert/strict';
import {test} from 'node:test';
import {normalizeFood, normalizeCafeResearch, normalizeCafeArgon, matchOsm, OLD_SOURCE_HOSTS} from '../lib/danang-menu.mjs';

const food = (extra = {}) => ({name: 'Mì Quảng Bà Mua (Trần Bình Trọng)', address: '19-21 Trần Bình Trọng, Đà Nẵng', district: 'Hải Châu', signature_dishes: [{name: 'Mì Quảng', price_vnd: 25000}, {name: 'Bánh tráng thịt heo', price_vnd: null}],
 price_per_person_min_vnd: 25000, price_per_person_max_vnd: null, hours: '06:30-21:30', tags: ['bua_sang', 'sinh_vien'], source_url: 'https://mia.vn/x', source_quote: 'q', observed_at: '21/11/2026', verified: true, ...extra});
test('food: dishes, price range, hours, tags and an ISO observed_at come through; the range says it is per person', () => {
 const out = normalizeFood(food());
 assert.deepEqual(out.dishes, [{name: 'Mì Quảng', price_vnd: 25000}, {name: 'Bánh tráng thịt heo', price_vnd: null}]);
 assert.deepEqual(out.price_range, {min: 25000, max: null, unit: 'nguoi', source_url: 'https://mia.vn/x', observed_at: '2026-11-21T00:00:00.000Z'});
 assert.equal(out.hours_source, '06:30-21:30'); assert.deepEqual(out.tags, ['bua_sang', 'sinh_vien']); assert.equal(out.verified, true); assert.equal(out.reference_only, false);
});
test('NG-04: a source from an old site keeps only the dish names (no price, no hours) and is marked reference only', () => {
 const out = normalizeFood(food({source_url: 'https://danangfantasticity.com/discovery/x'}));
 assert.ok(OLD_SOURCE_HOSTS.includes('danangfantasticity.com'));
 assert.deepEqual(out.dishes.map(d => d.price_vnd), [null, null]); assert.equal(out.price_range, null); assert.equal(out.hours_source, null); assert.equal(out.reference_only, true);
});
test('unverified rows, rows without a name/address or a https source are refused', () => {
 for (const bad of [{verified: false}, {name: ''}, {address: ''}, {source_url: 'http://x.test'}, {source_url: ''}]) assert.equal(normalizeFood(food(bad)), null, JSON.stringify(bad));
});
test('cafe research: address_mismatch rows and unverified rows are dropped; warned rows are flagged and need OSM confirmation', () => {
 const row = {id: 'dn-cf-10', name: 'Ikigai Garden Coffee', address: '60 Nguyễn Chí Thanh', verified: true, price_per_cup_min_vnd: null, price_per_cup_max_vnd: null, hours: '09:00 - 22:00', attributes: {wifi: true, may_lanh: true}, source_url: 'https://www.foody.vn/x', observed_at: '21/11/2026'};
 assert.equal(normalizeCafeResearch({...row, address_mismatch: true}), null); assert.equal(normalizeCafeResearch({...row, verified: false}), null);
 const ok = normalizeCafeResearch(row); assert.deepEqual(ok.attributes, ['wifi', 'may_lanh']); assert.equal(ok.price_range, null); assert.equal(ok.needs_osm_confirmation, false);
 assert.equal(normalizeCafeResearch({...row, id: 'dn-cf-13'}).needs_osm_confirmation, true);
});
test('argon cafes: only DA_XAC_MINH and unexpired; range text parsed to numbers per cup', () => {
 const row = {id: 'dn-cf-01', name: 'The Coffee House - Nguyễn Văn Linh', address_approx: 'Số 80 Nguyễn Văn Linh', price_range_per_cup: '39.000đ - 65.000đ', attributes: ['o_cam', 'wifi_manh', 'may_lanh', 'yen_tinh'], source_url: 'https://thecoffeehouse.com/', verified_hours: '07:00 - 22:30', verification_status: 'DA_XAC_MINH', verified_at: '2026-11-10T00:00:00+07:00', expires_at: '2026-12-10T00:00:00+07:00'};
 const out = normalizeCafeArgon(row, Date.parse('2026-11-21T00:00:00Z'));
 assert.deepEqual(out.price_range, {min: 39000, max: 65000, unit: 'ly', source_url: 'https://thecoffeehouse.com/', observed_at: '2026-11-09T17:00:00.000Z'});
 assert.deepEqual(out.attributes, ['o_cam', 'wifi_manh', 'may_lanh', 'yen_tinh']);
 assert.equal(normalizeCafeArgon({...row, verification_status: 'CHUA_XAC_MINH'}, Date.parse('2026-11-21T00:00:00Z')), null);
 assert.equal(normalizeCafeArgon(row, Date.parse('2026-12-11T00:00:00Z')).price_range, null); // 09/12: qua han doc lai: con 30 ngay, khong in gia
 assert.equal(normalizeCafeArgon(row, Date.parse('2027-01-20T00:00:00Z')), null);
});
test('matchOsm: accent-insensitive name match plus street number; two different branches never collapse into one', () => {
 const venues = [{id: 'a', name: 'Mi Quang Ba Mua', address: 'Số 19 Đường Trần Bình Trọng'}, {id: 'b', name: 'Highlands Coffee', address: 'Số 268 Võ Nguyên Giáp'}, {id: 'c', name: 'Highlands Coffee', address: 'Số 1 Bạch Đằng'}];
 assert.equal(matchOsm({name: 'Mì Quảng Bà Mua (Trần Bình Trọng)', address: '19-21 Trần Bình Trọng'}, venues)?.id, 'a');
 assert.equal(matchOsm({name: 'Highlands Coffee - Bạch Đằng', address: '1 Bạch Đằng'}, venues)?.id, 'c');
 assert.equal(matchOsm({name: 'Highlands Coffee', address: ''}, venues), null);
 assert.equal(matchOsm({name: 'Quán lạ', address: '5 Hai Bà Trưng'}, venues), null);
});

import {menuShelfRows, MENU_VALID_DAYS} from '../lib/danang-menu.mjs';
test('menuShelfRows: one row per usable place, food to danang-places and cafes to danang-coffee, in the shape the snapshot item expects', () => {
 const now = Date.parse('2026-11-21T03:00:00Z');
 const files = {
  food: [food(), food({name: 'Quán Không Nguồn', verified: false})],
  cafeResearch: [{id: 'dn-cf-10', name: 'Ikigai Garden Coffee', address: '60 Nguyễn Chí Thanh', verified: true, price_per_cup_min_vnd: 30000, price_per_cup_max_vnd: 60000, hours: '09:00 - 22:00', attributes: {wifi: true, may_lanh: true, o_cam: true}, source_url: 'https://www.foody.vn/x', observed_at: '21/11/2026'}],
  cafeArgon: []
 };
 const rows = menuShelfRows(files, [], now);
 assert.deepEqual(rows.map(r => r.target), ['danang-places', 'danang-coffee']);
 const [f, c] = rows;
 assert.equal(f.row.name, 'Mì Quảng Bà Mua (Trần Bình Trọng)'); assert.deepEqual(f.row.dishes.map(d => d.name), ['Mì Quảng', 'Bánh tráng thịt heo']);
 assert.deepEqual(f.row.price_range, {min_vnd: 25000, max_vnd: null, unit: 'person', source_url: 'https://mia.vn/x', observedAt: '2026-11-21T00:00:00.000Z'});
 assert.equal(f.row.open_label, 'Giờ theo nguồn: 06:30-21:30'); assert.equal(f.row.verified, true);
 assert.deepEqual(c.row.attributes.map(a => a.key), ['wifi', 'aircon', 'outlet']); assert.equal(c.row.price_range.unit, 'cup');
 assert.ok(rows.every(r => /^menu:[a-z0-9-]+$/.test(r.row.id) && r.options.trusted === true));
 assert.equal(Date.parse(f.options.expiresAt) - now > 0, true); assert.ok(MENU_VALID_DAYS > 0);
});
test('menuShelfRows: a warned cafe needs an OSM match; a matched place uses the OSM venue id', () => {
 const now = Date.parse('2026-11-21T03:00:00Z');
 const cafe = {id: 'dn-cf-13', name: 'Nam House Cafe', address: 'Kiệt 15 Lê Hồng Phong', verified: true, hours: '07:00 - 21:00', attributes: {wifi: true}, source_url: 'https://www.foody.vn/y', observed_at: '21/11/2026'};
 assert.equal(menuShelfRows({food: [], cafeResearch: [cafe], cafeArgon: []}, [], now).length, 0);
 const rows = menuShelfRows({food: [], cafeResearch: [cafe], cafeArgon: []}, [{id: 'osm-node-1', name: 'Nam House', address: 'Kiệt 15 Lê Hồng Phong', category: 'cafe'}], now);
 assert.equal(rows.length, 1); assert.equal(rows[0].row.venueId, 'osm-node-1');
});

test('quan ca phe: mon goi y can nguon rieng, chi giu ten, khong gia', () => {
 const now = Date.parse('2026-12-12T12:00:00Z');
 const row = {id: 'dn-cf-x', name: 'Nam House Cafe', address_approx: 'Số 15/1 Lê Hồng Phong', price_range_per_cup: '22.000đ - 42.000đ', attributes: [], source_url: 'https://mia.vn/a', verified_hours: '07:00 - 22:00',
  verification_status: 'DA_XAC_MINH', verified_at: '2026-12-10T00:00:00Z', expires_at: '2027-01-09T00:00:00Z', signature_dishes: [{name: 'Cà phê trứng', price_vnd: 27000}]};
 const dishes = extra => menuShelfRows({cafeArgon: [{...row, ...extra}]}, [], now)[0].row.dishes;
 assert.equal(dishes({}), undefined);
 assert.deepEqual(dishes({signature_dishes_source_url: 'https://mia.vn/b'}), [{name: 'Cà phê trứng', price_vnd: null}]);
});

test('18/12 giaDaSoat: id khop dong danangMenu, chi quan con thay gia; goi khong co truong la', async () => {
 const {menuShelfRows: hang, giaDaSoat} = await import('../lib/danang-menu.mjs'), n = Date.parse('2026-12-18T08:00:00Z');
 const q = {name: 'Cơm gà A', address: '1 Lê Lợi, Đà Nẵng', verified: true, source_url: 'https://mia.vn/a', observed_at: '2026-12-18T07:00:00Z', price_per_person_min_vnd: 25000, price_checked_at: '2026-12-18T07:00:00Z'};
 const r = hang({food: [q]}, [], n)[0].row, soat = giaDaSoat([q, {...q, name: 'Quán khác', price_checked_at: undefined}]);
 assert.equal(soat.size, 1); assert.equal(soat.get(r.id), '2026-12-18T07:00:00.000Z');
 assert.deepEqual(Object.keys(r.price_range), ['min_vnd', 'max_vnd', 'unit', 'source_url', 'observedAt']);
});
