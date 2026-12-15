import {quyet, trongCuaSo, lanChayCuoi} from '../scripts/cong-lich.mjs';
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
test('cong lich: 20 luot bi bo lien tiep khong lam quen luot that 28 phut truoc', async () => {
 const luc = p => new Date(T - p * 60e3).toISOString();
 const runs = Array.from({length: 20}, (_, i) => ({id: i + 1, event: 'workflow_run', created_at: luc(i + 1)})).concat([{id: 99, event: 'schedule', created_at: luc(28)}, {id: 100, event: 'workflow_run', created_at: luc(300)}]);
 const gia = async u => ({json: async () => /\/jobs$/.test(u) ? {jobs: [{name: 'radar', conclusion: /runs\/99\//.test(u) ? 'success' : 'skipped', started_at: luc(28)}]} : {workflow_runs: runs}});
 const l = await lanChayCuoi({repo: 'a/b', wf: 'x.yml', job: 'radar', runId: 1, token: 't', gap: 55, now: T, fetch: gia});
 assert.equal(l, T - 28 * 60e3);
 assert.equal(quyet({now: T, event: 'workflow_run', lanCuoi: l, gap: 55}).chay, false);
});