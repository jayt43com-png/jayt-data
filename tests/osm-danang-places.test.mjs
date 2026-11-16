import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeOsmElements } from '../lib/osm-danang-places.mjs';

// Synthetic Overpass response, kept inline to respect the two-file scope.
const fixture = { source: 'fixture', observed_at: '2026-11-15T00:00:00Z', elements: [
  { type: 'node', id: 1, lat: 16.05, lon: 108.2, tags: { amenity: 'cafe', name: 'Cà phê Đà Nẵng', opening_hours: 'Mo-Su 07:00-22:00', 'addr:housenumber': '2', 'addr:street': 'Bạch Đằng' } },
  { type: 'way', id: 2, center: { lat: 16.06, lon: 108.21 }, tags: { amenity: 'cinema', name: 'Rạp phim' } },
  { type: 'node', id: 3, lat: 16, lon: 108, tags: { amenity: 'restaurant' } },
  { type: 'way', id: 4, tags: { shop: 'books', name: 'Nhà sách' } },
] };

test('chuẩn hóa: node và way có đủ dữ liệu -> giữ đúng giá trị', () => {
  const result = normalizeOsmElements(fixture);
  assert.deepEqual(result[0], { osm_id: 'node/1', category: 'cafe', name: 'Cà phê Đà Nẵng', lat: 16.05, lon: 108.2, opening_hours: 'Mo-Su 07:00-22:00', address: '2, Bạch Đằng', attribution: '© OpenStreetMap contributors (ODbL)' });
  assert.equal(result[1].osm_id, 'way/2');
  assert.equal(result[1].lat, 16.06);
  assert.equal(result[1].category, 'cinema');
});
test('bắt buộc: thiếu tên hoặc tọa độ -> loại', () => {
  assert.deepEqual(normalizeOsmElements({ elements: fixture.elements.slice(2) }), []);
});
test('danh mục: bốn nhóm và tọa độ không -> phân loại đúng', () => {
  const elements = ['restaurant', 'cafe', 'cinema', 'books'].map ( (kind, i) => ({ type: 'node', id: i + 1, lat: 0, lon: 0, tags: { name: 'Tên', [kind === 'books' ? 'shop' : 'amenity']: kind } }));
  assert.deepEqual(normalizeOsmElements({ elements }).map((item) => item.category), ['food', 'cafe', 'cinema', 'bookstore']);
});
test('đầu ra: dữ liệu sai hàng loạt -> không có bản ghi thiếu trường', () => {
  const invalid = Array.from({ length: 20 }, (_, i) => ({ type: 'node', id: i + 1, lat: 91, lon: 0, tags: { amenity: 'cafe', name: 'Quán' } }));
  const result = normalizeOsmElements({ elements: [...fixture.elements, ...invalid] });
  assert.equal(result.length, 2);
  assert.ok(result.every((item) => item.osm_id && item.category && Number.isFinite(item.lat) && Number.isFinite(item.lon) && item.attribution === '© OpenStreetMap contributors (ODbL)'));
  assert.deepEqual(normalizeOsmElements({ elements: invalid }), []);
  assert.deepEqual(normalizeOsmElements({ elements: [] }), []);
});

const node = (changes = {}) => ({...structuredClone(fixture.elements[0]), ...changes});
const normalize = (...elements) => normalizeOsmElements({...fixture, elements});

test('đầu vào: thiếu elements hoặc sai kiểu -> mảng rỗng', () => {
  for (const input of [undefined, null, {}, [], {elements: null}, {elements: {}}, {elements: 'node'}]) {
    assert.deepEqual(normalizeOsmElements(input), []);
  }
});

test('danh tính: thiếu hoặc sai type/id -> loại từng bản ghi', () => {
  for (const id of [undefined, null, '1', 0, -1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.deepEqual(normalize(node({id})), []);
  }
  for (const type of [undefined, null, 'relation', 'Node']) assert.deepEqual(normalize(node({type})), []);
  assert.deepEqual(normalize(null, undefined, {}, false), []);
});

test('danh tính: node và way cùng id -> giữ hai khóa riêng biệt', () => {
  const way = {...fixture.elements[1], id: 1};
  assert.deepEqual(normalize(node(), way).map(item => item.osm_id), ['node/1', 'way/1']);
  assert.equal(normalize(node({id: Number.MAX_SAFE_INTEGER}))[0].osm_id, `node/${Number.MAX_SAFE_INTEGER}`);
});

test('danh mục: restaurant, fast_food, food_court -> nhóm food', () => {
  for (const amenity of ['restaurant', 'fast_food', 'food_court']) {
    assert.equal(normalize(node({tags: {name: 'Quán ăn', amenity}}))[0].category, 'food');
  }
});

test('danh mục và tên: thiếu, rỗng hoặc ngoài bốn nhóm -> loại', () => {
  for (const tags of [undefined, null, {}, {name: 'Quán'}, {name: 'Quán', amenity: 'bank'},
    {amenity: 'cafe'}, {amenity: 'cafe', name: ' \t '}, {amenity: 'cafe', name: 12}]) {
    assert.deepEqual(normalize(node({tags})), []);
  }
});

test('tọa độ: thiếu một trục, sai kiểu hoặc ngoài miền -> loại', () => {
  for (const [key, values] of [['lat', [undefined, null, '16', NaN, Infinity, -Infinity, 90.01, -90.01]],
    ['lon', [undefined, null, '108', NaN, Infinity, -Infinity, 180.01, -180.01]]]) {
    for (const value of values) assert.deepEqual(normalize(node({[key]: value})), []);
  }
});

test('tọa độ: mốc không và giới hạn hợp lệ -> giữ chính xác hai trục', () => {
  for (const [lat, lon] of [[0, 0], [90, 180], [-90, -180]]) {
    const result = normalize(node({lat, lon}));
    assert.equal(result[0].lat, lat);
    assert.equal(result[0].lon, lon);
  }
});

test('hình học: node dùng tọa độ trực tiếp, way chỉ dùng center -> không trộn trục', () => {
  const point = node({center: {lat: 1, lon: 2}});
  const way = {...fixture.elements[1], lat: 3, lon: 4};
  assert.deepEqual(normalize(point, way).map(({lat, lon}) => [lat, lon]), [[16.05, 108.2], [16.06, 108.21]]);
  assert.deepEqual(normalize({...way, center: undefined}), []);
  assert.deepEqual(normalize({...way, center: {lat: 16.06}}), []);
  assert.deepEqual(normalize({...point, lat: undefined}), []);
});

test('giờ mở cửa: chuỗi có khoảng trắng -> cắt mép, giữ nguyên lịch', () => {
  const tags = {...fixture.elements[0].tags, opening_hours: '  Mo-Fr 07:00-22:00; Sa-Su off  '};
  assert.equal(normalize(node({tags}))[0].opening_hours, 'Mo-Fr 07:00-22:00; Sa-Su off');
});

test('giờ mở cửa: thiếu, sai kiểu hoặc chỉ có khoảng trắng -> null, giữ quán', () => {
  for (const opening_hours of [undefined, null, 24, {}, '', ' \t ']) {
    const tags = {...fixture.elements[0].tags, opening_hours};
    const result = normalize(node({tags}));
    assert.equal(result[0].opening_hours, null);
    assert.equal(result[0].name, 'Cà phê Đà Nẵng');
  }
});

test('địa chỉ: có dấu, thiếu thành phần hoặc sai kiểu -> ghép các phần thật', () => {
  const tags = {...fixture.elements[0].tags, name: '  Cà phê Đà Nẵng  ',
    'addr:housenumber': ' 2 ', 'addr:street': ' Bạch Đằng ', 'addr:suburb': ' Hải Châu ', 'addr:city': ' Đà Nẵng '};
  assert.equal(normalize(node({tags}))[0].address, '2, Bạch Đằng, Hải Châu, Đà Nẵng');
  assert.equal(normalize(node({tags}))[0].name, 'Cà phê Đà Nẵng');
  assert.equal(normalize(node({tags: {name: 'Quán', amenity: 'cafe', 'addr:street': 'Bạch Đằng',
    'addr:housenumber': 2, 'addr:city': ' '}}))[0].address, 'Bạch Đằng');
  assert.equal(normalize(node({tags: {name: 'Quán', amenity: 'cafe'}}))[0].address, null);
});

test('hàm thuần: đầu vào đóng băng và đầu ra bị sửa -> đầu vào cùng lần gọi sau không đổi', () => {
  const freeze = value => {
    if (value && typeof value === 'object') {
      Object.values(value).forEach(freeze);
      Object.freeze(value);
    }
    return value;
  };
  const input = freeze(structuredClone(fixture));
  const before = structuredClone(input);
  const result = normalizeOsmElements(input);
  const expected = structuredClone(result);
  result[0].name = 'Đã sửa';
  result.pop();
  assert.deepEqual(input, before);
  assert.deepEqual(normalizeOsmElements(input), expected);
});

test('tải và hợp đồng: hàng nghìn phần tử lỗi xen hợp lệ -> giữ đúng bản ghi và đủ trường', () => {
  const invalid = Array.from({length: 2000}, (_, i) => node({id: i + 10, lat: null}));
  const result = normalize(...invalid.slice(0, 1000), node(), ...invalid.slice(1000), fixture.elements[1]);
  assert.deepEqual(result.map(item => item.osm_id), ['node/1', 'way/2']);
  const keys = ['osm_id', 'category', 'name', 'lat', 'lon', 'opening_hours', 'address', 'attribution'].sort();
  for (const item of result) {
    assert.deepEqual(Object.keys(item).sort(), keys);
    assert.ok(item.osm_id && item.category && item.name);
    assert.ok(Number.isFinite(item.lat) && Number.isFinite(item.lon));
    assert.equal(item.attribution, '© OpenStreetMap contributors (ODbL)');
  }
  assert.deepEqual(normalize(...invalid), []);
});
