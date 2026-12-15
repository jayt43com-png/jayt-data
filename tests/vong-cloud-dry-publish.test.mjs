import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {
 createDryPublishQuery,
 isD1WriteSql,
 parseCloudCliArgs,
 resolveSnapshotPublish
} from '../scripts/cloud-feed-jobs.mjs';
import {
 buildSnapshotUpsertSql,
 parsePublishArgs,
 parseWranglerTableInfo,
 publishSnapshotToD1,
 resolveD1DatabaseTarget,
 validateSnapshotObject
} from '../scripts/publish-snapshot-d1.mjs';

const CLOUD_FEED_JOBS_PATH = fileURLToPath(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url));
const WORKFLOW_PATH = fileURLToPath(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url));

test('parseCloudCliArgs accepts --live --local --dry-publish and rejects bare --local', () => {
 assert.deepEqual(
  parseCloudCliArgs(['node', 'scripts/cloud-feed-jobs.mjs', '--live', '--local', '--dry-publish']),
  {mode: '--live', peakLight: false, local: true, dryPublish: true}
 );
 assert.deepEqual(
  parseCloudCliArgs(['node', 'scripts/cloud-feed-jobs.mjs', '--live', '--local']),
  {mode: '--live', peakLight: false, local: true, dryPublish: false}
 );
 assert.throws(
  () => parseCloudCliArgs(['node', 'scripts/cloud-feed-jobs.mjs', '--local']),
  /CLOUD_MODE_REQUIRED/
 );
 assert.throws(
  () => parseCloudCliArgs(['node', 'scripts/cloud-feed-jobs.mjs', '--live', '--unknown-flag']),
  /CLOUD_MODE_REQUIRED/
 );
});

test('--dry-publish blocks all D1 INSERT/UPDATE/DELETE/REPLACE writes (write count = 0) while allowing SELECT', async () => {
 let readCalls = 0;
 let writeCalls = 0;
 const blocked = [];
 const fakeQuery = async (sql, params) => {
  if (/\b(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP)\b/i.test(String(sql))) {
   writeCalls += 1;
   return {ok: true, params};
  }
  readCalls += 1;
  return [{payload: '{"ok":true}'}];
 };

 const dryQuery = createDryPublishQuery(fakeQuery, {
  dryPublish: true,
  onBlocked: sql => blocked.push(sql)
 });

 const rows = await dryQuery('SELECT payload FROM site_snapshot_current WHERE id = 1');
 assert.equal(rows.length, 1);
 assert.equal(readCalls, 1);
 assert.equal(writeCalls, 0);

 const writes = [
  'INSERT OR REPLACE INTO site_snapshot_current (id, payload) VALUES (1, ?)',
  'UPDATE live_deals_multi SET price = 100000 WHERE id = ?',
  'DELETE FROM site_snapshot_current WHERE id = 1',
  '/* lead comment */\nINSERT INTO daily_picks (id) VALUES (1)',
  'WITH cte AS (SELECT 1) UPDATE deals SET active = 0',
  'SELECT 1; INSERT INTO audit_log VALUES (1)'
 ];
 for (const sql of writes) {
  assert.equal(isD1WriteSql(sql), true);
  const res = await dryQuery(sql, ['x']);
  assert.equal(Array.isArray(res), true);
  assert.equal(res.meta?.dryPublish, true);
 }

 assert.equal(writeCalls, 0);
 assert.equal(readCalls, 1);
 assert.equal(blocked.length, writes.length);
 assert.equal(resolveSnapshotPublish(fakeQuery, {dryPublish: true}), null);
 assert.equal(resolveSnapshotPublish(fakeQuery, {dryPublish: false}), fakeQuery);

 const liveQuery = createDryPublishQuery(fakeQuery, {dryPublish: false});
 await liveQuery('INSERT OR REPLACE INTO site_snapshot_current (id, payload) VALUES (1, ?)', ['{}']);
 assert.equal(writeCalls, 1);
});

test('cloud-feed-jobs CLI rejects --local without --live with CLOUD_MODE_REQUIRED', () => {
 const res = spawnSync(process.execPath, [CLOUD_FEED_JOBS_PATH, '--local'], {encoding: 'utf8'});
 assert.notEqual(res.status, 0);
 assert.match(`${res.stdout ?? ''}\n${res.stderr ?? ''}`, /CLOUD_MODE_REQUIRED/);
});

test('publish-snapshot-d1 SQL builder escapes quotes/UTF-8, handles schema columns, no migration DDL', () => {
 const sample = {
  generatedAt: '2026-12-08T06:35:00Z',
  deals: [{title: "Giảm 50% 'đặc biệt' \\ Đà Nẵng", platform: 'tiki'}]
 };
 const validated = validateSnapshotObject(JSON.stringify(sample, null, 2));
 assert.equal(validated.bytes > 0, true);

 const basic = buildSnapshotUpsertSql({
  snapshot: validated.snapshot,
  payloadJson: validated.payloadJson,
  sha256: validated.sha256,
  bytes: validated.bytes,
  columns: null
 });
 assert.deepEqual(basic.columnsUsed, ['id', 'payload']);
 assert.equal(basic.sql.startsWith('INSERT OR REPLACE INTO site_snapshot_current (id, payload) VALUES (1, '), true);
 assert.equal(basic.sql.includes("''đặc biệt''"), true);
 assert.equal(basic.sql.includes('\\\\ Đà Nẵng'), true);
 assert.equal(/^(?:CREATE|ALTER|DROP)\b/i.test(basic.sql), false);

 const probed = parseWranglerTableInfo(
  'warning line\n[{"results":[{"name":"id","notnull":1,"pk":1},{"name":"payload","notnull":1},{"name":"updated_at","notnull":1,"dflt_value":null},{"name":"sha256","notnull":0}],"success":true}]\n'
 );
 const withSchema = buildSnapshotUpsertSql({
  snapshot: validated.snapshot,
  payloadJson: validated.payloadJson,
  sha256: validated.sha256,
  bytes: validated.bytes,
  columns: probed,
  nowIso: '2026-12-08T06:40:00Z'
 });
 assert.deepEqual(withSchema.columnsUsed, ['id', 'payload', 'updated_at', 'sha256']);
 assert.equal(withSchema.sql.includes("'2026-12-08T06:40:00Z'"), true);

 assert.throws(
  () => buildSnapshotUpsertSql({
   snapshot: validated.snapshot,
   payloadJson: validated.payloadJson,
   columns: [
    {name: 'id', notnull: 1, pk: 1},
    {name: 'payload', notnull: 1},
    {name: 'mystery_required', notnull: 1, dflt_value: null}
   ]
  }),
  /D1_SCHEMA_UNSUPPORTED_REQUIRED_COLUMN:mystery_required/
 );

 assert.throws(() => validateSnapshotObject(''), /SNAPSHOT_EMPTY/);
 assert.throws(() => validateSnapshotObject('[]'), /SNAPSHOT_INVALID_ROOT/);
 assert.throws(() => validateSnapshotObject('{}'), /SNAPSHOT_INVALID_ROOT/);
 assert.throws(() => parsePublishArgs(['--table', 'bad;DROP TABLE x']), /PUBLISH_INVALID_TABLE/);
});

test('resolveD1DatabaseTarget prioritizes flag, env, and matching wrangler.toml block', () => {
 const toml = `
[[d1_databases]]
binding = "DB_OTHER"
database_name = "other-db"
database_id = "11111111-1111-1111-1111-111111111111"

[[d1_databases]]
binding = "DB"
database_name = "jayt-prod"
database_id = "e96bd0b5-d582-476b-84bb-be2ab1d2bc7f"
`;
 assert.equal(resolveD1DatabaseTarget({database: 'cli-db', env: {CLOUDFLARE_D1_DATABASE: 'env-db'}, wranglerToml: toml}), 'cli-db');
 assert.equal(resolveD1DatabaseTarget({env: {CLOUDFLARE_D1_DATABASE: 'env-db'}, wranglerToml: toml}), 'env-db');
 assert.equal(resolveD1DatabaseTarget({env: {CLOUDFLARE_DATABASE_ID: 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f'}, wranglerToml: toml}), 'jayt-prod');
 assert.equal(resolveD1DatabaseTarget({env: {}, wranglerToml: toml}), 'other-db');
});

test('publishSnapshotToD1 writes candidate snapshot via wrangler --remote --file and cleans temp SQL', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'jayt-pub-test-'));
 try {
  const snapPath = join(dir, 'site-snapshot.json');
  const snapshotObj = {generatedAt: '2026-12-08T06:35:00Z', deals: [{id: 'd1', platform: 'cellphones'}]};
  await writeFile(snapPath, JSON.stringify(snapshotObj), 'utf8');
  await writeFile(
   join(dir, 'wrangler.toml'),
   '[[d1_databases]]\nbinding = "DB"\ndatabase_name = "jayt-prod"\ndatabase_id = "e96bd0b5-d582-476b-84bb-be2ab1d2bc7f"\n',
   'utf8'
  );

  const calls = [];
  let capturedSqlPath = '';
  let capturedSqlText = '';

  const result = await publishSnapshotToD1({
   snapshotFile: snapPath,
   cwd: dir,
   env: {
    CLOUDFLARE_API_TOKEN: 'secret-token-value',
    CLOUDFLARE_ACCOUNT_ID: 'acc-123',
    CLOUDFLARE_DATABASE_ID: 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f'
   },
   runCmd: (cmd, args) => {
    calls.push({cmd, args});
    if (args.includes('--command')) {
     return {
      status: 0,
      stdout: JSON.stringify([{results: [{name: 'id', notnull: 1, pk: 1}, {name: 'payload', notnull: 1}], success: true}]),
      stderr: ''
     };
    }
    const fileIdx = args.indexOf('--file');
    assert.equal(fileIdx > 0, true);
    assert.equal(args.includes('--remote'), true);
    assert.equal(args.includes('--yes'), true);
    assert.equal(args.includes('jayt-prod'), true);
    capturedSqlPath = args[fileIdx + 1];
    capturedSqlText = readFileSync(capturedSqlPath, 'utf8');
    return {status: 0, stdout: 'Executed 1 command', stderr: ''};
   }
  });

  assert.equal(result.ok, true);
  assert.equal(result.database, 'jayt-prod');
  assert.deepEqual(result.columnsUsed, ['id', 'payload']);
  assert.equal(calls.length, 2);
  assert.equal(capturedSqlText.startsWith('INSERT OR REPLACE INTO site_snapshot_current (id, payload) VALUES (1, '), true);
  assert.equal(capturedSqlText.includes('"platform":"cellphones"'), true);
  assert.equal(existsSync(capturedSqlPath), false);

  await assert.rejects(
   () => publishSnapshotToD1({
    snapshotFile: snapPath,
    cwd: dir,
    env: {},
    runCmd: () => ({status: 0, stdout: '', stderr: ''})
   }),
   /D1_SECRET_MISSING/
  );

  await assert.rejects(
   () => publishSnapshotToD1({
    snapshotFile: snapPath,
    cwd: dir,
    skipSchemaProbe: true,
    env: {CLOUDFLARE_API_TOKEN: 'tok-redact-me', CLOUDFLARE_ACCOUNT_ID: 'acc-123'},
    runCmd: () => ({status: 1, stdout: '', stderr: 'failed with tok-redact-me'})
   }),
   err => {
    assert.match(err.message, /D1_PUBLISH_FAILED/);
    assert.equal(err.message.includes('tok-redact-me'), false);
    return true;
   }
  );
 } finally {
  await rm(dir, {recursive: true, force: true});
 }
});

test('workflow vong-du-lieu-cloud.yml uses single --dry-publish candidate + AT_DEEP_DEALS=1 + publish-snapshot-d1', async () => {
 const yml = await readFile(WORKFLOW_PATH, 'utf8');
 assert.match(yml, /cron:\s*'35 \*\/2 \* \* \*'/);
 assert.match(yml, /AT_DEEP_DEALS:\s*'1'/);
 assert.match(yml, /cloud-feed-jobs\.mjs --live --local --dry-publish/);
 assert.doesNotMatch(yml, /cloud-feed-jobs\.mjs --local\b/);
 assert.equal((yml.match(/cloud-feed-jobs\.mjs/g) ?? []).length, 1);
 assert.match(yml, /scripts\/publish-snapshot-d1\.mjs/);
 assert.doesNotMatch(yml, /Fetch at-scan and run at-deep-deals-job/);
 assert.match(yml, /vong-cloud-gate\.mjs compare/);
 assert.match(yml, /vong-cloud-last\.json/);
});

test('15/12: bo kiem cong ghi chay o dau vong (truoc khi lay nguon) va van chay lai ngay truoc buoc ghi goi', async () => {
  const {readFileSync: doc, existsSync: co} = await import('node:fs');
  const y = doc('.github/workflows/vong-du-lieu-cloud.yml', 'utf8');
  const vt = s => y.indexOf('- name: ' + s);
  const dau = vt('Kiem ma dau vong'), nguon = vt('Feeds ('), dung = vt('Build candidate snapshot'), cong = vt('Kiem cong ghi goi truoc khi ghi'), ghi = vt('Publish approved candidate snapshot');
  assert.ok(dau > 0 && dau < nguon && nguon < dung && dung < cong && cong < ghi);
  assert.equal(y.split('node --test $CONG_GHI').length, 3);
  assert.equal(/continue-on-error|\|\| true/.test(y.slice(dau, y.indexOf('- name: ', dau + 10))), false);
  const ds = y.match(/CONG_GHI: (.+)/)[1].trim().split(' ');
  assert.ok(ds.length >= 10); for (const f of ds) assert.ok(co(f), f);
});
