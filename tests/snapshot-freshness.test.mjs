import {test} from 'node:test';
import assert from 'node:assert/strict';
import {freshness} from '../lib/snapshot-freshness.mjs';

const now = '2026-01-02T12:00:00Z';
const snapshot = hours => ({generatedAt: new Date(Date.parse(now) - hours * 3600000).toISOString()});
for (const [hours, level] of [[2, 'ok'], [3.9, 'ok'], [4, 'ok'], [4.1, 'stale'], [8, 'expired'], [12, 'expired']]) {
  test(`age: ${hours} hours -> ${level}`, () => {
    assert.deepEqual(freshness(snapshot(hours), now, {maxHours: 4}), {ageMin: Math.round(hours * 60), level});
  });
}
test('timestamp: missing generatedAt -> expired with reason', () => {
  const result = freshness({published: now}, now);
  assert.equal(result.level, 'expired'); assert.equal(result.ageMin, null); assert.ok(result.reason);
});
test('timestamp: future generatedAt -> expired with reason', () => {
  const result = freshness(snapshot(-1), now);
  assert.equal(result.level, 'expired'); assert.ok(result.reason);
});
test('published: older timestamp -> age uses older time', () => {
  assert.deepEqual(freshness({...snapshot(2), published: snapshot(5).generatedAt}, now), {ageMin: 300, level: 'stale'});
});
test('published: invalid or future timestamp -> expired', () => {
  for (const published of ['bad', snapshot(-1).generatedAt]) assert.equal(freshness({...snapshot(2), published}, now).level, 'expired');
});
test('limit: custom and invalid limits -> correct result', () => {
  assert.equal(freshness(snapshot(3), now, {maxHours: 2}).level, 'stale');
  assert.equal(freshness(snapshot(2), now, {maxHours: 0}).level, 'expired');
});

