import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pickVisual} from '../lib/card-variant.mjs';

const now = Date.parse('2026-11-11T05:00:00Z');
const source = {label: 'fixture', checkedAt: new Date(now).toISOString()};
const item = {source, priceVnd: 100, evidence_level: 'min30', price_min_30d: 100};
const pick = value => pickVisual(value, {now});

test('pickVisual: dữ liệu đủ -> card-plain', () => {
 assert.equal(pick(item), 'card-plain');
});
test('pickVisual: rỗng và null -> null', () => {
 for (const value of [null, undefined, {}, [], '']) assert.equal(pick(value), null);
});
test('pickVisual: giá 0 và âm -> null', () => {
 for (const priceVnd of [0, -1]) assert.equal(pick({...item, priceVnd}), null);
});
test('pickVisual: giá rất lớn hữu hạn -> card-plain', () => {
 assert.equal(pick({...item, priceVnd: Number.MAX_VALUE}), 'card-plain');
});
test('pickVisual: đầu vào sai kiểu -> null', () => {
 for (const value of [42, true, 'item']) assert.equal(pick(value), null);
});
test('pickVisual: giá sai kiểu hoặc không hữu hạn -> null', () => {
 for (const priceVnd of ['100', NaN, Infinity, -Infinity]) assert.equal(pick({...item, priceVnd}), null);
});
test('pickVisual: nguồn sai hoặc giờ kiểm trong tương lai -> null', () => {
 for (const badSource of [{label: '', checkedAt: source.checkedAt}, {label: 'fixture', checkedAt: 'invalid'}, {...source, checkedAt: new Date(now + 1).toISOString()}]) {
  assert.equal(pick({...item, source: badSource}), null);
 }
});
test('pickVisual: hạn đúng thời điểm kiểm bị loại, sau một mili giây được chọn', () => {
 for (const key of ['expires_at', 'expiresAt']) {
  assert.equal(pick({...item, [key]: new Date(now).toISOString()}), null);
  assert.equal(pick({...item, [key]: new Date(now + 1).toISOString()}), key === 'expires_at' ? 'card-expiring' : 'card-plain');
  assert.equal(pick({...item, [key]: 'invalid'}), null);
 }
});
test('pickVisual: đột biến cho phép hạn đúng thời điểm kiểm -> test bắt lỗi', async () => {
 const original = await readFile(new URL('../lib/card-variant.mjs', import.meta.url), 'utf8');
 const changed = original.replace('time(item[key]) > now', 'time(item[key]) >= now');
 assert.notEqual(changed, original);
 const mutant = await import('data:text/javascript;base64,' + Buffer.from(changed).toString('base64'));
 const expired = {...item, expiresAt: new Date(now).toISOString()};
 assert.equal(pick(expired), null);
 assert.throws(() => assert.equal(mutant.pickVisual(expired, {now}), null), assert.AssertionError);
});
