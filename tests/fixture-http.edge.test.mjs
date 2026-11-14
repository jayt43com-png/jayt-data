import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFile, mkdtemp, writeFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {fixtureHttp, readFixtureJson, offlineResult, fixtureCli, plain} from '../lib/fixture-http.mjs';

const now = Date.parse('2026-01-01T00:00:00Z');
const response = {status: 200, headers: {'content-type': 'application/json; charset=utf-8'}, observed_at: '2026-01-01T00:00:00Z', body: '{"value":0}'};
async function mutant(before, after) {
 const source = await readFile(new URL('../lib/fixture-http.mjs', import.meta.url), 'utf8');
 assert.ok(source.includes(before));
 const importer = new URL('../lib/importers/shopee-csv-importer.mjs', import.meta.url).href;
 const changed = source.replace(before, after).replace('./importers/shopee-csv-importer.mjs', importer);
 return import(`data:text/javascript;base64,${Buffer.from(changed).toString('base64')}`);
}

test('fixtureHttp: giá trị biên được sao chép độc lập', async () => {
 const values = {'': null, zero: 0, negative: -1, large: Number.MAX_SAFE_INTEGER, object: {x: 1}};
 const http = fixtureHttp(values);
 for (const key of ['', 'zero', 'negative', 'large']) assert.equal(await http.get(key), values[key]);
 const copy = await http.get('object'); copy.x = 2;
 assert.equal(values.object.x, 1);
 assert.equal(http.fixtureOnly, true);
});
test('fixtureHttp: hai đầu vào sai bị từ chối', async () => {
 await assert.rejects(fixtureHttp({}).get('missing'), /FIXTURE_RESPONSE_MISSING/);
 await assert.rejects(fixtureHttp(null).get('x'), TypeError);
});
test('fixtureHttp: đột biến kiểm tra khóa bị phát hiện', async () => {
 const m = await mutant('!Object.hasOwn(responses, url)', 'Object.hasOwn(responses, url)');
 await assert.rejects(async () => assert.equal(await m.fixtureHttp({x: 0}).get('x'), 0));
});

test('readFixtureJson: dữ liệu hợp lệ và biên thân', async () => {
 assert.deepEqual(await readFixtureJson(fixtureHttp({x: response}), 'x', now), {data: {value: 0}, observed_at: '2026-01-01T00:00:00.000Z'});
 for (const body of [null, 0, -1, '', ' '.repeat(4 * 1024 * 1024 + 1)]) {
  const http = fixtureHttp({x: {...response, body}});
  if (body === '' || typeof body === 'string' && body.length > 100) await assert.rejects(readFixtureJson(http, 'x', now));
  else assert.deepEqual((await readFixtureJson(http, 'x', now)).data, body);
 }
});
test('readFixtureJson: nguồn và phản hồi sai bị từ chối', async () => {
 await assert.rejects(readFixtureJson(null, 'x', now), /MOCK_HTTP_REQUIRED/);
 await assert.rejects(readFixtureJson({fixtureOnly: true, get: 0}, 'x', now), /MOCK_HTTP_REQUIRED/);
 for (const patch of [{status: 0}, {status: -1}, {headers: {}}, {observed_at: null}, {observed_at: '2026-01-01T00:00:01Z'}]) {
  await assert.rejects(readFixtureJson(fixtureHttp({x: {...response, ...patch}}), 'x', now));
 }
});
test('readFixtureJson: đột biến mã trạng thái bị phát hiện', async () => {
 const m = await mutant('response?.status !== 200', 'response?.status === 200');
 await assert.rejects(async () => assert.deepEqual((await m.readFixtureJson(fixtureHttp({x: response}), 'x', now)).data, {value: 0}));
});

test('offlineResult: rỗng và có bản ghi giữ nguyên dữ liệu', () => {
 assert.equal(offlineResult('', [], null).status, 'HELD');
 const records = [0, -1, Number.MAX_SAFE_INTEGER, null];
 assert.deepEqual(offlineResult('job', records, 0), {job: 'job', status: 'READY_OFFLINE', publication: 'HELD_FIXTURE', affiliateVerification: 'STRUCTURE_ONLY_REDIRECT_NOT_CHECKED', writes: 0, records, held: 0});
});
test('offlineResult: dữ liệu sai bị từ chối', () => {
 assert.throws(() => offlineResult('x', null, []), TypeError);
 assert.throws(() => offlineResult('x', undefined, []), TypeError);
});
test('offlineResult: đột biến trạng thái bị phát hiện', async () => {
 const m = await mutant("records.length ? 'READY_OFFLINE' : 'HELD'", "records.length ? 'HELD' : 'READY_OFFLINE'");
 assert.throws(() => assert.equal(m.offlineResult('x', [], []).status, 'HELD'), assert.AssertionError);
});

test('fixtureCli: bỏ qua module khác và xử lý đối số sai', async () => {
 const old = process.exitCode; const stderr = process.stderr.write;
 try {
  process.exitCode = 0; process.stderr.write = () => true;
  await fixtureCli('file:///other', () => { throw Error('must not run'); }, []);
  assert.equal(process.exitCode, 0);
  const own = pathToFileURL(process.argv[1]).href;
  await fixtureCli(own, () => {}, []); assert.equal(process.exitCode, 1);
  process.exitCode = 0;
  await fixtureCli(own, () => {}, ['--wrong', '']); assert.equal(process.exitCode, 1);
 } finally { process.exitCode = old; process.stderr.write = stderr; }
});
test('fixtureCli: fixture hợp lệ, rỗng và dữ liệu sai', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-fixture-')); const file = join(dir, 'input.json');
 const old = process.exitCode, stdout = process.stdout.write, stderr = process.stderr.write;
 let output = '';
 try {
  process.stdout.write = s => { output += s; return true; }; process.stderr.write = () => true;
  const own = pathToFileURL(process.argv[1]).href;
  await writeFile(file, JSON.stringify({fixtureOnly: true, now: '2026-01-01T00:00:00Z', responses: {'': 0}}));
  await fixtureCli(own, async input => ({status: 'READY_OFFLINE', value: await input.http.get(''), now: input.now}), ['--fixture', file]);
  assert.deepEqual(JSON.parse(output), {status: 'READY_OFFLINE', value: 0, now}); assert.equal(process.exitCode, 0);
  await fixtureCli(own, async () => ({status: 'HELD'}), ['--fixture', file]); assert.equal(process.exitCode, 2);
  await writeFile(file, JSON.stringify({fixtureOnly: false, now: null}));
  await fixtureCli(own, () => {}, ['--fixture', file]); assert.equal(process.exitCode, 1);
  await writeFile(file, ''); await fixtureCli(own, () => {}, ['--fixture', file]); assert.equal(process.exitCode, 1);
 } finally { process.exitCode = old; process.stdout.write = stdout; process.stderr.write = stderr; await rm(dir, {recursive: true, force: true}); }
});
test('fixtureCli: đột biến nhận diện module bị phát hiện', async () => {
 const m = await mutant('moduleUrl !== pathToFileURL(process.argv[1]).href', 'moduleUrl === pathToFileURL(process.argv[1]).href');
 const old = process.exitCode, stderr = process.stderr.write;
 try {
  process.exitCode = 0; process.stderr.write = () => true;
  await m.fixtureCli('file:///other', () => {}, []);
  assert.throws(() => assert.equal(process.exitCode, 0), assert.AssertionError);
 } finally { process.exitCode = old; process.stderr.write = stderr; }
});
test('plain: bỏ thẻ và xử lý giá trị không phải chuỗi', () => {
 assert.equal(plain('<script>x</script><b>Xin chào</b>'), 'Xin chào');
 for (const value of [null, 0, -1, Number.MAX_SAFE_INTEGER, '']) assert.equal(plain(value), '');
});
