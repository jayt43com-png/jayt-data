import test from 'node:test';
import assert from 'node:assert/strict';
import {danangContext, validDanangContext, contextPriority, recommendationOrder, currentDanangContext, captureDanangWeather, WEATHER_SOURCE} from '../lib/danang-context-trigger.mjs';

const now = Date.parse('2026-11-09T12:00:00+07:00');
const hour = 3600000;
const weather = {city: 'da-nang', source: WEATHER_SOURCE, observedAt: new Date(now).toISOString(), checkedAt: new Date(now).toISOString(), expiresAt: new Date(now + 2 * hour).toISOString(), temperatureC: 35, precipitationMm: 0, weatherCode: 0};
const capture = patch => async () => ({ok: true, json: async () => ({latitude: 16.05, longitude: 108.2, utc_offset_seconds: 0, current_units: {temperature_2m: '°C', precipitation: 'mm'}, current: {time: new Date(now).toISOString().slice(0, 16), temperature_2m: 35, precipitation: 0, weather_code: 0}, ...patch})});

test('danangContext: nhiệt độ đúng ngưỡng -> hot', () => {
 assert.equal(danangContext({now, weather}).contextTag, 'hot');
 assert.equal(danangContext({now, weather: {...weather, temperatureC: 34.99}}).contextTag, 'noon');
});
test('danangContext: thiếu nguồn và sai đồng hồ -> từ chối', () => {
 assert.equal(danangContext({now, weather: {...weather, source: undefined}}).weather.mode, 'OFFLINE');
 assert.throws(() => danangContext({now: NaN}), /DANANG_CONTEXT_CLOCK_INVALID/);
});
test('validDanangContext: nội dung hợp lệ -> chấp nhận', () => {
 assert.equal(validDanangContext(danangContext({now, weather}), {now}), true);
});
test('validDanangContext: sửa nội dung hoặc đúng hạn hết -> từ chối', () => {
 const context = danangContext({now, weather});
 assert.equal(validDanangContext({...context, contextTag: 'rain'}, {now}), false);
 assert.equal(validDanangContext(context, {now: Date.parse(context.expiresAt)}), false);
 assert.equal(validDanangContext(null, {now}), false);
});
test('contextPriority: món lưu đúng biên giá -> điểm lương', () => {
 const context = danangContext({now: Date.parse('2026-11-25T12:00:00+07:00')});
 for (const price of [300000, 1000000]) assert.deepEqual(contextPriority({id: '1', platform: 'shopee', price}, context, {savedItemIds: ['shopee:1']}), {contextTag: 'payday', contextScore: 1400});
});
test('contextPriority: không lưu hoặc ngoài biên -> không ưu tiên', () => {
 const context = danangContext({now: Date.parse('2026-11-25T12:00:00+07:00')});
 for (const row of [{price: 300000}, {saved: true, price: 299999}, {saved: true, price: 1000001}, {}]) assert.deepEqual(contextPriority(row, context), {contextTag: null, contextScore: 0});
});
test('recommendationOrder: thứ sáu ưu tiên tối kể cả khi mưa', () => {
 assert.deepEqual(recommendationOrder({friday: true, tags: ['rain']}), ['tonight', 'meals', 'budgets']);
});
test('recommendationOrder: thời tiết và mảng rỗng -> thứ tự phù hợp', () => {
 assert.deepEqual(recommendationOrder({friday: false, tags: ['hot']}), ['meals', 'budgets', 'tonight']);
 assert.deepEqual(recommendationOrder({friday: false, tags: []}), ['budgets', 'meals', 'tonight']);
});
test('currentDanangContext: còn hạn -> giữ nguyên đối tượng', () => {
 const context = danangContext({now, weather});
 assert.strictEqual(currentDanangContext(context, {now: now + 1}), context);
});
test('currentDanangContext: hết hạn hoặc bị sửa -> dựng lại an toàn', () => {
 const context = danangContext({now, weather});
 assert.equal(currentDanangContext(context, {now: now + 2 * hour}).weather.mode, 'OFFLINE');
 assert.equal(currentDanangContext({...context, contextTag: 'rain'}, {now}).weather.mode, 'OFFLINE');
 assert.equal(currentDanangContext(null, {now}).contextTag, 'noon');
});
test('captureDanangWeather: dữ liệu hợp lệ -> giữ số quan sát', async () => {
 const result = await captureDanangWeather({now, fetchImpl: capture({})});
 assert.equal(result.temperatureC, 35);
 assert.equal(result.source, WEATHER_SOURCE);
});
test('captureDanangWeather: lỗi và ngoài ranh giới -> không có dữ liệu', async () => {
 assert.equal(await captureDanangWeather({now}), null);
 assert.equal(await captureDanangWeather({now, fetchImpl: capture({latitude: 16.30001})}), null);
 assert.equal(await captureDanangWeather({now, fetchImpl: async () => { throw Error('offline'); }}), null);
});


test('currentDanangContext: qua khung giờ vẫn giữ quan sát còn hạn -> tính lại lịch', () => {
 const start = Date.parse('2026-11-13T13:30:00+07:00');
 const input = {...weather, observedAt: new Date(start).toISOString(), checkedAt: new Date(start).toISOString(), expiresAt: new Date(start + 2 * hour).toISOString()};
 const original = danangContext({now: start, weather: input});
 const refreshed = currentDanangContext(original, {now: start + hour});
 assert.equal(refreshed.weather.mode, 'OBSERVED');
 assert.equal(refreshed.weather.temperatureC, 35);
 assert.equal(refreshed.friday, true);
 assert.equal(refreshed.updatedAt, new Date(start + hour).toISOString());
 assert.equal(refreshed.expiresAt, input.expiresAt);
});
test('currentDanangContext: bản sửa giả hoặc fixture không được phép -> không dùng thời tiết', () => {
 const fixture = danangContext({now, weather: {...weather, fixtureOnly: true}, allowFixtures: true});
 assert.equal(currentDanangContext(fixture, {now}).weather.mode, 'OFFLINE');
 const forged = {...danangContext({now, weather}), lead: 'forged'};
 assert.equal(currentDanangContext(forged, {now: now + hour}).weather.mode, 'OFFLINE');
});
test('captureDanangWeather: tọa độ đúng biên và thiếu đơn vị -> nhận hoặc loại', async () => {
 for (const latitude of [15.8, 16.3]) {
  const result = await captureDanangWeather({now, fetchImpl: capture({latitude})});
  assert.equal(result.temperatureC, 35);
 }
 for (const patch of [{longitude: 107.79999}, {longitude: 108.40001}, {current_units: {}}, {utc_offset_seconds: 1}]) {
  assert.equal(await captureDanangWeather({now, fetchImpl: capture(patch)}), null);
 }
});
test('danangContext: nhiều bản ghi thời tiết lỗi -> từng kết quả đều ngoại tuyến', () => {
 const invalid = Array.from({length: 25}, (_, i) => ({...weather, weatherCode: 100 + i}));
 assert.deepEqual(invalid.map(item => danangContext({now, weather: item}).weather.mode), invalid.map(() => 'OFFLINE'));
});
