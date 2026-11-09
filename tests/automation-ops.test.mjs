import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pickDeletions, restoreCheck} from '../scripts/backup-tools.mjs';
import {decideAlert, alertTitle} from '../scripts/alert-decide.mjs';
import {buildDailyReport, makeRequest} from '../scripts/daily-report.mjs';
import {notify} from '../scripts/notify-telegram.mjs';
import {lintWorkflow} from '../scripts/lint-workflows.mjs';

const day = n => '2026-11-' + String(n).padStart(2, '0') + 'T00:00:00Z';

test('backup retention keeps the newest eight and ignores other releases', () => {
 const releases = Array.from({length: 11}, (_v, i) => ({tagName: 'backup-2026-10-' + String(10 + i).padStart(2, '0'), createdAt: day(1 + i)}));
 releases.push({tagName: 'v1.0.0', createdAt: day(1)});
 const deleted = pickDeletions(releases, 8);
 assert.equal(deleted.length, 3);
 assert.ok(!deleted.includes('v1.0.0'));
 assert.deepEqual(deleted.sort(), ['backup-2026-10-10', 'backup-2026-10-11', 'backup-2026-10-12']);
 assert.deepEqual(pickDeletions(releases.slice(0, 5), 8), []);
});

test('restore check loads the sample export and counts rows', async () => {
 const result = restoreCheck(await readFile('fixtures/backup/d1-export.sample.sql', 'utf8'));
 assert.equal(result.status, 'PASS');
 assert.deepEqual(result.counts, {data_runs: 2, deal_feed: 1});
});

test('restore check fails on empty or corrupt dumps', async () => {
 assert.equal(restoreCheck('PRAGMA defer_foreign_keys=TRUE;').status, 'FAIL');
 const sql = await readFile('fixtures/backup/d1-export.sample.sql', 'utf8');
 assert.throws(() => restoreCheck(sql.slice(0, sql.length - 40)));
});

test('alert opens after two failures in a row and closes on recovery', () => {
 const f = {conclusion: 'failure'}, s = {conclusion: 'success'}, c = {conclusion: 'cancelled'};
 assert.equal(decideAlert([f, f, s]), 'OPEN');
 assert.equal(decideAlert([f, s, f]), 'NONE');
 assert.equal(decideAlert([s, f, f]), 'CLOSE');
 assert.equal(decideAlert([f, c, f]), 'OPEN');
 assert.equal(decideAlert([c]), 'NONE');
 assert.equal(decideAlert([f]), 'NONE');
 assert.equal(alertTitle('JayT feed jobs\nX'), '[alert] JayT feed jobs X lỗi liên tiếp');
});

test('daily report from fixture is labelled and never a real number', async () => {
 const bundle = JSON.parse((await readFile('fixtures/at-transactions.sample.json', 'utf8')).replace(/^﻿/, ''));
 const report = await buildDailyReport({bundle, day: bundle.day, fixtureOnly: true, now: 0});
 assert.equal(report.fixtureOnly, true);
 assert.equal(report.contract, 'ASSUMED');
 assert.equal(report.status, 'OK');
 assert.equal(report.totals.approved.orders, 2);
 assert.doesNotMatch(JSON.stringify(report), /@|aff_sid"/);
});

test('daily report failure keeps only a fixed code', async () => {
 const request = async () => { throw Error('secret-token-123 leaked in provider text'); };
 const report = await buildDailyReport({day: '2026-11-08', request, now: 0});
 assert.equal(report.status, 'ERROR');
 assert.doesNotMatch(JSON.stringify(report), /secret-token/);
});

test('transport sends the token only to the AccessTrade endpoint', async () => {
 const seen = [];
 const request = makeRequest('tok', async (url, options) => { seen.push({url: String(url), auth: options.headers.Authorization});
  return new Response('{"data":[]}', {status: 200, headers: {'content-type': 'application/json'}}); });
 const response = await request({endpoint: 'https://api.accesstrade.vn/v1/transactions', since: 'a', until: 'b', page: 1, limit: 50, timeout_ms: 1000});
 assert.equal(response.status, 200);
 assert.match(seen[0].url, /^https:\/\/api\.accesstrade\.vn\/v1\/transactions\?/);
 assert.equal(seen[0].auth, 'token tok');
 await assert.rejects(() => request({endpoint: 'https://evil.example/x', page: 1}), /ENDPOINT_FORBIDDEN/);
});

test('telegram stays silent without a channel', async () => {
 let called = false;
 assert.equal((await notify('x', {}, async () => { called = true; })).status, 'NO_CHANNEL');
 assert.equal(called, false);
});

test('lint rejects foreign secrets, literal tokens and git push', () => {
 assert.deepEqual(lintWorkflow('w', 'name: x\non: push\npermissions: {}\njobs: {}\n'), []);
 const bad = lintWorkflow('w', 'name: x\non: push\npermissions: {}\njobs: {}\nrun: git push\n${{ secrets.OTHER }}\n');
 assert.ok(bad.some(e => /GIT_PUSH/.test(e)) && bad.some(e => /SECRET_NOT_ALLOWED:OTHER/.test(e)));
});
