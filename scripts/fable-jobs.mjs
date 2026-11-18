import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {ENDPOINT as TRANSACTIONS_ENDPOINT} from '../lib/at-transactions.mjs';
import {get} from '../src/accesstrade.js';
import {readToken} from './coupon-job.mjs';
import {runTikiCoupons} from './tiki-coupon-job.mjs';
import {runWalletOffersJob} from './wallet-offers-job.mjs';
import {mergeConversions} from './conversions-job.mjs';
import {transactionEnvelope} from './revenue-job.mjs';

const CONVERSIONS_FILE = 'state/out/conversions.jsonl';
const DAY_MS = 86400000, PAGE_SIZE = 50, MAX_PAGES = 200, REQUEST_GAP_MS = 500;
const MAX_RETRY_BODY_BYTES = 16 * 1024;

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return undefined; throw error; }
}
async function saveText(file, text) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', text);
 await rename(file + '.tmp', file);
}
const save = (file, value) => saveText(file, JSON.stringify(value, null, 1) + '\n');

async function conversionToken(file) {
 try { return await readToken(file); }
 catch (error) {
  if (error.code !== 'ENOENT' && error.message !== 'ACCESSTRADE_API_TOKEN_MISSING') throw error;
 }
}

const timestamp = value => typeof value === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value));
function transactionRow(raw) {
 const {tx_id, campaign, status, amount, commission, sale_time, updated_at} = raw;
 if (!timestamp(sale_time) || !timestamp(updated_at)) throw Error('CONVERSION_TIME_INVALID');
 const row = {tx_id, campaign, status, amount, commission, sale_time, updated_at, source: 'AT_TRANSACTIONS'};
 for (const field of ['click_time', 'utm_source', 'utm_medium', 'utm_content']) {
  const value = raw[field];
  if (value === undefined) continue;
  if (value !== null && !(field === 'click_time' ? timestamp(value) : typeof value === 'string')) throw Error('CONVERSION_ATTRIBUTION_INVALID');
  row[field] = value;
 }
 return row;
}

async function transactionRetryAfter(response) {
 if (!response.body || Number(response.headers.get('content-length')) > MAX_RETRY_BODY_BYTES) return;
 const decoder = new TextDecoder();
 let size = 0, text = '';
 try {
  for await (const chunk of response.body) {
   size += chunk.byteLength;
   if (size > MAX_RETRY_BODY_BYTES) return;
   text += decoder.decode(chunk, {stream: true});
  }
  return JSON.parse(text + decoder.decode())?.retry_after;
 } catch {}
}

// Normalize the provider's retry_after field for the shared transport.
async function transactionResponse(response) {
 if (response.status !== 429) return response;
 const delay = response.headers.get('retry-after') ?? response.headers.get('retry_after')
  ?? await transactionRetryAfter(response);
 if (delay == null) return response;
 const seconds = typeof delay === 'number' || (typeof delay === 'string' && delay.trim() !== '') ? Number(delay) : NaN;
 return {status: 429, body: response.body, headers: new Headers({'retry-after':
  String(seconds === 0 ? REQUEST_GAP_MS / 1000 : seconds)})};
}

async function collectConversionPages({token, now, fetchImpl, wait}) {
 const rows = [], seen = new Set();
 const since = new Date(now - 30 * DAY_MS).toISOString(), until = new Date(now).toISOString();
 let count = null, totalPages = null, sent = false;
 const pacedFetch = async (url, options) => {
  if (sent) await wait(REQUEST_GAP_MS);
  sent = true;
  return transactionResponse(await fetchImpl(url, options));
 };
 for (let page = 1; page <= MAX_PAGES; page++) {
  const url = new URL(TRANSACTIONS_ENDPOINT);
  url.search = new URLSearchParams({since, until, page, limit: PAGE_SIZE});
  const {text} = await get(url.href, token, pacedFetch, () => now, undefined, wait);
  const source = transactionEnvelope(JSON.parse(text));
  if ((source.page !== null && source.page !== page)
   || (count !== null && source.count !== null && source.count !== count)
   || (totalPages !== null && source.total_page !== null && source.total_page !== totalPages)) throw Error('CONVERSIONS_PAGINATION_INVALID');
  count ??= source.count;
  totalPages ??= source.total_page;
  const batch = source.rows.map(transactionRow);
  if (batch.length) {
   const signature = JSON.stringify(batch.map(row => JSON.stringify([row.tx_id, row.updated_at])).sort());
   if (seen.has(signature)) throw Error('CONVERSIONS_PAGE_REPEATED');
   seen.add(signature);
   rows.push(...batch);
  }
  const complete = totalPages !== null ? page === Math.max(1, totalPages)
   : count !== null ? rows.length === count : batch.length < PAGE_SIZE;
  if ((count !== null && (rows.length > count || count > MAX_PAGES * PAGE_SIZE)) || totalPages > MAX_PAGES
   || (totalPages !== null && page > Math.max(1, totalPages))
   || (!batch.length && (!complete || totalPages > 1))) throw Error('CONVERSIONS_PAGINATION_INVALID');
  if (complete) {
   if (count !== null && rows.length !== count) throw Error('CONVERSIONS_PAGINATION_INVALID');
   return rows;
  }
 }
 throw Error('CONVERSIONS_PAGE_LIMIT');
}

async function reconcileConversions({file, token, now, fetchImpl, wait}) {
 const incoming = await collectConversionPages({token, now, fetchImpl, wait});
 if (!incoming.length) return {status: 'PUBLISHED', orders: 0, writes: 0};
 let text = '';
 try { text = await readFile(file, 'utf8'); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 const observations = new Map();
 const previous = text.split(/\r?\n/).filter(Boolean).map(line => {
  const {observed_at, ...row} = JSON.parse(line);
  if (typeof row.source !== 'string' || !row.source.trim() || row.source === 'fixture' || row.fixtureOnly === true
   || !timestamp(observed_at) || Date.parse(observed_at) > now || observations.has(row.tx_id)) throw Error('CONVERSIONS_HISTORY_INVALID');
  observations.set(row.tx_id, observed_at);
  return row;
 });
 const at = new Date(now).toISOString();
 const rows = mergeConversions(previous, incoming, at).map(row => ({...row,
  observed_at: row.reconciled_at === at ? at : observations.get(row.tx_id)}));
 await saveText(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
 return {status: 'PUBLISHED', orders: new Set(incoming.map(row => row.tx_id)).size, writes: 1};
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
  if (!offline) {
   const collectorToken = await conversionToken(envFile ?? resolve(root, '.env.collector'));
   if (collectorToken) return reconcileConversions({file: resolve(root, CONVERSIONS_FILE),
    token: collectorToken, now, fetchImpl, wait: wait ?? sleep});
  }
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
