import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {countVisibleDealsByPlatform, comparePlatformCounts} from '../scripts/vong-cloud-gate.mjs';
import {parsePublishArgs, publishSnapshotToD1} from '../scripts/publish-snapshot-d1.mjs';
import {SNAPSHOT_WRITE} from '../lib/snapshot-store.mjs';

const WORKFLOW_PATH = fileURLToPath(new URL('../.github/workflows/vong-du-lieu-cloud.yml', import.meta.url));
const BUILD_SNAPSHOT_PATH = fileURLToPath(new URL('../scripts/build-snapshot.mjs', import.meta.url));
const CLOUD_FEED_PATH = fileURLToPath(new URL('../scripts/cloud-feed-jobs.mjs', import.meta.url));

test('TDD: vong-cloud-gate đọc được kệ shelves[id=deals] trên cả snapshot trần lẫn gói bọc D1 {snapshot,routes,resolver}', () => {
  const bareSnap = {
    schema: 'site-snapshot-v1',
    generatedAt: '2026-12-08T06:00:00Z',
    shelves: [
      {
        id: 'deals',
        items: [
          {id: 't1', platform: 'tiki', status: 'AVAILABLE'},
          {id: 't2', platform: 'tiki', status: 'AVAILABLE'},
          {id: 's1', platform: 'shopee', status: 'AVAILABLE'},
          {id: 's-hidden', platform: 'shopee', status: 'EXPIRED'},
          {id: 'l1', platform: 'lazada', status: 'AVAILABLE'}
        ]
      },
      {
        id: 'vouchers-shopee',
        items: [{id: 'v1', platform: 'shopee', status: 'AVAILABLE'}]
      }
    ]
  };
  const d1Envelope = {
    snapshot: bareSnap,
    routes: [{goPath: '/go/snapshot-111111111111111111111111', destination_url: 'https://go.isclix.com/x'}],
    resolver: {links: []}
  };

  assert.deepEqual(countVisibleDealsByPlatform(bareSnap), {tiki: 2, shopee: 1, lazada: 1});
  assert.deepEqual(countVisibleDealsByPlatform(d1Envelope), {tiki: 2, shopee: 1, lazada: 1});
  const cmp = comparePlatformCounts(countVisibleDealsByPlatform(d1Envelope), {tiki: 2, shopee: 0, lazada: 1});
  assert.equal(cmp.allow_publish, false);
  assert.deepEqual(cmp.blocked_platforms, ['shopee']);
});

test('TDD: publish-snapshot-d1 --require-envelope chặn snapshot trần (tránh xóa routes/resolver/input) và dùng SNAPSHOT_WRITE qua d1-api', async () => {
  const args = parsePublishArgs(['--snapshot', 'state/cloud/site-snapshot-d1-payload.json', '--require-envelope', '--transport', 'd1-api']);
  assert.equal(args.requireEnvelope, true);
  assert.equal(args.transport, 'd1-api');

  const dir = await mkdtemp(join(tmpdir(), 'jayt-pub-parity-'));
  try {
    const barePath = join(dir, 'bare.json');
    await writeFile(barePath, JSON.stringify({schema: 'site-snapshot-v1', generatedAt: '2026-12-08T06:35:00Z', shelves: []}), 'utf8');
    await writeFile(
      join(dir, 'wrangler.toml'),
      '[[d1_databases]]\nbinding = "DB"\ndatabase_name = "jayt-data"\ndatabase_id = "e96bd0b5-d582-476b-84bb-be2ab1d2bc7f"\n',
      'utf8'
    );

    await assert.rejects(
      () => publishSnapshotToD1({snapshotFile: barePath, cwd: dir, requireEnvelope: true, dryRun: true}),
      /D1_ENVELOPE_REQUIRED/
    );

    const envPath = join(dir, 'envelope.json');
    const envelopeObj = {
      snapshot: {schema: 'site-snapshot-v1', generatedAt: '2026-12-08T06:35:00Z', shelves: [{id: 'deals', items: []}]},
      routes: [{goPath: '/go/snapshot-aaaaaaaaaaaaaaaaaaaaaaaa', destination_url: 'https://go.isclix.com/a'}],
      resolver: {links: []},
      input: {linksFromResolver: true}
    };
    await writeFile(envPath, JSON.stringify(envelopeObj), 'utf8');

    const sqlCalls = [];
    const fakeQuery = async (sql, params = []) => {
      sqlCalls.push({sql, params});
      return {results: [], meta: {changes: 1}};
    };

    const res = await publishSnapshotToD1({
      snapshotFile: envPath,
      cwd: dir,
      requireEnvelope: true,
      transport: 'd1-api',
      queryFn: fakeQuery,
      env: {
        CLOUDFLARE_API_TOKEN: 'tok',
        CLOUDFLARE_ACCOUNT_ID: '0123456789abcdef0123456789abcdef',
        CLOUDFLARE_DATABASE_ID: 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f'
      }
    });

    assert.equal(res.ok, true);
    assert.equal(res.transport, 'd1-api');
    assert.equal(res.routesCount, 1);
    // 11/12 TĐH P0: cổng chung đọc dòng đang chạy trước khi ghi
    assert.equal(sqlCalls.length, 2);
    assert.match(sqlCalls[0].sql, /^SELECT payload FROM site_snapshot_current/);
    assert.equal(sqlCalls[1].sql, SNAPSHOT_WRITE);
    assert.equal(sqlCalls[1].params[0], '2026-12-08T06:35:00Z');
    assert.deepEqual(JSON.parse(sqlCalls[1].params[1]), envelopeObj);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('TDD: build-snapshot + cloud-feed-jobs xuất gói bọc D1 đầy đủ khi --dry-publish và workflow nối đúng tệp + cờ', async () => {
  const [buildSrc, cloudSrc, yml] = await Promise.all([
    readFile(BUILD_SNAPSHOT_PATH, 'utf8'),
    readFile(CLOUD_FEED_PATH, 'utf8'),
    readFile(WORKFLOW_PATH, 'utf8')
  ]);
  assert.match(buildSrc, /d1PayloadOutputFile/);
  assert.match(cloudSrc, /site-snapshot-d1-payload\.json/);
  assert.match(yml, /site-snapshot-d1-payload\.json/);
  assert.match(yml, /--require-envelope/);
  assert.match(yml, /--transport d1-api/);
  assert.match(yml, /dry_run_candidate/);
});

test('countVisibleDealsByPlatform: bo mon do d1-enrich chen (added_by / coupon_ids) khi so', () => {
  const snap = {shelves: [{id: 'deals', items: [
    {id: 'a', platform: 'lazada', coupon_ids: ['v1']}, {id: 'b', platform: 'lazada', added_by: 'd1-enrich'},
    {id: 'c', platform: 'cellphones'}, {id: 'd', platform: 'tiki'}]}]};
  const c = countVisibleDealsByPlatform(snap);
  assert.equal(c.lazada || 0, 0); assert.equal(c.cellphones, 1); assert.equal(c.tiki, 1);
});
