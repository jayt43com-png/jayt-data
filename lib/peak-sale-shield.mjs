import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {refreshSaleCalendar} from './sale-calendar.mjs';
import {validateSnapshot, snapshotRegistry} from './site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

export const GOLDEN_FILE = 'state/snapshots/golden-snapshot.json';
export const PEAK_PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const sameWindow = (a, b) => a && b && a.start < b.end && b.start < a.end;
export function validGolden(golden, {allowFixtures = false} = {}) {
 try {
  return golden?.schema === 'jayt-golden-snapshot-v1' && golden.input &&
   Number.isFinite(golden.window?.start) && golden.window.end > golden.window.start &&
   Number.isFinite(Date.parse(golden.snapshot?.generatedAt)) &&
   validateSnapshot(golden.snapshot, schema, {now: Date.parse(golden.snapshot.generatedAt),
    links: snapshotRegistry(golden.input.links ?? []), allowFixtures}).status === 'PASS';
 } catch { return false; }
}
export async function readShield(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}
export async function saveShield(file, value) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', JSON.stringify(value, null, 1) + '\n');
 await rename(file + '.tmp', file);
}
export function peakWindow(calendar, {now = Date.now(), allowFixtures = false} = {}) {
 if (!calendar) return null;
 const events = refreshSaleCalendar(calendar, {now}).records.filter(row => row.status === 'verified' &&
  (allowFixtures || !row.fixtureOnly) && Date.parse(row.start) - 12 * 3600000 <= now && now < Date.parse(row.end));
 if (!events.length) return null;
 // Overlapping platform campaigns form one window, so one outage cannot rotate the backup.
 return {key: events.map(row => row.id + ':' + row.start).sort().join('|'),
  start: Math.min(...events.map(row => Date.parse(row.start))), end: Math.max(...events.map(row => Date.parse(row.end)))};
}
export function peakLightEnabled(now = Date.now(), explicit = false) {
 return explicit || new Date(now + 7 * 3600000).toISOString().slice(5, 10) === '11-11';
}
// A light scan is an explicitly partial capture, never evidence of deletions.
// Preserve each original row's observation time and source expiry.
export function mergePeakCoupons(previous, fresh) {
 if (!fresh.acquisition?.partial) return fresh;
 const key = row => JSON.stringify([row.merchant, String(row.id)]);
 const incoming = new Set(fresh.data.map(key));
 return {...fresh, data: [...fresh.data, ...(previous?.data ?? []).filter(row => !incoming.has(key(row)))
  .map(row => row.observed_at === undefined ? {...row, observed_at: previous.observed_at} : row)]};
}
const platform = row => row.platform ?? row.merchant;
const alive = (row, now) => Date.parse(row.expires_at ?? row.expiresAt ?? row.stop_display_at ?? row.conservative_time_window?.stop_display_at) > now;
const identity = row => JSON.stringify([platform(row), String(row.id), row.code ?? null]);
export function snapshotQuality(snapshot) {
 return Object.fromEntries(PEAK_PLATFORMS.map(key => [key, snapshot.shelves
  .filter(shelf => shelf.id === 'deals' || shelf.id === 'vouchers-' + key)
  .flatMap(shelf => shelf.items).filter(row => row.platform === key && row.status === 'AVAILABLE').length]));
}

// Report retained public data even when keeping the previous feed prevents a count drop.
export function retainedSnapshotPlatforms(previous, current, failures = []) {
 const entries = snapshot => snapshot.shelves.filter(shelf => shelf.id === 'deals' || shelf.id.startsWith('vouchers-'))
  .flatMap(shelf => shelf.items.filter(row => row.status === 'AVAILABLE').map(({rank, ...row}) => JSON.stringify([shelf.id, row])));
 const old = new Set(entries(previous));
 return [...new Set(current.shelves.filter(shelf => shelf.id === 'deals' || shelf.id.startsWith('vouchers-'))
  .flatMap(shelf => shelf.items.filter(({rank, ...row}) => row.status === 'AVAILABLE' && failures.includes(row.platform) &&
   old.has(JSON.stringify([shelf.id, row]))).map(row => row.platform)))];
}

// Input is normalized by the existing builder. Merge source rows, never public cards:
// every retained row still passes selection, honesty, coupon and affiliate guards.
export function antiDropMerge(input, golden, {now, window, failures = [], build} = {}) {
 if (!window || !golden?.input || golden.window.end <= now || !sameWindow(golden.window, window)) return {input, platforms: []};
 const freshSnapshot = build(input), fresh = snapshotQuality(freshSnapshot), old = snapshotQuality(build(golden.input));
 const platforms = PEAK_PLATFORMS.filter(key => failures.includes(key) && old[key] > 0 && fresh[key] < old[key] * 0.8);
 if (!platforms.length) return {input, platforms};
 const merged = structuredClone(input);
 for (const [get, set] of [
  [value => value.catalog?.records ?? [], (value, rows) => { value.catalog = {...value.catalog, records: rows}; }],
  [value => value.feeds?.coupons?.records ?? [], (value, rows) => { value.feeds = {...value.feeds, coupons: {records: rows}}; }]
 ]) {
  const rows = get(merged), shelfId = get(input) === input.catalog?.records ? 'deals' : null;
  const available = new Set(freshSnapshot.shelves.filter(shelf => shelfId ? shelf.id === shelfId : shelf.id.startsWith('vouchers-'))
   .flatMap(shelf => shelf.items).filter(row => row.status === 'AVAILABLE')
   .map(row => JSON.stringify([row.platform, row.id, row.code ?? null])));
  // Builder availability includes every supported expiry form and all publication guards.
  const keys = new Set(rows.filter(row => available.has(
   JSON.stringify([platform(row), platform(row) + ':' + row.id, row.code ?? null]))).map(identity));
  const retained = get(golden.input).filter(row => platforms.includes(platform(row)) && alive(row, now) && !keys.has(identity(row)));
  const replaced = new Set(retained.map(identity));
  set(merged, rows.filter(row => !replaced.has(identity(row))).concat(structuredClone(retained)));
 }
 const links = merged.links ?? [];
 // On a destination/path collision the fresh proof wins; a stale conflicting link is never revived.
 merged.links = links.concat((golden.input.links ?? []).filter(link => !links.some(fresh =>
  fresh.goPath === link.goPath || fresh.destination_url === link.destination_url)));
 return {input: merged, platforms};
}
export async function captureGolden({file = GOLDEN_FILE, input, snapshot, window, now, failures = [], fallback = [], allowFixtures = false}) {
 if (!window || failures.length || fallback.length || snapshot.fixtureOnly && !allowFixtures) return;
 const quality = snapshotQuality(snapshot);
 // Never call a partially populated inventory a golden snapshot.
 if (PEAK_PLATFORMS.some(key => !quality[key])) return;
 const previous = await readShield(file);
 if (validGolden(previous, {allowFixtures}) && sameWindow(previous.window, window)) {
  if (now >= Math.min(previous.window.start, window.start) || previous.locked) return;
  const score = value => [Math.min(...Object.values(value)), Object.values(value).reduce((a, b) => a + b, 0)];
  const old = score(snapshotQuality(previous.snapshot)), fresh = score(quality);
  const improvement = fresh.findIndex((value, index) => value !== old[index]);
  if (improvement < 0 || fresh[improvement] < old[improvement]) return;
 }
 const golden = {schema: 'jayt-golden-snapshot-v1', captured_at: new Date(now).toISOString(),
  window, locked: now >= window.start, quality, input, snapshot};
 if (!validGolden(golden, {allowFixtures})) throw Error('SHIELD_GOLDEN_INVALID');
 await saveShield(file, golden);
}

// A 429 parks the whole partner origin until Retry-After, including across Actions runs.
// No early retry and no long sleeps consume the peak scan budget.
export function peakTransport(fetchImpl, {now = Date.now, light = false, cooldowns = {}, failures = new Set()} = {}) {
 const deadline = now() + 44000;
 const fail = (url, reason) => {
  const source = new URL(url), host = source.hostname;
  const domain = source.searchParams.get('domain') ?? (host === 'datafeed.accesstrade.me' ? source.pathname : host);
  const scoped = PEAK_PLATFORMS.filter(key => domain.includes(key === 'tiktokshop' ? 'tiktok' : key));
  const affected = scoped.length ? scoped : host.includes('accesstrade') ? PEAK_PLATFORMS : [];
  affected.forEach(key => failures.add(key));
  return Object.assign(Error(reason), {status: 429});
 };
 return {cooldowns, failures, async fetch(url, options = {}) {
  const origin = new URL(url).origin, partner = !new URL(url).hostname.endsWith('cloudflare.com');
  if (partner && cooldowns[origin] > now()) throw fail(url, 'PEAK_RETRY_AFTER');
  const remaining = deadline - now();
  if (partner && light && remaining <= 0) throw fail(url, 'PEAK_SCAN_DEADLINE');
  const signal = partner && light ? AbortSignal.any([...(options.signal ? [options.signal] : []), AbortSignal.timeout(Math.max(1, remaining))]) : options.signal;
  let response;
  try { response = await fetchImpl(url, {...options, ...(signal ? {signal} : {})}); }
  catch (error) { if (partner) fail(url, 'PEAK_TIMEOUT'); throw error; }
  if (partner && (response.status === 429 || response.status >= 500)) {
   fail(url, 'PEAK_UPSTREAM_FAILED');
   if (response.status === 429) {
    const retry = response.headers.get('retry-after');
    const until = retry !== null && /^\d+(?:\.\d+)?$/.test(retry.trim()) ? now() + Number(retry) * 1000 : Date.parse(retry);
    cooldowns[origin] = Math.max(cooldowns[origin] ?? 0, Number.isFinite(until) ? until : now() + 60000);
   }
  }
  // Headers can arrive before a CSV/JSON body times out. That is still a feed failure.
  if (partner && response.body) {
   const reader = response.body.getReader();
   const body = new ReadableStream({
    async pull(controller) {
     try {
      const {done, value} = await reader.read();
      if (done) controller.close(); else controller.enqueue(value);
     } catch (error) { fail(url, 'PEAK_BODY_FAILED'); controller.error(error); }
    },
    cancel(reason) { return reader.cancel(reason); }
   });
   response = new Response(body, {status: response.status, statusText: response.statusText, headers: response.headers});
  }
  return response;
 }};
}
export function peakPriceSkus(rows, light, preferred = []) {
 if (!light) return rows;
 const byId = new Map(rows.map(row => [String(row.spid), row]));
 const ordered = [...new Set(preferred.map(String))].filter(id => byId.has(id));
 const selected = new Set(ordered);
 return [...ordered.map(id => byId.get(id)), ...rows.filter(row => !selected.has(String(row.spid)))].slice(0, 100);
}
