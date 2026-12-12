import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

test('scheduled feed creates the voucher expiry artifact from actual coupon output', async t => {
 const root = fileURLToPath(new URL('../', import.meta.url));
 const workflow = await readFile(new URL('../.github/workflows/feed-jobs.yml', import.meta.url), 'utf8');
 assert.match(workflow, /schedule:\s*\n[\s\S]*?cron:/);
 const steps = workflow.split(/(?=^      - name:)/m);
 const index = steps.findIndex(step => step.includes('run: node scripts/voucher-expiry-histogram.mjs'));
 assert.ok(index > 0);
 assert.match(steps[index - 1], /run: node scripts\/cloud-feed-jobs.mjs --live/);
 assert.match(steps[index], /if: env.FIXTURES != 'true' && steps.collect.outcome == 'success'/);
 const upload = steps.find(step => step.includes('name: Keep logs, state and outbox for every run'));
 assert.match(upload, /if: always\(\)/);
 assert.match(upload, /uses: \.\/(?:v2\/jayt-data\/)?\.github\/actions\/nop-artifact/);
 assert.match(upload, /^            state\/out\/voucher-expiry-histogram.json$/m);

 const directory = await mkdtemp(join(tmpdir(), 'voucher-expiry-wiring-'));
 t.after(() => rm(directory, {recursive: true, force: true}));
 const outputFile = join(directory, 'voucher-expiry-histogram.json');
 const command = steps[index].match(/run: node (.+)/)[1].trim().split(/\s+/);
 const result = spawnSync(process.execPath, [...command, '--output', outputFile], {cwd: root, encoding: 'utf8'});
 assert.equal(result.status, 0, result.stderr);
 const report = JSON.parse(await readFile(outputFile, 'utf8'));
 assert.deepEqual(report, JSON.parse(result.stdout));
 assert.equal(report.status, 'OK');
 assert.ok(report.input_files.includes('coupons-optimized.json'));
 for (const [platform, stats] of Object.entries(report.per_marketplace)) {
  console.log(`${platform}: total=${stats.total} expired=${stats.expired} missing_expiry=${stats.missing_expiry}`);
 }
});
