import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {survivalScore, rankSurvivingCoupons, trackRecopy, validRecopy} from '../lib/coupon-survival-engine.mjs';
import {survivalSample, now} from '../fixtures/coupon-survival.sample.mjs';
const iso = at => new Date(at).toISOString();
const copy = (coupon_id, platform = 'shopee') => ({coupon_id, platform});
const rank = input => rankSurvivingCoupons(input.records.map(coupon => ({
 coupon: {...coupon, survivalScore: survivalScore(coupon, {now, events: input.events})},
 discount_vnd: coupon.classification.discount_value
})));

for (const [minutes, bounces, expected] of [[5, 0, 'TESTONLY_FLASH'], [90, 0, 'TESTONLY_BACKUP'], [5, 4, 'TESTONLY_BACKUP']]) {
 test('selection: minutes=' + minutes + ', bounces=' + bounces + ' -> ' + expected, () => {
  const input = survivalSample({minutes, bounces}), before = structuredClone(input);
  assert.equal(rank(input)[0].coupon.id, expected);
  assert.deepEqual(input, before);
 });
}

for (const elapsed of [-1, 0, 9999, 10000, 59999, 60000, 60001]) {
 test('recopy: elapsed=' + elapsed + ' -> inclusive 10-60 second event', () => {
  const first = trackRecopy({}, copy('A'), now), before = structuredClone(first.state);
  assert.equal(first.event, null);
  const result = trackRecopy(first.state, copy('B'), now + elapsed);
  const expected = elapsed >= 10000 && elapsed <= 60000;
  assert.equal(validRecopy(result.event), expected);
  assert.deepEqual(first.state, before);
  assert.deepEqual(result.state.shopee, {coupon_id: 'B', at: now + elapsed});
  if (expected) assert.deepEqual(result.event, {type: 'rapid_recopy_bounce', platform: 'shopee',
   coupon_id: 'A', next_coupon_id: 'B', elapsed_ms: elapsed});
 });
}

test('recopy: missing or invalid required fields -> no event or state update', () => {
 const {state} = trackRecopy({}, copy('A'), now);
 for (const value of [null, {}, copy(''), copy('A,B'), copy('B', 'unknown'), copy(0)])
  assert.deepEqual(trackRecopy(state, value, now + 15000), {state, event: null});
 for (const at of [undefined, NaN, Infinity])
  assert.deepEqual(trackRecopy(state, copy('B'), at), {state, event: null});
 const event = trackRecopy(state, copy('B'), now + 15000).event;
 for (const key of Object.keys(event)) {
  const invalid = {...event}; delete invalid[key];
  assert.equal(validRecopy(invalid), false, key);
 }
});

test('recopy: same identifier, duplicate code, interleaved platforms -> identity is platform plus id', () => {
 let result = trackRecopy({}, {...copy('A'), code: 'SAME', device_id: 'discard'}, now);
 assert.equal(trackRecopy(result.state, copy('A'), now + 15000).event, null);
 result = trackRecopy(result.state, copy('C', 'tiki'), now + 5000);
 result = trackRecopy(result.state, {...copy('B'), code: 'SAME'}, now + 15000);
 assert.equal(result.event.coupon_id, 'A');
 assert.equal(result.event.next_coupon_id, 'B');
 assert.deepEqual(result.state.shopee, {coupon_id: 'B', at: now + 15000});
 assert.equal(trackRecopy(result.state, copy('D', 'tiki'), now + 20000).event.coupon_id, 'C');
});

test('recopy: 10000 copies -> state bounded by platforms and latest copy', () => {
 let state = {};
 for (let i = 0; i < 10000; i++) state = trackRecopy(state, copy('ID_' + i), now + i * 15000).state;
 assert.deepEqual(state, {shopee: {coupon_id: 'ID_9999', at: now + 9999 * 15000}});
});

test('score: fixture -> exact heuristic and vote ratio, never measured probability', () => {
 const coupon = survivalSample().records[0];
 assert.equal(survivalScore(coupon, {now}), 83);
 const dead = {id: 'dead', type: 'report_dead', platform: 'shopee', coupon_id: coupon.id, created_at: iso(now)};
 assert.equal(survivalScore(coupon, {now, events: [dead]}), 33);
 assert.equal(survivalScore(coupon, {now, events: [dead, dead]}), 33);
 assert.equal(survivalScore(coupon, {now, events: [dead, {...dead, id: 'alive', type: 'used_success'}]}), 50);
});

test('score: missing identity, dates or explicit clock -> zero', () => {
 const coupon = survivalSample().records[0];
 for (const key of ['id', 'platform', 'not_before', 'expires_at']) {
  const invalid = {...coupon}; delete invalid[key];
  assert.equal(survivalScore(invalid, {now}), 0, key);
 }
 assert.equal(survivalScore(null, {now}), 0);
 assert.equal(survivalScore(coupon), 0);
});

test('score: exact start, expiry, day/week scope and percentage -> source windows respected', () => {
 const coupon = survivalSample({minutes: 90}).records[0];
 assert.equal(survivalScore({...coupon, not_before: iso(now + 1)}, {now}), 0);
 assert.equal(survivalScore({...coupon, expires_at: iso(now)}, {now}), 0);
 assert.equal(survivalScore({...coupon, not_before: iso(now)}, {now}), 88);
 assert.equal(survivalScore(coupon, {now}), 13);
 for (const window_scope of ['day', 'week']) assert.ok(survivalScore({...coupon, window_scope}, {now}) >= 40);
 assert.equal(survivalScore({...coupon, window_scope: undefined, expires_at: iso(now + 60000)}, {now}), 13);
 assert.equal(survivalScore({...coupon, not_before: iso(now), classification: {kind: 'PERCENT', discount_percentage: 20}}, {now}), 92);
});

test('score: four bounces and exact 30 minute rollup boundary -> score capped at 39', () => {
 const coupon = survivalSample().records[0];
 const row = {platform: coupon.platform, coupon_id: coupon.id, bucket_at: now - 1800000, rapid_recopy_bounce: 4};
 assert.equal(survivalScore(coupon, {now, rollups: [row]}), 39);
 for (const change of [{rapid_recopy_bounce: 3}, {rapid_recopy_bounce: -4}, {rapid_recopy_bounce: 4.5},
  {bucket_at: now - 1800001}, {bucket_at: now + 1}, {platform: 'tiki'}, {coupon_id: 'other'}])
  assert.equal(survivalScore(coupon, {now, rollups: [{...row, ...change}]}), 83);
});

test('score: stale, future, foreign, malformed and duplicate events -> ignored', () => {
 const input = survivalSample({bounces: 4}), coupon = input.records[0];
 assert.equal(survivalScore(coupon, {now, events: input.events}), 39);
 for (const change of [{elapsed_ms: 9999}, {created_at: iso(now + 1)}, {created_at: iso(now - 1800001)},
  {platform: 'tiki'}, {coupon_id: 'other'}, {id: undefined}])
  assert.equal(survivalScore(coupon, {now, events: input.events.map(row => ({...row, ...change}))}), 83);
 assert.equal(survivalScore(coupon, {now, events: Array(10000).fill(input.events[0])}), 83);
 const dead = {...input.events[0], type: 'report_dead', created_at: iso(now - 7200000)};
 assert.equal(survivalScore(coupon, {now, events: [dead]}), 33);
 assert.equal(survivalScore(coupon, {now, events: [{...dead, created_at: iso(now - 7200001)}]}), 83);
});

test('ranking: empty, no healthy alternative, boundary 40 and tie -> stable, immutable selection', () => {
 const entry = (id, score, discount_vnd = 100) => ({coupon: {id, survivalScore: score}, discount_vnd});
 assert.deepEqual(rankSurvivingCoupons([]), []);
 const dead = [entry('A', 39), entry('B', 0)];
 assert.deepEqual(rankSurvivingCoupons(dead), dead);
 const healthy = [entry('A', 40), entry('B', 90)];
 assert.deepEqual(rankSurvivingCoupons(healthy), healthy);
 const input = [entry('A', 39), entry('B', 40), entry('C', 40, 200), entry('D', 40, 200)];
 const before = structuredClone(input);
 assert.deepEqual(rankSurvivingCoupons(input).map(row => row.coupon.id), ['C', 'B', 'A', 'D']);
 assert.deepEqual(input, before);
});

test('ranking: 10000 ineligible alternatives -> all entries preserved', () => {
 const input = Array.from({length: 10000}, (_, id) => ({coupon: {id, survivalScore: 0}, discount_vnd: 1}));
 assert.deepEqual(rankSurvivingCoupons(input), input);
});

test('offline CI: existing scheduled runner discovers the new engine tests', async () => {
 const workflow = await readFile(new URL('../.github/workflows/purchase-latency.yml', import.meta.url), 'utf8');
 const runner = await readFile(new URL('../scripts/test-offline.mjs', import.meta.url), 'utf8');
 assert.match(workflow, /cron: '17 \*\/6 \* \* \*'/);
 assert.match(workflow, /await testOffline\(\)/);
 assert.ok(runner.includes("pattern = 'tests/**/*.test.*'"));
});

test('pure pipeline: recopy at 60000ms -> bounce evidence -> backup becomes primary', () => {
 for (const elapsed of [60000, 60001]) {
  const input = survivalSample();
  input.events = Array.from({length: 4}, (_, id) => {
   const first = trackRecopy({}, copy(input.records[0].id), now - elapsed);
   const {event} = trackRecopy(first.state, copy(input.records[1].id), now);
   return event && {...event, id: 'bounce-' + id, created_at: iso(now)};
  }).filter(Boolean);
  assert.equal(rank(input)[0].coupon.id, elapsed === 60000 ? 'TESTONLY_BACKUP' : 'TESTONLY_FLASH');
 }
});
