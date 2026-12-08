import test from 'node:test';
import assert from 'node:assert/strict';
import {snapshotRegressionGate, countsOf, tableOf} from '../lib/snapshot-regression-gate.mjs';

const shelf = (id, n) => ({id, items: Array.from({length: n}, (_, i) => ({id: id + i}))});
const snap = ({v = 53, d = 57, b = 48} = {}) => ({shelves: [shelf('vouchers-shopee', v), shelf('vouchers-tiki', 0), shelf('deals', d), shelf('books', b)]});
const live = {counts: {vouchers: 53, deals: 57, books: 48}, payload_bytes: 6900000};

test('GREEN: same counts, payload not growing although over design cap -> PASS with note', () => {
 const r = snapshotRegressionGate(snap(), live, {payloadBytes: 6850000});
 assert.equal(r.status, 'PASS'); assert.equal(r.rows.find(x => x.name === 'payload').note, 'OVER_DESIGN_CAP');
});
test('RED (the 17/11 incident): empty voucher shelf -> FAIL on vouchers>0 and vouchers_drop, table names them', () => {
 const r = snapshotRegressionGate(snap({v: 0}), live, {payloadBytes: 6850000});
 assert.equal(r.status, 'FAIL'); assert.deepEqual(r.failures, ['vouchers>0', 'vouchers_drop']); assert.match(tableOf(r), /FAIL vouchers>0/);
});
test('deals below 40 or dropping by more than half fails; exactly half is allowed', () => {
 assert.deepEqual(snapshotRegressionGate(snap({d: 39}), live, {payloadBytes: 1}).failures, ['deals>=40']);
 assert.equal(snapshotRegressionGate(snap({d: 40}), {counts: {vouchers: 53, deals: 80, books: 48}}, {payloadBytes: 1}).status, 'PASS');
 assert.deepEqual(snapshotRegressionGate(snap({d: 41}), {counts: {vouchers: 53, deals: 100, books: 48}}, {payloadBytes: 1}).failures, ['deals_drop']);
});
test('books dropping > 50% fails', () => {
 assert.deepEqual(snapshotRegressionGate(snap({b: 10}), live, {payloadBytes: 1}).failures, ['books_drop']);
});
test('payload: growing past the design cap fails; above the hard D1 limit always fails; under cap passes', () => {
 assert.deepEqual(snapshotRegressionGate(snap(), live, {payloadBytes: 7500000}).failures, ['payload']);
 assert.deepEqual(snapshotRegressionGate(snap(), {counts: live.counts, payload_bytes: 9000000}, {payloadBytes: 9000000}).failures, ['payload']);
 assert.equal(snapshotRegressionGate(snap(), live, {payloadBytes: 5000000}).status, 'PASS');
});
test('first run without previous: only absolute rules (vouchers>0, deals>=40, payload) apply', () => {
 assert.equal(snapshotRegressionGate(snap(), null, {payloadBytes: 6000000}).status, 'FAIL');
 assert.equal(snapshotRegressionGate(snap(), null, {payloadBytes: 5000000}).status, 'PASS');
 assert.deepEqual(countsOf(snap()), {vouchers: 53, deals: 57, books: 48, shelves: {'vouchers-shopee': 53, 'vouchers-tiki': 0}}); assert.deepEqual(countsOf(null), {vouchers: 0, deals: 0, books: 0, shelves: {}});
});
test('29/11: a voucher shelf that was live must not empty out even when the total stays above half', () => {
 const prev = {counts: {vouchers: 63, deals: 57, books: 48, shelves: {'vouchers-shopee': 53, 'vouchers-tiki': 10}}};
 const two = ({tiki}) => ({shelves: [shelf('vouchers-shopee', 53), shelf('vouchers-tiki', tiki), shelf('deals', 57), shelf('books', 48)]});
 assert.deepEqual(snapshotRegressionGate(two({tiki: 0}), prev, {payloadBytes: 1}).failures, ['vouchers-tiki_empty']);
 assert.equal(snapshotRegressionGate(two({tiki: 3}), prev, {payloadBytes: 1}).status, 'PASS');
 // a shelf that was already empty stays allowed to be empty
 assert.equal(snapshotRegressionGate(snap(), {counts: {...live.counts, shelves: {'vouchers-tiki': 0}}}, {payloadBytes: 1}).status, 'PASS');
});

test('books-only drop now ALWAYS blocks (the 6 h allowance was removed 17/11 once books reached 48 again)', () => {
 const stale = {...live, generatedAt: '2026-11-17T00:00:00Z'};
 assert.deepEqual(snapshotRegressionGate(snap({b: 10}), stale, {payloadBytes: 1, now: Date.parse('2026-11-17T07:00:00Z')}).failures, ['books_drop']);
});

test('payload: growth past the design cap passes when deals grew (08/12 deals first), hard limit still blocks', () => {
 assert.equal(snapshotRegressionGate(snap({d: 331}), {counts: {...live.counts, deals: 189}, payload_bytes: 6900000}, {payloadBytes: 7395258}).status, 'PASS');
 assert.deepEqual(snapshotRegressionGate(snap({d: 331}), {counts: {...live.counts, deals: 189}, payload_bytes: 6900000}, {payloadBytes: 9000000}).failures, ['payload']);
});
