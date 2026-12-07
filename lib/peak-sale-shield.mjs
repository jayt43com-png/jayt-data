import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {dirname, resolve} from 'node:path';
import {refreshSaleCalendar} from './sale-calendar.mjs';
import {validateSnapshot, snapshotRegistry, SNAPSHOT_MIN_REMAINING_MS} from './site-snapshot.mjs';
import schema from '../config/site-snapshot-v1.schema.json' with {type: 'json'};

export const GOLDEN_FILE = 'state/snapshots/golden-snapshot.json';
export const SHIELD_PLATFORMS = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const HOUR = 3600000;
export const MAX_PEAK_EVENT_HOURS = 96;
const platform = item => item.id.split(':')[0];
const market = shelf => shelf.id === 'deals' || shelf.id.startsWith('vouchers-');
const items = snapshot => snapshot.shelves.filter(market).flatMap(shelf => shelf.items);
const counts = snapshotQuality;
const sameWindow = (a, b) => a && b && a.start < b.end && b.start < a.end;
export async function readShield(file) {
 return queued(file, async () => {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
 });
}
const pendingOperations = new Map();
async function queued(file, action) {
 // Readers must close before a same-file rename on Windows; other files remain independent.
 const key = typeof file === 'string' ? resolve(file) : file;
 const previous = pendingOperations.get(key) ?? Promise.resolve();
 const pending = previous.catch(() => {}).then(action);
 pendingOperations.set(key, pending);
 try { return await pending; }
 finally { if (pendingOperations.get(key) === pending) pendingOperations.delete(key); }
}
async function atomic(file, value) {
 return queued(file, () => writeAtomic(file, value));
}
async function writeAtomic(file, value) {
 await mkdir(dirname(file), {recursive: true});
 // Concurrent jobs must never truncate or rename another writer's staged JSON.
 const temporary = file + '.' + randomUUID() + '.tmp';
 try {
  await writeFile(temporary, JSON.stringify(value, null, 1) + '\n');
  for (let attempt = 0; ; attempt++) {
   try { await rename(temporary, file); break; }
   catch (error) {
    // Windows can briefly lock the destination while another job reads it.
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= 5) throw error;
    await delay(10 * 2 ** attempt);
   }
  }
 } finally { await rm(temporary, {force: true}); }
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
export function snapshotQuality(snapshot) {
 return Object.fromEntries(SHIELD_PLATFORMS.map(key => [key, snapshot.shelves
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

async function bounded(work, signal) {
 signal.throwIfAborted();
 let abort;
 const cancelled = new Promise((_, reject) => {
  abort = () => reject(signal.reason);
  signal.addEventListener('abort', abort, {once: true});
 });
 try { return await Promise.race([Promise.resolve().then(() => { signal.throwIfAborted(); return work(); }), cancelled]); }
 finally { signal.removeEventListener('abort', abort); }
}

export function peakWindow(calendar, {now = Date.now(), allowFixtures = false} = {}) {
 if (!calendar) return null;
 const current = refreshSaleCalendar(calendar, {now});
 const events = current.studio.events.filter(row => row.status === 'verified' && row.verified !== false &&
  (allowFixtures || !row.fixtureOnly) && Date.parse(row.verifiedAt) <= now &&
  // A mega-sale day, not a long-running campaign: Lazada listings that run until 2028 or 2030 (Flash Deals, Mega...) kept the shield on permanently,
  // so scheduled runs only ever deferred and never collected live data.
  Date.parse(row.end) - Date.parse(row.start) <= MAX_PEAK_EVENT_HOURS * HOUR &&
  Date.parse(row.start) - 12 * HOUR <= now && now < Date.parse(row.end));
 if (!events.length) return null;
 return {key: events.map(row => row.id).sort().join('|'),
  start: Math.min(...events.map(row => Date.parse(row.start))), end: Math.max(...events.map(row => Date.parse(row.end)))};
}
export function peakLightEnabled(calendar, {now = Date.now(), explicit = false, allowFixtures = false} = {}) {
 return explicit || new Date(now + 7 * HOUR).toISOString().slice(5, 10) === '11-11' ||
  Boolean(peakWindow(calendar, {now, allowFixtures}));
}

// The original snapshot and redirect registry must pass at their original clock.
// The final builder still validates every retained item at today's clock.
export function validGolden(golden, {allowFixtures = false} = {}) {
 try {
  return golden?.schema === 'jayt-golden-snapshot-v1' && golden.input &&
   Number.isFinite(golden.window?.start) && golden.window.end > golden.window.start &&
   Number.isFinite(Date.parse(golden.snapshot?.generatedAt)) &&
   validateSnapshot(golden.snapshot, schema, {now: Date.parse(golden.snapshot.generatedAt), links: snapshotRegistry(golden.input.links ?? []), allowFixtures}).status === 'PASS' &&
   (!golden.links || validateSnapshot(golden.snapshot, schema, {now: Date.parse(golden.snapshot.generatedAt), links: golden.links, allowFixtures}).status === 'PASS');
 } catch { return false; }
}
export async function captureGolden(input, snapshot, {root = '.', now = Date.now(), allowFixtures = false, failedPlatforms = []} = {}) {
 if (allowFixtures && root === '.') return;
 const window = peakWindow(input.saleCalendar, {now, allowFixtures});
 if (!window || failedPlatforms.length || input.peakShield?.active || !SHIELD_PLATFORMS.every(key => counts(snapshot)[key] > 0)) return;
 const file = resolve(root, GOLDEN_FILE), previous = await readShield(file);
 const quality = value => { const n = Object.values(counts(value)); return [Math.min(...n), n.reduce((a, b) => a + b, 0), Math.min(...items(value).map(item => Date.parse(item.expiresAt)))]; };
 if (validGolden(previous, {allowFixtures}) && sameWindow(previous.window, window)) {
  if (now >= Math.min(previous.window.start, window.start) || previous.locked) return;
  const old = quality(previous.snapshot), fresh = quality(snapshot);
  const improvement = fresh.findIndex((score, index) => score !== old[index]);
  if (improvement < 0 || fresh[improvement] < old[improvement]) return;
 }
 const golden = {schema: 'jayt-golden-snapshot-v1', window, locked: now >= window.start, snapshot, links: snapshotRegistry(input.links ?? []), input: {...input, peakShield: undefined}};
 if (!validGolden(golden, {allowFixtures})) throw Error('SHIELD_GOLDEN_INVALID');
 await atomic(file, golden);
}

export function shieldInput(input, golden, {now = Date.now(), failedPlatforms = [], allowFixtures = false} = {}) {
 const clean = {...input}; delete clean.peakShield;
 const window = peakWindow(clean.saleCalendar ?? golden?.input?.saleCalendar, {now, allowFixtures});
 if (!window || !failedPlatforms.length || !validGolden(golden, {allowFixtures}) || !sameWindow(golden.window, window)) return clean;
 golden = {...golden, links: golden.links ?? snapshotRegistry(golden.input.links ?? [])};
 clean.peakShield = {golden, failedPlatforms, active: false};
 // Resolve only original, already verified affiliate routes; keep current routes authoritative.
 clean.links = [...(clean.links ?? [])];
 for (const link of golden.links) if (!clean.links.some(row => row.goPath === link.goPath || row.destination_url === link.destination_url)) clean.links.push(link);
 return clean;
}

export function antiDropMerge(shelves, input, {now = Date.now(), allowFixtures = false} = {}) {
 const shield = input.peakShield;
 if (!shield || !validGolden(shield.golden, {allowFixtures}) || !peakWindow(input.saleCalendar ?? shield.golden.input?.saleCalendar, {now, allowFixtures})) return [];
 const restored = [];
 const withdrawn = new Set();
 const visit = value => {
  if (!value || typeof value !== 'object') return;
  const key = value.platform ?? value.merchant;
  if (value.id != null && SHIELD_PLATFORMS.includes(key) && (value.stock === 0 || value.in_stock === false || value.has_inventory === false ||
   ['EXPIRED', 'OUT_OF_STOCK', 'RECHECK_REQUIRED'].includes(value.status) || Date.parse(value.expires_at ?? value.expiresAt ?? value.stop_display_at ?? value.conservative_time_window?.stop_display_at) <= now)) withdrawn.add(key + ':' + value.id);
  for (const child of Object.values(value)) visit(child);
 };
 visit({...input, peakShield: undefined});
 for (const key of SHIELD_PLATFORMS.filter(key => shield.failedPlatforms.includes(key))) {
  const fresh = item => Date.parse(item.expiresAt) > now && !(Date.parse(item.source?.checkedAt) + 72 * 3600000 <= now + SNAPSHOT_MIN_REMAINING_MS);
  const old = items(shield.golden.snapshot).filter(item => platform(item) === key && fresh(item));
  const current = shelves.filter(market).flatMap(shelf => shelf.items).filter(item => platform(item) === key);
  if (!old.length || current.length >= old.length * .8) continue;
  for (const shelf of shelves.filter(market)) {
   const source = shield.golden.snapshot.shelves.find(row => row.id === shelf.id);
   for (const item of source.items.filter(item => platform(item) === key && fresh(item))) {
    if (withdrawn.has(item.id)) continue;
    if ([...(input.peakPriceRejections ?? []), ...(input.couponRechecks?.recheckQueue ?? [])].some(row =>
     (row.platform ?? row.merchant) === key && key + ':' + row.id === item.id)) continue;
    if (shelf.items.some(row => row.id === item.id)) continue;
    if (!input.links.some(link => link.goPath === item.goPath && shield.golden.links.some(old => old.goPath === link.goPath && old.aff_link === link.aff_link))) continue;
    shelf.items.push({...structuredClone(item), rank: shelf.items.length + 1});
    restored.push(key);
   }
  }
 }
 shield.active = restored.length > 0;
 return [...new Set(restored)];
}
export async function shieldStatus(input, {root = '.', now = Date.now(), light, retainedPlatforms = []} = {}) {
 const status = {item: 'V2-300', checked_at: new Date(now).toISOString(),
  status: input.peakShield?.active || retainedPlatforms.length ? 'SHIELD_FALLBACK_ACTIVE' : 'READY',
  SHIELD_FALLBACK_ACTIVE: Boolean(input.peakShield?.active || retainedPlatforms.length), ...(light ? {peakLight: light} : {})};
 await atomic(resolve(root, 'state/V2-300.status.json'), status);
 const file = resolve(root, 'state/cloud/status.json'), cloud = await readShield(file);
 if (cloud?.jobs) {
  cloud.jobs['peak-sale-shield'] = {status: status.status, failed: false, consecutiveFailures: 0};
  cloud.SHIELD_FALLBACK_ACTIVE = status.SHIELD_FALLBACK_ACTIVE;
  await atomic(file, cloud);
 }
}

// Never wait past the fast lane's deadline or retry before a partner's Retry-After.
// Cooldowns are persisted by the caller, including across workflow invocations.
export function peakTransport(fetchImpl, {now = Date.now, budgetMs = 44000, timeoutMs = 4000, cooldowns = {}, failures = new Set(), sleep = ms => new Promise(resolve => setTimeout(resolve, ms)), maxWaitMs = 5000} = {}) {
 const deadline = now() + budgetMs;
 const successes = new Set();
 const sourceKey = url => {
  const target = new URL(url);
  if (target.hostname === 'api.accesstrade.vn' && target.searchParams.has('domain')) return target.origin + '?domain=' + encodeURIComponent(target.searchParams.get('domain'));
  if (target.hostname === 'datafeed.accesstrade.me') return target.origin + target.pathname;
  return target.origin;
 };
 const fetch = async (url, options = {}) => {
  const origin = new URL(url).origin, source = sourceKey(url);
  // 14/11: a short partner Retry-After (AccessTrade answers 1 s) is waited out inside the budget instead of deferring the whole job; longer cooldowns still defer.
  const wait = (cooldowns[origin] ?? 0) - now();
  if (wait > 0 && wait <= maxWaitMs && now() + wait < deadline) await sleep(wait + 50);
  if (now() >= deadline || (cooldowns[origin] ?? 0) > now()) { failures.add(source); throw Error('SHIELD_DEFERRED'); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(Error('SHIELD_TIMEOUT')), Math.max(1, Math.min(timeoutMs, deadline - now())));
  const signal = AbortSignal.any([...(options.signal ? [options.signal] : []), controller.signal]);
  let streaming = false;
  try {
   let response = await bounded(() => fetchImpl(url, {...options, signal}), signal);
   if (response.status === 429 || response.status >= 500) failures.add(source);
   if (response.status === 429) {
    const previous = cooldowns[origin] ?? 0;
    // Persist a safe cooldown even if the error body itself stalls or disconnects.
    cooldowns[origin] = Math.max(previous, now() + 60000);
    let retry = response.headers.get('retry-after') ?? response.headers.get('retry_after');
    if (retry == null && /application\/json/i.test(response.headers.get('content-type') ?? '')) {
     const copy = response.clone(), reader = copy.body?.getReader();
     if (reader) try {
      let body = '', bytes = 0;
      while (bytes < 16384) {
       signal.throwIfAborted();
       const {value, done} = await bounded(() => reader.read(), signal); if (done) break;
       bytes += value.length; if (bytes > 16384) break;
       body += new TextDecoder().decode(value);
      }
      if (bytes <= 16384) { const error = JSON.parse(body); retry = error.retry_after ?? error.error?.retry_after; }
     } catch { /* Missing backoff uses a conservative one-minute cooldown. */ }
     finally { void reader.cancel().catch(() => {}); }
    }
    const until = /^\d+(?:\.\d+)?$/.test(String(retry ?? '')) ? now() + Number(retry) * 1000 : Date.parse(retry);
    cooldowns[origin] = Math.max(previous, Number.isFinite(until) ? until : cooldowns[origin]);
   }
   if (response.status >= 200 && response.status < 300) {
    if (!response.body) successes.add(source);
    else {
     const reader = response.body.getReader();
     streaming = true;
     const body = new ReadableStream({
      async pull(controller) {
       try {
        const {done, value} = await bounded(() => reader.read(), signal);
        if (done) { successes.add(source); clearTimeout(timer); controller.close(); }
        else controller.enqueue(value);
       } catch (error) {
        failures.add(source); clearTimeout(timer); controller.error(error);
        void reader.cancel(error).catch(() => {});
       }
      },
      cancel(reason) { clearTimeout(timer); return reader.cancel(reason); }
     });
     response = new Response(body, {status: response.status, statusText: response.statusText, headers: response.headers});
    }
   }
   return response;
  } catch (error) { if (error.message !== 'SHIELD_DEFERRED') failures.add(source); throw error; }
  finally { if (!streaming) clearTimeout(timer); }
 };
 return {fetch, cooldowns, failures, successes, deadline};
}

export function peakFailedSources(transport, previous = [], previousSources) {
 const source = origin => {
  const host = new URL(origin).hostname;
  if (host === 'api.accesstrade.vn' && new URL(origin).searchParams.has('domain') || host === 'datafeed.accesstrade.me' && new URL(origin).pathname !== '/') return origin;
  for (const domain of ['shopee.vn', 'tiki.vn', 'lazada.vn', 'tiktok.com', 'cellphones.com.vn']) if (host === domain || host.endsWith('.' + domain)) return 'https://' + domain;
  return new URL(origin).origin;
 };
 // Legacy platform-only state cannot prove which partner recovered. Keep the
 // direct Shopee/Tiki holds until those feeds are actually checked again.
 const inherited = previousSources ?? previous.map(key => key === 'shopee' || key === 'tiki' ? 'https://' + key + '.vn' : 'https://api.accesstrade.vn');
 const recovered = new Set([...transport.successes].map(source));
 return [...new Set([...inherited.map(source).filter(origin => !recovered.has(origin)), ...[...transport.failures].map(source)])]
  .filter(origin => failedFeedPlatforms([origin]).length);
}
export function peakFailures(transport, previous = [], previousSources) {
 return failedFeedPlatforms(peakFailedSources(transport, previous, previousSources));
}

export function failedFeedPlatforms(failures) {
 const affected = new Set();
 for (const origin of failures) {
  const host = new URL(origin).hostname;
  if (host === 'api.accesstrade.vn' || host === 'datafeed.accesstrade.me') {
   const scope = new URL(origin).searchParams.get('domain') ?? (host === 'datafeed.accesstrade.me' ? new URL(origin).pathname : '');
   const scoped = SHIELD_PLATFORMS.filter(key => scope.includes(key === 'tiktokshop' ? 'tiktok' : key));
   (scoped.length ? scoped : SHIELD_PLATFORMS).forEach(key => affected.add(key));
  }
  for (const [domain, key] of [['tiki.vn', 'tiki'], ['shopee.vn', 'shopee'], ['lazada.vn', 'lazada'], ['tiktok.com', 'tiktokshop'], ['cellphones.com.vn', 'cellphones']]) if (host === domain || host.endsWith('.' + domain)) affected.add(key);
 }
 return [...affected];
}

export async function runPeakLight({scanCoupons, checkPrice, skus = [], now = Date.now, budgetMs = 44000, concurrency = 20} = {}) {
 const started = now(), deadline = started + budgetMs;
 const controller = new AbortController(), signal = controller.signal;
 const timer = setTimeout(() => controller.abort(Error('SHIELD_TIMEOUT')), Math.max(1, Math.ceil(budgetMs)));
 let coupons, next = 0;
 const couponWork = (async () => { try { coupons = await bounded(() => scanCoupons({signal}), signal); } catch { coupons = {status: 'HELD'}; } })();
 const selected = skus.slice(0, 100), prices = [];
 try { await Promise.all(Array.from({length: Math.min(concurrency, selected.length)}, async () => {
  while (next < selected.length && now() < deadline && !signal.aborted) {
   const index = next++;
   try { prices[index] = await bounded(() => checkPrice(selected[index], {signal}), signal); } catch { prices[index] = {reason: 'SOURCE_UNAVAILABLE'}; }
  }
 }));
 await couponWork;
 } finally { clearTimeout(timer); }
 return {coupons, prices, selected: selected.length, checked: prices.filter(row => row && row.reason == null && Number.isSafeInteger(row.price_vnd) && row.price_vnd > 0).length, elapsedMs: now() - started};
}
