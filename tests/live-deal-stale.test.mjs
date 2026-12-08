import test from 'node:test';
import assert from 'node:assert/strict';
import {dropStaleUnverified, UNVERIFIED_FLOOR} from '../scripts/live-deal-verify.mjs';
const now = Date.parse('2026-12-08T14:00:00Z');
const mk = (i, h, x = {}) => ({id: 's' + i, platform: 'Shopee', goPath: '/go/x', sourceUpdatedAt: new Date(now - h * 36e5).toISOString(), ...x});

test('gia nguon qua 24h bi bo khi san con du mon moi', () => {
  const list = [...Array.from({length: UNVERIFIED_FLOOR + 20}, (_, i) => mk(i, 5)), mk('cu', 30)];
  const r = dropStaleUnverified(list, now);
  assert.equal(r.kept.length, UNVERIFIED_FLOOR + 20);
  assert.equal(r.lyDo.Shopee['gia-nguon-qua-24h'], 1);
});
test('san thieu mon: giu toi muc san, bo mon cu nhat truoc', () => {
  const list = Array.from({length: UNVERIFIED_FLOOR + 10}, (_, i) => mk(i, 25 + i));
  const r = dropStaleUnverified(list, now);
  assert.equal(r.kept.length, UNVERIFIED_FLOOR);
  assert.ok(r.kept.every((d) => Number(d.id.slice(1)) < UNVERIFIED_FLOOR));
});
test('mon khong link mua bi bo; mon da soat trang san khong bi bo vi gia nguon cu', () => {
  const r = dropStaleUnverified([mk(1, 2, {goPath: null}), mk(2, 90, {verifiedAt: 'x'})], now);
  assert.deepEqual(r.kept.map((d) => d.id), ['s2']);
});