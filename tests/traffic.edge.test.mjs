import test from 'node:test';
import assert from 'node:assert/strict';
import {trafficDay, trafficSnapshot, currentTraffic, trafficSource, trafficPlatform, eligibleTraffic} from '../lib/traffic.mjs';

const now = Date.parse('2026-11-10T05:00:00Z');
const startedAt = '2026-10-01T00:00:00Z';
const view = {day: trafficDay(now), kind: 'view', platform: 'site', item: 'page', source: 'direct', device: 'mobile', total: 2};
const click = {day: trafficDay(now), kind: 'click', platform: 'tiki', item: 'a'.repeat(32), source: 'search', device: 'desktop', total: 1};
const make = rows => trafficSnapshot(rows, {now, startedAt});

test('ngày Việt Nam: qua nửa đêm -> đổi ngày đúng ranh giới', () => {
 assert.equal(trafficDay(Date.parse('2026-11-09T16:59:59.999Z')), '2026-11-09');
 assert.equal(trafficDay(Date.parse('2026-11-09T17:00:00Z')), '2026-11-10');
});

test('tổng hợp: hàng hợp lệ và trùng khóa -> cộng đúng', () => {
 const day = currentTraffic(make([view, view, click]), now);
 assert.equal(day.views, 4); assert.equal(day.clicks, 1);
 assert.equal(day.byPlatform.site.views, 4); assert.equal(day.byItem[click.item].clicks, 1);
 assert.equal(day.clicksPerView, 0.25);
});

test('tổng hợp: thiếu trường và số không hợp lệ -> từ chối', () => {
 for (const changed of [{source: undefined}, {device: undefined}, {total: 0}, {total: -1}, {total: 1.5}, {total: Number.MAX_SAFE_INTEGER + 1}])
  assert.throws(() => make([{...view, ...changed}]), /TRAFFIC_HONESTY_FAILED/);
 assert.throws(() => trafficSnapshot([], {now}), /TRAFFIC_COVERAGE_REQUIRED/);
});

test('tổng hợp: giới hạn 35 ngày và dữ liệu rỗng -> đúng ngày hoặc từ chối', () => {
 const oldest = trafficDay(now - 34 * 86400000);
 assert.equal(make([{...view, day: oldest}]).days[oldest].views, 2);
 assert.throws(() => make([{...view, day: trafficDay(now - 35 * 86400000)}]), /TRAFFIC_HONESTY_FAILED/);
 assert.equal(currentTraffic(make([]), now).clicksPerView, null);
});

test('snapshot hiện tại: dữ liệu tương lai hoặc quá hạn -> từ chối', () => {
 const snapshot = make([view, click]);
 const atBoundary = now + 26 * 3600000;
 const recent = structuredClone(snapshot);
 // Keep the current day represented while testing the age boundary.
 recent.days[trafficDay(atBoundary)] = structuredClone(recent.days[trafficDay(now)]);
 // A future day relative to generation must itself be rejected.
 assert.equal(currentTraffic(recent, atBoundary), null);
 const sameDayNow = Date.parse('2026-11-10T16:00:00Z');
 const older = {...snapshot, generatedAt: new Date(sameDayNow - 26 * 3600000).toISOString()};
 const oldDay = trafficDay(Date.parse(older.generatedAt));
 older.days = {[oldDay]: structuredClone(snapshot.days[trafficDay(now)])};
 assert.equal(currentTraffic(older, sameDayNow), null);
 assert.equal(currentTraffic(snapshot, now).clicks, 1);
 assert.equal(currentTraffic({...snapshot, generatedAt: new Date(now - 26 * 3600000 - 1).toISOString()}, now), null);
});

test('snapshot hiện tại: sửa từng nhóm hoặc metadata -> từ chối', () => {
 const snapshot = make([view, click]);
 for (const change of [{fixtureOnly: true}, {status: 'HELD'}, {basis: 'unique_people'}, {timezone: 'UTC'}, {startedAt: 'bad'}])
  assert.equal(currentTraffic({...snapshot, ...change}, now), null);
 for (const group of ['byPlatform', 'byItem', 'bySource', 'byDevice']) {
  const mutated = structuredClone(snapshot);
  const cell = mutated.days[trafficDay(now)][group];
  cell[Object.keys(cell)[0]].views += 1;
  assert.equal(currentTraffic(mutated, now), null, group);
 }
});

test('phân loại: nguồn và thiết bị từ chối giả mạo -> kết quả chính xác', () => {
 assert.equal(trafficSource('https://www.google.com/search', 'https://jayt.local'), 'search');
 assert.equal(trafficSource('https://google.com.evil.test', 'https://jayt.local'), 'other');
 assert.equal(trafficSource('', 'https://jayt.local'), 'direct');
 assert.equal(trafficPlatform('TikTok Shop'), 'tiktokshop');
 assert.equal(trafficPlatform('unknown'), 'partner');
 assert.equal(eligibleTraffic(new Request('https://jayt.local', {headers: {'Sec-GPC': '1'}})), false);
 assert.equal(eligibleTraffic(new Request('https://jayt.local', {headers: {'User-Agent': 'Mozilla'}})), true);
});
