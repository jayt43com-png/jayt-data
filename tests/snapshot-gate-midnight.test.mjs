// 08/12 TĐH: cổng snapshot kiểm theo giờ dựng bản (không trượt khi qua nửa đêm), độ cũ chặn riêng > 6 giờ.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {SNAPSHOT_GATE_MAX_AGE_MS} from '../scripts/snapshot-gate.mjs';

const src = readFileSync(new URL('../scripts/snapshot-gate.mjs', import.meta.url), 'utf8');

test('cổng kiểm theo generatedAt khi bản dựng trước giờ chạy cổng', () => {
  assert.match(src, /const checkAt = Number\.isFinite\(builtAt\) && builtAt <= now \? builtAt : now;/);
  assert.match(src, /validateSnapshot\(data, schema, \{now: checkAt, links: routes\}\)/);
});

test('bản quá 6 giờ vẫn bị chặn (SNAPSHOT_TOO_OLD)', () => {
  assert.equal(SNAPSHOT_GATE_MAX_AGE_MS, 6 * 3600e3);
  assert.match(src, /now - builtAt > SNAPSHOT_GATE_MAX_AGE_MS\) errors\.push\('SNAPSHOT_TOO_OLD'\)/);
});
