import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, writeFile, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {
 collectCoupons,
 couponSourceOutput,
 fetchCouponPages,
 parseCouponEnvelope,
 parseCouponRow,
 runCouponJob,
 SOURCE_MEDIAN_RECORDS
} from '../scripts/coupon-job.mjs';
import {mergeSnapshotFeeds} from '../scripts/cloud-feed-jobs.mjs';

globalThis.fetch = () => assert.fail('REAL_NETWORK_FORBIDDEN');

const sourceFixture = JSON.parse(await readFile(new URL('./fixtures/V2-11593/source.json', import.meta.url), 'utf8'));
const variantsFixture = JSON.parse(await readFile(new URL('./fixtures/V2-11593/variants.json', import.meta.url), 'utf8'));
const schemaSql = await readFile(new URL('../schema.sql', import.meta.url), 'utf8');
const publisherId = '7056405346456083290';
const fixtureNow = Date.parse(sourceFixture.observed_at);
const endpoint = 'https://api.accesstrade.vn/v1/offers_informations/coupon?is_next_day_coupon=false';
const evidence = {endpoint, observed_at: sourceFixture.observed_at};
const couponJobCli = fileURLToPath(new URL('../scripts/coupon-job.mjs', import.meta.url));
const repoRoot = process.cwd();

async function withWorkspace(fn) {
 const dir = await mkdtemp(new URL('../.tmp-v211593-contract-', import.meta.url));
 process.chdir(dir);
 try { return await fn(dir); }
 finally { process.chdir(repoRoot); await rm(dir, {recursive: true, force: true}); }
}

function makeD1Sqlite() {
 const db = new DatabaseSync(':memory:');
 db.exec(schemaSql);
 const query = async (sql, params = []) => {
  const statement = db.prepare(sql);
  return statement.columns().length
   ? {results: statement.all(...params)}
   : {results: [], meta: statement.run(...params)};
 };
 return {db, query};
}

function makeValidRow(id, patch = {}) {
 return {
  ...sourceFixture.classic.data.data[0],
  id: String(id),
  ...patch
 };
}

test('parser cấu trúc mới: data.records + total_count chuỗi + merchant object + nested coupons + flat code -> trả >0 mã hợp lệ đúng giá trị', async () => withWorkspace(async dir => {
 const parsedEnv = parseCouponEnvelope(variantsFixture.nestedRecordsStringCount);
 assert.equal(parsedEnv.count, 2);
 assert.equal(parsedEnv.rows.length, 2);

 const parsedRows = parsedEnv.rows.map(row => parseCouponRow(row, evidence, publisherId, fixtureNow));
 assert.equal(parsedRows.filter(item => item.record).length, 2);
 assert.equal(parsedRows[0].record.code, 'SHPVAR25K');
 assert.equal(parsedRows[0].record.discount_value, 25000);
 assert.equal(parsedRows[0].record.max_value, 25000);
 assert.equal(parsedRows[0].record.minimum_spend, 120000);
 assert.equal(parsedRows[0].record.scope, 'toan_san');
 assert.equal(parsedRows[1].record.code, 'SHPVAR12P');
 assert.equal(parsedRows[1].record.discount_percentage, 12);
 assert.equal(parsedRows[1].record.max_value, 40000);
 assert.equal(parsedRows[1].record.minimum_spend, 250000);
 assert.equal(parsedRows[1].record.scope, 'shop');
 assert.equal(parsedRows[1].record.shop_id, '998877');

 const envFile = join(dir, 'fixture.env');
 await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
 const out = await runCouponJob({publisherId, previousRows: 2, envFile}, {
  now: () => fixtureNow,
  stateDir: dir,
  waitImpl: async () => {},
  fetchImpl: async () => new Response(JSON.stringify(variantsFixture.nestedRecordsStringCount),
   {status: 200, headers: {'content-type': 'application/json'}})
 });
 assert.equal(out.status, 'DRY_RUN');
 assert.equal(out.records, 2);
 assert.equal(out.held, 0);
 assert.deepEqual(out.held_reasons, {});
 assert.equal(out.output_contract.status, 'PASS');
 assert.equal(out.exit_code, 0);
}));

test('parser dữ liệu âm: thiếu mã, thiếu nguồn/link, quá hạn đúng ranh giới, chưa bắt đầu, sai sàn, sai phạm vi -> loại đúng lý do', () => {
 const base = variantsFixture.nestedRecordsStringCount.data.records[0];
 assert.equal(parseCouponRow(null, evidence, publisherId, fixtureNow).held, 'MERCHANT_MISMATCH');
 assert.equal(parseCouponRow({...base, merchant: {login_name: 'lazada'}}, evidence, publisherId, fixtureNow).held, 'MERCHANT_MISMATCH');
 assert.equal(parseCouponRow({...base, coupons: []}, evidence, publisherId, fixtureNow).held, 'MISSING_OR_AMBIGUOUS_CODE');
 assert.equal(parseCouponRow({...base, coupons: undefined, code: undefined}, evidence, publisherId, fixtureNow).held, 'MISSING_OR_AMBIGUOUS_CODE');
 assert.equal(parseCouponRow({...base, title: '   ', name: ''}, evidence, publisherId, fixtureNow).held, 'TITLE_REQUIRED');
 assert.equal(parseCouponRow({...base, affiliate_url: 'https://shopee.vn/raw-link'}, evidence, publisherId, fixtureNow).held, 'LINK_STRUCTURE_INVALID');
 // Quá hạn đúng ranh giới (07/11 00:00 giờ VN = 06/11 17:00 UTC < 07/11 03:00 UTC)
 assert.equal(parseCouponRow({...base, coupons: [{...base.coupons[0], end_time: '2026/11/07 00:00'}]}, evidence, publisherId, fixtureNow).held, 'EXPIRED');
 // Chưa tới giờ mở (07/11 12:00 giờ VN = 07/11 05:00 UTC > 07/11 03:00 UTC)
 assert.equal(parseCouponRow({...base, coupons: [{...base.coupons[0], start_time: '2026/11/07 12:00'}]}, evidence, publisherId, fixtureNow).held, 'NOT_STARTED_YET');
 // FSV bị giới hạn phạm vi shop
 assert.equal(parseCouponRow({...base, coupons: [{...base.coupons[0], voucher_code: 'FSV-99999'}], description: 'Chỉ áp dụng cho một số gian hàng'}, evidence, publisherId, fixtureNow).held, 'RESTRICTED_SCOPE');

 // Envelope không hợp lệ bị từ chối rõ ràng
 for (const bad of [null, [], 'raw', {success: false, data: {items: []}}, {data: {success: false, items: []}}, {data: {unknown_key: []}}]) {
  assert.throws(() => parseCouponEnvelope(bad), /ENVELOPE_REJECTED/);
 }
 // Chuỗi count trong envelope chuẩn hóa thành số nguyên hoặc null
 assert.equal(parseCouponEnvelope({data: {data: [], count: '123'}}).count, 123);
 assert.equal(parseCouponEnvelope({data: {data: [], count: 'not-a-number'}}).count, null);
});

test('biên dữ liệu: trùng id bị gộp, cùng code khác id được giữ cả hai, đúng nửa trung vị 3770 -> PASS/HELD chính xác', () => {
 assert.equal(SOURCE_MEDIAN_RECORDS, 3770);
 assert.equal(couponSourceOutput(1885).status, 'PASS');
 assert.equal(couponSourceOutput(1884).status, 'HELD');
 assert.equal(couponSourceOutput(0).status, 'HELD');
 assert.equal(couponSourceOutput(3770, {failed: true}).status, 'HELD');

 const r1 = makeValidRow('dup-1', {coupons: [{coupon_code: 'SAMECODE'}]});
 const r2 = makeValidRow('dup-2', {coupons: [{coupon_code: 'SAMECODE'}]});
 const r1Repeat = makeValidRow('dup-1', {coupons: [{coupon_code: 'SAMECODE'}]});
 const feed = collectCoupons([{rows: [r1, r2, r1Repeat], evidence}], {publisherId, previousRows: 2, now: fixtureNow});
 assert.equal(feed.records.length, 2);
 assert.deepEqual(feed.records.map(r => r.id), ['dup-1', 'dup-2']);
 assert.equal(feed.duplicates.length, 1);
 assert.equal(feed.total_rows, feed.records.length + feed.held.length + feed.duplicates.length);
});

test('biên tải và chẩn đoán HELD: hỗn hợp lỗi + toàn bộ 25 dòng lỗi -> giữ số đếm held_reasons, không lộ dữ liệu nguồn, không ghi D1', async () => withWorkspace(async dir => {
 const validRows = Array.from({length: 5}, (_, i) => makeValidRow('ok-' + i));
 const invalidRows = [
  ...Array.from({length: 10}, (_, i) => makeValidRow('nocode-' + i, {coupons: [], name: 'SECRET_BODY_NO_CODE'})),
  ...Array.from({length: 10}, (_, i) => makeValidRow('exp-' + i, {end_time: '2026/11/07 00:00', content: 'SECRET_BODY_EXPIRED'})),
  ...Array.from({length: 5}, (_, i) => makeValidRow('wrong-' + i, {merchant: 'lazada'}))
 ];
 const mixed = await runCouponJob({
  publisherId,
  previousRows: validRows.length + invalidRows.length,
  pagesOverride: [{rows: [...invalidRows, ...validRows, validRows[0]], evidence}]
 }, {now: () => fixtureNow, stateDir: dir, env: {}});
 assert.equal(mixed.status, 'DRY_RUN');
 assert.equal(mixed.records, validRows.length);
 assert.equal(mixed.held, invalidRows.length);
 assert.equal(mixed.duplicates, 1);
 assert.deepEqual(mixed.held_reasons, {
  MISSING_OR_AMBIGUOUS_CODE: 10,
  EXPIRED: 10,
  MERCHANT_MISMATCH: 5
 });
 assert.equal(mixed.total_rows, mixed.records + mixed.held + mixed.duplicates);
 assert.equal(Object.values(mixed.held_reasons).reduce((s, n) => s + n, 0), mixed.held);

 // Toàn bộ 25 dòng lỗi -> HELD COUPON_NO_SELECTION, giữ đủ held_reasons, không lộ body
 let writes = 0;
 const allBad = await runCouponJob({
  execute: true,
  publisherId,
  previousRows: invalidRows.length,
  pagesOverride: [{rows: invalidRows, evidence}]
 }, {
  now: () => fixtureNow,
  stateDir: dir,
  env: {},
  query: async () => { writes++; throw Error('MUST_NOT_WRITE'); }
 });
 assert.equal(allBad.status, 'HELD');
 assert.equal(allBad.reason, 'COUPON_NO_SELECTION');
 assert.equal(allBad.records, 0);
 assert.equal(allBad.writes, 0);
 assert.equal(allBad.held, invalidRows.length);
 assert.deepEqual(allBad.held_reasons, {
  MISSING_OR_AMBIGUOUS_CODE: 10,
  EXPIRED: 10,
  MERCHANT_MISMATCH: 5
 });
 assert.equal(allBad.output_contract.status, 'HELD');
 assert.equal(allBad.escalation, 'LEO_THANG');
 assert.equal(allBad.exit_code, 1);
 assert.equal(writes, 0);
 assert.doesNotMatch(JSON.stringify(allBad), /SECRET_BODY_NO_CODE|SECRET_BODY_EXPIRED/);
}));

test('biên trang cuối: HTTP 403 ở trang cuối vẫn HELD COUPON_SOURCE_FORBIDDEN_403 (không hạ thành PARTIAL_LAST_PAGE), giữ D1 và snapshot cũ', async () => withWorkspace(async dir => {
 const {db, query} = makeD1Sqlite();
 try {
  const seedRows = Array.from({length: 100}, (_, i) => makeValidRow('seed-' + (i + 1)));
  const first = await runCouponJob({
   execute: true,
   publisherId,
   previousRows: 100,
   minFirstRun: 100,
   sourceMedian: 100,
   pagesOverride: [{rows: seedRows, evidence}]
  }, {now: () => fixtureNow, stateDir: dir, env: {}, query});
  assert.equal(first.status, 'PUBLISHED');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 100);

  const envFile = join(dir, 'fixture.env');
  await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
  const page1 = seedRows.slice(0, 50);
  const page2 = seedRows.slice(50, 100);
  // 101 tổng dòng, 2 trang đầu đủ 100/101 (>=99%), trang cuối (trang 3) trả 403 -> PHẢI HELD 403
  const forbiddenLast = await runCouponJob({
   execute: true,
   publisherId,
   previousRows: 100,
   sourceMedian: 100,
   envFile
  }, {
   now: () => fixtureNow,
   stateDir: dir,
   env: {},
   waitImpl: async () => {},
   query,
   fetchImpl: async url => {
    const p = Number(new URL(url).searchParams.get('page'));
    if (p === 1) return new Response(JSON.stringify({data: {data: page1, count: 101}}), {status: 200, headers: {'content-type': 'application/json'}});
    if (p === 2) return new Response(JSON.stringify({data: {data: page2, count: 101}}), {status: 200, headers: {'content-type': 'application/json'}});
    return new Response(JSON.stringify({success: false}), {status: 403, headers: {'content-type': 'application/json'}});
   }
  });
  assert.equal(forbiddenLast.status, 'HELD');
  assert.equal(forbiddenLast.reason, 'COUPON_SOURCE_FORBIDDEN_403');
  assert.equal(forbiddenLast.http_status, 403);
  assert.equal(forbiddenLast.records, 0);
  assert.equal(forbiddenLast.writes, 0);
  assert.equal(forbiddenLast.escalation, 'LEO_THANG');
  assert.equal(forbiddenLast.exit_code, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM coupon_feed_shopee').get().n, 100, 'bảng D1 giữ nguyên 100 mã cũ khi bị 403');

  // Snapshot cũ cũng giữ nguyên qua mergeSnapshotFeeds
  const prior = {
   feeds: {coupons: {records: seedRows.slice(0, 2).map(r => ({id: r.id, platform: 'shopee', merchant: 'shopee', code: 'SHPFIX30K', observed_at: sourceFixture.observed_at}))}},
   links: []
  };
  const merged = mergeSnapshotFeeds({}, prior, {}, {'coupon-shopee': forbiddenLast}, {now: fixtureNow});
  assert.deepEqual(merged.feeds.coupons.records, prior.feeds.coupons.records);

  // Kiểm tra auditCouponMerchants cũng giữ mã lỗi COUPON_SOURCE_FORBIDDEN_403
  const audit403 = await runCouponJob({auditMerchants: true, envFile}, {
   now: () => fixtureNow,
   waitImpl: async () => {},
   fetchImpl: async () => new Response('{}', {status: 403, headers: {'content-type': 'application/json'}})
  });
  assert.equal(audit403.status, 'HELD');
  assert.equal(audit403.reason, 'COUPON_SOURCE_FORBIDDEN_403');

  // Kiểm tra lỗi HTTP 500 trên trang 1 gắn đúng http_status = 500
  const err500 = await runCouponJob({execute: true, publisherId, envFile}, {
   now: () => fixtureNow,
   stateDir: dir,
   env: {},
   waitImpl: async () => {},
   query,
   fetchImpl: async () => new Response('{}', {status: 500, headers: {'content-type': 'application/json'}})
  });
  assert.equal(err500.status, 'HELD');
  assert.equal(err500.reason, 'API_HTTP_OR_CONTENT_TYPE');
  assert.equal(err500.http_status, 500);
  assert.equal(err500.escalation, 'LEO_THANG');
  assert.equal(err500.exit_code, 1);

  // Xác nhận fetchCouponPages vẫn cho phép PARTIAL_LAST_PAGE khi trang cuối lỗi HTTP 502 và đã đạt >=98%
  const partial = await fetchCouponPages('fixture', {
   merchantId: '4742147753565840242',
   now: () => fixtureNow,
   waitImpl: async () => {},
   wave: 1,
   fetchImpl: async url => {
    const p = Number(new URL(url).searchParams.get('page'));
    if (p === 1) return new Response(JSON.stringify({data: {data: page1, count: 101}}), {status: 200, headers: {'content-type': 'application/json'}});
    if (p === 2) return new Response(JSON.stringify({data: {data: page2, count: 101}}), {status: 200, headers: {'content-type': 'application/json'}});
    return new Response('<html>502</html>', {status: 502, headers: {'content-type': 'text/html'}});
   }
  });
  assert.equal(partial.stop, 'PARTIAL_LAST_PAGE');
  assert.equal(partial.unique_rows, 100);
 } finally { db.close(); }
}));

test('CLI offline: JSON hỏng, tham số sai -> exit 1 + LEO_THANG + output_contract HELD; fixture variants -> exit 0 + >0 mã', async () => withWorkspace(async dir => {
 const badJsonFile = join(dir, 'malformed.json');
 await writeFile(badJsonFile, sourceFixture.malformed);
 const badRun = spawnSync(process.execPath, [couponJobCli, '--publisher-id', publisherId, '--previous-rows', '2', '--dry-run', '--feed-file', badJsonFile], {encoding: 'utf8', timeout: 15000, cwd: dir});
 assert.equal(badRun.status, 1);
 assert.match(badRun.stderr, /LEO_THANG COUPON_SOURCE_JSON_INVALID/);
 const badOut = JSON.parse(badRun.stdout);
 assert.equal(badOut.status, 'HELD');
 assert.equal(badOut.output_contract.status, 'HELD');
 assert.equal(badOut.exit_code, 1);

 const badArgs = spawnSync(process.execPath, [couponJobCli], {encoding: 'utf8', timeout: 15000, cwd: dir});
 assert.equal(badArgs.status, 1);
 assert.match(badArgs.stderr, /LEO_THANG ARGUMENTS_INVALID/);
 const badArgsOut = JSON.parse(badArgs.stdout);
 assert.equal(badArgsOut.status, 'HELD');
 assert.equal(badArgsOut.output_contract.status, 'HELD');
 assert.equal(badArgsOut.escalation, 'LEO_THANG');

 const freshFile = join(dir, 'variants.json');
 const fresh = structuredClone(variantsFixture.nestedRecordsStringCount);
 delete fresh.observed_at;
 for (const item of fresh.data.records) {
  delete item.observed_at;
  if (item.coupons?.[0]) {
   delete item.coupons[0].observed_at;
   item.coupons[0].end_time = '2038/01/18 00:00';
  }
  if (item.end_time) item.end_time = '2038/01/18 00:00';
 }
 await writeFile(freshFile, JSON.stringify(fresh));
 const okRun = spawnSync(process.execPath, [couponJobCli, '--publisher-id', publisherId, '--previous-rows', '2', '--dry-run', '--feed-file', freshFile], {encoding: 'utf8', timeout: 15000, cwd: dir});
 assert.equal(okRun.status, 0, okRun.stderr);
 const okOut = JSON.parse(okRun.stdout);
 assert.equal(okOut.status, 'DRY_RUN');
 assert.equal(okOut.records, 2);
 assert.equal(okOut.output_contract.status, 'PASS');
 assert.deepEqual(okOut.held_reasons, {});
}));

test('parser tổng dòng: data.data + total_count chuỗi -> giữ mã và tổng nguồn', () => {
 const rows = sourceFixture.classic.data.data;
 const parsed = parseCouponEnvelope({data: {data: rows, total_count: '3770'}});
 assert.equal(parsed.count, 3770);
 const feed = collectCoupons([{rows: parsed.rows, evidence}], {publisherId, previousRows: rows.length, now: fixtureNow});
 assert.equal(feed.records[0].discount_value, 30000);
 assert.equal(feed.records[1].discount_percentage, 15);
 assert.ok(feed.records.every(row => row.affiliate_url.startsWith('https://go.isclix.com/')));
});

test('parser tổng dòng: thiếu hoặc sai kiểu tổng -> giữ null, không tự điền số dòng', () => {
 for (const count of [undefined, 'not-a-number', -1, '9007199254740992']) {
  assert.equal(parseCouponEnvelope({data: {data: [], total_count: count}}).count, null);
 }
});

test('parser tổng dòng: số 0, khoảng trắng và tổng ngoài data -> đọc đúng biên', () => {
 assert.equal(parseCouponEnvelope({data: {data: [], total_count: '0'}}).count, 0);
 assert.equal(parseCouponEnvelope({data: {data: [], total: ' 1885 '}}).count, 1885);
 assert.equal(parseCouponEnvelope({data: {data: []}, total_count: '3770'}).count, 3770);
 assert.equal(parseCouponEnvelope({data: {data: [], count: '2', total_count: '3770'}}).count, 2);
});

test('parser tổng dòng: chỉ nhận một trang trong tổng 3770 -> HELD trước xuất bản', async () => withWorkspace(async dir => {
 const envFile = join(dir, 'fixture.env');
 await writeFile(envFile, 'ACCESSTRADE_API_TOKEN=fixture\n');
 let queries = 0;
 const result = await runCouponJob({execute: true, publisherId, envFile, previousRows: 2}, {
  now: () => fixtureNow, stateDir: dir, env: {}, waitImpl: async () => {},
  query: async () => { queries++; throw Error('MUST_NOT_QUERY'); },
  fetchImpl: async () => new Response(JSON.stringify({data: {data: sourceFixture.classic.data.data, total_count: '3770'}}),
   {headers: {'content-type': 'application/json'}})
 });
 assert.equal(result.status, 'HELD');
 assert.equal(result.reason, 'COUPON_FETCH_INCOMPLETE');
 assert.equal(result.provider_count, 3770);
 assert.equal(result.exit_code, 1);
 assert.equal(queries, 0);
}));

test('output-contract: nguồn rỗng, nguồn toàn lỗi và bộ lọc xuất bản bỏ hết -> giữ dữ liệu cũ, LEO_THANG trước truy vấn', async () => withWorkspace(async dir => {
 const {db, query} = makeD1Sqlite();
 try {
  const rows = sourceFixture.classic.data.data;
  const options = {execute: true, publisherId, previousRows: rows.length, minFirstRun: rows.length,
   pagesOverride: [{rows, evidence}]};
  const seeded = await runCouponJob(options, {now: () => fixtureNow, stateDir: dir, env: {}, query});
  assert.equal(seeded.status, 'PUBLISHED');
  const oldRows = db.prepare('SELECT * FROM coupon_feed_shopee ORDER BY id').all();
  const previous = {feeds: {coupons: {records: oldRows.map(row => ({...row, platform: 'shopee'}))}}, links: []};
  for (const patch of [{pagesOverride: [{rows: [], evidence}]},
   {pagesOverride: [{rows: rows.map(row => ({...row, coupons: []})), evidence}]}, {}]) {
   let queries = 0;
   const result = await runCouponJob({...options, ...patch}, {
    now: () => fixtureNow, stateDir: dir, env: {},
    beforePublish: async () => ({acceptedRecords: []}),
    query: async () => { queries++; throw Error('MUST_NOT_QUERY'); }
   });
   assert.equal(result.status, 'HELD');
   if (Object.keys(patch).length === 0) assert.equal(result.reason, 'COUPON_OUTPUT_CONTRACT_BELOW_HALF');
   assert.equal(result.records, 0);
   assert.equal(result.writes, 0);
   assert.equal(result.output_contract.status, 'HELD');
   assert.equal(result.escalation, 'LEO_THANG');
   assert.equal(result.exit_code, 1);
   assert.equal(queries, 0);
   assert.deepEqual(db.prepare('SELECT * FROM coupon_feed_shopee ORDER BY id').all(), oldRows);
   assert.deepEqual(mergeSnapshotFeeds({}, previous, {}, {'coupon-shopee': result}, {now: fixtureNow}).feeds.coupons.records,
    previous.feeds.coupons.records);
  }
 } finally { db.close(); }
}));
