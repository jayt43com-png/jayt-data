import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {parseDealRow} from './deal-feed-job.mjs';
import {selectDeals} from './deal-selector.mjs';
import {guardFeed} from '../lib/truth-and-affiliate-guard.mjs';

// Each row is counted at the first stage that rejects it; guard reasons can overlap.
export function diagnoseLazadaDeals(rows, {now = Date.now(), approvedCategories = [], guardOptions = {}, selectorOptions = {}} = {}) {
 if (!Array.isArray(rows)) throw new TypeError('ROWS_MUST_BE_ARRAY');
 const reasons = {}, seen = new Set(), candidates = [];
 const add = (reason, row) => {
  const entry = reasons[reason] ??= {count: 0, samples: []};
  entry.count++;
  if (entry.samples.length < 5) entry.samples.push(row);
 };
 for (const row of rows) {
  const id = String(row?.product_id ?? '');
  if (!id) { add('MISSING_ID', row); continue; }
  if (seen.has(id)) { add('DUPLICATE_ID', row); continue; }
  seen.add(id);
  const parsed = parseDealRow(row, 'lazada.vn', approvedCategories, now);
  if (parsed.held) { add(parsed.held, row); continue; }
  const guarded = guardFeed([{...parsed.record, merchant: undefined}], {...guardOptions, now});
  if (guarded.held.length) {
   for (const reason of guarded.held[0].reasons) add(reason, row);
   continue;
  }
  candidates.push({raw: row, record: {...parsed.record, id, platform: 'lazada'}});
 }
 const selected = selectDeals({records: candidates.map(item => item.record)}, {...selectorOptions, now});
 const rawById = new Map(candidates.map(item => [item.record.id, item.raw]));
 for (const exclusion of selected.exclusions) {
  if (rawById.has(exclusion.id)) add(exclusion.reason, rawById.get(exclusion.id));
 }
 return {total: rows.length, feedAccepted: candidates.length, selectorEligible: selected.metrics.eligibleCount, reasons};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const rows = JSON.parse(await readFile(process.argv[2], 'utf8'));
 console.log(JSON.stringify(diagnoseLazadaDeals(rows), null, 2));
}
