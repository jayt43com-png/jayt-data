import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {runFableJobs} from '../scripts/fable-jobs.mjs';

const fixture = JSON.parse(await readFile(new URL('./fixtures/V2-10725/transactions.json', import.meta.url), 'utf8'));
const at = fixture[0].observed_at;
const now = Date.parse(at);
const token = 'fixture-only-token';
const response = (body, status = 200, headers = {}) => Response.json(body, {status, headers});
const page = (rows, index = 1, pages = 1, count = rows.length) => response({data: {data: rows, page: index, total_page: pages, count}});

async function workspace(t) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-conversions-'));
 t.after(() => rm(root, {recursive: true, force: true}));
 await writeFile(join(root, '.env.collector'), `ACCESSTRADE_API_TOKEN=${token}\n`);
 const file = join(root, 'state/out/conversions.jsonl');
 const run = async (fetchImpl, options) => (await runFableJobs({root, now, dryRun: false, wait: async () => {}, fetchImpl, ...options})).conversions;
 return {root, file, run, read: async () => (await readFile(file, 'utf8')).trimEnd().split('\n').map(line => JSON.parse(line))};
}

test('30-day reconciliation: nested pages and all statuses -> exact JSONL with no extra provider fields', async t => {
 const {run, read} = await workspace(t);
 const requests = [];
 const result = await run(async (address, options) => {
  const url = new URL(address);
  requests.push(url.searchParams.get('page'));
  assert.equal(url.origin + url.pathname, 'https://api.accesstrade.vn/v1/transactions');
  assert.equal(url.searchParams.get('since'), '2026-10-19T00:00:00.000Z');
  assert.equal(url.searchParams.get('until'), new Date(now).toISOString());
  assert.equal(url.searchParams.get('limit'), '50');
  assert.equal(options.method, 'GET');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.headers.Authorization, `token ${token}`);
  assert.ok(!address.includes(token));
  return requests.length === 1
   ? page([{...fixture[0], customer_email: 'private@example.invalid'}], 1, 2, fixture.length)
   : page(fixture.slice(1), 2, 2, fixture.length);
 });
 assert.deepEqual(requests, ['1', '2']);
 assert.deepEqual(result, {status: 'PUBLISHED', orders: fixture.length, writes: 1});
 assert.deepEqual(await read(), fixture.map(row => ({...row, source: 'AT_TRANSACTIONS',
  observed_at: new Date(now).toISOString(), reconciled_at: new Date(now).toISOString()})));
});

test('upsert: duplicate keys, stale updates and zero money -> preserve latest values and untouched rows', async t => {
 const {run, read} = await workspace(t);
 const original = await run(async () => page(fixture));
 assert.equal(original.writes, 1);
 const nextClock = now + 1000;
 const nextAt = new Date(nextClock).toISOString();
 const update = {...fixture[0], status: 1, amount: 0, commission: 0, updated_at: nextAt};
 const older = {...fixture[1], status: 0, updated_at: '2026-11-13T03:00:00Z'};
 const latest = await run(async () => page([older, update, fixture[0], update, fixture[2]]), {now: nextClock});
 assert.equal(latest.orders, fixture.length);
 const [updated, retained, replayed] = await read();
 assert.deepEqual([updated.status, updated.amount, updated.commission, updated.reconciled_at], [1, 0, 0, nextAt]);
 assert.deepEqual([retained.status, retained.commission, retained.observed_at], [1, 5000, new Date(now).toISOString()]);
 assert.deepEqual([replayed.status, replayed.observed_at, replayed.reconciled_at], [2, nextAt, nextAt]);
 const final = await run(async () => page([update]), {now: nextClock + 1000});
 assert.equal(final.orders, 1);
 assert.deepEqual((await read()).slice(1), [retained, replayed]);
});

test('upsert: missing fields, bad attribution or conflicting duplicate -> keep existing file byte for byte', async t => {
 const {run, file} = await workspace(t);
 assert.equal((await run(async () => page(fixture))).writes, 1);
 const before = await readFile(file, 'utf8');
 const invalid = ['tx_id', 'campaign', 'status', 'amount', 'commission', 'sale_time', 'updated_at'].map(field => {
  const copy = {...fixture[0]};
  delete copy[field];
  return copy;
 });
 invalid.push({...fixture[0], click_time: 5}, {...fixture[0], sale_time: '2026-11-12T02:00:00'},
  {...fixture[0], utm_source: {}}, {...fixture[0], status: 3}, {...fixture[0], amount: -1},
  {...fixture[0], amount: fixture[0].amount + 1});
 for (const row of invalid) {
  assert.equal((await run(async () => page([row]))).status, 'HELD');
  assert.equal(await readFile(file, 'utf8'), before);
 }
});

test('empty source: zero orders with and without history -> publish zero and preserve existing output', async t => {
 const {run, file} = await workspace(t);
 const empty = {status: 'PUBLISHED', orders: 0, writes: 0};
 assert.deepEqual(await run(async () => response({data: [], count: 0, total_page: 0})), empty);
 await assert.rejects(readFile(file, 'utf8'), {code: 'ENOENT'});
 assert.equal((await run(async () => page(fixture))).writes, 1);
 const before = await readFile(file, 'utf8');
 assert.deepEqual(await run(async () => response({data: []})), empty);
 assert.equal(await readFile(file, 'utf8'), before);
});

test('pagination: a full page without totals -> reach following page, even with many orders', async t => {
 const {run, read} = await workspace(t);
 const rows = Array.from({length: 101}, (_, i) => ({...fixture[0], tx_id: `tx-${i}`}));
 const requests = [];
 const result = await run(async address => {
  const {searchParams} = new URL(address);
  const limit = Number(searchParams.get('limit'));
  const start = (Number(searchParams.get('page')) - 1) * limit;
  requests.push(start);
  return response({data: rows.slice(start, start + limit)});
 });
 assert.deepEqual(requests, [0, 50, 100]);
 assert.equal(result.orders, rows.length);
 assert.deepEqual((await read()).map(row => row.tx_id), rows.map(row => row.tx_id));
});

test('pagination: repeated page, changing count, missing page or over cap -> no partial ledger', async t => {
 const {run, file} = await workspace(t);
 for (const secondPage of [
  () => page(fixture.slice(0, 1), 2, 2, 2),
  () => page(fixture.slice(1, 2), 2, 2, 3),
  () => page([], 2, 2, 2),
  () => page(fixture.slice(1, 2), 1, 2, 2),
  () => response({error: 'source unavailable'}, 503)
 ]) {
  const result = await run(async address => new URL(address).searchParams.get('page') === '1'
   ? page(fixture.slice(0, 1), 1, 2, 2) : secondPage());
  assert.equal(result.status, 'HELD');
 }
 for (const overCap of [() => page(fixture, 1, 201), () => response({data: fixture, count: 10001})]) {
  let calls = 0;
  assert.equal((await run(async () => { calls++; return overCap(); })).status, 'HELD');
  assert.equal(calls, 1);
 }
 await assert.rejects(readFile(file, 'utf8'), {code: 'ENOENT'});
});

test('rate limit: body retry_after and Retry-After header -> wait and retry the same page within pace', async t => {
 const {run} = await workspace(t);
 const requests = [];
 let elapsed = 0;
 const result = await run(async address => {
  const requested = new URL(address).searchParams.get('page');
  requests.push([requested, elapsed]);
  if (requests.length === 1) return page(fixture.slice(0, 1), 1, 2, fixture.length);
  if (requests.length === 2) return response({retry_after: 1.25}, 429);
  if (requests.length === 3) return response({}, 429, {'Retry-After': '0'});
  return page(fixture.slice(1), 2, 2, fixture.length);
 }, {wait: async ms => { elapsed += ms; }});
 assert.equal(result.status, 'PUBLISHED');
 assert.deepEqual(requests.map(([number]) => number), ['1', '2', '2', '2']);
 assert.ok(requests.every(([, time], index) => !index || time - requests[index - 1][1] >= 500));
 assert.ok(requests[2][1] - requests[1][1] >= 1250);
});

test('rate limit: persistent or excessive Retry-After -> hold without early requests or token in result', async t => {
 const {run, file} = await workspace(t);
 let calls = 0;
 const persistent = await run(async () => { calls++; return response({retry_after: 0.1}, 429); });
 assert.equal(persistent.status, 'HELD');
 assert.ok(calls > 1 && calls <= 5, String(calls));
 calls = 0;
 assert.equal((await run(async () => { calls++; return response({retry_after: 60}, 429); })).status, 'HELD');
 assert.equal(calls, 1);
 const failed = await run(async () => { throw Error(token); });
 assert.equal(failed.status, 'HELD');
 assert.ok(!JSON.stringify(failed).includes(token));
 await assert.rejects(readFile(file, 'utf8'), {code: 'ENOENT'});
});

test('rate limit: standard header, provider header and JSON disagree -> wait for the first supplied delay', async t => {
 const {run} = await workspace(t);
 const waits = [];
 let calls = 0;
 const result = await run(async () => {
  calls++;
  if (calls === 1) return response({retry_after: 60}, 429, {'Retry-After': '2', retry_after: '60'});
  if (calls === 2) return response({retry_after: 60}, 429, {retry_after: '1.5'});
  return page([]);
 }, {wait: async ms => { waits.push(ms); }});
 assert.deepEqual(result, {status: 'PUBLISHED', orders: 0, writes: 0});
 assert.equal(calls, 3);
 assert.deepEqual(waits, [2250, 500, 1750, 500]);
});

test('rate limit: missing delay falls back, invalid JSON delay -> hold without retry', async t => {
 const {run} = await workspace(t);
 for (const retry_after of [[1], {seconds: 1}, true, -1]) {
  let calls = 0;
  const result = await run(async () => ++calls === 1 ? response({retry_after}, 429) : page([]));
  assert.equal(result.status, 'HELD');
  assert.equal(calls, 1);
 }
 let calls = 0;
 const waits = [];
 const result = await run(async () => ++calls === 1 ? response({}, 429) : page([]),
  {wait: async ms => { waits.push(ms); }});
 assert.deepEqual(result, {status: 'PUBLISHED', orders: 0, writes: 0});
 assert.deepEqual(waits, [1250, 500]);
});

test('rate limit: chunked JSON exactly at the byte limit -> use the provider delay', async t => {
 const {run} = await workspace(t);
 const json = JSON.stringify({note: 'é', retry_after: '2.5'});
 const encoder = new TextEncoder();
 const bytes = encoder.encode(json + ' '.repeat(16384 - encoder.encode(json).length));
 const split = bytes.indexOf(0xc3) + 1;
 const body = new ReadableStream({start(controller) {
  controller.enqueue(bytes.subarray(0, split));
  controller.enqueue(bytes.subarray(split));
  controller.close();
 }});
 const waits = [];
 let calls = 0;
 const result = await run(async () => ++calls === 1 ? new Response(body, {status: 429}) : page([]),
  {wait: async ms => { waits.push(ms); }});
 assert.deepEqual(result, {status: 'PUBLISHED', orders: 0, writes: 0});
 assert.deepEqual(waits, [2750, 500]);
});

test('rate limit: chunked JSON beyond the byte limit -> cancel the body and use the default delay', async t => {
 const {run} = await workspace(t);
 const bytes = new TextEncoder().encode(JSON.stringify({note: 'é'.repeat(8192), retry_after: 60}));
 let pulls = 0, cancelled = false;
 const body = new ReadableStream({pull(controller) {
  if (++pulls === 1) controller.enqueue(bytes);
  else controller.close();
 }, cancel() { cancelled = true; }}, {highWaterMark: 0});
 const waits = [];
 let calls = 0;
 const result = await run(async () => ++calls === 1 ? new Response(body, {status: 429}) : page([]),
  {wait: async ms => { waits.push(ms); }});
 assert.deepEqual(result, {status: 'PUBLISHED', orders: 0, writes: 0});
 assert.deepEqual(waits, [1250, 500]);
 assert.equal(pulls, 1);
 assert.equal(cancelled, true);
});

test('feed mode: dry-run and supplied fixtures -> no collector requests or JSONL publication', async t => {
 const {run, file} = await workspace(t);
 let calls = 0;
 const fetchImpl = async () => { calls++; return page(fixture); };
 assert.equal((await run(fetchImpl, {dryRun: true})).status, 'SKIPPED');
 const fixtureRun = await run(fetchImpl, {input: {conversions: {records: fixture}}});
 assert.equal(fixtureRun.status, 'READY_OFFLINE');
 assert.equal(fixtureRun.records[1].commission, 5000);
 assert.equal(fixtureRun.writes, 0);
 assert.equal(calls, 0);
 await assert.rejects(readFile(file, 'utf8'), {code: 'ENOENT'});
});

test('feed mode: configured collector file is accepted, missing credential skips networking', async t => {
 const {root, run} = await workspace(t);
 const envFile = join(root, 'private', 'collector.env');
 await mkdir(dirname(envFile));
 await writeFile(envFile, `ACCESSTRADE_API_TOKEN= ${token}\n`);
 await rm(join(root, '.env.collector'));
 let calls = 0;
 const fetchImpl = async () => { calls++; return response({data: []}); };
 assert.equal((await run(fetchImpl)).status, 'SKIPPED');
 assert.equal(calls, 0);
 assert.deepEqual(await run(fetchImpl, {envFile}), {status: 'PUBLISHED', orders: 0, writes: 0});
 assert.equal(calls, 1);
});

test('history: corrupt JSONL, duplicate key or fixture provenance -> hold without changing the file', async t => {
 const {run, file, read} = await workspace(t);
 assert.equal((await run(async () => page(fixture))).writes, 1);
 const [valid] = await read();
 for (const content of ['{\n', `${JSON.stringify(valid)}\n${JSON.stringify(valid)}\n`,
  `${JSON.stringify({...valid, source: 'fixture'})}\n`, `${JSON.stringify({...valid, observed_at: null})}\n`]) {
  await writeFile(file, content);
  assert.equal((await run(async () => page(fixture))).status, 'HELD');
  assert.equal(await readFile(file, 'utf8'), content);
 }
});
