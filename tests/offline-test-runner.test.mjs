import test from 'node:test';
import assert from 'node:assert/strict';
import {copyFile, mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {testOffline} from '../scripts/test-offline.mjs';

test('offline runner: scheduled purchase workflow -> exported runner called before live measurement', async () => {
 const workflow = await readFile(new URL('../.github/workflows/purchase-latency.yml', import.meta.url), 'utf8');
 for (const command of ['node --check qa/studio-gate.mjs', 'node --check qa/smoke.mjs', 'node --test tests/studio-gate.test.mjs', 'node --test tests/ui-string-lint.test.mjs']) {
  assert.ok(workflow.indexOf(command) >= 0 && workflow.indexOf(command) < workflow.indexOf('await testOffline()'), command);
 }
 assert.match(workflow, /import \{testOffline\} from '\.\/scripts\/test-offline\.mjs'; process\.exitCode = await testOffline\(\);/);
 assert.ok(workflow.indexOf('await testOffline()') < workflow.indexOf('node scripts/do-duong-mua.cjs --live'));
});

async function fixture(t, body) {
 const root = await mkdtemp(new URL('../.tmp-runner-contract-', import.meta.url));
 t.after(() => rm(root, {recursive: true, force: true}));
 await mkdir(join(root, 'tests'));
 await mkdir(join(root, 'state'));
 await writeFile(join(root, 'state/cache.json'), 'original');
 await writeFile(join(root, 'tests/fixture.test.mjs'), body);
 return root;
}

test('offline runner: passing test writes a cache -> source bytes preserved', async t => {
 const root = await fixture(t, "import {writeFileSync} from 'node:fs'; writeFileSync('state/cache.json', 'changed');");
 await writeFile(join(root, 'tests/commonjs.test.cjs'), "require('node:fs').writeFileSync('state/commonjs.json', 'executed');");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual(await readdir(join(root, 'state')), ['cache.json']);
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: assertion fails -> nonzero exit and sandbox removed', async t => {
 const root = await fixture(t, "import {writeFileSync} from 'node:fs'; writeFileSync('state/generated.json', 'fixture'); writeFileSync('generated.tmp', 'fixture');");
 await writeFile(join(root, 'tests/failing.test.cjs'), "require('node:assert/strict').equal(1, 2);");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 1);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual(await readdir(join(root, 'state')), ['cache.json']);
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: nested temporary checkout -> excluded from test copy', async t => {
 const root = await fixture(t, "import {existsSync} from 'node:fs'; import assert from 'node:assert/strict'; assert.equal(existsSync('.tmp-old'), false);");
 await mkdir(join(root, '.tmp-old'));
 await writeFile(join(root, '.tmp-old/keep'), 'source');
 assert.equal(await testOffline({root, stdio: 'ignore'}), 0);
 assert.equal(await readFile(join(root, '.tmp-old/keep'), 'utf8'), 'source');
});

test('offline runner: twenty failing cases -> failure propagates without changing source state', async t => {
 const root = await fixture(t, "import test from 'node:test'; import {writeFileSync} from 'node:fs'; for(let i=0;i<20;i++) test('failure '+i, () => {writeFileSync('state/generated-'+i+'.json', 'fixture'); throw Error('fixture');});");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 1);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual(await readdir(join(root, 'state')), ['cache.json']);
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: parallel workers keep independent caches', async t => {
 const body = "import {readFileSync, writeFileSync} from 'node:fs'; import assert from 'node:assert/strict'; assert.equal(readFileSync('state/cache.json', 'utf8'), 'original'); writeFileSync('state/cache.json', 'changed'); writeFileSync('state/generated.json', 'fixture');";
 const root = await fixture(t, body);
 await writeFile(join(root, 'tests/second.test.mjs'), body);
 await writeFile(join(root, 'tests/third.test.mjs'), body);
 assert.equal(await testOffline({root, stdio: 'ignore'}), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual(await readdir(join(root, 'state')), ['cache.json']);
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: PowerShell mutex users remain in one serial worker', async t => {
 const root = await fixture(t, "// powershell.exe\nimport {writeFileSync} from 'node:fs'; writeFileSync('state/cache.json', 'first');");
 await writeFile(join(root, 'tests/second.test.mjs'), "// powershell.exe\nimport {readFileSync} from 'node:fs'; import assert from 'node:assert/strict'; assert.equal(readFileSync('state/cache.json', 'utf8'), 'first');");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
});

test('legacy CI: four offline commands -> syntax checks and both suites execute successfully', async () => {
 const workflow = await readFile(new URL('../.github/workflows/ci-v2-272.yml', import.meta.url), 'utf8');
 const commands = workflow.split('\n').map(line => line.trim().replace(/^run: /, '')).filter(line => /^node --(?:check|test) /.test(line));
 assert.deepEqual(commands, [
  'node --check qa/studio-gate.mjs', 'node --check qa/smoke.mjs',
  'node --test tests/studio-gate.test.mjs', 'node --test tests/ui-string-lint.test.mjs'
 ]);
 const env = {...process.env};
 delete env.NODE_TEST_CONTEXT;
 for (const command of commands) {
  const args = command.split(' ').slice(1);
  if (args[0] === '--test') args.splice(1, 0, '--test-reporter=tap');
  const run = spawnSync(process.execPath, args, {encoding: 'utf8', env, timeout: 30000});
  assert.equal(run.status, 0, command + '\n' + run.stdout + run.stderr);
  if (command.startsWith('node --test ')) {
   assert.match(run.stdout, /# tests [1-9]\d*/);
   assert.match(run.stdout, /# fail 0\b/);
   assert.match(run.stdout, /# skipped 0\b/);
  }
 }
});

test('offline runner: no matching tests -> nonzero exit and sandbox removed', async t => {
 const root = await fixture(t, "throw Error('must not run');");
 assert.equal(await testOffline({root, pattern: 'tests/missing-*.test.*', stdio: 'ignore'}), 1);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: bỏ dọn bản sao -> kiểm tra tệp phụ bắt được lỗi', async t => {
 const root = await fixture(t, "import {writeFileSync} from 'node:fs'; writeFileSync('state/generated.json', 'fixture');");
 const source = await readFile(new URL('../scripts/test-offline.mjs', import.meta.url), 'utf8');
 const mutated = source.replace('await rm(sandbox, {recursive: true, force: true});', '');
 assert.notEqual(mutated, source);
 const copy = await import(`data:text/javascript;base64,${Buffer.from(mutated).toString('base64')}`);
 assert.equal(await copy.testOffline({root, stdio: 'ignore'}), 0);
 const awaitedEntries = (await readdir(root)).sort();
 assert.throws(() => assert.deepEqual(awaitedEntries, ['state', 'tests']), {code: 'ERR_ASSERTION'});
});

async function runCli(root) {
 await mkdir(join(root, 'scripts'));
 await copyFile(new URL('../scripts/test-offline.mjs', import.meta.url), join(root, 'scripts/test-offline.mjs'));
 const env = {...process.env};
 delete env.NODE_TEST_CONTEXT;
 return spawnSync(process.execPath, ['scripts/test-offline.mjs'], {cwd: root, encoding: 'utf8', env, timeout: 30000});
}

test('offline CLI: one passing case -> one test executed without changing source cache', async t => {
 const root = await fixture(t, "import test from 'node:test'; import {writeFileSync} from 'node:fs'; test('executed', () => writeFileSync('state/cache.json', 'changed'));");
 const run = await runCli(root);
 assert.equal(run.status, 0, run.stdout + run.stderr);
 assert.match(run.stdout, /# tests 1\b/);
 assert.match(run.stdout, /# pass 1\b/);
 assert.match(run.stdout, /# skipped 0\b/);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});

test('offline CLI: empty test selection -> nonzero exit instead of empty PASS', async t => {
 const root = await fixture(t, '');
 await rm(join(root, 'tests/fixture.test.mjs'));
 const run = await runCli(root);
 assert.equal(run.status, 1, run.stdout + run.stderr);
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});

test('offline CLI: one broken condition among twenty cases -> twenty executed and failure propagated', async t => {
 const root = await fixture(t, "import test from 'node:test'; import assert from 'node:assert/strict'; for(let i=0;i<20;i++) test('case '+i, () => assert.equal(i === 19 ? 2 : 1, 1));");
 const run = await runCli(root);
 assert.equal(run.status, 1, run.stdout + run.stderr);
 assert.match(run.stdout, /# tests 20\b/);
 assert.match(run.stdout, /# pass 19\b/);
 assert.match(run.stdout, /# fail 1\b/);
 assert.match(run.stdout, /# skipped 0\b/);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});

test('offline CLI: tệp lồng có dấu và hai định dạng -> chạy đủ test, bỏ tệp không khớp', async t => {
 const root = await fixture(t, "import test from 'node:test'; test('root case', () => {});");
 const nested = join(root, 'tests/nhóm kiểm thử');
 await mkdir(nested);
 await writeFile(join(nested, 'có dấu.test.mjs'), "import test from 'node:test'; test('nested ESM', () => {});");
 await writeFile(join(nested, 'có dấu.test.cjs'), "require('node:test')('nested CommonJS', () => {});");
 await writeFile(join(nested, 'helper.mjs'), "throw Error('must not run');");
 const run = await runCli(root);
 assert.equal(run.status, 0, run.stdout + run.stderr);
 const count = label => [...run.stdout.matchAll(new RegExp(`# ${label} (\\d+)\\b`, 'g'))].reduce((sum, match) => sum + Number(match[1]), 0);
 assert.equal(count('tests'), 3);
 assert.equal(count('pass'), 3);
 assert.equal(count('fail'), 0);
 assert.equal(count('skipped'), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});

test('offline CLI: lỗi cú pháp -> trả lỗi, vẫn chạy tệp hợp lệ và dọn bản sao', async t => {
 const root = await fixture(t, "import test from 'node:test'; test('healthy syntax sibling', () => {});");
 await writeFile(join(root, 'tests/broken.test.mjs'), 'const broken = ;');
 const run = await runCli(root);
 assert.equal(run.status, 1, run.stdout + run.stderr);
 assert.match(run.stdout, /SyntaxError/);
 assert.match(run.stdout, /^ok \d+ - healthy syntax sibling$/m);
 assert.match(run.stdout, /# fail 1\b/);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});

test('offline CLI: thiếu module -> trả lỗi, vẫn chạy tệp hợp lệ và dọn bản sao', async t => {
 const root = await fixture(t, "import test from 'node:test'; test('healthy import sibling', () => {});");
 await writeFile(join(root, 'tests/broken.test.mjs'), "import './missing.mjs';");
 const run = await runCli(root);
 assert.equal(run.status, 1, run.stdout + run.stderr);
 assert.match(run.stdout, /ERR_MODULE_NOT_FOUND/);
 assert.match(run.stdout, /^ok \d+ - healthy import sibling$/m);
 assert.match(run.stdout, /# fail 1\b/);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});

test('offline CLI: hai mươi tệp lỗi -> chạy hết cả tệp hợp lệ, trả lỗi và dọn bản sao', async t => {
 const root = await fixture(t, "import test from 'node:test'; test('healthy load sibling', () => {});");
 for (let i = 0; i < 20; i++) {
  await writeFile(join(root, `tests/failing-${i}.test.mjs`), "import test from 'node:test'; test('broken case', () => {throw Error('fixture');});");
 }
 const run = await runCli(root);
 assert.equal(run.status, 1, run.stdout + run.stderr);
 assert.match(run.stdout, /^ok \d+ - healthy load sibling$/m);
 const count = label => [...run.stdout.matchAll(new RegExp(`# ${label} (\\d+)\\b`, 'g'))].reduce((sum, match) => sum + Number(match[1]), 0);
 assert.equal(count('tests'), 21);
 assert.equal(count('pass'), 1);
 assert.equal(count('fail'), 20);
 assert.equal(count('skipped'), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['scripts', 'state', 'tests']);
});
