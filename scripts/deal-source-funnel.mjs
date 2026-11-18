import {readFile, rename, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {sourceTime} from '../lib/data-window.mjs';
import {platformKey} from '../lib/fair-ranking.mjs';
import {validateRegistryEntry} from '../lib/image-registry.mjs';
import {AUTO_OWNER, safeHttps} from '../lib/image-auto-gate.mjs';
import {observedPrice} from '../lib/list-price-evidence.mjs';
import {deriveMedia} from '../lib/media-derive.mjs';
import {safeImage} from '../lib/site-snapshot.mjs';
import {PLATFORMS, selectorInput} from './deal-selector.mjs';
import {gateHarvestImages} from './image-auto-harvester.mjs';

const HOUR = 3600000;
const text = value => typeof value === 'string' && value.trim();
const platform = row => platformKey(row ?? {}) || 'unknown';
const itemId = row => row.id ?? row.item_id ?? row.itemId;
const hasId = value => Boolean(text(value) || Number.isSafeInteger(value));
const key = (row, id) => JSON.stringify([platform(row), String(id)]);
const observed = row => sourceTime(row.observed_at ?? row.observedAt);

function hasPriceSource(row, price, at) {
 if ([row.source, row.source_url, row.sourceUrl, row.product_url, row.productUrl].some(text)) return true;
 // The deal collector can carry its provider source only in the price evidence.
 const proof = row.discountEvidence;
 return proof && proof.basis !== 'VOUCHER_VERIFIED' && observedPrice(proof) === price && observed(proof) === at &&
  text(proof.source_kind ?? proof.sourceKind) && safeHttps(proof.source_url ?? proof.sourceUrl);
}

function hasSalePrice(row, now) {
 const price = observedPrice(row), at = observed(row);
 return price !== null && !['LISTING', 'VARIANT_RANGE'].includes(row.priceKind ?? row.price_kind) &&
  !row.historical && hasPriceSource(row, price, at) &&
  at <= now && now - at < 72 * HOUR &&
  [row.expires_at, row.expiresAt, row.refresh_by].every(value => value == null || sourceTime(value) > now);
}

function newest(rows) {
 let latest = rows[0], at = observed(latest), conflicting = false;
 if (!Number.isFinite(at)) return null;
 for (const row of rows.slice(1)) {
  const time = observed(row);
  if (!Number.isFinite(time)) return null;
  if (time > at) { latest = row; at = time; conflicting = false; }
  else if (time === at && JSON.stringify(row) !== JSON.stringify(latest)) conflicting = true;
 }
 return conflicting ? null : latest;
}

function imageCheck({imageRegistry, imageHarvest}, now) {
 const registered = new Map(), harvested = new Map(), rejected = new Set();
 for (const entry of imageRegistry?.images ?? []) {
  if (!registered.has(entry?.url)) registered.set(entry?.url, entry);
 }
 for (const entry of imageRegistry?.rejections ?? []) {
  if (entry.kind === 'deal' && entry.media?.rejected?.length) rejected.add(key(entry, entry.itemId));
 }
 if (imageHarvest && gateHarvestImages(imageRegistry, imageHarvest, {now}).status === 'PASS') {
  const products = new Map(imageHarvest.items.filter(item => item.kind === 'deal').map(item => [item.id, item.product]));
  for (const entry of imageRegistry.images) {
   if (entry.owner === AUTO_OWNER && entry.kind === 'deal' && products.has(entry.itemId)) {
    harvested.set(key(products.get(entry.itemId), entry.itemId), entry);
   }
  }
 }
 return (row, identity) => {
  if (rejected.has(identity)) return false;
  const photo = harvested.get(identity);
  const url = photo?.imageUrl ?? row.image_url ?? row.imageUrl ?? row.image;
  if (!safeImage(url)) return false;
  const entry = photo ?? registered.get(url);
  if (!photo && !validateRegistryEntry(entry, {now}).valid) return false;
  const image = photo?.candidate?.provider === 'official-feed' ? {...photo, feedUrl: url} : entry;
  return Boolean(deriveMedia({kind: 'product', image}).src);
 };
}

// Each supplied marketplace is a complete, identity-normalized capture before filtering.
function rawRecordsByMarketplace(feed) {
 if (feed == null) return new Map();
 if (typeof feed !== 'object' || Array.isArray(feed)) throw Error('DEAL_SOURCE_FUNNEL_RAW_FEED_INVALID');
 return new Map(Object.entries(feed).map(([name, rows]) => {
  if (!PLATFORMS.includes(name) || !Array.isArray(rows)) throw Error('DEAL_SOURCE_FUNNEL_RAW_FEED_INVALID');
  const {records} = selectorInput(rows);
  if (records.some(row => platform(row) !== name)) throw Error('DEAL_SOURCE_FUNNEL_RAW_FEED_PLATFORM_MISMATCH');
  return [name, records];
 }));
}

export function buildDealSourceFunnel(input, snapshot, {now = sourceTime(snapshot?.generatedAt)} = {}) {
 const shelf = Array.isArray(snapshot?.shelves) ? snapshot.shelves.find(value => value?.id === 'deals') : null;
 if (snapshot && (!Array.isArray(shelf?.items) || !Number.isFinite(now))) throw Error('DEAL_SOURCE_FUNNEL_SNAPSHOT_INVALID');
 // The retained catalog has already passed collector filters, so it cannot supply the raw denominator.
 const catalog = input?.catalog;
 const hasCatalog = catalog != null;
 const rawFeed = rawRecordsByMarketplace(input?.rawDealFeed);
 const records = hasCatalog ? selectorInput(catalog).records.filter(row => !rawFeed.has(platform(row))) : [];
 for (const rows of rawFeed.values()) for (const row of rows) records.push(row);
 const hasImage = shelf && (hasCatalog || rawFeed.size) ? imageCheck(input, now) : null;
 const stats = name => {
  const raw = rawFeed.has(name) ? 0 : null;
  const measured = shelf && (hasCatalog || raw !== null) ? 0 : null;
  return {raw, with_sale_price: measured, with_valid_image: measured, in_snapshot: measured,
   snapshot_total: shelf ? 0 : null, snapshot_outside_funnel: measured};
 };
 const marketplaces = new Map(PLATFORMS.map(name => [name, stats(name)]));
 const statsFor = name => {
  if (!marketplaces.has(name)) marketplaces.set(name, stats(name));
  return marketplaces.get(name);
 };
 const candidates = new Map(), published = new Map();
 let missing_identity = 0;
 for (const row of records) {
  const id = itemId(row);
  if (!hasId(id)) { missing_identity++; continue; }
  const identity = key(row, id), group = candidates.get(identity) ?? [];
  group.push(row);
  candidates.set(identity, group);
 }
 for (const item of shelf?.items ?? []) {
  const prefix = `${item.platform}:`;
  const id = typeof item.id === 'string' && item.id.startsWith(prefix) ? item.id.slice(prefix.length) : item.id;
  published.set(key(item, id), platform(item));
 }
 for (const [identity, group] of candidates) {
  const counts = statsFor(platform(group[0]));
  if (counts.raw !== null) counts.raw++;
  if (!shelf) continue;
  const row = newest(group);
  if (!row || !hasSalePrice(row, now)) continue;
  counts.with_sale_price++;
  if (!hasImage(row, identity)) continue;
  counts.with_valid_image++;
  if (published.delete(identity)) { counts.in_snapshot++; counts.snapshot_total++; }
 }
 for (const name of published.values()) {
  const counts = statsFor(name);
  counts.snapshot_total++;
  if (counts.snapshot_outside_funnel !== null) counts.snapshot_outside_funnel++;
 }
 for (const counts of marketplaces.values()) {
  counts.drops = counts.in_snapshot === null ? null : {
   with_sale_price: counts.raw === null ? null : counts.raw - counts.with_sale_price,
   with_valid_image: counts.with_sale_price - counts.with_valid_image,
   in_snapshot: counts.with_valid_image - counts.in_snapshot};
  counts.biggest_drop = null;
  if (counts.raw === null || counts.drops === null) continue;
  // In a tie, keep the first step where the loss occurs.
  for (const [stage, count] of Object.entries(counts.drops)) {
   if (count > (counts.biggest_drop?.count ?? 0)) counts.biggest_drop = {stage, count};
  }
 }
 return {schema: 'jayt-deal-source-funnel-v1', as_of: shelf ? new Date(now).toISOString() : null,
  input_stage: !rawFeed.size ? 'raw_feed_missing' : rawFeed.size === PLATFORMS.length ? 'raw_feed' : 'raw_feed_partial',
  missing_identity,
  per_marketplace: Object.fromEntries(marketplaces)};
}

async function read(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

async function updateSourceHealth(funnel) {
 const root = 'state/cloud';
 const latest = join(root, 'source-health-report.json');
 const health = await read(latest);
 const generated = sourceTime(health?.generated_at);
 if (health?.schema !== 'jayt-voucher-source-health-v1' || !Number.isFinite(generated) ||
  health.day !== new Date(generated).toISOString().slice(0, 10) || !(generated <= sourceTime(funnel.as_of))) {
  throw Error('DEAL_SOURCE_FUNNEL_SOURCE_HEALTH_INVALID');
 }
 const content = JSON.stringify({...health, deal_source_funnel: funnel}, null, 1) + '\n';
 // The live feed workflow runs this after collection and uploads both views of source health.
 for (const file of [join(root, 'source-health-report', health.day + '.json'), latest]) {
  await writeFile(file + '.tmp', content);
  await rename(file + '.tmp', file);
 }
}

export async function runDealSourceFunnel({inputFile = 'state/cloud/snapshot-input.json',
 snapshotFile = 'state/cloud/site-snapshot.json', requireInput = false} = {}) {
 const [input, snapshot] = await Promise.all([read(inputFile), read(snapshotFile)]);
 if (requireInput && (!input || typeof input !== 'object' || Array.isArray(input) || input.catalog == null)) {
  throw Error('DEAL_SOURCE_FUNNEL_INPUT_INVALID');
 }
 return buildDealSourceFunnel(input, snapshot);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--input': 'inputFile', '--snapshot': 'snapshotFile'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
   const flag = args[i], value = args[++i], option = Object.hasOwn(keys, flag) && keys[flag];
   if (!option || !value || value.startsWith('--') || Object.hasOwn(options, option)) throw Error('DEAL_SOURCE_FUNNEL_ARGUMENT_INVALID');
   options[option] = value;
  }
  const updateHealth = args.length === 0 && process.env.GITHUB_ACTIONS === 'true' && process.env.FIXTURES === 'false';
  const report = await runDealSourceFunnel({...options, requireInput: updateHealth});
  if (updateHealth) await updateSourceHealth(report);
  console.log(JSON.stringify(report, null, 2));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
