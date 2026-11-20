import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {top8PlatformEvidence} from './top8-platform-evidence.mjs';
import {couponScopeKind} from '../lib/voucher-scope-rank.mjs';

const PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const DAY = 86400000, HOUR = 3600000;
const text = value => typeof value === 'string' && value.trim().length > 0;
const time = value => text(value) ? Date.parse(value) : NaN;
const money = value => Number.isSafeInteger(value) && value > 0;
const goPath = value => typeof value === 'string' && /^\/go\/snapshot-[A-Za-z0-9_-]+$/.test(value);
const gate = (ok, metrics) => ({status: ok ? 'PASS' : 'FAIL', ...metrics});
const vnDay = at => Math.floor((at + 7 * HOUR) / DAY);
const fold = value => value.normalize('NFD').replace(/\p{M}/gu, '').replace(/[đĐ]/g, 'd').toLowerCase();
const accented = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/iu;

// Only strip prefixes introduced by the snapshot/collector for this merchant.
function skuKey(platform, id) {
 if (!text(id)) return null;
 const prefixes = [platform + ':', ...({tiki: ['tiki.vn:'], cellphones: ['cellphones.com.vn:']}[platform] ?? [])];
 let prefix;
 while ((prefix = prefixes.find(value => id.startsWith(value)))) id = id.slice(prefix.length);
 return text(id) ? JSON.stringify([platform, id]) : null;
}

function live(item, now, maxAge = 72 * HOUR) {
 const checked = time(item?.source?.checkedAt);
 return text(item?.id) && item.status === 'AVAILABLE' && goPath(item.goPath) &&
  text(item.source?.label) && checked <= now && now - checked <= maxAge &&
  time(item.expiresAt) > now && (item.expires_at == null || time(item.expires_at) > now);
}

// One source, variant and seller per SKU; replays never add calendar days.
function historyDays(history, now) {
 const index = new Map();
 for (const point of history) {
  const at = time(point?.observed_at), platform = point?.platform ?? point?.merchant;
  const key = skuKey(platform, point?.item_id ?? point?.id ?? point?.product_id);
  if (!PLATFORMS.includes(platform) || !key || !money(point.price_vnd) || !text(point.source) ||
   !text(point.source_kind) || !text(point.variant_key) || point.fixtureOnly === true ||
   /offline-fixture|fixture-only|TESTONLY/i.test(JSON.stringify([point.source_url, point.item_id])) ||
   !(at > now - 30 * DAY && at <= now)) continue;
  try {
   const url = new URL(point.source_url);
   if (url.protocol !== 'https:' || url.username || url.password) continue;
  } catch { continue; }
  if (!index.has(key)) index.set(key, new Map());
  const series = index.get(key), identity = JSON.stringify([point.source, point.source_kind,
   point.source_url, point.variant_key, point.seller_key ?? null]);
  if (!series.has(identity)) series.set(identity, new Map());
  const days = series.get(identity), day = vnDay(at);
  if (!days.has(day)) days.set(day, {instants: new Map(), conflicted: false});
  const captures = days.get(day), previous = captures.instants.get(at);
  if (point.conflicted || previous !== undefined && previous !== point.price_vnd) captures.conflicted = true;
  captures.instants.set(at, point.price_vnd);
 }
 return new Map([...index].map(([key, series]) => [key, series.size === 1 ?
  [...series.values().next().value.values()].filter(day => !day.conflicted).length : 0]));
}

function copyIssues(snapshot) {
 const unaccentedNames = [], missingDishSentences = [];
 for (const shelf of snapshot.shelves) {
  if (!['danang-places', 'danang-coffee'].includes(shelf.id)) continue;
  for (const item of shelf.items ?? []) {
   const name = typeof item?.title === 'string' ? item.title.normalize('NFC') : '';
   if (/\p{L}/u.test(name) && !accented.test(name)) unaccentedNames.push({shelf: shelf.id, sku: item.id, name});
  }
 }
 const visit = (value, path) => {
  if (typeof value === 'string') {
   for (const sentence of value.split(/[.!?\n]+/u)) {
    if (/\b(?:thieu|chua du|chua co|khong co)\b[^.!?\n]*\bmon\b/u.test(fold(sentence)))
     missingDishSentences.push({path, text: sentence.trim()});
   }
  } else if (value && typeof value === 'object') {
   for (const [key, child] of Object.entries(value)) {
    if (!['source', 'sources', 'media', 'visual', 'image', 'goPath'].includes(key)) visit(child, path + '.' + key);
   }
  }
 };
 visit(snapshot, 'snapshot');
 return gate(unaccentedNames.length === 0 && missingDishSentences.length === 0, {
  unaccented_danang_names: unaccentedNames.length, missing_dish_sentences: missingDishSentences.length,
  names: unaccentedNames, sentences: missingDishSentences});
}

export function dataGoLiveReadiness(snapshot, {history = [], now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Array.isArray(history) || !Array.isArray(snapshot?.shelves) ||
  snapshot.shelves.some(shelf => !shelf || !text(shelf.id) || !Array.isArray(shelf.items)) ||
  (snapshot.productDetails !== undefined && !Array.isArray(snapshot.productDetails)))
  throw Error('DATA_GOLIVE_INPUT_INVALID');
 const items = id => snapshot.shelves.filter(shelf => shelf.id === id).flatMap(shelf => shelf.items);
 const count = (rows, identity = item => item.id) => new Set(rows.map(identity).filter(text)).size;
 const deals = items('deals'), byPlatform = {};
 for (const platform of PLATFORMS) {
  const vouchers = items('vouchers-' + platform).filter(item => item?.platform === platform && live(item, now, 24 * HOUR));
  byPlatform[platform] = {
   deals: count(deals.filter(item => item?.platform === platform && live(item, now) && money(item.priceVnd))),
   platform_wide_vouchers: count(vouchers.filter(item =>
    couponScopeKind(item) === 'platform_wide' && time(item.expires_at) > now && text(item.code)),
   item => item.voucher_id ?? item.id),
   vouchers_scope_unknown: count(vouchers.filter(item => couponScopeKind(item) === 'scope_unknown'))};
 }
 // Readiness requires at least one live deal and one proven whole-platform code per platform.
 // Missing scope/real expiry stays unknown; never infer either from refresh_by or prose.
 const missingDealPlatforms = PLATFORMS.filter(platform => byPlatform[platform].deals === 0);
 const missingVoucherPlatforms = PLATFORMS.filter(platform => byPlatform[platform].platform_wide_vouchers === 0);
 const top8 = top8PlatformEvidence(snapshot, {now}), days = historyDays(history, now), claims = new Map();
 for (const shelf of snapshot.shelves) for (const item of shelf.items) {
  if (!item || !Object.hasOwn(item, 'price_min_30d')) continue;
  const key = skuKey(item.platform, item.id);
  claims.set(key ?? JSON.stringify([shelf.id, item.id]), {sku: item.id ?? null, platform: item.platform ?? null,
   days_observed: days.get(key) ?? 0});
 }
 const insufficient = [...claims.values()].filter(row => row.days_observed < 7);
 const gates = {
  I2: gate(missingDealPlatforms.length === 0 && missingVoucherPlatforms.length === 0, {
   by_platform: byPlatform, platform_wide_vouchers: Object.values(byPlatform).reduce((sum, row) => sum + row.platform_wide_vouchers, 0),
   missing_deal_platforms: missingDealPlatforms, missing_voucher_platforms: missingVoucherPlatforms}),
  I3: gate(top8.exitCode === 0, {cards_with_three_platforms: top8.passing, required_cards: 8, rows: top8.rows}),
  I4: gate(insufficient.length === 0, {claimed_skus: claims.size, insufficient_history_skus: insufficient.length,
   minimum_days: 7, rows: [...claims.values()]}),
  I9: copyIssues(snapshot)
 };
 const failing = Object.keys(gates).filter(id => gates[id].status !== 'PASS');
 return {schema: 'jayt-data-golive-readiness-v1', as_of: new Date(now).toISOString(),
  status: failing.length ? 'FAIL' : 'PASS', exitCode: failing.length ? 1 : 0, failing, gates};
}

export async function runDataGoLiveReadiness({snapshotFile = 'state/site-snapshot.json',
 directory = 'state/price-history', outFile = 'state/out/data-golive-readiness.json', now = Date.now(), log = console.log} = {}) {
 const snapshot = JSON.parse((await readFile(snapshotFile, 'utf8')).replace(/^\uFEFF/, ''));
 const history = [];
 let files;
 try { files = await readdir(directory); }
 catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
 for (const file of files.filter(name => /^[a-z][a-z0-9_-]*\.jsonl$/.test(name)).sort()) {
  const lines = (await readFile(join(directory, file), 'utf8')).replace(/^\uFEFF/, '').split(/\r?\n/);
  for (const [index, line] of lines.entries()) {
   if (!line.trim()) continue;
   try { history.push(JSON.parse(line)); }
   catch { throw Error(`DATA_GOLIVE_HISTORY_INVALID: ${file}:${index + 1}`); }
  }
 }
 const report = dataGoLiveReadiness(snapshot, {history, now});
 await mkdir(dirname(outFile), {recursive: true});
 await writeFile(outFile, JSON.stringify(report, null, 1) + '\n');
 log('gate\tstatus\tmetrics');
 for (const [id, result] of Object.entries(report.gates)) {
  const {status, ...metrics} = result;
  log([id, status, JSON.stringify(metrics)].join('\t'));
 }
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, args = process.argv.slice(2);
  for (let index = 0; index < args.length; index += 2) {
   const key = {'--snapshot': 'snapshotFile', '--history': 'directory', '--out': 'outFile', '--now': 'now'}[args[index]];
   const value = args[index + 1];
   if (!key || !text(value) || value.startsWith('--') || Object.hasOwn(options, key)) throw Error('DATA_GOLIVE_ARGUMENT_INVALID');
   options[key] = key === 'now' ? time(value) : value;
  }
  process.exitCode = (await runDataGoLiveReadiness(options)).exitCode;
 } catch (error) {
  console.error('DATA_GOLIVE_FAILED: ' + error.message);
  process.exitCode = 1;
 }
}
