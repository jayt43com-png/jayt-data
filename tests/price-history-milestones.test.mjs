import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFile} from 'node:fs/promises';
import {priceMilestones, savedItemChange} from '../lib/price-history-milestones.mjs';

const now = Date.parse('2026-11-21T03:00:00Z'), DAY = 86400000;
const obs = (daysAgo, price, extra = {}) => ({source: 'fixture', observed_at: new Date(now - daysAgo * DAY).toISOString(), price_vnd: price, source_kind: 'ACCESSTRADE_DATAFEED', ...extra});
const series = prices => prices.map((price, index) => obs(prices.length - 1 - index, price));

test('a SKU with >= 7 days has all five milestones with the real values', () => {
 const out = priceMilestones(series([120, 110, 100, 105, 130, 125, 120, 118, 115, 112]), {now});
 assert.equal(out.days_observed, 10); assert.equal(out.low_30d.price_vnd, 100); assert.equal(out.high_30d.price_vnd, 130);
 assert.equal(out.first_observed.price_vnd, 120); assert.equal(out.latest.price_vnd, 112); assert.equal(out.price_7d_ago.price_vnd, 100);
});
test('a SKU under 7 days hides low_30d / high_30d (no 30-day claim) but keeps first_observed and latest', () => {
 const out = priceMilestones(series([120, 110, 100, 105, 130]), {now});
 assert.equal(out.days_observed, 5); assert.equal('low_30d' in out, false); assert.equal('high_30d' in out, false); assert.equal(out.latest.price_vnd, 130);
});
test('candidate-source observations and invalid rows are ignored', () => {
 const rows = [...series([100, 100, 100, 100, 100, 100, 100]), obs(3, 1, {source_kind: 'CANDIDATE_TIKTOK'}), {observed_at: 'x', price_vnd: 5}, obs(2, -9), obs(1, 0.5)];
 const out = priceMilestones(rows, {now}); assert.equal(out.low_30d.price_vnd, 100);
});
test('one value per Vietnam calendar day: the latest capture of a day wins', () => {
 const day = [obs(1, 100, {observed_at: '2026-11-15T01:00:00Z'}), obs(1, 90, {observed_at: '2026-11-15T09:00:00Z'})];
 assert.equal(priceMilestones([...day, ...series([100, 100, 100, 100, 100, 100])], {now}).days_observed, 7);
 assert.equal(priceMilestones(day, {now}).latest.price_vnd, 90);
});
test('observations older than 30 days or from the future do not count; nothing -> null', () => {
 assert.equal(priceMilestones([obs(31, 10), {...obs(0, 10), observed_at: new Date(now + DAY).toISOString()}], {now}), null);
 assert.equal(priceMilestones([], {now}), null); assert.equal(priceMilestones(null, {now}), null);
});
test('price_7d_ago is null when no capture sits 7-8 days before the latest one', () => {
 assert.equal(priceMilestones([obs(20, 100), obs(0, 90)], {now}).price_7d_ago, null);
});
test('savedItemChange: a real drop since saving is reported with the amount; a flat price is not a drop', () => {
 assert.deepEqual(savedItemChange({saved_price_vnd: 200000, current_vnd: 170000}), {dropped: true, drop_vnd: 30000, new_coupon_ids: []});
 assert.equal(savedItemChange({saved_price_vnd: 200000, current_vnd: 200000}).dropped, false);
 assert.equal(savedItemChange({saved_price_vnd: 200000, current_vnd: 199999}).dropped, false); // under 1%
 assert.equal(savedItemChange({saved_price_vnd: 200000, current_vnd: 230000}).dropped, false);
});
test('savedItemChange: only codes that were not there at save time are "new"', () => {
 assert.deepEqual(savedItemChange({saved_price_vnd: 100, current_vnd: 100, coupon_ids_at_save: ['a'], coupon_ids_now: ['a', 'b', 'b']}).new_coupon_ids, ['b']);
 assert.deepEqual(savedItemChange({}), {dropped: false, drop_vnd: 0, new_coupon_ids: []});
});

test('feed provenance: supported feed kinds -> observed price retained', () => {
 for (const source_kind of ['feed', 'ACCESSTRADE_DATAFEED', 'ACCESSTRADE_DATAFEED_PRICE_OBSERVED',
  'ACCESSTRADE_TIKTOK_FEED_ORIGINAL_PRICE_OBSERVED', 'ACCESSTRADE_TIKTOKSHOP_PRODUCT_FEED', 'LAZADA_OPEN_API_PRICE_OBSERVED']) {
  assert.equal(priceMilestones([obs(0, 123, {source_kind})], {now}).latest.price_vnd, 123, source_kind);
 }
});
test('feed provenance: missing, unknown, manual or candidate kind -> null', () => {
 for (const source_kind of [undefined, null, '', 'manual', 'UNKNOWN', 'unverified-feed', 'CANDIDATE_TIKTOK', 'candidate']) {
  assert.equal(priceMilestones([obs(0, 1, {source_kind})], {now}), null, String(source_kind));
 }
});
test('feed provenance: candidate/manual provenance overrides a feed kind -> null', () => {
 for (const extra of [{source: 'manual'}, {source: 'candidate'}, {source: 'state/out/shopee-history-candidates.json'},
  {source_file: 'state/out/tiktok-history-candidates.json'}, {source_path: 'state\\out\\lazada-history-candidates.json'},
  {source_url: 'state/out/tiki-history-candidates.json'}]) {
  assert.equal(priceMilestones([obs(0, 1, {item_id: 'sku-1', ...extra})], {now}), null);
 }
});
test('feed provenance: six feed days plus non-feed days -> no low/high claim', () => {
 const out = priceMilestones([...series([100, 100, 100, 100, 100, 100]), obs(6, 1, {source_kind: 'manual'}), obs(7, 999, {source_kind: undefined})], {now});
 assert.equal(out.days_observed, 6);
 assert.equal('low_30d' in out, false); assert.equal('high_30d' in out, false);
});
test('feed provenance: many invalid observations -> valid feed history survives', () => {
 const invalid = Array.from({length: 10000}, (_, i) => obs(i % 30, 1, {source_kind: i % 2 ? 'manual' : undefined}));
 const rows = series([110, 100, 120, 130, 90, 115, 105]);
 assert.deepEqual(priceMilestones([...invalid, ...rows], {now}), priceMilestones(rows, {now}));
 assert.equal(priceMilestones(invalid, {now}), null);
});
test('milestone contract: seven days -> exact schema keys, values and source timestamps', () => {
 const rows = series([120, 110, 100, 105, 130, 125, 118]);
 const mark = row => ({price_vnd: row.price_vnd, observed_at: row.observed_at});
 assert.deepEqual(priceMilestones(rows, {now}), {days_observed: 7, first_observed: mark(rows[0]), latest: mark(rows[6]),
  price_7d_ago: null, low_30d: mark(rows[2]), high_30d: mark(rows[4])});
});
test('milestone contract: six days -> first_observed/latest retained and low/high absent', () => {
 const rows = series([120, 110, 100, 105, 130, 125]);
 assert.deepEqual(priceMilestones(rows, {now}), {days_observed: 6,
  first_observed: {price_vnd: 120, observed_at: rows[0].observed_at}, latest: {price_vnd: 125, observed_at: rows[5].observed_at}, price_7d_ago: null});
});
test('milestone contract: equal extrema and reversed input -> earliest tied timestamp, no mutation', () => {
 const rows = series([100, 100, 100, 100, 100, 100, 100]).reverse();
 rows.forEach(Object.freeze); Object.freeze(rows);
 const out = priceMilestones(rows, {now});
 assert.deepEqual(out.low_30d, out.first_observed); assert.deepEqual(out.high_30d, out.first_observed);
 assert.equal(rows[0].observed_at, new Date(now).toISOString());
});
test('Vietnam days: captures either side of 17:00 UTC -> distinct days', () => {
 const before = obs(0, 100, {observed_at: '2026-11-19T16:59:59.999Z'});
 const midnight = obs(0, 90, {observed_at: '2026-11-19T17:00:00.000Z'});
 const later = obs(0, 80, {observed_at: '2026-11-20T16:59:59.999Z'});
 const out = priceMilestones([later, before, midnight], {now});
 assert.equal(out.days_observed, 2); assert.equal(out.latest.price_vnd, 80); assert.equal(out.first_observed.price_vnd, 100);
});
test('Vietnam days: equivalent offsets on one day -> latest capture wins', () => {
 const out = priceMilestones([obs(0, 80, {observed_at: '2026-11-20T23:00:00+07:00'}),
  obs(0, 90, {observed_at: '2026-11-19T17:00:00Z'})], {now});
 assert.equal(out.days_observed, 1); assert.equal(out.first_observed.price_vnd, 80); assert.equal(out.latest.price_vnd, 80);
});
test('Vietnam days: thousands of same-day captures -> one day without low/high', () => {
 const rows = Array.from({length: 10000}, (_, i) => obs(0, 10000 - i, {observed_at: new Date(now - i).toISOString()}));
 const out = priceMilestones(rows, {now});
 assert.equal(out.days_observed, 1); assert.equal(out.latest.price_vnd, 10000);
 assert.equal('low_30d' in out, false); assert.equal('high_30d' in out, false);
});
test('time window: exactly thirty days old -> excluded; one millisecond newer -> retained', () => {
 assert.equal(priceMilestones([obs(30, 100)], {now}), null);
 const row = obs(0, 90, {observed_at: new Date(now - 30 * DAY + 1).toISOString()});
 assert.equal(priceMilestones([row], {now}).latest.price_vnd, 90);
});
test('time window: now -> included; one millisecond in future -> excluded', () => {
 assert.equal(priceMilestones([obs(0, 100)], {now}).latest.price_vnd, 100);
 assert.equal(priceMilestones([obs(0, 90, {observed_at: new Date(now + 1).toISOString()})], {now}), null);
});
test('time window: invalid clock -> null', () => {
 for (const clock of [NaN, Infinity, -Infinity, null, String(now)]) {
  assert.equal(priceMilestones([obs(0, 100)], {now: clock}), null);
 }
});
test('valid observation: missing or invalid price/time -> null', () => {
 for (const price of [undefined, null, 0, -1, 1.5, '100', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
  assert.equal(priceMilestones([obs(0, price)], {now}), null);
 }
 for (const observed_at of [undefined, null, '', 'x', '2026-11-20', '2026-11-20T03:00:00', '2026-11-31T03:00:00Z']) {
  assert.equal(priceMilestones([obs(0, 100, {observed_at})], {now}), null);
 }
 assert.equal(priceMilestones([null, undefined, {}, []], {now}), null);
 assert.equal(priceMilestones({}, {now}), null);
 assert.equal(priceMilestones([obs(0, 1)], {now}).latest.price_vnd, 1);
 assert.equal(priceMilestones([obs(0, Number.MAX_SAFE_INTEGER)], {now}).latest.price_vnd, Number.MAX_SAFE_INTEGER);
});
test('seven-day milestone: exact seven/eight day boundaries -> source point retained', () => {
 for (const age of [7 * DAY, 8 * DAY]) {
  const row = obs(0, 120, {observed_at: new Date(now - age).toISOString()});
  assert.deepEqual(priceMilestones([row, obs(0, 100)], {now}).price_7d_ago,
   {price_vnd: 120, observed_at: row.observed_at});
 }
});
test('seven-day milestone: outside interval by one millisecond -> null', () => {
 for (const age of [7 * DAY - 1, 8 * DAY + 1]) {
  assert.equal(priceMilestones([obs(0, 120, {observed_at: new Date(now - age).toISOString()}), obs(0, 100)], {now}).price_7d_ago, null);
 }
});
test('seven-day milestone: multiple points in interval -> latest eligible capture', () => {
 const out = priceMilestones([obs(8, 130), obs(7, 120), obs(0, 100)], {now});
 assert.deepEqual(out.price_7d_ago, {price_vnd: 120, observed_at: obs(7, 120).observed_at});
});
test('seven-day milestone: stale latest capture -> interval anchored to latest, not clock', () => {
 const out = priceMilestones([obs(12, 130), obs(11, 120), obs(4, 100)], {now});
 assert.deepEqual(out.price_7d_ago, {price_vnd: 120, observed_at: obs(11, 120).observed_at});
});
test('savedItemChange: exact one percent and one dong below threshold -> correct amounts', () => {
 assert.deepEqual(savedItemChange({saved_price_vnd: 200000, current_vnd: 198000}), {dropped: true, drop_vnd: 2000, new_coupon_ids: []});
 assert.deepEqual(savedItemChange({saved_price_vnd: 200000, current_vnd: 198001}), {dropped: false, drop_vnd: 0, new_coupon_ids: []});
});
test('savedItemChange: missing or invalid saved/current price -> no drop', () => {
 for (const price of [undefined, null, 0, -1, 1.5, '100', NaN, Infinity]) {
  assert.equal(savedItemChange({saved_price_vnd: price, current_vnd: 1}).drop_vnd, 0);
  assert.equal(savedItemChange({saved_price_vnd: 100, current_vnd: price}).drop_vnd, 0);
 }
});
test('savedItemChange: voucher identifiers with equal visible code -> distinct new ids', () => {
 assert.deepEqual(savedItemChange({coupon_ids_at_save: ['shop-a:SAVE'], coupon_ids_now: ['shop-a:SAVE', 'shop-b:SAVE', 'shop-b:SAVE']}).new_coupon_ids, ['shop-b:SAVE']);
 assert.deepEqual(savedItemChange({coupon_ids_at_save: null, coupon_ids_now: null}).new_coupon_ids, []);
});
test('mutation: admitting non-feed rows or changing boundaries -> contract catches each error', async () => {
 const source = await readFile(new URL('../lib/price-history-milestones.mjs', import.meta.url), 'utf8');
 const loadable = source.replace(/from '(\.\/[^']+)'/g, (_, path) => `from '${new URL('../lib/' + path, import.meta.url).href}'`);
 const cases = [
  ['!FEED_KINDS.has(point.source_kind)', 'false', fn => assert.equal(fn([obs(0, 1, {source_kind: undefined})], {now}), null)],
  ["['candidate', 'manual'].includes(tagObservation(point))", 'false', fn => assert.equal(fn([obs(0, 1, {source: 'manual'})], {now}), null)],
  ['!Number.isFinite(now)', 'false', fn => assert.equal(fn([obs(0, 1)], {now: NaN}), null)],
  ['now - at >= 30 * DAY', 'now - at > 30 * DAY', fn => assert.equal(fn([obs(30, 1)], {now}), null)],
  ['list.length >= MIN_DAYS', 'list.length > MIN_DAYS', fn => assert.equal(fn(series([7, 6, 5, 4, 3, 2, 1]), {now}).low_30d?.price_vnd, 1)],
  ['entry.at <= last.at - 7 * DAY', 'entry.at < last.at - 7 * DAY', fn => assert.equal(fn([obs(7, 120), obs(0, 100)], {now}).price_7d_ago?.price_vnd, 120)]
 ];
 for (const [before, after, verify] of cases) {
  const mutated = loadable.replace(before, after);
  assert.notEqual(mutated, loadable, before);
  const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  assert.throws(() => verify(copy.priceMilestones), assert.AssertionError, before);
 }
});
