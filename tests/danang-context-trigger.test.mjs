import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {danangContext, contextPriority, validDanangContext, captureDanangWeather, WEATHER_SOURCE} from '../lib/danang-context-trigger.mjs';
import {runDanangContextJob} from '../scripts/danang-context-job.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';
import {selectDeals, honestyGate as rankingHonesty} from '../scripts/deal-selector.mjs';
import {buildSnapshot} from '../scripts/build-snapshot.mjs';
import {generateAssistant} from '../lib/assistant-and-combo-generator.mjs';
import {generateCopy} from '../scripts/copy-engine.mjs';
import {copyGate, honestyGate, validateCopy} from '../lib/copy-gate.mjs';
import {snapshotSample, now as sampleNow} from '../fixtures/site-snapshot.sample.mjs';
import {assistantSample, config} from '../fixtures/assistant-combos.sample.mjs';
import {currentSnapshot, validateSnapshot} from '../lib/site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};
import {snapshotFetch} from '../src/snapshot.js';
import {loadSnapshot} from '../snapshot-render-demo.js';
import {currentAssistant} from '../lib/assistant-and-combo-generator.mjs';

globalThis.fetch = () => assert.fail('NETWORK_FORBIDDEN');
const HOUR = 3600000, DAY = 24 * HOUR, iso = time => new Date(time).toISOString();
const shift = (value, delta) => {
 if (typeof value === 'string' && /^\d{4}-\d\d-\d\d(?:T[\d:.]+(?:Z|[+-]\d\d:\d\d))?$/.test(value)) {
  const moved = iso(Date.parse(value) + delta);
  return value.length === 10 ? moved.slice(0, 10) : moved;
 }
 if (Array.isArray(value)) return value.map(item => shift(item, delta));
 if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, shift(item, delta)]));
 return value;
};
const weatherAt = (now, temperatureC = 25, precipitationMm = 0, weatherCode = 0) => ({city: 'da-nang',
 source: WEATHER_SOURCE, observedAt: iso(now), checkedAt: iso(now), expiresAt: iso(now + 2 * HOUR),
 temperatureC, precipitationMm, weatherCode, fixtureOnly: true});

const cases = [
 {name: 'Trưa mưa lớn', time: '2026-11-09T12:00:00+07:00', weather: [23, 12, 65], tag: 'rain', first: 1, lead: /có mưa/},
 {name: 'Tối Thứ Sáu đẹp trời', time: '2026-11-13T18:00:00+07:00', weather: [27, 0, 0], tag: 'friday', first: 0, lead: /Thứ Sáu/},
 {name: 'Ngày lương 25', time: '2026-11-25T12:00:00+07:00', weather: [27, 0, 0], tag: 'payday', first: 3, lead: /lịch ngày lương/},
 {name: 'Sáng Thứ Hai', time: '2026-11-09T08:00:00+07:00', weather: [27, 0, 0], tag: 'morning', first: 0, lead: /Buổi sáng/},
 {name: 'Nắng nóng 36 độ', time: '2026-11-09T12:00:00+07:00', weather: [36, 0, 0], tag: 'hot', first: 2, lead: /nắng nóng/},
 {name: 'Offline không có API thời tiết', time: '2026-11-09T12:00:00+07:00', tag: 'noon', first: 0, lead: /Nghỉ trưa/}
];
for (const scenario of cases) test(`6 kịch bản: ${scenario.name}: ranking, snapshot, copy-gate và honesty-gate`, async () => {
 const now = Date.parse(scenario.time), input = shift(await snapshotSample(), now - sampleNow);
 delete input.saleCalendar;
 input.danangWeather = scenario.weather ? weatherAt(now, ...scenario.weather) : null;
 input.catalog.records = input.catalog.records.filter(row => row.platform === 'shopee').slice(0, 4);
 input.catalog.coupons = [];
 const names = ['Món cần dùng', 'Áo mưa', 'Quạt mini', 'Món đã lưu'];
 for (const [index, row] of input.catalog.records.entries()) {
  row.name = names[index];
  row.observedPrice = row.salePrice = 500000;
  row.listingPrice = 1000000;
  row.discountEvidence.observedPrice = 500000;
  row.discountEvidence.listingPrice = 1000000;
 }
 input.savedItemIds = ['shopee:' + input.catalog.records[3].id];
 const options = {now, weather: input.danangWeather, savedItemIds: input.savedItemIds, allowFixtures: true};
 const ranking = selectDeals(input.catalog, options);
 assert.equal(ranking.ranking[0].id, input.catalog.records[scenario.first].id);
 assert.equal(rankingHonesty(ranking, input.catalog, options).status, 'PASS');
 const snapshot = buildSnapshot(input, {now, allowFixtures: true}), context = snapshot.danangLiveContext;
 assert.equal(context.contextTag, scenario.tag);
 assert.match(context.lead, scenario.lead);
 assert.ok(copyGate(context.lead));
 assert.equal(validDanangContext(context, {now, allowFixtures: true}), true);
 assert.equal(snapshot.shelves[0].items[0].id, 'shopee:' + input.catalog.records[scenario.first].id);
 assert.equal(validateCopy(snapshot.copy, {snapshot, links: input.links, now}), true);
 for (const entry of Object.values(snapshot.copy.blockLeads)) {
  assert.ok(copyGate(entry.text));
  assert.ok(honestyGate(entry, {snapshot, links: input.links, now}));
 }
 if (['rain', 'hot', 'payday'].includes(scenario.tag)) assert.equal(snapshot.copy.blockLeads.deals.template, 'lead:' + scenario.tag);
 if (!scenario.weather) {
  assert.equal(context.weather.mode, 'OFFLINE');
  assert.equal(context.source.weather, null);
  assert.doesNotMatch(context.lead, /mưa|nắng|nóng|lạnh/);
  assert.ok(Object.values(snapshot.copy.blockLeads).every(entry => !['lead:rain', 'lead:hot'].includes(entry.template)));
 }
 // Retain local opening hours/showtimes while moving sourced fixture dates.
 const monday = Date.parse('2026-11-09T08:00:00+07:00');
 const dayOffset = Math.round((Date.parse(scenario.time.slice(0, 10) + 'T08:00:00+07:00') - monday) / DAY) * DAY;
 const assistantInput = shift(await assistantSample(monday), dayOffset);
 assistantInput.danangWeather = input.danangWeather;
 assistantInput.danang.places.find(place => place.id === 'restaurant-2').name = 'Lẩu trong nhà kiểm thử';
 const cafe = assistantInput.danang.places.find(place => place.kind === 'cafe');
 cafe.facts.push({...cafe.facts[0], type: 'cafe_attr', field: 'air_conditioning', value: true});
 const assistant = generateAssistant(assistantInput, {now, fixtureOnly: true, config});
 assert.equal(assistant.recommendationOrder[0], scenario.tag === 'friday' ? 'tonight' : ['rain', 'hot'].includes(scenario.tag) ? 'meals' : 'budgets');
 if (scenario.tag === 'rain') assert.equal(assistant.meals.trua.answer.primary.id, 'restaurant-2');
 if (scenario.tag === 'hot') assert.ok(assistant.tonight.every(combo => combo.coffee.contextTag === 'hot'));
 if (scenario.tag === 'friday') {
  assert.equal(assistant.tonight.length, 3);
  assert.ok(assistant.tonight.every(combo => combo.contextTag === 'friday' && combo.contextScore > 0));
  assert.match(assistant.tonight[0].shareText, /Ăn:.*→ Cà phê:.*→ Phim:/);
 }
});

test('calendar boundaries use Ho Chi Minh time; payday never asserts a personal salary receipt', () => {
 for (const day of [5, 10, 15, 25, 26, 27, 28, 29, 30]) assert.equal(danangContext({now: Date.parse(`2026-11-${String(day).padStart(2, '0')}T12:00:00+07:00`)}).payday, true);
 for (const day of [4, 6, 9, 11, 14, 16, 24, 31]) assert.equal(danangContext({now: Date.parse(`2026-10-${String(day).padStart(2, '0')}T12:00:00+07:00`)}).payday, false);
 assert.equal(danangContext({now: Date.parse('2026-11-06T17:00:00Z')}).weekend, true);
 assert.equal(danangContext({now: Date.parse('2026-11-13T06:59:59Z')}).friday, false);
 assert.equal(danangContext({now: Date.parse('2026-11-13T07:00:00Z')}).friday, true);
 assert.equal(danangContext({now: Date.parse('2026-11-13T15:00:00Z')}).friday, false);
 const context = danangContext({now: Date.parse('2026-11-25T12:00:00+07:00')});
 for (const price of [299999, 1000001]) assert.equal(contextPriority({saved: true, price}, context).contextScore, 0);
 for (const price of [300000, 1000000]) assert.equal(contextPriority({saved: true, price}, context).contextTag, 'payday');
 assert.equal(contextPriority({price: 500000}, context).contextScore, 0);
});

test('stale, future, malformed and unapproved fixture weather fall back; forged copy is held', async () => {
 const now = Date.parse(cases[0].time), weather = weatherAt(now, 23, 12, 65);
 for (const patch of [{source: 'https://example.invalid'}, {city: 'other'}, {temperatureC: null}, {precipitationMm: -1},
  {observedAt: iso(now + 1)}, {checkedAt: iso(now + 1)}, {expiresAt: iso(now)}, {expiresAt: iso(now + 3 * HOUR)}]) {
  assert.equal(danangContext({now, weather: {...weather, ...patch}, allowFixtures: true}).weather.mode, 'OFFLINE');
 }
 assert.equal(danangContext({now, weather}).weather.mode, 'OFFLINE');
 assert.equal(danangContext({now: now + 2 * HOUR, weather, allowFixtures: true}).weather.mode, 'OFFLINE');
 const input = shift(await snapshotSample(), now - sampleNow), snapshot = buildSnapshot(input, {now, allowFixtures: true});
 const entry = Object.values(snapshot.copy.blockLeads)[0];
 const forged = {...entry, template: 'lead:rain', variant: 0, text: `Đà Nẵng có mưa: cân nhắc ${entry.values.block} cho ngày mưa.`};
 assert.equal(honestyGate(forged, {snapshot, links: input.links, now}), false);
 snapshot.danangLiveContext.contextTag = 'rain';
 snapshot.danangLiveContext.tags = ['rain'];
 assert.equal(validDanangContext(snapshot.danangLiveContext, {now, allowFixtures: true}), false);
 assert.ok(Object.values(generateCopy(input, {snapshot, now}).blockLeads).every(row => row.template !== 'lead:rain'));
});

test('scheduled weather adapter and cached job use injected transport; timeout/error remain offline', async () => {
 const now = Date.parse(cases[0].time);
 const payload = {latitude: 16.05, longitude: 108.2, utc_offset_seconds: 0,
  current_units: {temperature_2m: '°C', precipitation: 'mm'},
  current: {time: iso(now).slice(0, 16), temperature_2m: 23, precipitation: 12, weather_code: 65}};
 const fetchImpl = async url => { assert.equal(url, WEATHER_SOURCE); return {ok: true, json: async () => payload}; };
 assert.equal((await captureDanangWeather({now, fetchImpl})).temperatureC, 23);
 for (const fetchImpl of [undefined, async () => { throw Error('offline'); }, async () => ({ok: false}),
  async () => ({ok: true, json: async () => ({...payload, latitude: 21})})]) assert.equal(await captureDanangWeather({now, fetchImpl}), null);
 const root = await mkdtemp(join(tmpdir(), 'jayt-context-'));
 try {
  const file = join(root, 'weather.json');
  assert.equal((await runDanangContextJob({now, file, fetchImpl})).weather.mode, 'OBSERVED');
  assert.equal((await runDanangContextJob({now: now + HOUR, file, cached: true})).weather.mode, 'OBSERVED');
  assert.equal((await runDanangContextJob({now: now + 2 * HOUR, file, cached: true})).weather.mode, 'OFFLINE');
  assert.equal((await runDanangContextJob({now, file})).weather.mode, 'OFFLINE');
  assert.equal(JSON.parse(await readFile(file, 'utf8')), null);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('weather accepts only WMO codes, including both boundaries; unknown codes cannot trigger weather copy', async () => {
 const now = Date.parse(cases[0].time);
 const codes = [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 99];
 for (let code = -1; code <= 100; code++) {
  const context = danangContext({now, weather: weatherAt(now, 36, 12, code), allowFixtures: true});
  assert.equal(context.weather.mode, codes.includes(code) ? 'OBSERVED' : 'OFFLINE', `WMO ${code}`);
  assert.equal(validDanangContext(context, {now, allowFixtures: true}), true);
  if (!codes.includes(code)) {
   assert.equal(context.source.weather, null);
   assert.deepEqual(context.tags, []);
   assert.doesNotMatch(context.lead, /mưa|nắng|nóng|lạnh/);
  }
 }
 for (const code of [null, undefined, '65', 65.5, NaN, Infinity]) {
  assert.equal(danangContext({now, weather: {...weatherAt(now, 36, 12), weatherCode: code}, allowFixtures: true}).weather.mode, 'OFFLINE');
 }
 const fetchImpl = async () => ({ok: true, json: async () => ({latitude: 16.05, longitude: 108.2, utc_offset_seconds: 0,
  current_units: {temperature_2m: '°C', precipitation: 'mm'},
  current: {time: iso(now).slice(0, 16), temperature_2m: 36, precipitation: 12, weather_code: 42}})});
 assert.equal(await captureDanangWeather({now, fetchImpl}), null);
 const input = shift(await snapshotSample(), now - sampleNow);
 input.danangWeather = weatherAt(now, 36, 12, 42);
 const snapshot = buildSnapshot(input, {now, allowFixtures: true});
 assert.equal(snapshot.danangLiveContext.weather.mode, 'OFFLINE');
 assert.equal(validateCopy(snapshot.copy, {snapshot, links: input.links, now}), true);
 assert.ok(Object.values(snapshot.copy.blockLeads).every(entry =>
  !['lead:rain', 'lead:hot'].includes(entry.template) && copyGate(entry.text) && honestyGate(entry, {snapshot, links: input.links, now})));
});

test('cloud merge carries current weather and clears failed captures; runtime expiry keeps snapshot usable', () => {
 const now = Date.parse(cases[0].time), weather = {...weatherAt(now, 23, 12, 65), fixtureOnly: false};
 const merged = mergeSnapshotFeeds({danangWeather: weather}, {}, {}, {}, {now});
 assert.deepEqual(merged.danangWeather, weather);
 const snapshot = buildSnapshot(merged, {now});
 assert.equal(snapshot.danangLiveContext.contextTag, 'rain');
 for (const base of [{danangWeather: null}, {}, {danangWeather: {...weather, fixtureOnly: true}}]) {
  const cleared = mergeSnapshotFeeds(base, merged, {}, {}, {now});
  assert.equal(buildSnapshot(cleared, {now}).danangLiveContext.weather.mode, 'OFFLINE');
 }
 const later = now + 2 * HOUR, current = currentSnapshot(snapshot, {now: later});
 assert.equal(current.danangLiveContext.weather.mode, 'OFFLINE');
 assert.doesNotMatch(current.danangLiveContext.lead, /mưa|nắng|nóng|lạnh/);
 assert.equal(validateSnapshot(current, schema, {now: later}).status, 'PASS');
});

test('saved browser IDs reach the live response and payday ranking without changing the shared snapshot', async () => {
 const now = Date.parse('2026-11-25T12:00:00+07:00');
 const input = shift(await snapshotSample(), now - sampleNow);
 delete input.saleCalendar;
 const data = buildSnapshot(input, {now, allowFixtures: true});
 data.fixtureOnly = false; // Simulate a host snapshot; no transport or publication.
 const deals = data.shelves.find(shelf => shelf.id === 'deals');
 const savedId = deals.items.at(-1).id;
 for (const item of deals.items) item.priceVnd = 500000;
 const before = JSON.stringify(data);
 const previous = {document: globalThis.document, localStorage: globalThis.localStorage, fetch: globalThis.fetch};
 class Element {
  constructor() { this.children = []; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
 }
 const target = new Element(), status = new Element();
 globalThis.document = {createElement: () => new Element(), getElementById: id => id === 'shelves' ? target : status,
  addEventListener() {}, visibilityState: 'hidden'};
 globalThis.localStorage = {getItem(key) { assert.equal(key, 'jayt-saved-snapshot-ids'); return JSON.stringify([savedId]); }};
 globalThis.fetch = async (url, options) => {
  assert.equal(url, '/studio-api/snapshot');
  assert.deepEqual(JSON.parse(decodeURIComponent(options.headers['X-Jayt-Saved-Ids'])), [savedId]);
  return snapshotFetch(new Request('https://jayt.local' + url, options), {data, routes: [], now});
 };
 try {
  const result = await loadSnapshot(), ranked = result.shelves.find(shelf => shelf.id === 'deals').items;
  assert.equal(ranked[0].id, savedId);
  assert.equal(ranked[0].contextTag, 'payday');
  assert.equal(ranked[0].contextScore, 1400);
  assert.equal(target.children[0].children[1].children[0].textContent, ranked[0].title);
  const anonymous = await (await snapshotFetch(new Request('https://jayt.local/studio-api/snapshot'), {data, routes: [], now})).json();
  assert.ok(anonymous.shelves.find(shelf => shelf.id === 'deals').items.every(item => item.contextScore === 0));
  assert.equal(JSON.stringify(data), before);
 } finally { Object.assign(globalThis, previous); }
});

test('live shelf results consume rainy and Friday group order, retaining every shelf and empty reason', async () => {
 for (const [time, rain, expected] of [
  ['2026-11-09T12:00:00+07:00', true, ['danang-places', 'danang-coffee', 'deals']],
  ['2026-11-13T18:00:00+07:00', false, ['danang-places', 'danang-coffee', 'danang-cinemas']]
 ]) {
  const now = Date.parse(time), weather = rain ? {...weatherAt(now, 23, 12, 65), fixtureOnly: false} : null;
  const snapshot = buildSnapshot({danangWeather: weather}, {now});
  const response = await snapshotFetch(new Request('https://jayt.local/studio-api/snapshot'), {data: snapshot, routes: [], now});
  assert.equal(response.status, 200);
  const current = await response.json();
  assert.deepEqual(current.shelves.slice(0, 3).map(shelf => shelf.id), expected);
  assert.equal(current.shelves.length, snapshot.shelves.length);
  for (const shelf of current.shelves) assert.equal(shelf.emptyReason, snapshot.shelves.find(row => row.id === shelf.id).emptyReason);
  assert.equal(validateSnapshot(current, schema, {now}).status, 'PASS');
 }
});

test('expired weather preserves and recomputes payday and Friday priorities at read time', () => {
 const start = Date.parse('2026-12-25T13:30:00+07:00'), later = start + 2 * HOUR;
 const snapshot = buildSnapshot({danangWeather: {...weatherAt(start, 23, 12, 65), fixtureOnly: false}}, {now: start});
 const crossedSlot = currentSnapshot(snapshot, {now: start + HOUR});
 assert.equal(crossedSlot.danangLiveContext.weather.mode, 'OBSERVED');
 assert.equal(crossedSlot.danangLiveContext.friday, true);
 const shelf = snapshot.shelves.find(shelf => shelf.id === 'deals');
 const item = id => ({id, rank: 1, title: 'Món cần dùng', platform: 'shopee', image: null,
  source: {label: 'shopee.vn', checkedAt: iso(start), goPath: null}, expiresAt: iso(start + 24 * HOUR),
  reason: 'Thông tin nguồn kiểm thử', status: 'NEEDS_AFFILIATE', statusReason: 'Chưa có link affiliate được xác minh',
  goPath: null, priceVnd: 500000, terms: null, code: null, contextTag: 'rain', contextScore: 1800});
 shelf.items = [item('shopee:other'), {...item('shopee:saved'), rank: 2}]; shelf.status = 'READY'; shelf.emptyReason = null;
 const current = currentSnapshot(snapshot, {now: later, savedItemIds: ['shopee:saved']});
 assert.equal(current.danangLiveContext.weather.mode, 'OFFLINE');
 assert.equal(current.danangLiveContext.friday, true);
 assert.equal(current.danangLiveContext.payday, true);
 assert.equal(current.danangLiveContext.updatedAt, iso(later));
 assert.doesNotMatch(current.danangLiveContext.lead, /mưa|nắng|nóng|lạnh/);
 assert.equal(current.shelves.find(row => row.id === 'deals').items[0].id, 'shopee:saved');
 assert.equal(current.shelves.find(row => row.id === 'deals').items[0].contextTag, 'payday');
 assert.equal(current.shelves[0].id, 'danang-places');
 assert.equal(current.assistantCombos.recommendationOrder[0], 'tonight');
 assert.equal(validateSnapshot(current, schema, {now: later}).status, 'PASS');
 const afterFriday = currentSnapshot(snapshot, {now: Date.parse('2026-12-25T22:00:00+07:00'), savedItemIds: ['shopee:saved']});
 assert.equal(afterFriday.danangLiveContext.friday, false);
 assert.equal(afterFriday.shelves[0].id, 'deals');
 assert.equal(afterFriday.shelves[0].items[0].contextTag, 'payday');
});

test('assistant context refresh keeps calendar tags while removing expired weather tags', async () => {
 const now = Date.parse('2026-11-13T13:30:00+07:00'), later = now + 45 * 60000;
 const monday = Date.parse('2026-11-09T08:00:00+07:00');
 const input = shift(await assistantSample(monday), 4 * DAY);
 input.danangWeather = weatherAt(now, 23, 12, 65);
 const bundle = generateAssistant(input, {now, fixtureOnly: true, config});
 const result = currentAssistant(bundle, {now: later, links: input.links, allowFixtures: true, config});
 assert.equal(result.recommendationOrder[0], 'tonight');
 assert.ok(result.tonight.length > 0);
 assert.ok(result.tonight.every(combo => combo.contextTag === 'friday' && combo.food.contextTag === 'friday'));
 assert.ok(Object.values(result.meals).filter(cell => cell.answer).every(cell => cell.answer.primary.contextTag !== 'rain'));
});
