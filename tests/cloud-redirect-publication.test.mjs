import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {publicationGate} from '../scripts/cloud-feed-jobs.mjs';
import {dealRows, couponRows, observedAt, publisherId} from './fixtures/local-delta-sync.mjs';
import {runCouponJob} from '../scripts/coupon-job.mjs';
import {d1Client} from '../scripts/price-feed-job.mjs';
import {D1Sim} from '../test/d1-sim.mjs';

globalThis.fetch = () => { throw Error('REAL_NETWORK_FORBIDDEN'); };
const now = Date.parse(observedAt) + 3600000;
const rows = count => dealRows(count).map(row => ({...row, source: 'fixture', observed_at: observedAt}));
const feed = records => ({records, guard: {status: 'AVAILABLE'}, total_rows: records.length});
const key = row => createHash('sha256').update(row.aff_link ?? row.affiliate_url).digest('hex');
const options = http => ({now, http, wait: async () => {}});
const transport = {async get(url) {
 const parsed = new URL(url);
 if (parsed.hostname === 'go.isclix.com') {
  const target = new URL(parsed.searchParams.get('url'));
  target.searchParams.set('af_siteid', publisherId);
  return {status: 302, headers: {location: target.href}};
 }
 return {status: 200, page_check: 'URL_REACHED'};
}};
const failing = (records, count, status = 403) => {
 const links = new Set(records.slice(0, count).map(row => row.aff_link));
 return {async get(url) { return links.has(url) ? {status} : transport.get(url); }};
};
async function workspace(run) {
 const dir = await mkdtemp(new URL('../.tmp-redirect-test-', import.meta.url));
 try { await run(dir); } finally { await rm(dir, {recursive: true, force: true}); }
}

for (const [count, bad, published] of [[25, 1, true], [35, 14, true], [35, 15, false], [20, 1, false], [20, 0, true], [25, 25, false]]) {
 test(`cổng từng link: ${count} bản ghi, ${bad} lỗi -> ${published ? 'công bố phần đạt' : 'giữ cả feed'}`, async () => {
  const records = rows(count);
  const run = () => publicationGate(feed(records), options(failing(records, bad)));
  if (!published) {
   await assert.rejects(run, error => {
    assert.equal(error.detail.redirectChecked, count - bad);
    assert.equal(error.detail.rejected, bad); return true;
   });
  } else {
   const result = await run();
   assert.equal(result.redirectChecked, count - bad);
   assert.equal(result.rejected, bad);
   assert.deepEqual(result.acceptedRecords, records.slice(bad));
   assert.equal(result.snapshotLinks.length, result.acceptedRecords.length);
   assert.ok(result.snapshotLinks.every(link => link.redirect_report.results[0].status === 'PASS'));
   assert.equal(result.reasons.HTTP_403 ?? 0, bad);
  }
 });
}
test('cổng từng link: thiếu URL, link hỏng và hàng đợi lớn -> loại riêng, vẫn xử lý phần sau', async () => {
 const records = rows(81); records[0].aff_link = 'broken'; records[0].aff_link = 'broken';
 const result = await publicationGate(feed(records), options(transport));
 assert.equal(result.rejected, 1); assert.equal(result.redirectChecked, records.length - 1);
 assert.equal(result.acceptedRecords.at(-1), records.at(-1));
});
for (const status of ['throw', 429, 500, 503]) {
 test(`thử lại: ${status} tạm thời -> ba lần chờ tăng dần rồi đạt`, async () => {
  const records = rows(20), delays = []; let attempts = 0;
  const http = {async get(url) {
   if (url === records[0].aff_link && ++attempts <= 3) {
    if (status === 'throw') throw Error('timeout');
    return {status};
   }
   return transport.get(url);
  }};
  const result = await publicationGate(feed(records), {...options(http), wait: async ms => delays.push(ms)});
  assert.equal(attempts, 4); assert.deepEqual(delays, [250, 500, 1000]);
  assert.equal(result.redirectChecked, records.length);
 });
}
test('thử lại: mọi link 503 -> đủ bốn lần mỗi link và giữ cả feed', async () => {
 const records = rows(25); let calls = 0;
 await assert.rejects(publicationGate(feed(records), options({async get() { calls++; return {status: 503}; }})), error => {
  assert.equal(error.detail.rejected, records.length);
  assert.ok(error.detail.results.every(row => row.attempts === 4)); return true;
 });
 assert.equal(calls, records.length * 4);
});
test('bộ nhớ: chỉ lưu PASS, giữ giờ kiểm và không gửi lại link còn hạn', async () => workspace(async dir => {
 const records = rows(25), cacheFile = join(dir, 'verified.json');
 const first = await publicationGate(feed(records), {...options(failing(records, 1)), cacheFile});
 const cache = JSON.parse(await readFile(cacheFile, 'utf8'));
 assert.equal(Object.keys(cache).length, first.redirectChecked);
 assert.equal(cache[key(records[0])], undefined);
 let calls = 0;
 const second = await publicationGate(feed(records.slice(1)), {...options({async get() { calls++; throw Error('cached'); }}), now: now + 1000, cache});
 assert.equal(calls, 0); assert.equal(second.cacheHits, records.length - 1);
 assert.equal(second.snapshotLinks[0].redirect_report.checked_at, new Date(now).toISOString());
}));
for (const age of [86400000 - 1, 86400000, -1]) {
 test(`bộ nhớ: tuổi ${age} ms -> ${age >= 0 && age < 86400000 ? 'tái dùng' : 'kiểm lại'}`, async () => {
  const records = rows(20), first = await publicationGate(feed(records), options(transport));
  const cache = Object.fromEntries(records.map((row, i) => [key(row), {checked_at: new Date(now - age).toISOString(), result: first.snapshotLinks[i].redirect_report.results[0]}]));
  let calls = 0;
  const result = await publicationGate(feed(records), {...options({async get(url) { calls++; return transport.get(url); }}), cache});
  assert.equal(calls, age >= 0 && age < 86400000 ? 0 : records.length * 2);
  assert.equal(result.redirectChecked, records.length);
 });
}
test('bộ nhớ: sai đích hoặc thiếu chuỗi -> kiểm lại, không duyệt hộ', async () => {
 const records = rows(20), first = await publicationGate(feed(records), options(transport));
 for (const mutate of [result => { result.source_url += '/other'; }, result => { result.steps = []; }, result => { result.status = 'HELD'; }]) {
  const cache = Object.fromEntries(records.map((row, i) => {
   const result = structuredClone(first.snapshotLinks[i].redirect_report.results[0]); mutate(result);
   return [key(row), {checked_at: new Date(now).toISOString(), result}];
  }));
  let calls = 0;
  await publicationGate(feed(records), {...options({async get(url) { calls++; return transport.get(url); }}), cache});
  assert.equal(calls, records.length * 2);
 }
});
test('song song: nhiều feed cùng chạy -> tổng tối đa tám trace', async () => {
 let active = 0, peak = 0;
 const http = {async get(url) {
  active++; peak = Math.max(peak, active);
  try { await new Promise(resolve => setTimeout(resolve, 1)); return transport.get(url); }
  finally { active--; }
 }};
 await Promise.all(Array.from({length: 3}, () => publicationGate(feed(rows(25)), options(http))));
 assert.equal(peak, 8); assert.equal(active, 0);
});
for (const platform of ['cellphones', 'tiki']) for (const [proof, local, sensitive] of [[true, false, true], [false, false, false], [true, true, false], ['expired', false, false]]) {
 test(`IP ${platform}: bằng chứng local ${proof}, chạy local ${local} -> ip_sensitive ${sensitive}`, async () => {
  const records = rows(25).map(row => platform === 'cellphones' ? row : {...row,
   aff_link: row.aff_link.replace('6259155740535091857', '4348614231480407268').replace('cellphones.com.vn', 'tiki.vn')});
  const first = await publicationGate(feed(records), options(transport));
  const localCache = proof ? {[key(records[0])]: {checked_at: new Date(now - (proof === 'expired' ? 86400000 : 1)).toISOString(), result: first.snapshotLinks[0].redirect_report.results[0]}} : {};
  const http = {async get(url) {
   if (url === records[0].aff_link) return {status: 302, headers: {location: 'https://unsafe.example/item'}};
   return transport.get(url);
  }};
  const result = await publicationGate(feed(records), {...options(http), localCache, local});
  assert.equal(result.ip_sensitive, sensitive); assert.equal(result.rejected, 1);
 });
}
test('nối bộ ghi Shopee: link lỗi -> không có trong D1 và lần sau vẫn loại', async () => workspace(async dir => {
 const schema = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
 const sim = new D1Sim({schema});
 const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000268', CLOUDFLARE_API_TOKEN_V3: 'fixture'};
 try {
  const input = couponRows(1000);
  let removed;
  const deps = {env, now: () => now, stateDir: dir, query: d1Client(env, sim.fetch), async beforePublish(batch) {
   const bad = batch.records[0]; removed = bad.id;
   return publicationGate(batch, options({async get(url) { return url === (bad.aff_link ?? bad.affiliate_url) ? {status: 403} : transport.get(url); }}));
  }};
  const opts = {execute: true, publisherId, previousRows: 1000, minFirstRun: 1, pagesOverride: [{rows: input, evidence: {observed_at: observedAt, endpoint: 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false'}}]};
  for (let run = 0; run < 2; run++) {
   const result = await runCouponJob(opts, deps);
   assert.equal(result.status, 'PUBLISHED');
   assert.equal(result.records, input.length - 1);
   assert.equal(sim.db.prepare('SELECT count(*) AS n FROM coupon_feed_shopee WHERE id = ?').get(removed).n, 0);
  }
 } finally { sim.close(); }
}));
