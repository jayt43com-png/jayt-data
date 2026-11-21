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
 assert.equal(normalizeCafeArgon(row, Date.parse('2026-12-11T00:00:00Z')), null);
});
test('matchOsm: accent-insensitive name match plus street number; two different branches never collapse into one', () => {
 const venues = [{id: 'a', name: 'Mi Quang Ba Mua', address: 'Số 19 Đường Trần Bình Trọng'}, {id: 'b', name: 'Highlands Coffee', address: 'Số 268 Võ Nguyên Giáp'}, {id: 'c', name: 'Highlands Coffee', address: 'Số 1 Bạch Đằng'}];
 assert.equal(matchOsm({name: 'Mì Quảng Bà Mua (Trần Bình Trọng)', address: '19-21 Trần Bình Trọng'}, venues)?.id, 'a');
 assert.equal(matchOsm({name: 'Highlands Coffee - Bạch Đằng', address: '1 Bạch Đằng'}, venues)?.id, 'c');
 assert.equal(matchOsm({name: 'Highlands Coffee', address: ''}, venues), null);
 assert.equal(matchOsm({name: 'Quán lạ', address: '5 Hai Bà Trưng'}, venues), null);
});
