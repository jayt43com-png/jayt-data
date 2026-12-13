// 13/12 M2 (TĐH): vòng bị chốt D1 từ chối phải ghi rõ KHÔNG GHI GÓI vào bản tóm tắt.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {cauKhongGhi, runGuard} from '../scripts/d1-budget-guard.mjs';

test('cau bao dung ly do, vong duoc ghi thi im', () => {
 assert.equal(cauKhongGhi({run_live: true, reason: 'OK'}), null);
 assert.equal(cauKhongGhi({run_live: false, reason: 'DAILY_BUDGET', rows_today: 3922887, budget: 3500000, snapshot_age_h: 7.72}), 'KHÔNG GHI GÓI: hết ngân sách (D1 hôm nay 3922887/3500000 dòng, gói khách thấy đã 7.7 giờ)');
 assert.match(cauKhongGhi({run_live: false, reason: 'HOURLY_ALLOWANCE', rows_today: 1, budget: 2}), /vượt phần đọc theo giờ/);
});
test('luot het ngan sach ghi vao GITHUB_STEP_SUMMARY, van tra run_live=false', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'guard-')), sum = join(dir, 's.md'), out = join(dir, 'o.txt'), log = [];
 await writeFile(sum, ''); await writeFile(out, '');
 const fetchImpl = async () => ({ok: true, json: async () => ({data: {viewer: {accounts: [{d1AnalyticsAdaptiveGroups: [{sum: {rowsRead: 3922887}}]}]}}})});
 const d = await runGuard({env: {JAYT_CLOUD_FEED_ENABLED: 'true', CLOUDFLARE_API_TOKEN: 'x', CLOUDFLARE_ACCOUNT_ID: 'y', D1_DAILY_BUDGET: '3500000', D1_RUN_ESTIMATE: '200000', GITHUB_STEP_SUMMARY: sum, GITHUB_OUTPUT: out}, fetchImpl, write: x => log.push(x)});
 assert.equal(d.run_live, false);
 assert.match(await readFile(sum, 'utf8'), /^## KHÔNG GHI GÓI: hết ngân sách \(D1 hôm nay 3922887\/3500000/);
 assert.match(await readFile(out, 'utf8'), /run_live=false/);
 assert.ok(log.some(x => x.startsWith('::warning::KHÔNG GHI GÓI')));
});