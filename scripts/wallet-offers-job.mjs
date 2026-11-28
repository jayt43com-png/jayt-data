import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';

const DAY = 86400000, MAX_BYTES = 1048576, MAX_OFFERS = 500;
const HOSTS = {shopeepay: 'shopeepay.vn', momo: 'momo.vn', zalopay: 'zalopay.vn', vnpay: 'vnpay.vn',
 vietcombank: 'vietcombank.com.vn', techcombank: 'techcombank.com', vpbank: 'vpbank.com.vn'};
const FIELDS = ['voucher_id', 'code', 'conditions', 'expires_at', 'platforms'];
// Optional source fields complete the existing fableCoupons -> snapshot adapter.
// Older pages remain readable; undeclared fields are never inferred.
const ACTION_FIELDS = ['title', 'product_url', 'scope'];
const need = (ok, reason) => { if (!ok) throw Error(reason); };
const text = value => typeof value === 'string' && value.trim().length > 0;
function instant(value) {
 const match = typeof value === 'string' && value.match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?)(?:Z|[+-]\d{2}:\d{2})$/);
 if (!match) return NaN;
 const local = Date.parse(match[1] + 'Z');
 return Number.isFinite(local) && new Date(local).toISOString().slice(0, 19) === match[1].slice(0, 19) ? Date.parse(value) : NaN;
}
function https(value) {
 const url = new URL(value);
 need(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash, 'SOURCE_URL_INVALID');
 return url;
}
function sourceGate(source, now, fixtureOnly) {
 need(source && source.enabled === true && HOSTS[source.provider], 'SOURCE_NOT_ENABLED');
 need(source.fixtureOnly !== true || fixtureOnly, 'FIXTURE_FORBIDDEN');
 const url = https(source.source_url), host = HOSTS[source.provider];
 need((url.hostname === host || url.hostname.endsWith('.' + host)) &&
  !/(?:^|\/)(?:api|login|signin|dang-nhap)(?:\/|$)/i.test(url.pathname), 'SOURCE_NOT_PUBLIC');
 need(source.rights?.allowed === true && text(source.rights.usage) &&
  https(source.rights.evidence_url).origin === url.origin, 'SOURCE_RIGHTS_REQUIRED');
 need(source.robots?.allowed === true && https(source.robots.source_url).href === url.origin + '/robots.txt', 'SOURCE_ROBOTS_REQUIRED');
 for (const proof of [source.rights, source.robots]) need(instant(proof.observed_at) <= now &&
  now - instant(proof.observed_at) <= 3 * DAY, 'SOURCE_PERMISSION_STALE');
 need(source.template && [source.template.item, ...FIELDS.map(key => source.template[key]),
  ...ACTION_FIELDS.filter(key => Object.hasOwn(source.template, key)).map(key => source.template[key])].every(pair =>
  text(pair?.start) && text(pair?.end) && pair.start.length <= 200 && pair.end.length <= 200), 'SOURCE_TEMPLATE_REQUIRED');
 return url.href;
}
function between(value, pair) {
 const start = value.indexOf(pair.start);
 if (start < 0 || value.indexOf(pair.start, start + pair.start.length) >= 0) return null;
 const end = value.indexOf(pair.end, start + pair.start.length);
 if (end < 0 || value.indexOf(pair.end) !== end || value.indexOf(pair.end, end + pair.end.length) >= 0) return null;
 const result = value.slice(start + pair.start.length, end).trim();
 return result && !/[<>]/.test(result) ? result.replaceAll('&amp;', '&').replaceAll('&nbsp;', ' ').trim() : null;
}
function validRecord(row, now, fixtureOnly) {
 return row && FIELDS.slice(0, 4).every(key => text(row[key])) && text(row.source_url) && text(row.source) &&
  text(row.provider) && instant(row.observed_at) <= now && instant(row.expires_at) > now &&
  instant(row.expires_at) - now <= 60 * DAY && Array.isArray(row.platforms) && row.platforms.length > 0 &&
  row.platforms.every(p => ['shopee', 'tiktokshop', 'lazada', 'tiki'].includes(p)) &&
  (row.fixtureOnly !== true || fixtureOnly);
}

// Literal delimiters are pinned per reviewed public page; no undocumented API or inferred terms.
export function parseWalletOffers(html, source, {now = Date.now(), fixtureOnly = false} = {}) {
 sourceGate(source, now, fixtureOnly);
 need(typeof html === 'string' && Buffer.byteLength(html) <= MAX_BYTES, 'SOURCE_TOO_LARGE');
 need(!/captcha|cf-chl-|access denied|verify you are human|đăng nhập để tiếp tục/i.test(html), 'SOURCE_BLOCKED');
 const records = [], seen = new Map(), {item} = source.template;
 let cursor = 0, count = 0;
 while (true) {
  const start = html.indexOf(item.start, cursor);
  const nextEnd = html.indexOf(item.end, cursor);
  need(nextEnd < 0 || (start >= 0 && nextEnd >= start + item.start.length), 'SOURCE_STRUCTURE_CHANGED');
  if (start < 0) break;
  const end = html.indexOf(item.end, start + item.start.length);
  need(end >= 0 && ++count <= MAX_OFFERS, 'SOURCE_STRUCTURE_CHANGED');
  const body = html.slice(start + item.start.length, end);
  need(!body.includes(item.start), 'SOURCE_STRUCTURE_CHANGED');
  cursor = end + item.end.length;
  const fields = Object.fromEntries(FIELDS.map(key => [key, between(body, source.template[key])]));
  need(FIELDS.every(key => fields[key] !== null), 'SOURCE_STRUCTURE_CHANGED');
  const actionFields = Object.fromEntries(ACTION_FIELDS.filter(key => Object.hasOwn(source.template, key))
   .map(key => [key, between(body, source.template[key])]));
  need(Object.values(actionFields).every(value => value !== null), 'SOURCE_STRUCTURE_CHANGED');
  const row = {...fields, ...actionFields, provider: source.provider, platforms: fields.platforms.split(',').map(p => p.trim()),
   source: fixtureOnly ? 'fixture' : source.provider, source_url: https(source.source_url).href,
   observed_at: new Date(now).toISOString(), fixtureOnly};
  if (!validRecord(row, now, fixtureOnly)) continue;
  const previous = seen.get(row.voucher_id);
  need(!previous || JSON.stringify(previous) === JSON.stringify(row), 'SOURCE_ID_CONFLICT');
  if (!previous) { seen.set(row.voucher_id, row); records.push(row); }
 }
 need(count > 0 && records.length > 0, 'SOURCE_STRUCTURE_OR_VALIDITY_HELD');
 return records;
}

async function publicHtml(url, fetchImpl) {
 const response = await fetchImpl(url, {redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(10000)});
 need(response.status === 200 && /text\/html/i.test(response.headers.get('content-type') ?? '') && response.body, 'SOURCE_RESPONSE_HELD');
 const reader = response.body.getReader(), chunks = []; let bytes = 0;
 try {
  while (true) {
   const {value, done} = await reader.read(); if (done) break;
   bytes += value.length; need(bytes <= MAX_BYTES, 'SOURCE_TOO_LARGE'); chunks.push(value);
  }
 } finally { await reader.cancel(); }
 return Buffer.concat(chunks).toString('utf8');
}

export async function collectWalletOffers({sources = [], previous} = {}, {now = Date.now(), fixtureOnly = false, fetchImpl = globalThis.fetch} = {}) {
 need(Number.isFinite(now), 'CLOCK_INVALID');
 need(Array.isArray(sources) && sources.length <= 20, 'SOURCES_INVALID');
 const retained = (Array.isArray(previous?.records) ? previous.records : []).filter(row => validRecord(row, now, fixtureOnly));
 const fresh = [], held = [], refreshed = new Set(), sourceIds = new Set();
 for (const source of sources) {
  try {
   const url = sourceGate(source, now, fixtureOnly);
   need(!sourceIds.has(url), 'SOURCE_DUPLICATE'); sourceIds.add(url);
   const records = parseWalletOffers(await publicHtml(url, fetchImpl), source, {now, fixtureOnly});
   const old = retained.filter(row => row.source_url === url);
   need(!old.length || records.length * 2 >= old.length, 'SOURCE_COUNT_DROPPED');
   fresh.push(...records); refreshed.add(url);
  } catch (error) {
   held.push({provider: HOSTS[source?.provider] ? source.provider : null,
    reason: /^(?:SOURCE_|FIXTURE_)/.test(error.message) ? error.message : 'SOURCE_FETCH_HELD'});
  }
 }
 const unique = new Map();
 for (const row of [...retained.filter(row => !refreshed.has(row.source_url)), ...fresh]) {
  const key = JSON.stringify([row.provider, row.voucher_id]);
  const old = unique.get(key);
  if (old && JSON.stringify(old) !== JSON.stringify(row)) {
   // A cross-page identity conflict must never choose one set of terms arbitrarily.
   return {status: 'HELD', fixtureOnly, publication: fixtureOnly ? 'HELD_FIXTURE' : 'SERVER_INPUT_ONLY', records: retained,
    held: [...held, {provider: row.provider, reason: 'SOURCE_ID_CONFLICT'}]};
  }
  unique.set(key, row);
 }
 return {status: refreshed.size && !held.length ? 'READY' : 'HELD', fixtureOnly,
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'SERVER_INPUT_ONLY', observed_at: new Date(now).toISOString(),
  records: [...unique.values()], held: sources.length ? held : [{provider: null, reason: 'SOURCE_MISSING'}]};
}

export async function runWalletOffersJob({execute = false, dryRun = false, configFile = 'config/wallet-offer-sources.json',
 outputFile = 'state/out/wallet-offers.json'} = {}, dependencies = {}) {
 // Sandbox defaults never fetch or write. Tests inject transport and temporary output paths.
 if (!execute || dryRun) return {status: 'DRY_RUN', writes: 0};
 const config = JSON.parse(await readFile(configFile, 'utf8'));
 let previous;
 try { previous = JSON.parse(await readFile(outputFile, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
 const result = await collectWalletOffers({...config, previous}, dependencies);
 // No empty/partial/fixture capture overwrites the last accepted file.
 if (result.status !== 'READY' || !result.records.length || result.fixtureOnly) return {...result, writes: 0,
  ...(result.status !== 'READY' || !result.records.length ? {escalation: 'LEO_THANG'} : {})};
 await mkdir(dirname(outputFile), {recursive: true});
 const temporary = outputFile + '.' + randomUUID() + '.tmp';
 try {
  await writeFile(temporary, JSON.stringify(result, null, 1) + '\n', {flag: 'wx'});
  await rename(temporary, outputFile);
 } finally { await rm(temporary, {force: true}); }
 return {...result, writes: 1};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const args = process.argv.slice(2);
  need(args.every(arg => ['--execute', '--dry-run'].includes(arg)) && new Set(args).size === args.length, 'ARGUMENT_INVALID');
  const result = await runWalletOffersJob({execute: args.includes('--execute'), dryRun: args.includes('--dry-run')});
  process.stdout.write(JSON.stringify({status: result.status, writes: result.writes, held: result.held,
   ...(result.escalation ? {escalation: result.escalation} : {})}) + '\n');
  if (result.escalation) { process.stderr.write('LEO_THANG: WALLET_OFFERS_JOB_HELD\n'); process.exitCode = 1; }
 } catch { process.stderr.write('LEO_THANG: WALLET_OFFERS_JOB_HELD\n'); process.exitCode = 1; }
}
