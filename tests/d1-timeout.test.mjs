import test from 'node:test';import assert from 'node:assert/strict';
import {d1TimeoutFor} from '../scripts/price-feed-job.mjs';
test('goi nho giu 30 s',()=>{assert.equal(d1TimeoutFor('SELECT 1',[]),30000);});
test('goi 5,6 MB du thoi gian (>= 140 s) va khong qua tran',()=>{const t=d1TimeoutFor('INSERT',['x'.repeat(5_628_790)]);assert.ok(t>=140000&&t<=240000,String(t));});
test('goi cuc lon bi tran 240 s',()=>{assert.equal(d1TimeoutFor('I',['x'.repeat(40_000_000)]),240000);});
test('timeout rieng lon hon duoc ton trong',()=>{assert.equal(d1TimeoutFor('S',[],90000),90000);});
