import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createDeeplinkFactory} from '../lib/deeplink-factory.mjs';
import {guardFeed, redirectEvidenceWarnings} from '../lib/truth-and-affiliate-guard.mjs';
import {readRedirectEvidence} from './redirect-evidence.mjs';

const aliases = {tiktok: 'tiktokshop', 'tiktok-shop': 'tiktokshop', 'tiktok shop': 'tiktokshop', tikivn: 'tiki',
 'shopee.vn': 'shopee', 'tiktok.com': 'tiktokshop', 'tiki.vn': 'tiki', 'cellphones.com.vn': 'cellphones', 'lazada.vn': 'lazada'};
const list = value => Array.isArray(value) ? value : value?.items ?? [];
const quote = value => "'" + String(value).replaceAll("'", "''") + "'";
export function backfillRows(input) {
 return [['catalog', list(input.catalog)], ['coupon', list(input.coupons)], ['coupon', list(input.liveCoupons)],
  ['coupon', list(input.shopeeShopCoupons)]].flatMap(([kind, rows]) => rows.map(record => ({kind, record})));
}

export async function collectDeeplinkBackfill(input = {}, {factory, now = Date.now(), evidence = []} = {}) {
 const fixtureOnly = input.fixtureOnly === true;
 factory ??= createDeeplinkFactory({templates: input.templates, issuedLinks: input.issuedLinks, fixtureOnly});
 const rows = backfillRows(input), records = [], held = [], seen = new Set();
 let skipped = 0;
 for (const {kind, record} of rows) {
  if (!record || typeof record !== 'object') { held.push({kind, reason: 'INVALID_RECORD'}); continue; }
  if (['aff_link', 'affiliate_url', 'affiliateUrl', 'goPath'].some(key => record[key] != null && record[key] !== '')) { skipped++; continue; }
  const id = record.id ?? record.product_id ?? record.sku ?? record.code;
  if (!['string', 'number'].includes(typeof id) || !String(id).trim()) { held.push({kind, reason: 'MISSING_ROW_ID'}); continue; }
  const declarations = [record.platform, record.merchant, record.domain].filter(value => value != null && value !== '')
   .map(value => String(value).toLowerCase()).map(value => aliases[value] ?? value);
  if (new Set(declarations).size > 1) { held.push({kind, id, reason: 'CHANNEL_DECLARATION_MISMATCH'}); continue; }
  const result = await factory.create(record.product_url ?? record.productUrl ?? record.source_url ?? record.sourceUrl ?? record.url, declarations[0]);
  if (result.status !== 'READY') { held.push({kind, id, reason: result.reason}); continue; }
  const key = JSON.stringify([kind, String(id), result.channel]);
  if (seen.has(key)) { held.push({kind, id, reason: 'DUPLICATE_ROW_ID'}); continue; }
  seen.add(key);
  records.push({kind, id: String(id), platform: result.channel, product_url: result.url, aff_link: result.aff_link});
 }
 const gate = guardFeed(records, {now});
 if (gate.status === 'HELD') throw Error('BACKFILL_AFFILIATE_GATE_FAILED');
 // Review-only patch staging: the repo has no catalog table, and feed tables
 // require complete price/time/run provenance. Never fabricate those columns.
 const sql = ['-- DRY_RUN: private link patches only; does not publish or update feeds.',
  ...(fixtureOnly ? ['-- HELD_FIXTURE: mẫu tự dựng, không chạy trên dữ liệu thật.'] : []),
  'CREATE TABLE IF NOT EXISTS deeplink_backfill (kind TEXT NOT NULL, id TEXT NOT NULL, channel TEXT NOT NULL, source_url TEXT NOT NULL, aff_link TEXT NOT NULL, PRIMARY KEY (kind, id, channel));',
  ...records.map(row => 'INSERT INTO deeplink_backfill (kind, id, channel, source_url, aff_link) VALUES (' +
   [row.kind, row.id, row.platform, row.product_url, row.aff_link].map(quote).join(', ') +
   ') ON CONFLICT (kind, id, channel) DO UPDATE SET source_url = excluded.source_url, aff_link = excluded.aff_link;')].join('\n') + '\n';
 return {schema: 'jayt-deeplink-backfill-v1', mode: 'DRY_RUN', writes: 0, fixtureOnly, scanned: rows.length, skipped,
  publication: fixtureOnly ? 'HELD_FIXTURE' : 'HELD_REDIRECT_NOT_CHECKED', records, held, sql,
  affiliateGate: {status: 'PASS', checked: gate.checked, scope: 'STRUCTURE_ONLY'},
  truthGuard: {status: 'PASS', redirectEvidence: redirectEvidenceWarnings(evidence, {now})}};
}

export async function runDeeplinkBackfill({inputFile = 'state/inbox/deeplink-backfill.json', sqlFile = 'state/deeplink-backfill.sql',
 statusFile = 'state/deeplink-backfill.status.json', evidenceDir = 'state/redirect-evidence', now = Date.now()} = {}) {
 let input;
 try { input = JSON.parse((await readFile(inputFile, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code !== 'ENOENT') throw Error('BACKFILL_INPUT_INVALID'); input = {}; }
 const result = await collectDeeplinkBackfill(input, {now, evidence: await readRedirectEvidence(evidenceDir)});
 if (!result.scanned) result.reason = 'MISSING_OR_EMPTY_SOURCE';
 for (const [file, value] of [[sqlFile, result.sql], [statusFile, JSON.stringify({...result, sql: undefined}, null, 1) + '\n']]) {
  await mkdir(dirname(file), {recursive: true});
  await writeFile(file, value);
 }
 return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, keys = {'--input': 'inputFile', '--sql-file': 'sqlFile', '--status-file': 'statusFile', '--evidence-dir': 'evidenceDir', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   const key = keys[args[i]], value = args[++i];
   if (!key || Object.hasOwn(options, key) || !value || value.startsWith('--')) throw Error('BACKFILL_ARGUMENT_INVALID');
   options[key] = key === 'now' ? Date.parse(value) : value;
  }
  if (options.now !== undefined && !Number.isFinite(options.now)) throw Error('BACKFILL_CLOCK_INVALID');
  const result = await runDeeplinkBackfill(options);
  process.stdout.write(JSON.stringify({mode: result.mode, scanned: result.scanned, generated: result.records.length, held: result.held.length, skipped: result.skipped, reason: result.reason ?? null}) + '\n');
 } catch { process.stderr.write('DEEPLINK_BACKFILL_FAILED\n'); process.exitCode = 1; }
}
