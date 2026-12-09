// 09/12 Chu tich duyet ("oke"): o lon + danh sach deal chi chan gia gach khi >= 2 lan dinh lich su.
// Lock&Lock (1,72 lan), Elmich (1,97 lan), SH781 (1,88 lan) duoc hien lai; tu 2 lan tro len van chan.
import test from 'node:test';
import assert from 'node:assert/strict';
import {judgeStrike, HIST_OVER} from '../lib/strike-history-guard.mjs';
import {HIST_OVER as LIVE_OVER} from '../scripts/publish-live-deals-multi.mjs';

const now = Date.parse('2026-12-09T09:00:00Z');
const h = (mx) => ({mx, n: 3, tu: '2026-11-01T00:00:00Z'});

test('nguong o lon va danh sach deal = 2', () => {
  assert.equal(HIST_OVER, 2);
  assert.equal(LIVE_OVER, 2);
});
test('duoi 2 lan dinh: giu (Lock&Lock, Elmich, SH781)', () => {
  assert.equal(judgeStrike(h(338720), 584000, 338720, now), null);
  assert.equal(judgeStrike(h(2340000), 4618000, 1872000, now), null);
  assert.equal(judgeStrike(h(825000), 1550000, 604000, now), null);
});
test('dung 2 lan thi giu, tren 2 lan thi chan', () => {
  assert.equal(judgeStrike(h(500000), 1000000, 400000, now), null);
  assert.deepEqual(judgeStrike(h(500000), 1000001, 400000, now), {peak: 500000, real: 20});
});
