import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {cellphonesD1, cellphonesD1Diagnostics} from '../lib/cellphones-d1.mjs';

const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000000', CLOUDFLARE_API_TOKEN_V3: 'secret'};
const success = results => ({status: 200, json: async () => ({success: true, result: [{success: true, results}]})});
async function setup(respond) {
 const dir = await mkdtemp(join(tmpdir(), 'cellphones-edge-'));
 const calls = [], waits = [], log = join(dir, 'failures');
 const query = cellphonesD1(env, async (_url, request) => {
  calls.push(JSON.parse(request.body));
  return respond(calls.length, calls.at(-1));
 }, {logFile: log, sleep: async ms => waits.push(ms), now: () => 0});
 return {query, calls, waits, log, close: () => rm(dir, {recursive: true, force: true})};
}

test('cau hinh: thieu token -> tu choi truoc transport', () => {
 assert.throws(() => cellphonesD1({...env, CLOUDFLARE_API_TOKEN_V3: ''}, () => { throw Error('unexpected'); }), /D1_CONFIG_REQUIRED/);
 assert.throws(() => cellphonesD1({...env, CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(31)}, () => {}), /D1_CONFIG_REQUIRED/);
});

test('doc va hang doi: doc sau chinh sua -> gui dung thu tu va tra ket qua', async () => {
 const h = await setup((_n, request) => success([{sql: request.sql}]));
 try {
  await h.query('INSERT INTO t VALUES (?)', [0], 'WRITE');
  await h.query('INSERT INTO t VALUES (?)', [1], 'WRITE');
  const result = await h.query('SELECT * FROM t', [], 'READ');
  assert.deepEqual(h.calls.map(c => c.sql), ['INSERT INTO t VALUES (?)', 'INSERT INTO t VALUES (?)', 'SELECT * FROM t']);
  assert.deepEqual(result.results, [{sql: 'SELECT * FROM t'}]);
  await h.query.flush();
  assert.equal(h.calls.length, 3);
 } finally { await h.close(); }
});

test('hang doi: vuot gioi han tam cau -> moi cau duoc gui mot lan', async () => {
 const h = await setup(() => success([]));
 try {
  for (let i = 0; i < 17; i++) await h.query('INSERT INTO t VALUES (?)', [i], 'WRITE');
  await h.query.flush();
  assert.deepEqual(h.calls.map(c => c.params[0]), Array.from({length: 17}, (_, i) => i));
  assert.deepEqual(h.waits, []);
 } finally { await h.close(); }
});

for (const [name, body] of [
 ['thieu success', {result: [{success: true, results: []}]}],
 ['thieu results', {success: true, result: [{success: true}]}],
 ['ket qua rong', {success: true, result: []}],
 ['ket qua that bai', {success: true, result: [{success: false, results: []}]}]
]) test(`phan hoi: ${name} -> tu choi`, async () => {
 const h = await setup(() => ({status: 200, json: async () => body}));
 try {
  await assert.rejects(h.query('SELECT 1'), error => {
   const d = cellphonesD1Diagnostics(error);
   assert.equal(d.d1_failure, 'API'); assert.equal(d.d1_attempts, 1);
   return true;
  });
  assert.equal(h.calls.length, 1);
 } finally { await h.close(); }
});

test('chan doan: ma loi trung va ngoai mien -> chi giu toi da nam ma hop le', async () => {
 const errors = [-1, 0, 0, 1, 2, 3, 4, 5, 4294967296, '6'].map(code => ({code, message: 'secret'}));
 const h = await setup(() => ({status: 400, json: async () => ({success: false, errors})}));
 try {
  await assert.rejects(h.query('SELECT 1'), error => {
   const d = cellphonesD1Diagnostics(error);
   assert.deepEqual(d.d1_error_codes, [0, 1, 2, 3, 4]);
   assert.equal(d.d1_http_status, 400); assert.equal(d.d1_attempts, 1);
   return true;
  });
  assert.ok(!(await readFile(h.log, 'utf8')).includes('secret'));
  assert.deepEqual(cellphonesD1Diagnostics(Error('other')), {});
 } finally { await h.close(); }
});
