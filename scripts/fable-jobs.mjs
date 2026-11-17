import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {runTikiCoupons} from './tiki-coupon-job.mjs';
import {runWalletOffersJob} from './wallet-offers-job.mjs';
import {mergeConversions} from './conversions-job.mjs';

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
async function save(file, value) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(file + '.tmp', file);
}

// Called each feed-jobs.ps1 cycle. Offline/custom input never uses the host token or transport.
export async function runFableJobs({root = '.', input, dryRun = true, now = Date.now(), token,
 envFile, fetchImpl = globalThis.fetch, wait} = {}) {
 const results = {}, custom = input !== undefined, offline = dryRun || custom;
 const read = file => optional(resolve(root, file));
 const run = async (key, action) => {
  try { results[key] = await action(); }
  catch { results[key] = {status: 'HELD', reason: 'JOB_INPUT_OR_SOURCE_INVALID'}; }
 };
 await run('conversions', async () => {
  const incoming = custom ? input.conversions : await read('state/inbox/conversions.json');
  if (!incoming) return {status: 'SKIPPED', reason: 'INPUT_MISSING'};
  const previous = custom ? input.previousConversions : await read('state/out/conversions.json');
  const fixture = incoming.fixtureOnly === true || previous?.fixtureOnly === true ||
   [incoming.records, previous?.records].some(rows => Array.isArray(rows) && rows.some(row => row?.fixtureOnly === true || row?.source === 'fixture'));
  if (!offline && fixture) return {status: 'HELD', reason: 'FIXTURE_FORBIDDEN', writes: 0};
  const records = mergeConversions(previous?.records ?? [], incoming.records, new Date(now).toISOString());
  if (records.some(row => typeof row.source !== 'string' || !row.source.trim() ||
      !(Date.parse(row.observed_at) <= now))) throw Error('CONVERSION_SOURCE_REQUIRED');
  if (!offline && records.length) await save(resolve(root, 'state/out/conversions.json'), {records});
  return {status: offline ? 'READY_OFFLINE' : 'READY', records, writes: !offline && records.length ? 1 : 0};
 });
 await run('tikiCoupons', async () => {
  if (offline) return {status: 'SKIPPED', reason: 'OFFLINE_NO_API', writes: 0};
  if (!token && envFile) {
   try { token = /^ACCESSTRADE_API_TOKEN=(.+)$/m.exec(await readFile(envFile, 'utf8'))?.[1]?.trim(); }
   catch { return {status: 'SKIPPED', reason: 'TOKEN_MISSING', writes: 0}; }
  }
  if (!token) return {status: 'SKIPPED', reason: 'TOKEN_MISSING', writes: 0};
  const catalog = await read('state/cloud/snapshot-input.json');
  if (catalog?.fixtureOnly === true || catalog?.catalog?.fixtureOnly === true ||
      catalog?.catalog?.records?.some(row => row?.fixtureOnly === true)) return {status: 'HELD', reason: 'FIXTURE_FORBIDDEN', writes: 0};
  const urls = (catalog?.catalog?.records ?? []).filter(row => row.platform === 'tiki').map(row => row.product_url ?? (() => {
   try { return new URL(row.affiliate_url ?? row.aff_link).searchParams.get('url'); } catch { return null; }
  })()).filter(url => { try { const u = new URL(url); return u.protocol === 'https:' && u.hostname === 'tiki.vn'; } catch { return false; } });
  if (!urls.length) return {status: 'SKIPPED', reason: 'INPUT_MISSING', writes: 0};
  const previous = await read('state/out/tiki-coupons.json');
  const result = await runTikiCoupons({urls, cache: await read('state/out/tiki-coupons-cache.json') ?? {}, token, now, fetchImpl, wait});
  if (result.output.codes.length * 2 < (previous?.codes?.length ?? 0)) return {status: 'HELD', reason: 'SOURCE_COUNT_DROPPED', writes: 0};
  if (result.output.status === 'READY') {
   await save(resolve(root, 'state/out/tiki-coupons.json'), result.output);
   await save(resolve(root, 'state/out/tiki-coupons-cache.json'), result.cache);
  }
  return {status: result.output.status, stats: result.stats, writes: result.output.status === 'READY' ? 1 : 0};
 });
 await run('walletOffers', async () => ({...await runWalletOffersJob({execute: !offline && Boolean(token), dryRun: offline || !token,
   configFile: resolve(root, 'config/wallet-offer-sources.json'), outputFile: resolve(root, 'state/out/wallet-offers.json')}, {now, fetchImpl}),
  ...(!offline && !token ? {reason: 'TOKEN_MISSING'} : {})}));
 return results;
}
