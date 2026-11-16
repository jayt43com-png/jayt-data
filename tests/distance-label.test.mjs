import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceLabel } from '../lib/distance-label.mjs';

const origin = { lat: 16.061, lon: 108.227 };
const pointAt = meters => ({ lat: origin.lat + meters / 6371000 * 180 / Math.PI, lon: origin.lon });

test('khoảng cách: hai điểm Đà Nẵng -> tính theo haversine', () => {
  assert.deepEqual(distanceLabel(origin, { lat: 16.0678, lon: 108.2208 }), { meters: 1010, label: 'Cách bạn 1,0 km' });
});
test('khoảng cách: cùng điểm -> 0 m', () => assert.deepEqual(distanceLabel(origin, origin), { meters: 0, label: 'Cách bạn 0 m' }));
test('khoảng cách: 454 m -> làm tròn 450 m', () => assert.deepEqual(distanceLabel(origin, pointAt(454)), { meters: 450, label: 'Cách bạn 450 m' }));
test('khoảng cách: 456 m -> làm tròn 460 m', () => assert.deepEqual(distanceLabel(origin, pointAt(456)), { meters: 460, label: 'Cách bạn 460 m' }));
test('khoảng cách: dưới 1 km -> nhãn mét', () => assert.deepEqual(distanceLabel(origin, pointAt(999)), { meters: 1000, label: 'Cách bạn 1000 m' }));
test('khoảng cách: trên 1 km -> dấu phẩy', () => assert.deepEqual(distanceLabel(origin, pointAt(1200)), { meters: 1200, label: 'Cách bạn 1,2 km' }));
test('tọa độ: thiếu điểm -> null', () => assert.equal(distanceLabel(null, origin), null));
test('tọa độ: thiếu kinh độ -> null', () => assert.equal(distanceLabel(origin, { lat: 16 }), null));
test('tọa độ: vĩ độ ngoài khoảng -> null', () => assert.equal(distanceLabel({ lat: 90.01, lon: 0 }, origin), null));
test('tọa độ: kinh độ ngoài khoảng -> null', () => assert.equal(distanceLabel(origin, { lat: 0, lon: -180.01 }), null));
test('tọa độ: chuỗi số -> null', () => assert.equal(distanceLabel({ lat: '16', lon: 108 }, origin), null));
test('tọa độ: vô hạn -> null', () => assert.equal(distanceLabel({ lat: Infinity, lon: 0 }, origin), null));
test('tọa độ: cực và kinh tuyến biên -> hợp lệ', () => assert.deepEqual(distanceLabel({ lat: 90, lon: 180 }, { lat: 90, lon: -180 }), { meters: 0, label: 'Cách bạn 0 m' }));
test('đầu ra: không chứa tọa độ -> chỉ có khoảng cách và nhãn', () => assert.deepEqual(Object.keys(distanceLabel(origin, pointAt(10))).sort(), ['label', 'meters']));
