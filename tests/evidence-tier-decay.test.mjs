import test from 'node:test';
import assert from 'node:assert/strict';
import {decayEvidenceTier} from '../lib/evidence-tier-decay.mjs';

const NOW = Date.parse('2026-11-18T00:00:00Z');
const HOUR = 3600000;
const observed = hours => new Date(NOW - hours * HOUR).toISOString();

for (const [hours, tier_after, decayed, reason] of [
 [0, 'E1', false, 'fresh'],
 [72, 'E1', false, 'fresh'],
 [72.1, 'E2', true, 'over_72_hours'],
 [168, 'E2', true, 'over_72_hours'],
 [169, 'E7', true, 'over_168_hours'],
]) {
 test(`tuổi bằng chứng: ${hours} giờ -> ${tier_after}`, () => {
  const input = Object.freeze({evidence_tier: 'E1', observed_at: observed(hours)});
  assert.deepEqual(decayEvidenceTier(input, NOW), {tier_after, decayed, reason});
 });
}

test('hạ một bậc: E2, E3 và E4 -> bậc kế tiếp có nhãn', () => {
 for (const [before, after] of [['E2', 'E3'], ['E3', 'E4'], ['E4', 'E7']]) {
  assert.deepEqual(decayEvidenceTier({evidence_tier: before, observed_at: observed(73)}, NOW),
   {tier_after: after, decayed: true, reason: 'over_72_hours'});
 }
});

test('bậc thấp nhất: quan sát cũ hoặc thiếu giờ -> giữ nguyên E7', () => {
 for (const [observed_at, reason] of [[observed(73), 'over_72_hours'],
  [observed(169), 'over_168_hours'], [undefined, 'missing_observed_at']]) {
  assert.deepEqual(decayEvidenceTier({evidence_tier: 'E7', observed_at}, NOW),
   {tier_after: 'E7', decayed: false, reason});
 }
});

test('giờ quan sát thiếu: vắng, null hoặc rỗng -> E7', () => {
 for (const input of [{evidence_tier: 'E2'}, {evidence_tier: 'E2', observed_at: null},
  {evidence_tier: 'E2', observed_at: ' '}]) {
  assert.deepEqual(decayEvidenceTier(input, NOW),
   {tier_after: 'E7', decayed: true, reason: 'missing_observed_at'});
 }
});

test('giờ quan sát sai: ngày không tồn tại hoặc thiếu múi giờ -> E7', () => {
 for (const observed_at of ['2026-11-31T00:00:00Z', '2026-11-18T00:00:00', 0]) {
  assert.deepEqual(decayEvidenceTier({evidence_tier: 'E2', observed_at}, NOW),
   {tier_after: 'E7', decayed: true, reason: 'invalid_observed_at'});
 }
});

test('giờ quan sát tương lai: đi trước 1 mili giây -> E7', () => {
 const observed_at = new Date(NOW + 1).toISOString();
 assert.deepEqual(decayEvidenceTier({evidence_tier: 'E3', observed_at}, NOW),
  {tier_after: 'E7', decayed: true, reason: 'future_observed_at'});
});

test('bậc không hợp lệ: bậc lạ, chưa có nhãn hoặc thiếu -> không cấp bậc', () => {
 for (const evidence_tier of ['E5', 'E6', 'E8', 'e1', 'toString', undefined]) {
  assert.deepEqual(decayEvidenceTier({evidence_tier, observed_at: observed(0)}, NOW),
   {tier_after: null, decayed: false, reason: 'invalid_tier'});
 }
});

test('mốc so sánh: Date và ISO có múi giờ -> cùng kết quả', () => {
 const input = {evidence_tier: 'E2', observed_at: '2026-11-15T07:00:00+07:00'};
 for (const now of [new Date(NOW), '2026-11-18T07:00:00+07:00']) {
  assert.deepEqual(decayEvidenceTier(input, now), {tier_after: 'E2', decayed: false, reason: 'fresh'});
 }
});

test('mốc so sánh sai: thiếu, vô cực hoặc ngày sai -> E7', () => {
 for (const now of [undefined, Infinity, new Date(NaN), '2026-11-31T00:00:00Z']) {
  assert.deepEqual(decayEvidenceTier({evidence_tier: 'E2', observed_at: observed(0)}, now),
   {tier_after: 'E7', decayed: true, reason: 'invalid_now'});
 }
});

test('biên tải: mọi bản ghi thiếu hoặc sai -> không phát bậc mới', () => {
 const input = Array.from({length: 128}, (_, index) => index % 2 ? null : {evidence_tier: 'E5'});
 const results = input.map(row => decayEvidenceTier(row, NOW));
 assert.deepEqual(results, input.map(() => ({tier_after: null, decayed: false, reason: 'invalid_tier'})));
});
