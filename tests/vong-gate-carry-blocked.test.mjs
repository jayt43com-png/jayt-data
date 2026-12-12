// 12/12 M1 (TĐH P0, luật 22): lượt 48924733381 Shopee 100 -> 0 làm cổng chặn CẢ gói (CellphoneS/Tiki mới cũng không ghi được).
// Nay sàn bị chặn mang kệ của chính nó từ gói D1 đang chạy sang ứng viên; các sàn khác ghi bản mới. Ngưỡng 50% giữ nguyên.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {main, carryBlockedPlatforms, countVisibleDealsByPlatform} from '../scripts/vong-cloud-gate.mjs';

const deal = (p, i, extra = {}) => ({id: `${p}:${i}`, platform: p, title: 't' + i, goPath: `/go/${p}-${i}`, status: 'AVAILABLE', ...extra});
const snap = (deals, routes = [], at = '2026-12-11T15:23:43.045Z') => ({snapshot: {generatedAt: at, shelves: [{id: 'deals', items: deals}]}, routes});
const range = (p, n, extra) => Array.from({length: n}, (_, i) => deal(p, i, extra));

function run(cand, cur, extra = []) {
 const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-carry-'));
 const c = path.join(dir, 'cand.json'), d = path.join(dir, 'cur.json'), r = path.join(dir, 'rep.json');
 fs.writeFileSync(c, JSON.stringify(cand)); fs.writeFileSync(d, JSON.stringify(cur));
 const code = main(['compare', '--candidate', c, '--current', d, '--report', r, '--max-drop-pct', '50', ...extra]);
 return {code, report: JSON.parse(fs.readFileSync(r, 'utf8')), cand: JSON.parse(fs.readFileSync(c, 'utf8'))};
}

test('duong: Shopee 100 -> 0 thi mang 100 mon Shopee + route tu goi dang chay, cac san khac giu ban moi, cong cho ghi', () => {
 const cur = snap([...range('shopee', 100), ...range('tiki', 81)], range('shopee', 100).map((d) => ({goPath: d.goPath, aff_link: 'https://a'})));
 const cand = snap([...range('tiki', 76), ...range('cellphones', 114)], [], '2026-12-12T04:49:00Z');
 const {report, cand: out} = run(cand, cur, ['--carry-blocked']);
 assert.equal(report.allow_publish, true);
 assert.deepEqual(report.carried_platforms, ['shopee']);
 assert.deepEqual(countVisibleDealsByPlatform(out), {shopee: 100, tiki: 76, cellphones: 114});
 assert.equal(out.routes.length, 100);
 const s = out.snapshot.shelves[0].items.find((d) => d.platform === 'shopee');
 assert.equal(s.carried_from, '2026-12-11T15:23:43.045Z'); assert.equal(s.carried_reason, 'NEVER_WORSE_CARRY');
 assert.equal(out.snapshot.generatedAt, '2026-12-12T04:49:00Z', 'goi van la ban moi');
});

test('am: khong co co --carry-blocked thi giu hanh vi cu (chan, khong sua tep)', () => {
 const cur = snap(range('shopee', 100)), cand = snap(range('tiki', 5));
 const {report, cand: out} = run(cand, cur);
 assert.equal(report.allow_publish, false); assert.deepEqual(report.blocked_platforms, ['shopee']);
 assert.deepEqual(countVisibleDealsByPlatform(out), {tiki: 5});
});

test('am: khong tao so gia - chi mang mon co that trong goi dang chay, khong mang mon d1-enrich, khong trung id', () => {
 const cur = snap([...range('shopee', 3), deal('shopee', 9, {added_by: 'd1-enrich'}), deal('shopee', 8, {coupon_ids: ['x']})]);
 const cand = snap([deal('shopee', 0)]);
 const r = carryBlockedPlatforms(cand, cur, ['shopee']);
 assert.deepEqual(r.carried, {shopee: 2});
 assert.deepEqual(cand.snapshot.shelves[0].items.map((d) => d.id).sort(), ['shopee:0', 'shopee:1', 'shopee:2']);
});

test('am: goi sau khi mang qua tran byte thi van chan, tep ung vien khong doi', () => {
 const cur = snap(range('shopee', 100)), cand = snap(range('tiki', 5));
 const {report, cand: out} = run(cand, cur, ['--carry-blocked', '--carry-max-bytes', '1000']);
 assert.equal(report.allow_publish, false); assert.equal(report.carry_failed, 'OVER_MAX_BYTES');
 assert.deepEqual(countVisibleDealsByPlatform(out), {tiki: 5});
});

test('noi day: vong may goi cong voi --carry-blocked', () => {
 const wf = fs.readFileSync(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url), 'utf8');
 assert.match(wf, /vong-cloud-gate\.mjs compare[\s\S]{0,200}--carry-blocked/);
});
