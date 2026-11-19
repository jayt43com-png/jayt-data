// Offline diagnostic only: never rebuild the snapshot or change affiliate routes.
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {resolve, dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ALLOWED_SOURCES} from '../lib/venue-events.mjs';

const REASONS = ['SOURCE_URL_EMPTY', 'SOURCE_URL_INVALID', 'KIND_NOT_INFO',
 'HOST_NOT_DANANGFANTASTICITY', 'HOST_NOT_IN_ALLOWLIST', 'UNEXPLAINED_NULL'];
const emptyReasons = () => Object.fromEntries(REASONS.map(reason => [reason, 0]));
const domain = 'danangfantasticity.com';

function sourceDetails(event) {
 const value = event?.source_url ?? event?.sourceUrl ?? event?.source?.url;
 const url = typeof value === 'string' ? value.trim() : '';
 let parsed;
 try { parsed = new URL(url); } catch { /* Count invalid and missing URLs separately. */ }
 // Snapshot v1 retains the source host label even when it omits the URL.
 const label = event?.source?.label;
 const host = parsed?.hostname || (typeof label === 'string' &&
  /^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(label) ? label.toLowerCase() : '(missing)');
 return {url, host, valid: Boolean(parsed && parsed.protocol === 'https:' &&
  parsed.hostname && !parsed.username && !parsed.password)};
}

function nullReason(event, source) {
 // First failing condition wins, so each null contributes to exactly one group.
 if (!source.url) return 'SOURCE_URL_EMPTY';
 if (!source.valid) return 'SOURCE_URL_INVALID';
 if (event.kind !== 'info') return 'KIND_NOT_INFO';
 if (source.host !== domain && !source.host.endsWith('.' + domain)) return 'HOST_NOT_DANANGFANTASTICITY';
 const host = source.host.replace(/^www\./, '');
 if (!Object.hasOwn(ALLOWED_SOURCES, host)) return 'HOST_NOT_IN_ALLOWLIST';
 // Passing these checks does not prove an affiliate route exists.
 return 'UNEXPLAINED_NULL';
}

export function buildVenueEventsGoPathReport(snapshot) {
 if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) throw Error('SNAPSHOT_INPUT_INVALID');
 const events = (snapshot.shelves ?? []).filter(shelf =>
  ['venue-events', 'danang-events'].includes(shelf.id)).flatMap(shelf => shelf.items ?? []);
 const by_reason = emptyReasons(), hosts = new Map();
 let null_go_path = 0;
 for (const event of events) {
  const source = sourceDetails(event);
  if (!hosts.has(source.host)) hosts.set(source.host, {total_events: 0, null_go_path: 0, by_reason: emptyReasons()});
  const group = hosts.get(source.host);
  group.total_events++;
  if (event?.goPath !== null) continue;
  const reason = nullReason(event, source);
  null_go_path++;
  by_reason[reason]++;
  group.null_go_path++;
  group.by_reason[reason]++;
 }
 return {total_events: events.length, null_go_path, by_reason,
  by_host: Object.fromEntries([...hosts].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0))};
}

export async function runVenueEventsGoPathReport({root = '.', input = 'state/site-snapshot.json'} = {}) {
 const snapshot = JSON.parse((await readFile(resolve(root, input), 'utf8')).replace(/^\uFEFF/, ''));
 const report = buildVenueEventsGoPathReport(snapshot);
 // Fixed destination: callers cannot redirect report writes outside state/out.
 const output = resolve(root, 'state/out/venue-events-gopath-report.json');
 await mkdir(dirname(output), {recursive: true});
 await writeFile(output, JSON.stringify(report, null, 1) + '\n', 'utf8');
 return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== '--input' || !args[1])) {
   throw Error('Usage: node scripts/venue-events-gopath-report.mjs [--input <snapshot.json>]');
  }
  const report = await runVenueEventsGoPathReport(args.length ? {input: args[1]} : {});
  console.table([{total_events: report.total_events, null_go_path: report.null_go_path,
   reason_total: Object.values(report.by_reason).reduce((sum, count) => sum + count, 0)}]);
  console.table(report.by_reason);
  console.table(Object.entries(report.by_host).map(([host, group]) =>
   ({host, total_events: group.total_events, null_go_path: group.null_go_path})));
 } catch (error) {
  console.error(error.message);
  process.exitCode = 1;
 }
}
