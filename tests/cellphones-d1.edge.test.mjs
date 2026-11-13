import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {test} from 'node:test';
import {cellphonesD1, cellphonesD1Diagnostics} from '../lib/cellphones-d1.mjs';

const env = {CLOUDFLARE_ACCOUNT_ID: 'a'.repeat(32), CLOUDFLARE_DATABASE_ID: '00000000-0000-4000-8000-000000000000', CLOUDFLARE_API_TOKEN_V3: 'secret'};
const success = results => ({status: 200, json: async () => ({success: true, result: [{success: true, results}]})});
async function setup(respond, writer = cellphonesD1) {
 const dir = await mkdtemp(join(tmpdir(), 'cellphones-edge-'));
 const calls = [], waits = [], log = join(dir, 'failures');
 const query = writer(env, async (_url, request) => {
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

async function assertParameterBoundary(writer = cellphonesD1, diagnostics = cellphonesD1Diagnostics) {
 const h = await setup(() => success([]), writer);
 try {
  await assert.doesNotReject(h.query('SELECT 1', Array(100).fill(0)));
  assert.equal(h.calls[0].params.length, 100);
  await assert.rejects(h.query('SELECT 1', Array(101).fill(0)), error => {
   const d = diagnostics(error);
   assert.equal(d.d1_message, 'D1_REQUEST_TOO_LARGE');
   assert.equal(d.d1_parameter_count, 101);
   assert.equal(d.d1_attempts, 1);
   return true;
  });
  assert.equal(h.calls.length, 1);
 } finally { await h.close(); }
}
test('gioi han tham so: 100 duoc gui, 101 bi tu choi truoc transport', () => assertParameterBoundary());

test('thu lai: hai loi tam thoi roi thanh cong -> dung sau lan thu ba', async () => {
 const h = await setup(n => n < 3 ? {status: 503, json: async () => ({success: false})} : success([{value: 7}]));
 try {
  assert.deepEqual((await h.query('SELECT 1')).results, [{value: 7}]);
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.waits, [250, 500]);
 } finally { await h.close(); }
});

test('thu lai: loi tam thoi lien tuc -> dung tai ba lan va tra chan doan', async () => {
 const h = await setup(() => ({status: 503, json: async () => ({success: false})}));
 try {
  await assert.rejects(h.query('SELECT 1'), error => {
   const d = cellphonesD1Diagnostics(error);
   assert.equal(d.d1_http_status, 503);
   assert.equal(d.d1_attempts, 3);
   assert.equal(d.d1_retries, 2);
   return true;
  });
  assert.equal(h.calls.length, 3);
  assert.deepEqual(h.waits, [250, 500]);
  assert.deepEqual(cellphonesD1Diagnostics(null), {});
 } finally { await h.close(); }
});

test('gioi han byte: dung 48000 duoc gui, vuot mot byte bi chan', async () => {
 const h = await setup(() => success([]));
 try {
  const sql = 'SELECT 1';
  const overhead = Buffer.byteLength(JSON.stringify({sql, params: ['']}));
  await h.query(sql, ['x'.repeat(48000 - overhead)]);
  assert.equal(Buffer.byteLength(JSON.stringify(h.calls[0])), 48000);
  await assert.rejects(h.query(sql, ['x'.repeat(48001 - overhead)]), error => {
   const d = cellphonesD1Diagnostics(error);
   assert.equal(d.d1_message, 'D1_REQUEST_TOO_LARGE');
   assert.equal(d.d1_request_bytes, 48001);
   return true;
  });
  assert.equal(h.calls.length, 1);
 } finally { await h.close(); }
});

test('hang doi: doi pha -> gui pha truoc va giu thu tu', async () => {
 const h = await setup(() => success([]));
 try {
  await h.query('INSERT INTO t VALUES (?)', [1], 'FIRST');
  assert.equal(h.calls.length, 0);
  await h.query('INSERT INTO t VALUES (?)', [2], 'SECOND');
  assert.deepEqual(h.calls.map(c => c.params), [[1]]);
  await h.query.flush();
  assert.deepEqual(h.calls.map(c => c.params), [[1], [2]]);
 } finally { await h.close(); }
});

for (const [field, value, name] of [
 ['CLOUDFLARE_ACCOUNT_ID', 'g'.repeat(32), 'tài khoản sai ký tự'],
 ['CLOUDFLARE_DATABASE_ID', 'a'.repeat(35), 'database thiếu một ký tự'],
 ['CLOUDFLARE_DATABASE_ID', 'a'.repeat(37), 'database thừa một ký tự'],
 ['CLOUDFLARE_DATABASE_ID', 'g'.repeat(36), 'database sai ký tự']
]) test(`cellphonesD1 cấu hình: ${name} -> từ chối trước transport`, () => {
 let calls = 0;
 assert.throws(() => cellphonesD1({...env, [field]: value}, () => { calls++; }), /D1_CONFIG_REQUIRED/);
 assert.equal(calls, 0);
});

test('cellphonesD1Diagnostics: lỗi D1 thật -> giữ đầy đủ chẩn đoán và khớp log', async () => {
 const h = await setup(() => ({status: 400, json: async () => ({success: false,
  result: [{success: false, errors: [{code: 4294967295, message: 'secret'}]}]})}));
 try {
  let diagnostics;
  await assert.rejects(h.query('SELECT 1', [0], 'READ'), error => {
   assert.equal(error.message, 'D1_REQUEST_FAILED');
   diagnostics = cellphonesD1Diagnostics(error);
   assert.deepEqual(diagnostics, {
    d1_failure: 'HTTP', d1_http_status: 400, d1_error_codes: [4294967295],
    d1_message: 'D1_HTTP', d1_attempts: 1, d1_retries: 0, d1_batch_size: 1,
    d1_request_bytes: Buffer.byteLength(JSON.stringify({sql: 'SELECT 1', params: [0]})),
    d1_parameter_count: 1, d1_phase: 'READ', d1_statements: 1
   });
   return true;
  });
  const {at, job, event, ...logged} = JSON.parse(await readFile(h.log, 'utf8'));
  assert.equal(at, '1970-01-01T00:00:00.000Z');
  assert.equal(job, 'deal-cellphones'); assert.equal(event, 'D1_REQUEST_FAILED');
  assert.deepEqual(logged, diagnostics);
  assert.deepEqual(h.waits, []);
 } finally { await h.close(); }
});

test('cellphonesD1Diagnostics: giá trị thiếu hoặc lỗi giả danh -> trả object rỗng', () => {
 for (const value of [undefined, null, 0, '', [], {}, Error('D1_REQUEST_FAILED'),
  {diagnostics: {d1_http_status: 200}},
  Object.assign(Error('D1_REQUEST_FAILED'), {diagnostics: {d1_http_status: 200}})
 ]) assert.deepEqual(cellphonesD1Diagnostics(value), {});
});

test('hàng đợi: flush rỗng nhiều lần -> không gọi transport hay tạo log', async () => {
 const h = await setup(() => { throw Error('UNEXPECTED_TRANSPORT'); });
 try {
  await h.query.flush(); await h.query.flush();
  assert.deepEqual(h.calls, []); assert.deepEqual(h.waits, []);
  await assert.rejects(readFile(h.log), {code: 'ENOENT'});
 } finally { await h.close(); }
});

test('hàng đợi: tổng tham số vượt 100 -> flush trước khi nhận câu kế tiếp', async () => {
 const h = await setup(() => success([]));
 try {
  await h.query('INSERT INTO t VALUES (?)', Array(60).fill(0), 'WRITE');
  await h.query('INSERT INTO t VALUES (?)', Array(41).fill(1), 'WRITE');
  assert.deepEqual(h.calls.map(c => c.params.length), [60]);
  await h.query.flush();
  assert.deepEqual(h.calls.map(c => c.params.length), [60, 41]);
  assert.deepEqual(h.waits, []);
 } finally { await h.close(); }
});

test('giới hạn byte UTF-8: tiếng Việt đúng 48000 -> nhận; 48001 -> từ chối', async () => {
 const h = await setup(() => success([]));
 try {
  const sql = 'SELECT 1', text = 'điện thoại, ', size = Buffer.byteLength(text);
  const available = 48000 - Buffer.byteLength(JSON.stringify({sql, params: ['']}));
  const value = text.repeat(Math.floor(available / size)) + 'x'.repeat(available % size);
  await h.query(sql, [value]);
  assert.equal(h.calls[0].params[0], value);
  assert.equal(Buffer.byteLength(JSON.stringify(h.calls[0])), 48000);
  await assert.rejects(h.query(sql, [value + 'x']), error => {
   const d = cellphonesD1Diagnostics(error);
   assert.equal(d.d1_message, 'D1_REQUEST_TOO_LARGE'); assert.equal(d.d1_request_bytes, 48001);
   return true;
  });
  assert.equal(h.calls.length, 1);
 } finally { await h.close(); }
});

for (const [name, replacement] of [
 ['chặn nhầm 100', 'q.params.length >= MAX_PARAMETERS'],
 ['cho lọt 101', 'q.params.length > MAX_PARAMETERS + 1']
]) test(`đột biến ngưỡng tham số: ${name} -> cùng bộ kiểm bắt lỗi`, async () => {
 const source = await readFile(new URL('../lib/cellphones-d1.mjs', import.meta.url), 'utf8');
 const condition = 'q.params.length > MAX_PARAMETERS';
 assert.equal(source.split(condition).length - 1, 1, 'phải sửa đúng một điều kiện thật');
 const dir = await mkdtemp(join(tmpdir(), 'cellphones-mutant-'));
 try {
  const path = join(dir, 'cellphones-d1.mjs');
  await writeFile(path, source.replace(condition, replacement));
  const mutant = await import(pathToFileURL(path).href);
  await assert.rejects(assertParameterBoundary(mutant.cellphonesD1, mutant.cellphonesD1Diagnostics), assert.AssertionError);
 } finally { await rm(dir, {recursive: true, force: true}); }
});
