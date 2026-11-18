import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { trackPeak } from '../lib/mem-peak-guard.mjs';

const MB = 1024 * 1024;
const sampler = (...values) => () => values.shift();

test('peak: samples rise and fall -> highest value and growth', () => {
  const guard = trackPeak(sampler(100 * MB, 300 * MB, 200 * MB));
  guard.checkpoint('start'); guard.checkpoint('build'); guard.checkpoint('end');
  assert.deepEqual(guard.report(), { peakMB: 300, startMB: 100, growthMB: 200, level: 'ok' });
});
test('checkpoint: distinct steps -> each returns its label and current peak', () => {
  const guard = trackPeak(sampler(MB, 2 * MB));
  assert.equal(guard.checkpoint('load').peakMB, 1);
  assert.deepEqual(guard.checkpoint('build'), { label: 'build', peakMB: 2, startMB: 1, growthMB: 1, level: 'ok' });
});
test('warning: threshold boundary -> warning at 1500 MB', () => {
  const guard = trackPeak(sampler(1499 * MB, 1500 * MB));
  assert.equal(guard.checkpoint('below').level, 'ok');
  assert.equal(guard.checkpoint('at').level, 'warning');
});
test('sampling: thrown error -> job continues and later sample works', () => {
  let calls = 0;
  const guard = trackPeak(() => { if (calls++ === 0) throw new Error('sample'); return 42 * MB; });
  assert.equal(guard.checkpoint('failed').level, 'unknown');
  assert.equal(guard.checkpoint('recovered').peakMB, 42);
});
test('checkpoint: duplicate label -> both samples contribute', () => {
  const guard = trackPeak(sampler(5 * MB, 7 * MB));
  guard.checkpoint('same');
  assert.equal(guard.checkpoint('same').peakMB, 7);
});
test('report: no measurements -> unknown values', () => {
  assert.deepEqual(trackPeak(() => { throw Error(); }).report(), { peakMB: null, startMB: null, growthMB: null, level: 'unknown' });
});
test('sampling: invalid values -> ignored without changing valid readings', () => {
  const guard = trackPeak(sampler(0, NaN, -1, Infinity, undefined));
  for (let i = 0; i < 5; i++) guard.checkpoint('step');
  assert.deepEqual(guard.report(), { peakMB: 0, startMB: 0, growthMB: 0, level: 'ok' });
});
test('peak: many checkpoints -> earlier maximum retained', () => {
  let n = 1000;
  const guard = trackPeak(() => n-- * MB);
  for (let i = 0; i < 1000; i++) guard.checkpoint('step');
  assert.equal(guard.report().peakMB, 1000);
  assert.equal(guard.report().growthMB, 0);
});
