import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';

// Go-live gate (V2-10309/10310): reads the PUBLISHED snapshot and config/golive-fields.json. A block with too few items, or items missing a required field, FAILS by name.
// It never hides a block and never edits the snapshot. Exit code 2 on FAIL so a workflow can decide.
const filled = (item, field) => item?.[field] !== undefined && item?.[field] !== null && item?.[field] !== '';

export function goLiveGate(snapshot, config) {
 const shelves = Array.isArray(snapshot?.shelves) ? snapshot.shelves : [];
 const results = [];
 for (const [block, rule] of Object.entries(config?.blocks ?? {})) {
  const items = shelves.filter(shelf => rule.shelves?.includes(shelf?.id)).flatMap(shelf => Array.isArray(shelf.items) ? shelf.items : []);
  const missing = {};
  for (const field of rule.fields ?? []) { const n = items.filter(item => !filled(item, field)).length; if (n) missing[field] = n; }
  const min = Number.isInteger(rule.min) ? rule.min : 1;
  const reasons = [];
  if (items.length === 0) reasons.push('NO_DATA'); else if (items.length < min) reasons.push('BELOW_MIN');
  if (Object.keys(missing).length) reasons.push('FIELD_MISSING');
  results.push({block, count: items.length, min, ok: reasons.length === 0, ...(reasons.length ? {reasons, missing} : {})});
 }
 const rule = config?.platformDeals;
 if (rule) {
  const deals = shelves.find(shelf => shelf?.id === 'deals')?.items ?? [];
  const platforms = [...new Set(deals.slice(0, 8).map(item => item.platform))];
  results.push({block: 'deals-platform-mix', count: platforms.length, min: rule.min_platforms_in_top8, ok: platforms.length >= rule.min_platforms_in_top8,
   ...(platforms.length >= rule.min_platforms_in_top8 ? {} : {reasons: ['BELOW_MIN'], platforms})});
 }
 return {status: results.every(row => row.ok) ? 'PASS' : 'FAIL', failing: results.filter(row => !row.ok).map(row => row.block), results};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const read = async file => JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  const report = goLiveGate(await read(process.argv[2] ?? 'state/cloud/site-snapshot.json'), await read('config/golive-fields.json'));
  console.log(JSON.stringify(report)); if (report.status !== 'PASS') process.exitCode = 2;
 } catch (error) { console.error('GOLIVE_GATE_FAILED', error.message); process.exitCode = 1; }
}
