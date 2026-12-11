import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {allowedByHour, decideBudget, decideWrites, readRowsToday, runGuard} from '../scripts/d1-budget-guard.mjs';

// FABLE_E: the free cloud feed run is gated by a kill switch and a D1 budget (<= 3M rows/day). Offline: injected fetch, no network, no D1.
const gql = rows => async () => ({ok: true, json: async () => ({data: {viewer: {accounts: [{d1AnalyticsAdaptiveGroups: rows.map(rowsRead => ({sum: {rowsRead}}))}]}}})});
const at = hour => new Date(Date.UTC(2026, 10, 12, hour, 5));

test('kill switch: anything but "true" means no live run, and D1 is not even asked', async () => {
 let asked = 0;
 for (const value of [undefined, '', 'false', '1', 'TRUE']) {
  const d = await runGuard({env: {JAYT_CLOUD_FEED_ENABLED: value, CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'}, fetchImpl: async () => { asked++; return gql([1])(); }, now: at(12), write: () => {}});
  assert.equal(d.run_live, false); assert.equal(d.reason, 'KILL_SWITCH_OFF');
 }
 assert.equal(asked, 0);
});

test('unknown rows: no figure means no D1 spend (missing token, HTTP error, bad payload, exception)', async () => {
 const env = {JAYT_CLOUD_FEED_ENABLED: 'true', CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'};
 for (const fetchImpl of [async () => ({ok: false}), async () => ({ok: true, json: async () => ({errors: [{}]})}), async () => { throw new Error('net'); }]) {
  const d = await runGuard({env, fetchImpl, now: at(12), write: () => {}});
  assert.equal(d.run_live, false); assert.equal(d.reason, 'ROWS_UNKNOWN');
 }
 const noToken = await runGuard({env: {JAYT_CLOUD_FEED_ENABLED: 'true'}, fetchImpl: gql([1]), now: at(12), write: () => {}});
 assert.equal(noToken.reason, 'ROWS_UNKNOWN');
});

test('budget: runs while rows_today + estimate fit in 3M, stops at the line', async () => {
 const env = {JAYT_CLOUD_FEED_ENABLED: 'true', CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'};
 const run = async rows => runGuard({env, fetchImpl: gql(rows), now: at(23), write: () => {}});
 assert.equal((await run([100000, 200000])).run_live, true);
 assert.equal((await run([2880000])).run_live, true, '2.88M + 120k estimate = exactly 3M is allowed');
 const over = await run([2880001]);
 assert.equal(over.run_live, false); assert.equal(over.reason, 'DAILY_BUDGET');
 assert.equal((await run([4999999])).run_live, false, 'near the free limit: never');
});

test('hour allowance: the morning cannot eat the whole day budget', () => {
 assert.equal(allowedByHour(3000000, 0, 120000), 245000);
 assert.equal(allowedByHour(3000000, 23, 120000), 3120000);
 assert.equal(decideBudget({enabled: 'true', rowsToday: 600000, hourUtc: 1}).reason, 'HOURLY_ALLOWANCE');
 assert.equal(decideBudget({enabled: 'true', rowsToday: 200000, hourUtc: 1}).run_live, true);
 assert.equal(decideBudget({enabled: 'true', rowsToday: 1400000, hourUtc: 12}).run_live, true);
});

test('overrides: D1_DAILY_BUDGET and D1_RUN_ESTIMATE; invalid numbers fall back to the defaults', async () => {
 const base = {JAYT_CLOUD_FEED_ENABLED: 'true', CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'};
 const lines = [];
 const d = await runGuard({env: {...base, D1_DAILY_BUDGET: '1000000', D1_RUN_ESTIMATE: '50000'}, fetchImpl: gql([900000]), now: at(23), write: line => lines.push(line)});
 assert.equal(d.budget, 1000000); assert.equal(d.estimate, 50000); assert.equal(d.run_live, true);
 const bad = await runGuard({env: {...base, D1_DAILY_BUDGET: 'abc', D1_RUN_ESTIMATE: '-4'}, fetchImpl: gql([1]), now: at(23), write: () => {}});
 assert.equal(bad.budget, 3000000); assert.equal(bad.estimate, 120000);
 assert.match(lines[0], /^D1_BUDGET_GUARD \{/);
 assert.ok(!lines.join('').includes('"t"'), 'the token is never printed');
});

test('GITHUB_OUTPUT gets run_live and reason; the query asks for today (UTC) and the account', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'd1-guard-'));
 try {
  const out = join(dir, 'out.txt'); let body;
  const fetchImpl = async (url, init) => { body = JSON.parse(init.body); assert.match(url, /graphql/); assert.equal(init.headers.Authorization, 'Bearer tok'); return gql([10])(); };
  await runGuard({env: {JAYT_CLOUD_FEED_ENABLED: 'true', CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acc', GITHUB_OUTPUT: out}, fetchImpl, now: at(9), write: () => {}});
  assert.equal(await readFile(out, 'utf8'), 'run_live=true\nreason=OK\nwrite_mode=full\n');
  assert.deepEqual(body.variables, {a: 'acc', s: '2026-11-12', e: '2026-11-12'});
  assert.equal(await readRowsToday({token: '', accountId: 'a'}), null);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('workflow wiring: live collect step needs the guard; fixtures still run; manifest lists the guard variables', async () => {
 const yml = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(yml, /id: budget[\s\S]{0,700}node scripts\/d1-budget-guard\.mjs/);
 assert.match(yml, /id: collect\s+if: env\.FIXTURES != 'true' && steps\.budget\.outputs\.run_live == 'true'/);
 assert.match(yml, /JAYT_CLOUD_FEED_ENABLED: \$\{\{ vars\.JAYT_CLOUD_FEED_ENABLED \}\}/);
});

test('11/12 M1: goi khach thay cu >= 3 gio thi vuot phan rai theo gio, tran ngay giu', async () => {
 const {decideBudget} = await import('../scripts/d1-budget-guard.mjs');
 const base = {enabled: 'true', rowsToday: 2291956, budget: 3500000, estimate: 200000, hourUtc: 12};
 assert.equal(decideBudget(base).reason, 'HOURLY_ALLOWANCE');
 assert.equal(decideBudget({...base, staleHours: 3, snapshotAgeHours: 2.5}).reason, 'HOURLY_ALLOWANCE');
 assert.equal(decideBudget({...base, staleHours: 3, snapshotAgeHours: null}).reason, 'HOURLY_ALLOWANCE');
 const d = decideBudget({...base, staleHours: 3, snapshotAgeHours: 3.2});
 assert.equal(d.run_live, true); assert.equal(d.reason, 'STALE_SNAPSHOT');
 assert.equal(decideBudget({...base, rowsToday: 3400000, staleHours: 3, snapshotAgeHours: 9}).reason, 'DAILY_BUDGET');
});

// 12/12 M1 (TĐH (c)): trần GHI D1 (gói miễn phí 100k/ngày). >= 85k: chỉ ghi deal + mã; >= 97k: dừng ghi.
const gqlRW = (read, written) => async () => ({ok: true, json: async () => ({data: {viewer: {accounts: [{d1AnalyticsAdaptiveGroups: [{sum: {rowsRead: read, rowsWritten: written}}]}]}}})});
test('trần ghi: dưới 85k full, từ 85k core (vẫn chạy), từ 97k dừng ghi; không biết số ghi thì full', async () => {
 assert.equal(decideWrites({writesToday: 84999}).write_mode, 'full');
 assert.equal(decideWrites({writesToday: 85000}).write_mode, 'core');
 assert.equal(decideWrites({writesToday: 96999}).write_mode, 'core');
 assert.equal(decideWrites({writesToday: 97000}).write_mode, 'stop');
 assert.equal(decideWrites({writesToday: null}).write_mode, 'full');
 const env = {JAYT_CLOUD_FEED_ENABLED: 'true', CLOUDFLARE_API_TOKEN: 't', CLOUDFLARE_ACCOUNT_ID: 'a'};
 const core = await runGuard({env, fetchImpl: gqlRW(1000, 90000), now: at(12), write: () => {}});
 assert.equal(core.run_live, true); assert.equal(core.write_mode, 'core'); assert.equal(core.writes_today, 90000);
 const stop = await runGuard({env, fetchImpl: gqlRW(1000, 98000), now: at(12), write: () => {}});
 assert.equal(stop.run_live, false); assert.equal(stop.reason, 'DAILY_WRITES');
 const old = await runGuard({env, fetchImpl: gql([1000]), now: at(12), write: () => {}});
 assert.equal(old.run_live, true); assert.equal(old.write_mode, 'full');
});

test('workflow vòng: chế độ core hoãn ghi phụ (deal_feed --execute, observe-prices), vẫn ghi gói/live_deals_multi', async () => {
 const y = await readFile(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url), 'utf8');
 assert.match(y, /WRITE_MODE: \$\{\{ steps\.budget\.outputs\.write_mode \}\}/);
 assert.match(y, /\[ "\$RUN_LIVE" = "true" \] && \[ "\$WRITE_MODE" != "core" \] && mode=--execute/);
});