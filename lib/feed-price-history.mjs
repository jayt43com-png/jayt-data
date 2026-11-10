import {appendFile, mkdir, readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {observationVariantKey, observedPrice, priceObservationsFor} from './list-price-evidence.mjs';

const DEFAULT_DIR = new URL('../state/price-history/', import.meta.url);
const fixtureSource = point => /(?:offline-fixture|fixture-only|TESTONLY)/i.test(JSON.stringify([point.source_url, point.product_url, point.item_id, point.id]));
// Append actual source instants, including unchanged prices. Replaying a capture
// does not advance its date; priceObservationsFor deduplicates identical instants
// and rejects contradictions. Fixture rows stay marked and cannot prove live lows.
export async function appendFeedPriceHistory(records, {directory = DEFAULT_DIR, fixtureOnly = false} = {}) {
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
   observed_at, source_kind, source_url, source_updated_at: record.source_updated_at ?? record.priceSource?.source_updated_at,
   fixtureOnly: fixtureOnly || record.fixtureOnly === true || fixtureSource(record)};
  const file = platform + (point.fixtureOnly ? '.fixture' : '') + '.jsonl';
  if (!groups.has(file)) groups.set(file, []);
  groups.get(file).push(point);
 }
 if (!groups.size) return 0;
 await mkdir(directory, {recursive: true});
 const dir = directory instanceof URL ? fileURLToPath(directory) : directory;
 for (const [file, points] of groups) await appendFile(join(dir, file), points.map(point => JSON.stringify(point)).join('\n') + '\n');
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
   if (point.fixtureOnly || fixtureSource(point) || !Number.isFinite(at) || at > now || at < now - 30 * 86400000) continue;
   const key = JSON.stringify([point.platform, point.item_id, point.variant_key, point.seller_key]);
   if (!groups.has(key)) groups.set(key, []);
   groups.get(key).push(point);
  }
 }
 const history = [...groups.values()].flatMap(points => {
  const first = points[0];
  points = priceObservationsFor({id: first.item_id, platform: first.platform, variant_key: first.variant_key,
   seller_key: first.seller_key}, {priceObservations: points, now});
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
