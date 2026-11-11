import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, readdir, rm} from 'node:fs/promises';
import {join, resolve, sep} from 'node:path';
import {tmpdir} from 'node:os';
import {latestPagesJournal} from '../scripts/latest-pages-journal.mjs';
import {buildDashboard} from '../scripts/build-dashboard.mjs';

const production = {schema: 'jayt-pages-rollback-v1', mode: 'production', status: 'ROLLED_BACK',
 beforeSha: 'a'.repeat(40), afterSha: 'b'.repeat(40), telegram: 'SENT'};

async function fixture(pages, artifacts, check) {
 const root = await mkdtemp(join(tmpdir(), 'jayt-journal-test-'));
 const downloaded = [], dirs = [], requested = [];
 const execute = async (file, args) => {
  assert.equal(file, 'gh');
  if (args[0] === 'api') {
   const page = Number(new URL('https://github.test/' + args[1]).searchParams.get('page'));
   requested.push(page);
   return {stdout: JSON.stringify({workflow_runs: pages[page - 1] ?? []})};
  }
  assert.deepEqual(args.slice(0, 2), ['run', 'download']);
  const id = Number(args[2]), dir = args.at(-1);
  downloaded.push(id); dirs.push(dir);
  if (!(id in artifacts)) throw Error('artifact expired');
  const artifactDir = join(dir, 'pages-rollback-' + id);
  await mkdir(artifactDir, {recursive: true});
  await writeFile(join(artifactDir, 'pages-rollback.json'), JSON.stringify(artifacts[id]));
  return {stdout: ''};
 };
 try {
  await check({root, outDir: join(root, 'dl/rollback'), execute, downloaded, requested});
  for (const dir of dirs) await assert.rejects(readdir(dir), {code: 'ENOENT'});
 } finally {
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep));
  await rm(root, {recursive: true, force: true});
 }
}

test('feed refresh preserves production rollback through newer SKIPPED, drill and expired artifacts', async () => {
 const runs = [6, 5, 4, 3, 2, 1].map(id => ({id, event: id === 5 ? 'workflow_dispatch' : 'deployment_status'}));
 await fixture([runs], {
  6: {...production, status: 'SKIPPED'}, 4: {...production, mode: 'drill'},
  2: production, 1: {...production, status: 'PASS'}
 }, async ({root, outDir, execute, downloaded}) => {
  assert.equal(await latestPagesJournal({outDir, execute}), 2);
  assert.deepEqual(downloaded, [6, 4, 3, 2]);
  assert.deepEqual(JSON.parse(await readFile(join(outDir, 'pages-rollback.json'), 'utf8')), production);
  const {data} = await buildDashboard({inputDir: join(root, 'dl'), stateDir: root, outDir: join(root, 'site'), now: 0});
  assert.equal(data.pages.status, 'ROLLED_BACK');
  assert.equal(data.pages.beforeSha, production.beforeSha);
  assert.equal(data.pages.afterSha, production.afterSha);
 });
});

test('selection paginates beyond a full page of skipped deployments', async () => {
 const skipped = Array.from({length: 100}, (_, n) => ({id: 200 - n, event: 'deployment_status'}));
 const artifacts = Object.fromEntries(skipped.map(item => [item.id, {...production, status: 'SKIPPED'}]));
 await fixture([skipped, [{id: 100, event: 'deployment_status'}]], {...artifacts, 100: production},
  async ({outDir, execute, requested}) => {
   assert.equal(await latestPagesJournal({outDir, execute}), 100);
   assert.deepEqual(requested, [1, 2]);
  });
});

test('no production evidence produces no rollback input rather than publishing SKIPPED', async () => {
 await fixture([[{id: 2, event: 'deployment_status'}, {id: 1, event: 'deployment_status'}]],
  {2: {...production, status: 'SKIPPED'}, 1: {...production, mode: 'drill'}}, async ({outDir, execute}) => {
   assert.equal(await latestPagesJournal({outDir, execute}), null);
   await assert.rejects(readFile(join(outDir, 'pages-rollback.json')), {code: 'ENOENT'});
  });
});
