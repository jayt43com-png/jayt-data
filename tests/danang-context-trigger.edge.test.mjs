import test from 'node:test';
import assert from 'node:assert/strict';
import {currentDanangContext, danangContext, validDanangContext, WEATHER_SOURCE} from '../lib/danang-context-trigger.mjs';

const hour = 3600000;
const start = Date.parse('2026-11-13T13:30:00+07:00');
const iso = time => new Date(time).toISOString();
const weather = {city: 'da-nang', source: WEATHER_SOURCE, observedAt: iso(start), checkedAt: iso(start),
 expiresAt: iso(start + 2 * hour), temperatureC: 23, precipitationMm: 1, weatherCode: 61, fixtureOnly: true};
const options = now => ({now, allowFixtures: true});

test('tu nap: ban con han -> giu nguyen doi tuong va du lieu mua', () => {
 const cached = danangContext({now: start, weather, allowFixtures: true});
 assert.strictEqual(currentDanangContext(cached, options(start + 1)), cached);
 assert.equal(cached.contextTag, 'rain');
 assert.equal(cached.weather.precipitationMm, 1);
});

test('tu nap: qua moc khung gio -> tinh lai lich va giu thoi tiet con han', () => {
 const cached = danangContext({now: start, weather, allowFixtures: true});
 const now = start + 30 * 60000;
 assert.equal(validDanangContext(cached, options(now)), false);
 const refreshed = currentDanangContext(cached, options(now));
 assert.equal(refreshed.updatedAt, iso(now));
 assert.equal(refreshed.friday, true);
 assert.equal(refreshed.weather.mode, 'OBSERVED');
 assert.equal(refreshed.weather.observedAt, iso(start));
 assert.deepEqual(refreshed.tags, ['rain', 'friday']);
});

test('tu nap: het han thoi tiet dung ranh gioi -> offline khong giu mua', () => {
 const cached = danangContext({now: start, weather, allowFixtures: true});
 const before = currentDanangContext(cached, options(start + 2 * hour - 1));
 const at = currentDanangContext(cached, options(start + 2 * hour));
 assert.equal(before.weather.mode, 'OBSERVED');
 assert.equal(at.weather.mode, 'OFFLINE');
 assert.equal(at.source.weather, null);
 assert.deepEqual(at.tags, ['friday']);
});

test('tu nap: du lieu bi sua hoac thieu -> khong tai su dung thoi tiet', () => {
 const cached = danangContext({now: start, weather, allowFixtures: true});
 for (const input of [null, {}, {...cached, contextTag: 'hot'}, {...cached, source: {calendar: cached.source.calendar}}]) {
  const result = currentDanangContext(input, options(start + 1));
  assert.equal(result.weather.mode, 'OFFLINE');
  assert.equal(result.source.weather, null);
  assert.deepEqual(result.tags, []);
 }
});

test('tu nap: fixture khong duoc phep -> loai du lieu va giu lich', () => {
 const cached = danangContext({now: start, weather, allowFixtures: true});
 const result = currentDanangContext(cached, {now: start + hour});
 assert.equal(result.weather.mode, 'OFFLINE');
 assert.equal(result.friday, true);
 assert.deepEqual(result.tags, ['friday']);
});
