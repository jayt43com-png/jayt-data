// 10/12 M3: datafeed.accesstrade.me refuses connections; price-job reads AccessTrade API v1 in a rotating window.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import '../scripts/deal-feed-job.mjs';
import {runFeedJob, apiStartPage, apiRowToFeedRow, API_WINDOW_PAGES} from '../scripts/price-feed-job.mjs';

const NOW = Date.parse('2026-12-10T06:00:00Z');
const vn = ms => { const d = new Date(ms + 7 * 3600000); const p = n => String(n).padStart(2, '0');
 return `${p(d.getUTCDate())}-${p(d.getUTCMonth() + 1)}-${d.getUTCFullYear()}T${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; };
const row = (sku, {price = 100000, discount = 70000, updated = NOW - 3600000} = {}) => ({domain: 'tiki.vn', sku: String(sku),
 name: 'Bình giữ nhiệt ' + sku, url: `https://tiki.vn/binh-giu-nhiet-p${sku}0.html?spid=${sku}`, price, discount,
 image: 'https://salt.tikicdn.com/ts/a.jpg', cate: '', update_time: vn(updated)});

test('apiStartPage rotates windows every 2 hours and covers the whole feed', () => {
 const starts = new Set();
 for (let h = 0; h < 48; h += 2) starts.add(apiStartPage(43823, NOW + h * 3600000));
 assert.equal(starts.size, Math.ceil(Math.ceil(43823 / 50) / API_WINDOW_PAGES));
 for (const s of starts) assert.equal((s - 1) % API_WINDOW_PAGES, 0);
 assert.equal(apiStartPage(10, NOW), 1);
});

test('apiRowToFeedRow keeps fresh Tiki rows, drops stale, foreign or sku-less rows', () => {
 assert.deepEqual(apiRowToFeedRow(row(123), NOW).slice(0, 5), ['123', 'Bình giữ nhiệt 123', 'https://tiki.vn/binh-giu-nhiet-p1230.html?spid=123', '100000', '70000']);
 assert.equal(apiRowToFeedRow(row(123, {updated: NOW - 37 * 3600000}), NOW), null);
 assert.equal(apiRowToFeedRow({...row(123), domain: 'shopee.vn'}, NOW), null);
 assert.equal(apiRowToFeedRow({...row(123), sku: ''}, NOW), null);
 assert.equal(apiRowToFeedRow({...row(123), update_time: 'bad'}, NOW), null);
});

async function fixture(rows, total = rows.length) {
 const dir = await mkdtemp(join(tmpdir(), 'pf-api-'));
 const envFile = join(dir, 'c.env'), spidsFile = join(dir, 's.json');
 await writeFile(envFile, ['ACCESSTRADE', 'API', 'TOKEN'].join('_') + '=fake\n');
 await writeFile(spidsFile, '[]');
 const calls = [];
 const fetchImpl = async url => {
  calls.push(url);
  const page = Number(new URL(url).searchParams.get('page'));
  const body = JSON.stringify({data: rows.slice((page - 1) * 50, page * 50), total});
  return new Response(body, {status: 200, headers: {'content-type': 'application/json'}});
 };
 return {envFile, spidsFile, fetchImpl, calls};
}

test('API window: rows with >= 20% off become observations; equal price and < 20% are skipped', async () => {
 const rows = [row(1), row(2, {discount: 100000}), row(3, {discount: 85000}), row(4, {updated: NOW - 40 * 3600000})];
 const f = await fixture(rows);
 const r = await runFeedJob({spidsFile: f.spidsFile, envFile: f.envFile, paceMs: 0}, {fetchImpl: f.fetchImpl, now: () => NOW, env: {}});
 assert.equal(r.status, 'DRY_RUN');
 assert.equal(r.records, 1);
 assert.equal(r.total_rows, 4);
 assert.equal(r.api.source, 'ACCESSTRADE_API_V1');
 assert.equal(r.api.rows_read, 4);
 assert.ok(f.calls.every(u => u.startsWith('https://api.accesstrade.vn/v1/datafeeds?domain=tiki.vn')));
});

test('API window: no usable row is HELD with a named reason, never FEED_JOB_FAILED', async () => {
 const f = await fixture([row(2, {discount: 100000})]);
 const r = await runFeedJob({spidsFile: f.spidsFile, envFile: f.envFile, paceMs: 0}, {fetchImpl: f.fetchImpl, now: () => NOW, env: {}});
 assert.equal(r.status, 'HELD');
 assert.equal(r.reason, 'FEED_NO_SELECTION');
});

test('API 403 surfaces as DEAL_SOURCE_FORBIDDEN_403', async () => {
 const f = await fixture([row(1)]);
 const r = await runFeedJob({spidsFile: f.spidsFile, envFile: f.envFile, paceMs: 0}, {fetchImpl: async () => new Response('', {status: 403}), now: () => NOW, env: {}});
 assert.equal(r.status, 'HELD');
 assert.equal(r.reason, 'DEAL_SOURCE_FORBIDDEN_403');
});

test('source csv keeps the old CSV path when asked explicitly', async () => {
 const f = await fixture([row(1)]);
 let hit;
 const r = await runFeedJob({spidsFile: f.spidsFile, envFile: f.envFile, source: 'csv'}, {fetchImpl: async url => { hit = url; return new Response('', {status: 500}); }, now: () => NOW, env: {}});
 assert.equal(hit, 'http://datafeed.accesstrade.me/tiki.vn.csv');
 assert.equal(r.status, 'HELD');
});

// 12/12 M2: 37 luot lien D1 tu choi vi observed_at (gio tai xong) > requested_at. Chay voi dong ho CHAY va luoc do that.
test('API window publishes through the real D1 schema while the clock moves', async () => {
 const {DatabaseSync} = await import('node:sqlite'), {readFileSync} = await import('node:fs');
 const d = new DatabaseSync(':memory:'); d.exec(readFileSync(new URL('../schema.sql', import.meta.url), 'utf8'));
 const query = async (sql, params = []) => { const s = d.prepare(sql); return /^\s*SELECT/i.test(sql) ? {results: s.all(...params)} : (s.run(...params), {results: []}); };
 const f = await fixture([row(1), row(2)]); let t = NOW + 345;
 const r = await runFeedJob({spidsFile: f.spidsFile, envFile: f.envFile, paceMs: 0, execute: true, previousRows: 1, historyDir: await mkdtemp(join(tmpdir(), 'pf-h-'))}, {fetchImpl: f.fetchImpl, now: () => (t += 1500), env: {}, query});
 assert.equal(r.status, 'PUBLISHED', JSON.stringify(r));
 const run = d.prepare('SELECT requested_at, received_at, observed_at FROM price_feed_runs').get();
 assert.ok(run.observed_at <= run.requested_at && run.requested_at < run.received_at);
 assert.equal(d.prepare('SELECT COUNT(*) n FROM prices').get().n, 2);
});
