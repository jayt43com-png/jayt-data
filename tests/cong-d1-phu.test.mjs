import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {TRAN_JOB_PHU, chayCong, docTran, quyetDinh, tranChung} from '../scripts/cong-d1-phu.mjs';

const gql = rows => async () => ({ok: true, json: async () => ({data: {viewer: {accounts: [{d1AnalyticsAdaptiveGroups: rows.map(rowsRead => ({sum: {rowsRead}}))}]}}})});
const wf = async name => (await readFile(new URL('../.github/workflows/' + name + '.yml', import.meta.url), 'utf8')).replace(/\r/g, '');

test('ngưỡng 4,5 triệu: dưới thì chạy, đúng ngưỡng trở lên thì bỏ qua', () => {
 assert.equal(TRAN_JOB_PHU, 4500000);
 assert.equal(quyetDinh(4499999).chay, true);
 assert.equal(quyetDinh(4500000).chay, false);
 assert.match(quyetDinh(4500000).cau, /bo qua: ngan sach D1/);
});

test('cộng mọi D1 của tài khoản và ghi chay=false cho GitHub', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'cong-d1-')), out = join(dir, 'out');
 try {
  const dong = [];
  const d = await chayCong({env: {CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a', GITHUB_OUTPUT: out}, fetchImpl: gql([4400000, 100000]), write: x => dong.push(x)});
  assert.equal(d.chay, false);
  assert.equal(await readFile(out, 'utf8'), 'chay=false\n');
  assert.ok(dong.some(x => x.includes('bo qua: ngan sach D1')));
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('không đọc được số thì vẫn chạy và có cảnh báo', async () => {
 for (const fetchImpl of [async () => ({ok: false}), async () => { throw new Error('mang'); }]) {
  const dong = [];
  const d = await chayCong({env: {CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'}, fetchImpl, write: x => dong.push(x)});
  assert.equal(d.chay, true);
  assert.ok(dong.some(x => x.startsWith('::warning::')));
 }
});

test('job phụ phải qua cổng; job ghi dữ liệu cho khách thì không', async () => {
 for (const name of ['khach-thay', 'affiliate-audit', 'cps-link-health', 'demand-report', 'copy-metrics-weekly', 'do-ban-thu-tram-xa', 'deal-floor-check', 'pdp-enrich', 'chon-mon-trang-chu', 'anh-cat']) {
  const t = await wf(name);
  assert.match(t, /uses: \.\/\.github\/workflows\/cong-d1-phu\.yml/, name);
  assert.match(t, /needs: ngan-sach/, name);
  assert.match(t, /needs\.ngan-sach\.outputs\.chay != 'false'/, name);
 }
 for (const name of ['cau-noi-lazada-tiktok', 'kv-ma-refresh', 'kv-deals-refresh', 'vong-du-lieu-cloud', 'bai-dang-telegram', 'san-live-price-m2']) assert.doesNotMatch(await wf(name), /cong-d1-phu/, name);
});

test('ngưỡng riêng: pdp-enrich nghỉ từ 3,5 triệu; ngưỡng sai hoặc cao hơn mức chung thì dùng 4,5 triệu', async () => {
 assert.match(await wf('pdp-enrich'), /tran: '3500000'/);
 assert.match(await wf('chon-mon-trang-chu'), /tran: '4300000'/);
 assert.match(await wf('cong-d1-phu'), /D1_TRAN_PHU: \$\{\{ inputs\.tran \}\}/);
 const ngay14 = new Date('2026-12-14T00:00:00Z');
 for (const v of [undefined, '', 'abc', '-1', '0', '9000000']) assert.equal(docTran(v, ngay14), 4500000);
 const env = {CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'}, write = () => {};
 assert.equal((await chayCong({env: {...env, D1_TRAN_PHU: '3500000'}, fetchImpl: gql([3500000]), write})).chay, false);
 assert.equal((await chayCong({env: {...env, D1_TRAN_PHU: '3500000'}, fetchImpl: gql([3499999]), write})).chay, true);
 assert.equal((await chayCong({env, fetchImpl: gql([3500000]), write})).chay, true);
});

test('hạ tạm 13/12: mức chung 4,0 triệu chỉ trong ngày 2026-12-13 UTC, 00:00Z ngày 14 tự về 4,5 triệu', async () => {
 assert.equal(tranChung(new Date('2026-12-13T00:00:00Z')), 4000000);
 assert.equal(tranChung(new Date('2026-12-13T23:59:59Z')), 4000000);
 assert.equal(tranChung(new Date('2026-12-14T00:00:00Z')), 4500000);
 assert.equal(tranChung(new Date('2026-12-12T23:59:59Z')), 4500000);
 assert.equal(docTran('', new Date('2026-12-13T12:00:00Z')), 4000000);
 assert.equal(docTran('3500000', new Date('2026-12-13T12:00:00Z')), 3500000);
 assert.equal(docTran('4300000', new Date('2026-12-13T12:00:00Z')), 4300000);
 const env = {CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'}, write = () => {};
 assert.equal((await chayCong({env, now: new Date('2026-12-13T12:00:00Z'), fetchImpl: gql([4000000]), write})).chay, false);
 assert.equal((await chayCong({env, now: new Date('2026-12-14T01:00:00Z'), fetchImpl: gql([4000000]), write})).chay, true);
});

test('deal-floor-check: chỉ phần đếm nghỉ, phần ghi lịch sử giá và chặn giá gạch treo vẫn chạy', async () => {
 const t = await wf('deal-floor-check');
 const buoc = ten => { const i = t.indexOf('- name: ' + ten); assert.ok(i > 0, ten); const j = t.indexOf('\n      - ', i + 5); return t.slice(i, j < 0 ? undefined : j); };
 for (const ten of ['Deals per platform', 'One Issue for the deal floor']) assert.match(buoc(ten), /ngan-sach\.outputs\.chay != 'false'/, ten);
 for (const ten of ['San tich gia', 'Chan gia gach treo']) assert.doesNotMatch(buoc(ten), /ngan-sach/, ten);
});