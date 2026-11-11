import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import worker from '../src/index.js';
import {trafficFetch} from '../src/traffic.js';
import {copyMetricsFetch} from '../src/copy-metrics.js';

globalThis.fetch = () => { throw Error('NETWORK_FORBIDDEN'); };
const migration = await readFile('migrations/v2-352-copy-metrics.sql', 'utf8');
const fixture = JSON.parse(await readFile('tests/fixtures/V2-352/copy.json', 'utf8'));
const now = Date.parse('2026-11-10T16:59:59Z');
const nonce = () => crypto.randomUUID();
const event = {type: 'copy_view', copy_id: 'tip:fixture', tone: 'neutral', context: 'home'};
function request(body = event, session = nonce(), headers = {}, method = 'POST', path = '/studio-api/copy-event') {
 return new Request('https://jayt.local' + path, {method,
  headers: {Origin: 'https://jayt.local', 'X-Copy-Session': session, ...headers},
  ...(method === 'POST' ? {body: typeof body === 'string' ? body : JSON.stringify(body)} : {})});
}
async function setup(t) {
 const sqlite = new DatabaseSync(':memory:');
 sqlite.exec(await readFile('migrations/v2-292-traffic.sql', 'utf8'));
 sqlite.exec(migration); sqlite.exec(migration);
 t.after(() => sqlite.close());
 let snapshot = structuredClone(fixture.snapshot);
 const binds = [];
 const db = {prepare(sql) {
  let args = [];
  const statement = {bind(...values) { args = values; binds.push(values); return statement; },
   async first() { return {payload: JSON.stringify({snapshot})}; },
   run() { return sqlite.prepare(sql).run(...args); }};
  return statement;
 }, async batch(statements) {
  sqlite.exec('BEGIN');
  try { const results = statements.map(statement => statement.run()); sqlite.exec('COMMIT'); return results; }
  catch (error) { sqlite.exec('ROLLBACK'); throw error; }
 }};
 return {sqlite, db, env: {JAYT_DATA_DB: db}, binds,
  snapshot: value => { snapshot = value; },
  rows: () => sqlite.prepare('SELECT * FROM copy_daily ORDER BY day, kind').all(),
  send: (body = event, session = nonce(), time = now, headers = {}) => copyMetricsFetch(request(body, session, headers), {JAYT_DATA_DB: db}, {now: time})};
}

test('daily aggregate: valid kinds and VN midnight -> exact totals in separate days', async t => {
 const s = await setup(t);
 for (const type of ['copy_view', 'copy_tap', 'go']) {
  assert.equal((await s.send({...event, type})).status, 204);
  await s.send({...event, type});
  await s.send({...event, type}, nonce(), now + 1000);
 }
 assert.deepEqual(s.rows().map(row => [row.day, row.kind, row.total]),
  ['2026-11-10', '2026-11-11'].flatMap(day => ['copy_tap', 'copy_view', 'go'].map(kind => [day, kind, day.endsWith('10') ? 2 : 1])));
});

test('privacy: extra fields and request identities -> discarded before D1 binds', async t => {
 const s = await setup(t), session = nonce();
 assert.equal((await s.send({...event, ip: '203.0.113.8', email: 'private@example.com', url: 'https://private.test', userId: 'PRIVATE'}, session, now,
  {'CF-Connecting-IP': '203.0.113.8', Cookie: 'id=PRIVATE', Referer: 'https://private.test/path', 'User-Agent': 'PrivateAgent'})).status, 204);
 assert.deepEqual(Object.keys(s.rows()[0]).sort(), ['context', 'copy_id', 'day', 'kind', 'tone', 'total']);
 assert.doesNotMatch(JSON.stringify(s.binds), /203\.0\.113|private|PRIVATE|PrivateAgent|@|https?:/);
 assert.ok(!JSON.stringify(s.binds).includes(session));
 assert.deepEqual(Object.keys(s.sqlite.prepare('SELECT * FROM copy_rate').get()), ['session_hash', 'expires_ms']);
 assert.equal(s.sqlite.prepare('SELECT expires_ms FROM copy_rate').get().expires_ms, now + 30000);
});

test('validation: each required field missing or unapproved -> no writes', async t => {
 const s = await setup(t);
 for (const key of Object.keys(event)) {
  const body = {...event}; delete body[key];
  assert.equal((await s.send(body)).status, 400, key);
 }
 for (const change of [{type: 'click'}, {tone: 'private@example.com'}, {context: 'https://private.test'}, {copy_id: 'unknown'}, {copy_id: ''}])
  assert.ok([400, 409].includes((await s.send({...event, ...change})).status));
 assert.deepEqual(s.rows(), []);
 assert.equal(s.sqlite.prepare('SELECT COUNT(*) AS n FROM copy_rate').get().n, 0);
});

test('snapshot gate: missing, fixture, future and expired entries -> no writes', async t => {
 const s = await setup(t);
 for (const snapshot of [{}, {...fixture.snapshot, fixtureOnly: true},
  {copy: {tips: [{id: event.copy_id, checkedAt: new Date(now + 1).toISOString(), expiresAt: '2026-11-12T00:00:00Z'}]}},
  {copy: {tips: [{id: event.copy_id, checkedAt: fixture.observed_at, expiresAt: new Date(now).toISOString()}]}}]) {
  s.snapshot(snapshot);
  assert.equal((await s.send()).status, 409);
 }
 assert.deepEqual(s.rows(), []);
});

test('rate gate: mixed events, case variation, 29999ms and 30000ms -> one request per session per 30 seconds', async t => {
 const s = await setup(t), session = nonce();
 await s.send(event, session);
 await s.send({...event, type: 'go'}, session.toUpperCase(), now + 29999);
 assert.equal(s.rows()[0].total, 1);
 await s.send(event, session, now + 30000);
 assert.equal(s.rows().reduce((n, row) => n + row.total, 0), 2);
 assert.equal(s.sqlite.prepare('SELECT COUNT(*) AS n FROM copy_rate').get().n, 1);
});

test('rate gate: concurrent burst and fresh worker calls -> one aggregate increment', async t => {
 const s = await setup(t), session = nonce();
 const responses = await Promise.all(Array.from({length: 80}, () => s.send(event, session)));
 assert.ok(responses.every(response => response.status === 204));
 assert.equal(s.rows()[0].total, 1);
 await s.send({...event, copy_id: 'lead:fixture'}, nonce());
 assert.equal(s.rows().reduce((n, row) => n + row.total, 0), 2);
});

test('rate capacity: full queue -> drop without aggregate or deleting live gates', async t => {
 const s = await setup(t);
 s.sqlite.exec(`WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM n WHERE x<100000)
  INSERT INTO copy_rate SELECT printf('%064x', x), ${now + 30000} FROM n`);
 assert.equal((await s.send()).status, 204);
 assert.deepEqual(s.rows(), []);
 await s.send(event, nonce(), now + 30000);
 assert.equal(s.rows()[0].total, 1);
 assert.equal(s.sqlite.prepare('SELECT COUNT(*) AS n FROM copy_rate').get().n, 1);
});

test('transaction: aggregate write fails -> rate gate rolls back and same session can retry', async t => {
 const s = await setup(t), session = nonce();
 s.sqlite.exec(`CREATE TRIGGER reject_copy BEFORE INSERT ON copy_daily
  BEGIN SELECT RAISE(ABORT, 'TEST_WRITE_FAILURE'); END`);
 assert.equal((await s.send(event, session)).status, 503);
 assert.deepEqual(s.rows(), []);
 assert.equal(s.sqlite.prepare('SELECT COUNT(*) AS n FROM copy_rate').get().n, 0);
 s.sqlite.exec('DROP TRIGGER reject_copy');
 assert.equal((await s.send(event, session)).status, 204);
 assert.equal(s.rows()[0].total, 1);
});

test('rate scope: copy, tone and context change within session -> shared gate still drops request', async t => {
 const s = await setup(t), session = nonce();
 await s.send(event, session);
 for (const change of [{copy_id: 'lead:fixture'}, {tone: 'friendly'}, {context: 'voucher'}, {type: 'copy_tap'}])
  assert.equal((await s.send({...event, ...change}, session, now + 29999)).status, 204);
 assert.deepEqual(s.rows().map(row => [row.kind, row.copy_id, row.tone, row.context, row.total]),
  [['copy_view', 'tip:fixture', 'neutral', 'home', 1]]);
 await s.send({...event, copy_id: 'lead:fixture', tone: 'concise', context: 'shelf'}, session, now + 30000);
 assert.equal(s.rows().reduce((total, row) => total + row.total, 0), 2);
});

test('payload bytes: 1024 bytes with discarded Unicode field -> accepted; 1025 bytes -> rejected', async t => {
 const s = await setup(t);
 const raw = JSON.stringify({...event, ignored: 'đ'});
 const boundary = raw + ' '.repeat(1024 - Buffer.byteLength(raw));
 assert.equal(Buffer.byteLength(boundary), 1024);
 assert.equal((await s.send(boundary)).status, 204);
 assert.equal((await s.send(boundary + ' ')).status, 413);
 assert.equal(s.rows()[0].total, 1);
});

test('transport: origin, size, malformed JSON, nonce, method and opt-outs -> no writes', async t => {
 const s = await setup(t);
 for (const [req, status] of [[request(event, nonce(), {Origin: 'https://other.test'}), 403],
  [request('x'.repeat(1025)), 413], [request('{'), 400], [request('null'), 400],
  [request(event, 'user@example.com'), 400], [request(event, nonce(), {}, 'GET'), 405],
  [request(event, nonce(), {'Content-Length': '1025'}), 413]])
  assert.equal((await copyMetricsFetch(req, s.env, {now})).status, status);
 for (const headers of [{DNT: '1'}, {'Sec-GPC': '1'}, {'User-Agent': 'Googlebot'}, {Purpose: 'prefetch'}])
  assert.equal((await s.send(event, nonce(), now, headers)).status, 204);
 assert.deepEqual(s.rows(), []);
});

test('availability: absent D1, disabled flags, database failure and global control -> no invented counts', async t => {
 const s = await setup(t);
 for (const env of [{}, {...s.env, TRAFFIC_DISABLED: '1'}, {...s.env, COPY_METRICS_DISABLED: '1'},
  {JAYT_DATA_DB: {prepare() { throw Error('private error'); }}}])
  assert.equal((await copyMetricsFetch(request(), env, {now})).status, 503);
 s.sqlite.exec('UPDATE traffic_control SET enabled=0');
 assert.equal((await s.send()).status, 204);
 assert.deepEqual(s.rows(), []);
});

test('wiring: worker and existing traffic receiver -> route reached; unrelated route -> null', async t => {
 const s = await setup(t);
 // Use wall clock only for this production entry point's default clock.
 const checkedAt = new Date(Date.now() - 1000).toISOString(), expiresAt = new Date(Date.now() + 60000).toISOString();
 s.snapshot({copy: {tips: [{id: event.copy_id, checkedAt, expiresAt}]}});
 assert.equal((await worker.fetch(request(), s.env, {})).status, 204);
 assert.equal((await trafficFetch(request(), s.env)).status, 204);
 assert.equal(s.rows()[0].total, 2);
 assert.equal(await copyMetricsFetch(request(event, nonce(), {}, 'GET', '/other'), s.env), null);
 const workflow = await readFile('.github/workflows/deploy-workers.yml', 'utf8');
 assert.ok(workflow.includes('--file migrations/v2-352-copy-metrics.sql'));
});
