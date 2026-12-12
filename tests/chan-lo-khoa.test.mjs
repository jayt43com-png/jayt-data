// 12/12 M1 (TĐH): chặn lộ khóa. Gốc: state-seed.tgz công khai chứa .tmp-cloud-private-*/collector.env.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {spawn, spawnSync} from 'node:child_process';
import {existsSync} from 'node:fs';
import {mkdtemp, mkdir, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {gzipSync} from 'node:zlib';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {privateDirectory, sweepLegacyPrivate} from '../lib/thu-muc-rieng.mjs';
import {scanBuffer, scanPaths, listFiles, knownValues} from '../scripts/quet-khoa.mjs';
import {lintUpload, lintKho} from '../scripts/lint-workflows.mjs';

// Giá trị giả sinh lúc chạy, không phải khóa thật.
const fake = 'a1' + crypto.randomUUID().replaceAll('-', '');
const lib = pathToFileURL(join(process.cwd(), 'lib/thu-muc-rieng.mjs')).href;

function tar(entries) {
 const out = [];
 for (const [name, body] of entries) {
  const h = Buffer.alloc(512), b = Buffer.from(body);
  h.write(name, 0); h.write('0000600\0', 100); h.write(b.length.toString(8).padStart(11, '0') + '\0', 124); h.write('0', 156); h.write('ustar\0' + '00', 257);
  out.push(h, b, Buffer.alloc((512 - b.length % 512) % 512));
 }
 return Buffer.concat([...out, Buffer.alloc(1024)]);
}

test('thu muc rieng nam ngoai kho, xoa khi xong', async () => {
 const {dir, cleanup} = await privateDirectory('jayt-test-');
 assert.ok(!dir.startsWith(process.cwd())); assert.ok(existsSync(dir));
 await cleanup(); assert.ok(!existsSync(dir));
});

test('thoat giua chung (process.exit, khong qua finally) van xoa tep khoa', async () => {
 const code = `import {privateDirectory} from ${JSON.stringify(lib)}; import {writeFileSync} from 'node:fs'; const {dir} = await privateDirectory('jayt-test-'); writeFileSync(dir + '/collector.env', 'x'); console.log(dir); process.exit(3);`;
 const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {encoding: 'utf8'});
 assert.equal(r.status, 3); assert.ok(r.stdout.trim()); assert.ok(!existsSync(r.stdout.trim()));
});

test('bi ngat bang SIGTERM (timeout 600 cua vong may) van xoa tep khoa', {skip: process.platform === 'win32' && 'Windows khong gui SIGTERM that'}, async () => {
 const code = `import {privateDirectory} from ${JSON.stringify(lib)}; const {dir} = await privateDirectory('jayt-test-'); console.log(dir); setInterval(() => {}, 1000);`;
 const child = spawn(process.execPath, ['--input-type=module', '-e', code]);
 const dir = await new Promise(done => child.stdout.once('data', d => done(String(d).trim())));
 assert.ok(existsSync(dir));
 const exit = new Promise(done => child.once('exit', done)); child.kill('SIGTERM');
 assert.equal(await exit, 143); assert.ok(!existsSync(dir));
});

test('don thu muc sot cua ban cu trong state, khong dung tep khac', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-test-'));
 try {
  await mkdir(join(root, '.tmp-cloud-private-abc')); await writeFile(join(root, '.tmp-cloud-private-abc', 'collector.env'), 'x'); await writeFile(join(root, 'status.json'), '{}');
  assert.equal(await sweepLegacyPrivate(root), 1);
  assert.deepEqual(await readdir(root), ['status.json']);
  assert.equal(await sweepLegacyPrivate(join(root, 'khong-co')), 0);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('quet khoa: bat tep trong .tgz (dang su co that), khoa dang dung, dong env; khong in gia tri', async () => {
 const tgz = gzipSync(tar([['jayt-data/state/cloud/.tmp-cloud-private-x/collector.env', 'ACCESSTRADE_API_TOKEN=' + fake + '\n'], ['ok.json', '{}']]));
 const hits = scanBuffer('state-seed.tgz', tgz);
 assert.ok(hits.some(h => h.kind === 'THU_MUC_TAM_CO_KHOA')); assert.ok(hits.some(h => h.kind === 'DONG_ENV_CO_GIA_TRI'));
 assert.ok(!JSON.stringify(hits).includes(fake));
 assert.deepEqual(scanBuffer('a.json', Buffer.from('{"x":"' + fake + '"}'), [fake]).map(h => h.kind), ['KHOP_KHOA_DANG_DUNG']);
 assert.deepEqual(scanBuffer('a.json', Buffer.from('{"url":"https://shopee.vn/ao-sk-thun-nam-a123","ACCESSTRADE_API_TOKEN":"co"}')), []);
 assert.deepEqual(scanBuffer('.env.example', Buffer.from('ACCESSTRADE_API_TOKEN=\n')), []);
 assert.deepEqual(knownValues({ACCESSTRADE_API_TOKEN: 'chu-giu-cho-khong-phai-khoa', PATH: fake}), []);
});

test('lenh quet: co khoa thoat 1, sach thoat 0, tep nen hong thoat 2; log khong co gia tri', async () => {
 const root = await mkdtemp(join(tmpdir(), 'jayt-test-'));
 const run = () => spawnSync(process.execPath, ['scripts/quet-khoa.mjs', root], {encoding: 'utf8', env: {PATH: process.env.PATH}});
 try {
  await writeFile(join(root, 'a.json'), '{"gia":1000}'); assert.equal(run().status, 0);
  await writeFile(join(root, 'b.gz'), Buffer.from([0x1f, 0x8b, 1, 2, 3])); assert.equal(run().status, 2);
  await rm(join(root, 'b.gz')); await writeFile(join(root, 'collector.env'), 'ACCESSTRADE_API_TOKEN=' + fake);
  const r = run(); assert.equal(r.status, 1); assert.match(r.stdout, /CO_KHOA TEP_ENV .*collector\.env/); assert.ok(!(r.stdout + r.stderr).includes(fake));
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('mau duong dan nhu upload-artifact: thu muc, *, **, loai tru !', async () => {
 const root = (await mkdtemp(join(tmpdir(), 'jayt-test-'))).replace(/\\/g, '/');
 try {
  await mkdir(root + '/a/b', {recursive: true}); for (const f of ['a/1.json', 'a/b/2.json', 'a/b/3.txt']) await writeFile(root + '/' + f, '1');
  const names = p => listFiles(p).map(f => f.slice(f.lastIndexOf('/') + 1)).sort();
  assert.deepEqual(names([root + '/a']), ['1.json', '2.json', '3.txt']);
  assert.deepEqual(names([root + '/a/*.json']), ['1.json']);
  assert.deepEqual(names([root + '/**/*.json']), ['1.json', '2.json']);
  assert.deepEqual(names([root + '/a', '!' + root + '/a/b']), ['1.json']);
  assert.equal(scanPaths([root + '/khong-co']).files, 0);
 } finally { await rm(root, {recursive: true, force: true}); }
});

test('kho: khong con duong nop artifact/release nao bo qua cong quet; vong may don truoc khi luu cache', async () => {
 assert.deepEqual(await lintKho(), []);
 assert.deepEqual(lintUpload('x.yml', '      - uses: actions/upload-artifact@v4\n'), ['x.yml:ARTIFACT_CHUA_QUET_KHOA']);
 assert.deepEqual(lintUpload('x.yml', 'run: gh release upload a b\n'), ['x.yml:RELEASE_CHUA_QUET_KHOA']);
 assert.deepEqual(lintUpload('x.yml', 'run: gh release upload a b\nrun: node scripts/quet-khoa.mjs b\n'), ['x.yml:RELEASE_CHUA_QUET_KHOA']);
 assert.deepEqual(lintUpload('x.yml', 'run: node scripts/quet-khoa.mjs b\nrun: gh release upload a b\n'), []);
 const wf = await readFile('.github/workflows/vong-du-lieu-cloud.yml', 'utf8');
 const clean = wf.indexOf('Don thu muc tam co khoa (truoc khi luu cache)');
 assert.ok(clean > 0 && clean < wf.indexOf('- name: Save loop state'));
 const paths = [...wf.matchAll(/actions\/cache\/(?:restore|save)@v4\s+with:\s+path: \|\n((?:\s{12}\S.*\n)+)/g)].map(m => m[1]);
 assert.equal(paths.length, 2); assert.equal(paths[0], paths[1]); assert.ok(!paths[0].includes('tmp-cloud-private'), 'doi path = mat cache');
});