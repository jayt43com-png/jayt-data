import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {collectMarketplaceCoupons} from './marketplace-coupon-job.mjs';
import {projectDanangVenues} from '../lib/danang-venues.mjs';
import {sourceTime} from '../lib/data-window.mjs';

export function collectD5Data(input = {}, {now = Date.now()} = {}) {
 const coupons = ['coupon-lazada', 'coupon-tiktokshop', 'coupon-freeship'].map(job => collectMarketplaceCoupons(input, {job, now}));
 const venues = projectDanangVenues(input.venues ?? {venues: []}, {now});
 const sources = coupons.map(result => ({job: result.job, status: result.status, label: result.label, candidates: result.records.length,
  rejected: result.held.length, publication: result.publication, reason: result.reason}));
 sources.push({job: 'dn-menu-prices', status: venues.prices ? 'READY_OFFLINE' : 'MISSING', label: venues.prices ? 'Có dữ liệu nguồn' : 'chưa có', candidates: venues.prices},
  {job: 'dn-opening-hours', status: venues.hours ? 'READY_OFFLINE' : 'MISSING', label: venues.hours ? 'Có dữ liệu nguồn' : 'chưa có', candidates: venues.hours});
 const fixtureOnly = input.fixtureOnly === true || coupons.some(result => result.fixtureOnly) || venues.fixtureOnly;
 const couponCount = coupons.reduce((sum, result) => sum + result.records.length, 0);
 return {schema: 'jayt-d5-data-v1', item: 'V2-248', prepared_at: new Date(now).toISOString(), mode: 'DRY_RUN', writes: 0,
  fixtureOnly, publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', coupons, venues,
  opc: {status: sources.some(source => source.status === 'MISSING') ? 'MISSING_DATA' : 'READY_OFFLINE', sources,
   honestyGate: couponCount ? coupons.every(result => result.honestyGate.status === 'PASS') ? 'PASS' : 'FAIL' : 'NO_DATA',
   affiliateGate: couponCount ? coupons.every(result => result.affiliateGate.status === 'PASS') ? 'PASS' : 'FAIL' : 'NO_DATA',
   redirectVerification: 'NOT_CHECKED_OFFLINE'}};
}
async function optional(file, json = true) {
 try { const value = await readFile(file, 'utf8'); return json ? JSON.parse(value.replace(/^\uFEFF/, '')) : value; }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
export async function runD5DataJob({inputFile, statusFile, now = Date.now()} = {}) {
 const input = inputFile ? JSON.parse(await readFile(inputFile, 'utf8')) : {
  accessTrade: await optional(new URL('../state/inbox/coupons-accesstrade.json', import.meta.url)),
  lazAffiliateCsv: await optional(new URL('../state/inbox/lazaffiliate-coupons.csv', import.meta.url), false),
  venues: await optional(new URL('../state/editorial/dn-venues.json', import.meta.url))
 };
 const result = collectD5Data(input, {now});
 if (statusFile) await writeFile(statusFile, JSON.stringify({schema: result.schema, item: result.item, prepared_at: result.prepared_at,
  mode: result.mode, writes: 0, fixtureOnly: result.fixtureOnly, publication: result.publication, ...result.opc}, null, 1) + '\n');
 return result;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--input': 'inputFile', '--status-file': 'statusFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('D5_ARGUMENT_INVALID');
   options[key] = key === 'now' ? sourceTime(value) : value;
  }
  process.stdout.write(JSON.stringify(await runD5DataJob(options)) + '\n');
 } catch { process.stderr.write('D5_DATA_JOB_FAILED\n'); process.exitCode = 1; }
}
