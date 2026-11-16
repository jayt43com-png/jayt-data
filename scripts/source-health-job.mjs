import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {buildSourceHealthReport, sourceHealthMarkdown, zeroDealBreaker} from '../lib/source-health-report.mjs';

// Source health per marketplace from the PUBLISHED snapshot: how many items the platform has in the catalog (present) and how many reached the deals shelf (verified).
// Advisory only: never blocks the snapshot. A platform with 0 verified deals in two consecutive runs is flagged in zeroDealBreaker.
const PLATFORMS = ['shopee', 'lazada', 'tiktok', 'tiki', 'cellphones'];
const platformOf = row => String(row?.platform ?? row?.merchant ?? '').toLowerCase().replace(/^tikivn$/, 'tiki').replace(/^tiktokshop$/, 'tiktok');
const optional = async file => { try { return JSON.parse((await readFile(file, 'utf8')).replace(/^﻿/, '')); } catch { return null; } };

export function sourceResultsFromSnapshot(snapshot, input, {historyRows = {}} = {}) {
 const deals = snapshot?.shelves?.find(shelf => shelf.id === 'deals')?.items ?? [];
 const catalog = input?.catalog?.records ?? [];
 const results = {};
 for (const platform of PLATFORMS) {
  const chosen = deals.filter(item => platformOf(item) === platform);
  const inCatalog = catalog.filter(row => platformOf(row) === platform).length;
  const present = Math.max(inCatalog, historyRows[platform] ?? 0, chosen.length);
  if (!present) continue;
  const records = chosen.map(item => ({id: item.id, status: item.status, price_vnd: item.priceVnd, listing_price_vnd: item.price_original, source: item.source?.label, observed_at: item.source?.checkedAt, expires_at: item.expiresAt}));
  const held = Array.from({length: Math.max(0, present - chosen.length)}, () => ({reason: 'NOT_ON_DEALS_SHELF'}));
  results[platform] = {records, held, total: present};
 }
 return results;
}

export async function runSourceHealth({root = '.', now = Date.now(), historyRows} = {}) {
 const snapshot = await optional(root + '/state/cloud/site-snapshot.json'), input = await optional(root + '/state/cloud/snapshot-input.json');
 if (!snapshot) return {status: 'HELD', reason: 'SNAPSHOT_MISSING'};
 const previous = await optional(root + '/state/out/source-health.json');
 const report = buildSourceHealthReport(sourceResultsFromSnapshot(snapshot, input, {historyRows}), {now});
 const breakers = zeroDealBreaker(report, previous);
 const file = root + '/state/out/source-health.json';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file, JSON.stringify({...report, zero_deal_breaker: breakers}, null, 1) + '\n');
 await writeFile(root + '/state/out/source-health.md', sourceHealthMarkdown(report));
 return {status: 'READY', platforms: Object.fromEntries(report.sources.map(row => [row.platform, {present: row.present_count, verified: row.verified_deal_count, status: row.status}])), zero_deal_breaker: breakers};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const lines = async name => { try { return (await readFile('state/price-history/' + name + '.jsonl', 'utf8')).split('\n').filter(Boolean); } catch { return []; } };
  const historyRows = {};
  for (const name of ['shopee', 'tiktok']) historyRows[name] = new Set((await lines(name)).map(line => { try { return JSON.parse(line).item_id; } catch { return null; } })).size;
  console.log(JSON.stringify(await runSourceHealth({historyRows})));
 } catch (error) { console.error('SOURCE_HEALTH_FAILED', error.message); process.exitCode = 1; }
}
