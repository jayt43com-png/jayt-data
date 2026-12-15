import {quyet, trongCuaSo} from '../scripts/cong-lich.mjs';
import test from 'node:test'; import assert from 'node:assert/strict';
const T = Date.parse('2026-12-15T10:58:00Z'); // 17:58 VN
test('cong lich: schedule/dispatch luon chay; workflow_run theo nhip', () => {
 assert.equal(quyet({now: T, event: 'workflow_dispatch', lanCuoi: T, gap: 13}).chay, true);
 assert.equal(quyet({now: T, event: 'schedule', lanCuoi: T - 2 * 60e3, gap: 13}).chay, false, 'cron do day cung giu nhip');
 assert.equal(quyet({now: T, event: 'workflow_run', lanCuoi: null, gap: 13}).chay, true);
 assert.equal(quyet({now: T, event: 'workflow_run', lanCuoi: T - 5 * 60e3, gap: 13}).chay, false);
 assert.equal(quyet({now: T, event: 'workflow_run', lanCuoi: T - 14 * 60e3, gap: 13}).chay, true);
});
test('cong lich: cua so quanh khung 18h VN chay du lan cuoi moi 5 phut', () => {
 const cs = trongCuaSo(T, [0, 9, 12, 15, 18, 21], 6, 8);
 assert.equal(new Date(cs).toISOString(), '2026-12-15T10:54:00.000Z');
 assert.equal(quyet({now: T, event: 'workflow_run', lanCuoi: T - 5 * 60e3, gap: 13, cuaSo: cs}).chay, true);
 assert.equal(quyet({now: T, event: 'workflow_run', lanCuoi: T - 2 * 60e3, gap: 13, cuaSo: cs}).chay, false);
 assert.equal(trongCuaSo(Date.parse('2026-12-15T09:30:00Z'), [0, 9, 12, 15, 18, 21], 6, 8), null);
 assert.notEqual(trongCuaSo(Date.parse('2026-12-15T16:56:00Z'), [0], 6, 8), null, '23:56 VN truoc khung 0h');
});