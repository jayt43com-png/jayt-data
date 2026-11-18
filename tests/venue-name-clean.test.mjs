import assert from 'node:assert/strict';
import {test} from 'node:test';
import {cleanVenueName, coffeeShelfOk} from '../lib/venue-name-clean.mjs';
import {osmVenues} from '../scripts/danang-osm-job.mjs';

test('venue name: Vietnamese name first, first of several, no site tag', () => {
 assert.equal(cleanVenueName({name: 'Bo De Tam;Bodhicitta'}), 'Bo De Tam');
 assert.equal(cleanVenueName({'name:vi': 'Bữa Nó Nhau', name: 'Bua No Nhau'}), 'Bữa Nó Nhau');
 assert.equal(cleanVenueName({name: 'The Amazing Taco | In Da Nang'}), 'The Amazing Taco');
 assert.equal(cleanVenueName({name: '  Cafe   Việt Anh '}), 'Cafe Việt Anh');
 assert.equal(cleanVenueName({}, 'Fallback'), 'Fallback');
 assert.equal(cleanVenueName({}), null);
 assert.equal(cleanVenueName({name: 'x'}), null);
});
test('coffee shelf: a restaurant tagged as cafe goes to the food shelf', () => {
 assert.equal(coffeeShelfOk('Mộc Nguyên Coffee', {}), true);
 assert.equal(coffeeShelfOk('Mì Quảng Cô Sáu', {}), false);
 assert.equal(coffeeShelfOk('Quán ABC', {cuisine: 'vietnamese'}), false);
 assert.equal(coffeeShelfOk('Art Coffee', {cuisine: 'coffee_shop'}), true);
});

const cases = [
 ['tên có dấu và tên Việt khác', {name: 'Cà phê Việt Anh', 'name:vi': 'Quán Việt'}, '', 'Cà phê Việt Anh'],
 ['tên có dấu và tên Việt không dấu', {name: 'Cà phê Việt Anh', 'name:vi': 'Cafe Viet Anh'}, '', 'Cà phê Việt Anh'],
 ['tên dự phòng có dấu', {'name:vi': 'Quán Việt'}, 'Cà phê Việt Anh', 'Cà phê Việt Anh'],
 ['chỉ có tên Việt có dấu', {'name:vi': 'Cà phê Việt Anh'}, '', 'Cà phê Việt Anh'],
 ['chỉ có tên Việt không dấu', {'name:vi': 'Cafe Viet Anh'}, '', 'Cafe Viet Anh'],
 ['tên không dấu và tên Việt có dấu', {name: 'Cafe Viet Anh', 'name:vi': 'Cà phê Việt Anh'}, '', 'Cà phê Việt Anh'],
 ['tên dự phòng không dấu và tên Việt có dấu', {'name:vi': 'Cà phê Việt Anh'}, 'Cafe Viet Anh', 'Cà phê Việt Anh'],
 ['hai tên không dấu', {name: 'Cafe Viet Anh', 'name:vi': 'Another Cafe'}, '', 'Cafe Viet Anh'],
 ['không có tên Việt', {name: 'Cafe Viet Anh'}, '', 'Cafe Viet Anh'],
 ['không có cả hai tên', {}, '', null],
 ['tags null và tên dự phòng', null, 'Cà phê Việt Anh', 'Cà phê Việt Anh'],
 ['tags undefined và tên dự phòng', undefined, 'Cafe Viet Anh', 'Cafe Viet Anh'],
 ['chữ đ là dấu duy nhất', {name: 'D Coffee', 'name:vi': 'đ Coffee'}, '', 'đ Coffee'],
 ['chữ Đ trong tên gốc', {name: 'Đ Coffee', 'name:vi': 'Quán Việt'}, '', 'Đ Coffee'],
 ['dấu Unicode tổ hợp', {name: 'Cafe Viet Anh', 'name:vi': 'Cà phê Việt Anh'.normalize('NFD')}, '', 'Cà phê Việt Anh'.normalize('NFD')],
 ['tên gốc có dấu tổ hợp', {name: 'Cà phê Việt Anh'.normalize('NFD'), 'name:vi': 'Quán Việt'}, '', 'Cà phê Việt Anh'.normalize('NFD')],
 ['khoảng trắng và tên phụ', {name: 'Cafe Viet Anh', 'name:vi': '  Cà   phê Việt Anh ; Other | In Da Nang'}, '', 'Cà phê Việt Anh'],
 ['tên Việt đúng hai ký tự', {name: 'Y Cafe', 'name:vi': 'ÝY'}, '', 'ÝY'],
 ['tên Việt đúng 80 ký tự', {name: 'Y Cafe', 'name:vi': 'Ý' + 'a'.repeat(79)}, '', 'Ý' + 'a'.repeat(79)],
 ['tên Việt quá 80 ký tự', {name: 'Y Cafe', 'name:vi': 'Ý' + 'a'.repeat(80)}, '', 'Y Cafe'],
 ['tên gốc hỏng và tên dự phòng hợp lệ', {name: 'x', 'name:vi': 'Ý'}, 'Fallback Cafe', 'Fallback Cafe'],
];
for (const [label, tags, fallback, expected] of cases) test(`chọn tên: ${label} -> ${expected === null ? 'null' : 'giữ đúng tên'}`, () => {
 assert.equal(cleanVenueName(tags, fallback), expected);
});

for (const invalid of ['', '   ', 'Ý', null, 123, true, {}, ['Quán Việt'], '---', '123', '<b>Quán Việt</b>', 'https://quán.example', 'Quán\u0000Việt', '\ufffdQuán']) {
 test(`tên Việt không hợp lệ: ${JSON.stringify(invalid)} -> dùng tên gốc hoặc null`, () => {
  assert.equal(cleanVenueName({name: 'Cafe Viet Anh', 'name:vi': invalid}), 'Cafe Viet Anh');
  assert.equal(cleanVenueName({'name:vi': invalid}), null);
 });
}

test('nối OSM: quán và rạp có tên Việt -> đổi tên, giữ tên có dấu và phân loại cũ', () => {
 const now = Date.parse('2026-11-17T00:00:00Z');
 const elements = [
  {amenity: 'cafe', name: 'Cafe Viet Anh', 'name:vi': 'Cà phê Việt Anh'},
  {amenity: 'cinema', name: 'Rap Viet', 'name:vi': 'Rạp Việt'},
  {amenity: 'cafe', name: 'Mì Quảng Cô Sáu', 'name:vi': 'Cafe Co Sau'},
  {amenity: 'cafe', name: 'Cafe Test', 'name:vi': 'Ý'.repeat(81)},
 ].map((tags, index) => ({type: 'node', id: index + 1, lat: 16.05, lon: 108.2, tags: {...tags, opening_hours: '24/7'}, source: 'fixture', observed_at: new Date(now).toISOString()}));
 const out = osmVenues({elements}, {now});
 assert.deepEqual(out.venues.map(({name, category}) => [name, category]), [['Cà phê Việt Anh', 'cafe'], ['Mì Quảng Cô Sáu', 'food'], ['Cafe Test', 'cafe']]);
 assert.deepEqual(out.cinemas.map(({name}) => name), ['Rạp Việt']);
});

test('tải: nhiều tên Việt hỏng -> giữ toàn bộ tên gốc, không sửa đầu vào', () => {
 const tags = Object.freeze({name: 'Cafe Test', 'name:vi': 'Ý'.repeat(81)});
 const results = Array.from({length: 1000}, () => cleanVenueName(tags));
 assert.ok(results.every(name => name === 'Cafe Test'));
 assert.equal(tags['name:vi'], 'Ý'.repeat(81));
});
