import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {CAMPAIGN_STATUS_SCHEMA, readCampaignStatus, campaignStatusReason} from '../lib/partner-campaign-status.mjs';

const sample = JSON.parse(await readFile(new URL('../fixtures/partner-offers.sample.json', import.meta.url), 'utf8'));
const campaign = sample.campaigns.data[0];
const domain = 'highlandscoffee.com.vn';
const status = () => structuredClone(sample.campaignStatus);
const checked = Date.parse(status().campaigns[0].checked_at);
const reason = (file, now = checked) => campaignStatusReason(file, campaign, domain, {now, fixtureOnly: true});

async function mutant(before, after) {
 const url = new URL('../lib/partner-campaign-status.mjs', import.meta.url);
 let source = await readFile(url, 'utf8');
 assert.ok(source.includes(before), 'mutation target must exist');
 source = source.replace(before, after).replace(/from '(\.\.?\/[^']+)'/g,
  (_, path) => `from '${new URL(path, url).href}'`).replaceAll('import.meta.url', JSON.stringify(url.href));
 return import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
}

test('readCampaignStatus: JSON values and BOM -> exact parsed value', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'campaign-status-'));
 try {
  const file = join(dir, 'status.json');
  for (const value of [null, 0, -1, Number.MAX_SAFE_INTEGER, '', [], {ok: true}]) {
   await writeFile(file, `\uFEFF${JSON.stringify(value)}`);
   assert.deepEqual(await readCampaignStatus(file), value);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('readCampaignStatus: missing, empty and malformed files -> null', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'campaign-status-'));
 try {
  const file = join(dir, 'status.json');
  assert.equal(await readCampaignStatus(file), null);
  for (const text of ['', '{']) {
   await writeFile(file, text);
   assert.equal(await readCampaignStatus(file), null);
  }
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('readCampaignStatus: wrong argument and directory -> error propagates', async () => {
 await assert.rejects(readCampaignStatus(null), {code: 'ERR_INVALID_ARG_TYPE'});
 const dir = await mkdtemp(join(tmpdir(), 'campaign-status-'));
 try { await assert.rejects(readCampaignStatus(dir)); }
 finally { await rm(dir, {recursive: true, force: true}); }
});

test('readCampaignStatus: mutation removing syntax-error fallback -> assertion catches it', async () => {
 const changed = await mutant('error instanceof SyntaxError', 'false');
 const dir = await mkdtemp(join(tmpdir(), 'campaign-status-'));
 try {
  const file = join(dir, 'invalid.json');
  await writeFile(file, '{');
  await assert.rejects(async () => assert.equal(await changed.readCampaignStatus(file), null), SyntaxError);
 } finally { await rm(dir, {recursive: true, force: true}); }
});

test('campaignStatusReason: valid fixture and fixture restriction -> correct reason', () => {
 assert.equal(reason(status()), null);
 assert.equal(campaignStatusReason(status(), campaign, domain, {now: checked}), 'CAMPAIGN_STATUS_FIXTURE');
});

test('campaignStatusReason: empty, null, numeric and malformed input -> missing', () => {
 for (const value of [null, '', 0, -1, Number.MAX_SAFE_INTEGER, {}, {schema: CAMPAIGN_STATUS_SCHEMA, fixtureOnly: false, campaigns: null}]) {
  assert.equal(reason(value), 'CAMPAIGN_STATUS_MISSING');
 }
});

test('campaignStatusReason: missing, duplicated, unapproved and invalid sample -> specific reason', () => {
 const empty = status(); empty.campaigns = [];
 assert.equal(reason(empty), 'CAMPAIGN_STATUS_MISSING_OR_DUPLICATE');
 const duplicate = status(); duplicate.campaigns.push(structuredClone(duplicate.campaigns[0]));
 assert.equal(reason(duplicate), 'CAMPAIGN_STATUS_MISSING_OR_DUPLICATE');
 const pending = status(); pending.campaigns[0].status = 'pending';
 assert.equal(reason(pending), 'CAMPAIGN_STATUS_NOT_APPROVED');
 const invalid = status(); invalid.campaigns[0].domain = '';
 assert.equal(reason(invalid), 'CAMPAIGN_SAMPLE_LINK_UNVERIFIED');
});

test('campaignStatusReason: time boundaries and invalid values -> freshness enforced', () => {
 assert.equal(reason(status(), checked - 1), 'CAMPAIGN_STATUS_STALE');
 assert.equal(reason(status(), checked + 24 * 3600000 - 1), null);
 assert.equal(reason(status(), checked + 24 * 3600000), 'CAMPAIGN_STATUS_STALE');
 for (const now of [0, -1, Number.MAX_SAFE_INTEGER]) assert.equal(reason(status(), now), 'CAMPAIGN_STATUS_STALE');
 for (const value of ['', null, 0, -1, Number.MAX_SAFE_INTEGER]) {
  const input = status(); input.campaigns[0].checked_at = value;
  assert.equal(reason(input), 'CAMPAIGN_STATUS_STALE');
 }
});

test('campaignStatusReason: mutation allowing exactly 24 hours -> assertion catches it', async () => {
 const changed = await mutant('now - checked < 24 * 3600000', 'now - checked <= 24 * 3600000');
 assert.throws(() => assert.equal(changed.campaignStatusReason(status(), campaign, domain,
  {now: checked + 24 * 3600000, fixtureOnly: true}), 'CAMPAIGN_STATUS_STALE'), assert.AssertionError);
});
