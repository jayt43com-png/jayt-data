import {mkdir, readFile, readdir, rename, rmdir, stat, writeFile} from 'node:fs/promises';
import {setTimeout} from 'node:timers/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {observationVariantKey, observedPrice, priceObservationsFor} from './list-price-evidence.mjs';
import {assertPriceHistoryNotShrunk} from './price-history-shrink-guard.mjs';

const DEFAULT_DIR = new URL('../state/price-history/', import.meta.url);
const DAY = 86400000;
const day = at => Math.floor((Date.parse(at) + 7 * 3600000) / DAY);
const historyFile = file => /^[a-z][a-z0-9_-]*(?:\.fixture)?\.jsonl$/.test(file);
const validPoint = point => point && typeof point.item_id === 'string' && point.item_id.trim() &&
 Number.isSafeInteger(point.price_vnd) && point.price_vnd > 0 &&
 typeof point.source_kind === 'string' && point.source_kind.trim() && Number.isFinite(Date.parse(point.observed_at)) &&
 (() => { try { const url = new URL(point.source_url); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; } })();
// Keep the lowest actual capture per item and Vietnam calendar day, so a later
// price increase cannot erase a real low. Contradictory replays invalidate a day.
function dailyPoints(points, now) {
 const days = new Map();
 for (const point of points) {
  if (!validPoint(point) || Date.parse(point.observed_at) <= now - 90 * DAY) continue;
  // 05/12: one point per identity (item, variant, seller) and day, the same identity the shrink guard counts;
  // keying by item alone let a renamed variant replace another series and HELD every deal-tiki run.
  const key = JSON.stringify([point.item_id, point.variant_key ?? null, point.seller_key ?? null, day(point.observed_at)]), previous = days.get(key);
  const at = Date.parse(point.observed_at), before = Date.parse(previous?.observed_at);
  if (!previous) days.set(key, {...point, source: point.source ?? point.source_url});
  else if (previous.conflicted || point.conflicted || at === before && (previous.price_vnd !== point.price_vnd ||
   previous.listing_price_vnd !== point.listing_price_vnd || previous.source_kind !== point.source_kind ||
   previous.source_url !== point.source_url || previous.variant_key !== point.variant_key || previous.seller_key !== point.seller_key)) {
   days.set(key, {...previous, conflicted: true});
  } else if (point.price_vnd < previous.price_vnd || point.price_vnd === previous.price_vnd && at > before)
   days.set(key, {...point, source: point.source ?? point.source_url});
 }
 return [...days.values()].sort((a, b) => Date.parse(a.observed_at) - Date.parse(b.observed_at));
}
const fixtureSource = point => /(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id]));
// Retain actual source instants, including unchanged prices on different days.
// Replaying a capture never advances its date. Fixture rows cannot prove live lows.
export async function appendFeedPriceHistory(records, {directory = DEFAULT_DIR, fixtureOnly = false, now = Date.now()} = {}) {
 if (directory === false) return 0;
 const groups = new Map();
 for (const record of records) {
  const price = observedPrice(record), observed_at = record.observed_at ?? record.observedAt;
  const source_url = record.product_url ?? record.source_url ?? record.priceSource?.source_url;
  const source_kind = record.priceSource?.source_kind ?? record.priceSource?.provider ?? record.source_kind;
  const platform = record.platform ?? record.merchant;
  if (!price || !record.id || !/^[a-z][a-z0-9_-]*$/.test(platform ?? '') || !Number.isFinite(Date.parse(observed_at)) || !source_kind) continue;
  try { if (new URL(source_url).protocol !== 'https:') continue; } catch { continue; }
  const point = {item_id: record.id, platform, variant_key: observationVariantKey(record),
   seller_key: record.seller_key, price_vnd: price, listing_price_vnd: record.listingPrice ?? record.listing_price_vnd ?? null,
   observed_at, source: source_url, source_kind, source_url, source_updated_at: record.source_updated_at ?? record.priceSource?.source_updated_at,
   fixtureOnly: fixtureOnly || record.fixtureOnly === true || fixtureSource(record)};
  const file = platform + (point.fixtureOnly ? '.fixture' : '') + '.jsonl';
  if (!groups.has(file)) groups.set(file, []);
  groups.get(file).push(point);
 }
 const dir = directory instanceof URL ? fileURLToPath(directory) : directory;
 let files;
 try { files = await readdir(dir); } catch (error) { if (error.code !== 'ENOENT') throw error; files = []; }
 if (!groups.size && !files.some(historyFile)) return 0;
 await mkdir(directory, {recursive: true});
 const locks = [], pending = new Map();
 try {
  // Keep every file locked through validation and replacement. A shared order
  // prevents collectors from deadlocking while acquiring multiple file locks.
  for (const file of [...new Set([...files.filter(historyFile), ...groups.keys()])].sort()) {
   const lock = join(dir, file + '.lock'), deadline = Date.now() + 30000;
   while (true) {
    try { await mkdir(lock); break; }
    catch (error) {
     if (error.code !== 'EEXIST' || Date.now() >= deadline) throw error;
     // A writer killed mid-merge (run timeout) leaves its lock behind; a lock older than 2 minutes is orphaned (the merge takes seconds).
     try { if (Date.now() - (await stat(lock)).mtimeMs > 120000) await rmdir(lock); } catch { /* lock released meanwhile */ }
     await setTimeout(10);
    }
   }
   locks.push(lock);
   let previous = [];
   try { previous = (await readFile(join(dir, file), 'utf8')).split('\n').filter(Boolean).map(JSON.parse); }
   catch (error) { if (error.code !== 'ENOENT') throw error; }
   const points = dailyPoints([...previous, ...(groups.get(file) ?? [])], now);
   assertPriceHistoryNotShrunk(previous, points);
   pending.set(file, points);
  }
  for (const [file, points] of pending) {
   const temporary = join(dir, file + '.tmp');
   await writeFile(temporary, points.map(point => JSON.stringify(point)).join('\n') + (points.length ? '\n' : ''));
   await rename(temporary, join(dir, file));
  }
 } finally { await Promise.all(locks.map(lock => rmdir(lock))); }
 return [...groups.values()].reduce((sum, points) => sum + points.length, 0);
}

// A new local collection must span seven days before it feeds lowest-price
// decisions. Never round a few repeated captures into a week of history.
export async function readFeedPriceHistory({directory = DEFAULT_DIR, now = Date.now(), minimumDays = 7, records} = {}) {
 if (directory === false) return [];
 const dir = directory instanceof URL ? fileURLToPath(directory) : directory;
 let files;
 try { files = await readdir(dir); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
 const groups = new Map();
 for (const file of files.filter(file => /^[a-z][a-z0-9_-]*\.jsonl$/.test(file))) {
  const lines = (await readFile(join(dir, file), 'utf8')).split('\n').filter(Boolean);
  for (const line of lines) {
   const point = JSON.parse(line), at = Date.parse(point.observed_at);
   if (!validPoint(point) || point.conflicted || point.fixtureOnly || fixtureSource(point) || at > now || at <= now - 30 * DAY) continue;
   const key = JSON.stringify([point.platform, point.item_id, point.variant_key, point.seller_key]);
   if (!groups.has(key)) groups.set(key, []);
   groups.get(key).push(point);
  }
 }
 const history = [...groups.values()].flatMap(points => {
  const first = points[0];
  points = dailyPoints(priceObservationsFor({id: first.item_id, platform: first.platform, variant_key: first.variant_key,
   seller_key: first.seller_key}, {priceObservations: points, now}), now).filter(point => !point.conflicted);
  if (!points.length) return [];
  const times = points.map(point => Date.parse(point.observed_at));
  return new Set(times.map(at => Math.floor(at / 86400000))).size >= minimumDays &&
   Math.max(...times) - Math.min(...times) >= minimumDays * 86400000 ? points : [];
 });
 // Keep unrelated products out of the retained snapshot input and D1 envelope.
 return records ? records.flatMap(record => {
  // Cloud deal rows keep domain-prefixed IDs; the collectors already persist
  // platform-prefixed IDs. Rebind only this exact, known product identity.
  const domain = {tiki: 'tiki.vn', cellphones: 'cellphones.com.vn'}[record.platform];
  const localId = domain && record.product_id != null && record.id === domain + ':' + record.product_id ?
   record.platform + ':' + record.product_id : null;
  const points = localId ? history.map(point => point.platform === record.platform && point.item_id === localId ?
   {...point, item_id: record.id} : point) : history;
  return priceObservationsFor(record, {priceObservations: points, now});
 }) : history;
}

// Private reader contract; a thin sample never exposes a minimum price. Callers
// with an already loaded history can reuse it without one disk read per SKU.
export async function price_min_30d(id, {directory = DEFAULT_DIR, now = Date.now(), priceObservations} = {}) {
 const history = priceObservations ?? await readFeedPriceHistory({directory, now, minimumDays: 0});
 const points = dailyPoints(history.filter(point => point?.item_id === id && validPoint(point) &&
  !point.conflicted && !point.fixtureOnly && !fixtureSource(point) && Date.parse(point.observed_at) <= now &&
  Date.parse(point.observed_at) > now - 30 * DAY), now).filter(point => !point.conflicted);
 // IDs must describe one variant, seller, platform and source, never a blended low.
 const identities = new Set(points.map(point => JSON.stringify([point.platform, point.variant_key, point.seller_key,
  point.source_kind, point.source_url])));
 if (identities.size > 1) return {value: null, point_count: 0};
 return {value: points.length >= 7 ? Math.min(...points.map(point => point.price_vnd)) : null, point_count: points.length};
}
