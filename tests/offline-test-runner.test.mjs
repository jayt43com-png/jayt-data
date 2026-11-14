import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {join} from 'node:path';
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
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: assertion fails -> nonzero exit and sandbox removed', async t => {
 const root = await fixture(t, "import assert from 'node:assert/strict'; assert.equal(1, 1);");
 await writeFile(join(root, 'tests/failing.test.cjs'), "require('node:assert/strict').equal(1, 2);");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 1);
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
 const root = await fixture(t, "import test from 'node:test'; for(let i=0;i<20;i++) test('failure '+i, () => {throw Error('fixture');});");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 1);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: parallel workers keep independent caches', async t => {
 const body = "import {readFileSync, writeFileSync} from 'node:fs'; import assert from 'node:assert/strict'; assert.equal(readFileSync('state/cache.json', 'utf8'), 'original'); writeFileSync('state/cache.json', 'changed');";
 const root = await fixture(t, body);
 await writeFile(join(root, 'tests/second.test.mjs'), body);
 await writeFile(join(root, 'tests/third.test.mjs'), body);
 assert.equal(await testOffline({root, stdio: 'ignore'}), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
 assert.deepEqual((await readdir(root)).sort(), ['state', 'tests']);
});

test('offline runner: PowerShell mutex users remain in one serial worker', async t => {
 const root = await fixture(t, "// powershell.exe\nimport {writeFileSync} from 'node:fs'; writeFileSync('state/cache.json', 'first');");
 await writeFile(join(root, 'tests/second.test.mjs'), "// powershell.exe\nimport {readFileSync} from 'node:fs'; import assert from 'node:assert/strict'; assert.equal(readFileSync('state/cache.json', 'utf8'), 'first');");
 assert.equal(await testOffline({root, stdio: 'ignore'}), 0);
 assert.equal(await readFile(join(root, 'state/cache.json'), 'utf8'), 'original');
});
