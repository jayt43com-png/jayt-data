// 12/12 M1 (TĐH P0, luật 22): lượt 48924733381 Shopee 100 -> 0 làm cổng chặn CẢ gói (CellphoneS/Tiki mới cũng không ghi được).
// Nay sàn bị chặn mang kệ của chính nó từ gói D1 đang chạy sang ứng viên; các sàn khác ghi bản mới. Ngưỡng 50% giữ nguyên.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {main, carryBlockedPlatforms, countVisibleDealsByPlatform, topUpShortPlatforms} from '../scripts/vong-cloud-gate.mjs';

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
 // 12/12 M2: Tiki 76 < 81 cung bu du tu goi dang chay (cong ghi D1 doi khong it hon theo san)
 assert.deepEqual(countVisibleDealsByPlatform(out), {shopee: 100, tiki: 81, cellphones: 114});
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

// 12/12 M2 (TĐH U2): lượt 48946331964 qua cổng 50% nhưng cổng ghi D1 giữ (Lazada 0<142 món d1-enrich, TikTok 0<24, Tiki 76<83, CellphoneS 114<117).
test('duong: cong 50% cho ghi nhung san hut theo cong ghi (ca mon d1-enrich) thi bu dung phan hut, danh dau WRITE_GATE_TOPUP', async () => {
 const {snapshotWriteGate} = await import('../lib/snapshot-write-gate.mjs');
 const cur = snap([...range('tiki', 83), ...range('cellphones', 117), ...range('lazada', 142, {added_by: 'd1-enrich'}), ...range('tiktokshop', 24, {coupon_ids: ['x']})]);
 const cand = snap([...range('tiki', 76), ...range('cellphones', 114).map((d) => ({...d, id: d.id + 'n'})), ...range('shopee', 100)], [], '2026-12-12T08:17:19Z');
 assert.equal(snapshotWriteGate({next: cand, current: cur}).ok, false);
 const {report, cand: out} = run(cand, cur, ['--carry-blocked']);
 assert.equal(report.allow_publish, true);
 assert.deepEqual(report.topup.carried, {tiki: 7, cellphones: 3, lazada: 142, tiktokshop: 24});
 assert.equal(snapshotWriteGate({next: out, current: cur}).ok, true, 'cong ghi D1 dat');
 const items = out.snapshot.shelves[0].items;
 assert.equal(items.filter((d) => d.carried_reason === 'WRITE_GATE_TOPUP').length, 176);
 assert.equal(items.filter((d) => d.platform === 'cellphones' && !d.carried_reason).length, 114, 'mon moi giu nguyen');
 assert.equal(out.snapshot.generatedAt, '2026-12-12T08:17:19Z');
});

test('am: khong bu mon co ma da het han, khong trung id, san du thi khong bu', () => {
 const old = {best_coupon: {code: 'A', expires_at: '2026-12-01T00:00:00Z'}}, live = {best_coupon: {code: 'B', expires_at: '2099-01-01T00:00:00Z'}};
 const cur = snap([deal('lazada', 1, old), deal('lazada', 2, live), deal('lazada', 3), ...range('tiki', 2)]);
 const cand = snap([deal('lazada', 3), ...range('tiki', 5)]);
 const r = topUpShortPlatforms(cand, cur, {now: Date.parse('2026-12-12T08:00:00Z')});
 assert.deepEqual(r.carried, {lazada: 1});
 assert.deepEqual(r.short, {lazada: 1}, 'con hut 1 vi mon ma het han khong bu - cong ghi van chan dung');
 assert.deepEqual(cand.snapshot.shelves[0].items.filter((d) => d.platform === 'lazada').map((d) => d.id).sort(), ['lazada:2', 'lazada:3']);
});

test('am: bu xong qua tran byte thi khong ghi tep, bao topup_failed', () => {
 const cur = snap([...range('tiki', 50)]), cand = snap(range('tiki', 49));
 const {report, cand: out} = run(cand, cur, ['--carry-blocked', '--carry-max-bytes', '3000']);
 assert.equal(report.topup_failed, 'OVER_MAX_BYTES');
 assert.equal(out.snapshot.shelves[0].items.length, 49);
});