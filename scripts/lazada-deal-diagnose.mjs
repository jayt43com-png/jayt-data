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

// Counts are first rejection per stage; the affiliate guard can report multiple reasons.
export function diagnoseLazada(rows, {approvedCategories = [], now = Date.now(), selectorOptions = {}} = {}) {
 if (!Array.isArray(rows)) throw Error('ROWS_INVALID');
 const reasons = {}, seen = new Set(), accepted = [];
 // Count only usable source prices; a reported discount rate alone is not proof.
 const discounts = {measured: 0, atLeast20Percent: 0, atLeast30Percent: 0};
 const add = (stage, reason, row, index) => {
  const key = `${stage}:${reason}`;
  const entry = reasons[key] ??= {stage, reason, count: 0, samples: []};
  entry.count++;
  if (entry.samples.length < 5) entry.samples.push({index, row});
 };
 for (const [index, row] of rows.entries()) {
  const list = Number(row?.price), sale = Number(row?.discount);
  if (Number.isSafeInteger(list) && list > 0 && Number.isSafeInteger(sale) && sale > 0 && sale <= list) {
   discounts.measured++;
   if ((list - sale) / list >= 0.2) discounts.atLeast20Percent++;
   if ((list - sale) / list >= 0.3) discounts.atLeast30Percent++;
  }
  const id = String(row?.product_id ?? '');
  if (!id) { add('feed', 'MISSING_ID', row, index); continue; }
  if (seen.has(id)) { add('feed', 'DUPLICATE_ID', row, index); continue; }
  seen.add(id);
  const parsed = parseDealRow(row, 'lazada.vn', approvedCategories, now);
  if (parsed.held) { add('feed', parsed.held, row, index); continue; }
  const guard = guardFeed([{...parsed.record, merchant: undefined}], {now});
  if (guard.held.length) {
   for (const reason of guard.held[0].reasons) add('guard', reason, row, index);
   continue;
  }
  accepted.push({raw: row, index, record: {...parsed.record, id, platform: 'lazada', aff_link: parsed.record.affiliate_url}});
 }
 const selection = selectDeals(accepted.map(item => item.record), {...selectorOptions, now});
 for (const exclusion of selection.exclusions) {
  const item = accepted.find(entry => entry.record.id === exclusion.id);
  if (item) add('selector', exclusion.reason, item.raw, item.index);
 }
 return {total: rows.length, discounts, feedAccepted: accepted.length, selectorStatus: selection.status,
  selected: selection.shelves.byPlatform.lazada.length, reasons};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 const [file, categoriesFile] = process.argv.slice(2);
 const rows = JSON.parse(await readFile(file, 'utf8'));
 if (categoriesFile) {
  const approvedCategories = JSON.parse(await readFile(categoriesFile, 'utf8'));
  console.log(JSON.stringify(diagnoseLazada(rows, {approvedCategories}), null, 2));
 } else console.log(JSON.stringify(diagnoseLazadaDeals(rows), null, 2));
}
