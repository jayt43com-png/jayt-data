import test from 'node:test';
import assert from 'node:assert/strict';
import {countHeldReasons, collectDeals} from '../scripts/deal-feed-job.mjs';
test('dem dung va xep giam dan', () => assert.deepEqual(Object.entries(countHeldReasons([{reason: 'A'}, {reason: 'B'}, {reason: 'B'}])), [['B', 2], ['A', 1]]));
test('rong va thieu ly do', () => { assert.deepEqual(countHeldReasons(), {}); assert.deepEqual(countHeldReasons([{}, null]), {UNKNOWN: 2}); });
test('trang hong van dong chat (khong nuot loi)', () => assert.throws(() => collectDeals([{}], {domain: 'tiki.vn', previousRows: 1, now: Date.now()})));