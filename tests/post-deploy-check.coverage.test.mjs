import test from 'node:test';
import assert, {AssertionError} from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {judge} from '../scripts/post-deploy-check.mjs';

const NOW = Date.parse('2026-11-12T03:00:00.000Z');
const iso = offset => new Date(NOW + offset).toISOString();
const row = (overrides = {}) => ({
 monitor: 'jayt43.com', signature: 'fixture: dữ liệu đúng', checked_at: iso(0),
 source: 'fixture', observed_at: iso(0), ...overrides
});
const input = (overrides = {}) => ({homeStatus: 200, rows: [row()], now: NOW, ...overrides});
const expected = (site, cron, signature = 'fixture: dữ liệu đúng', checkedAt = iso(0)) => ({
 status: site && cron ? 'PASS' : 'FAIL',
 checks: [{id: 'site_home_200', ok: site}, {id: 'health_cron_fresh', ok: cron}],
 health_signature: signature, checked_at: checkedAt
});

test('judge: fresh target and HTTP 200 -> exact PASS with observed facts', () => {
 assert.deepEqual(judge(input()), expected(true, true));
});

for (const status of [201, 204, 301, 404, 500, 0, '200', null, undefined, NaN]) {
 test(`site_home_200: status ${String(status)} (${typeof status}) -> FAIL despite fresh cron`, () => {
  assert.deepEqual(judge(input({homeStatus: status})), expected(false, true));
 });
}

function assertAgeBoundary(evaluate) {
 assert.deepEqual(evaluate(input({rows: [row({checked_at: iso(-720000)})]})),
  expected(true, true, 'fixture: dữ liệu đúng', iso(-720000)));
 assert.deepEqual(evaluate(input({rows: [row({checked_at: iso(-720001)})]})),
  expected(true, false, 'fixture: dữ liệu đúng', iso(-720001)));
}

function assertFutureBoundary(evaluate) {
 assert.deepEqual(evaluate(input({rows: [row({checked_at: iso(60000)})]})),
  expected(true, true, 'fixture: dữ liệu đúng', iso(60000)));
 assert.deepEqual(evaluate(input({rows: [row({checked_at: iso(60001)})]})),
  expected(true, false, 'fixture: dữ liệu đúng', iso(60001)));
}

test('health_cron_fresh: exactly 12 minutes old and 1 ms older -> PASS then FAIL', () => {
 assertAgeBoundary(judge);
});
test('health_cron_fresh: exactly 60 seconds ahead and 1 ms later -> PASS then FAIL', () => {
 assertFutureBoundary(judge);
});
for (const offset of [-719999, -1, 0, 59999]) {
 test(`health_cron_fresh: offset ${offset} ms inside window -> PASS`, () => {
  assert.deepEqual(judge(input({rows: [row({checked_at: iso(offset)})]})),
   expected(true, true, 'fixture: dữ liệu đúng', iso(offset)));
 });
}

for (const checkedAt of [undefined, null, '', 'invalid-date', '2026-99-99', 'x'.repeat(100000)]) {
 test(`health_cron_fresh: invalid checked_at ${String(checkedAt).slice(0, 24)} -> FAIL with original fact`, () => {
  assert.deepEqual(judge(input({rows: [row({checked_at: checkedAt})]})),
   expected(true, false, 'fixture: dữ liệu đúng', checkedAt ?? null));
 });
}

for (const rows of [[], null, undefined, [row({monitor: 'other.example'})]]) {
 test(`monitor: ${Array.isArray(rows) ? rows.length ? 'unrelated row' : 'empty array' : String(rows)} -> FAIL without invented facts`, () => {
  assert.deepEqual(judge(input({rows})), expected(true, false, null, null));
 });
}

test('judge: both site and cron fail -> both diagnostic checks remain false', () => {
 assert.deepEqual(judge(input({homeStatus: 503, rows: []})), expected(false, false, null, null));
});

test('monitor: unrelated fresh row before stale target -> FAIL with target facts', () => {
 const target = row({checked_at: iso(-720001), signature: 'stale target'});
 assert.deepEqual(judge(input({rows: [row({monitor: 'other.example'}), target]})),
  expected(true, false, target.signature, target.checked_at));
});

test('monitor: duplicate target rows -> first match decides even when second is fresh', () => {
 const first = row({checked_at: iso(-720001), signature: 'first'});
 assert.deepEqual(judge(input({rows: [first, row()]})),
  expected(true, false, first.signature, first.checked_at));
 assert.deepEqual(judge(input({rows: [row(), first]})), expected(true, true));
});

for (const signature of [undefined, null, '', 0, 'đúng, có dấu']) {
 test(`health_signature: ${String(signature)} -> preserve value or null for missing`, () => {
  assert.deepEqual(judge(input({rows: [row({signature})]})), expected(true, true, signature ?? null));
 });
}

for (const now of [undefined, NaN, Infinity, -Infinity]) {
 test(`health_cron_fresh: invalid now ${String(now)} -> FAIL`, () => {
  assert.deepEqual(judge(input({now})), expected(true, false));
 });
}

test('health_cron_fresh: Unix epoch zero -> valid timestamp rather than missing', () => {
 const checkedAt = '1970-01-01T00:00:00.000Z';
 assert.deepEqual(judge(input({now: 0, rows: [row({checked_at: checkedAt})]})),
  expected(true, true, 'fixture: dữ liệu đúng', checkedAt));
});

test('judge: malformed input containers -> explicit TypeError, never PASS', () => {
 for (const malformed of [undefined, null]) assert.throws(() => judge(malformed), TypeError);
 for (const rows of [{}, 'bad', 42, [null], [undefined]]) {
  assert.throws(() => judge(input({rows})), TypeError);
 }
 assert.deepEqual(judge({}), expected(false, false, null, null));
});

test('monitor: 100000 unrelated invalid dates and final target -> correct result, no truncation', () => {
 const rows = Array.from({length: 100000}, (_, index) => row({monitor: `fixture-${index}`, checked_at: 'invalid'}));
 assert.deepEqual(judge(input({rows})), expected(true, false, null, null));
 rows.push(row());
 assert.deepEqual(judge(input({rows})), expected(true, true));
});

test('judge: frozen input -> same output without mutation', () => {
 const data = Object.freeze(input({rows: Object.freeze([Object.freeze(row())])}));
 assert.deepEqual(judge(data), expected(true, true));
 assert.deepEqual(judge(data), expected(true, true));
});

// Import mutants only in memory: the direct-execution guard stays false, so
// neither live(), fetch, wrangler nor the state-file writer can run.
const sourceUrl = new URL('../scripts/post-deploy-check.mjs', import.meta.url);
for (const [name, before, after, verify] of [
 ['age threshold loses equality', 'now - checked <= MAX_AGE_MS', 'now - checked < MAX_AGE_MS', assertAgeBoundary],
 ['future threshold loses equality', 'checked <= now + 60000', 'checked < now + 60000', assertFutureBoundary]
]) {
 test(`mutation: ${name} -> boundary contract must reject mutant`, async () => {
  const original = await readFile(sourceUrl, 'utf8');
  assert.ok(original.includes(before), 'mutation must change an existing condition');
  const mutated = original.replace(before, after);
  assert.notEqual(mutated, original);
  const {judge: mutant} = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
  verify(judge);
  assert.throws(() => verify(mutant), AssertionError);
 });
}
