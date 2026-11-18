import {createHash} from 'node:crypto';
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname, join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {guardCrossMarketGroups} from './cross-market-spec-guard.mjs';

const text = value => typeof value === 'string' || typeof value === 'number' ? String(value).normalize('NFKD')
 .replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase().trim() : '';
const words = value => text(value).replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
const compact = value => words(value).replace(/ /g, '');
const ttl = 72 * 3600000;
const markets = new Set(['tiki', 'cellphones', 'shopee', 'tiktokshop', 'lazada']);
const market = value => ({tiktok: 'tiktokshop', 'tik tok': 'tiktokshop', 'tiktok shop': 'tiktokshop',
 'cellphones.com.vn': 'cellphones'})[text(value)] ?? text(value);
const brands = /\b(apple|samsung|xiaomi|redmi|poco|oppo|vivo|realme|nokia|honor|huawei|asus|acer|lenovo|dell|hp|sony|anker|ugreen|baseus|dien quang)\b/g;
const brand = value => ({redmi: 'xiaomi', poco: 'xiaomi'})[value] ?? value;
const colorNames = {black: 'den', white: 'trang', blue: 'xanh duong', green: 'xanh la', red: 'do',
 silver: 'bac', gold: 'vang', pink: 'hong', purple: 'tim', grey: 'xam', gray: 'xam'};
const colorPattern = /\b(?:xanh duong|xanh la|xanh|den|trang|do|vang|hong|tim|bac|xam|black|white|blue|green|red|silver|gold|pink|purple|grey|gray)\b/g;

// Extract literal identifiers only; ambiguous names never produce a shared key.
export function crossMarketIdentity(row) {
 if (!row || typeof row !== 'object') return null;
 const name = words(row.name ?? row.title), explicitBrand = words(row.brand);
 if (/\b(?:iphone|ipad|galaxy|dien thoai)\b/.test(name) &&
  /\b(?:op(?: lung)?|bao da|mieng dan|cuong luc|case|cover|day cap|cap sac|bo sac|cu sac|gia do|tai nghe)\b/.test(name)) return null;
 const foundBrands = [...name.matchAll(brands)].map(match => brand(match[0]));
 if (/\b(?:iphone|ipad|macbook|airpods)\b/.test(name)) foundBrands.push('apple');
 if (explicitBrand) foundBrands.push(brand(explicitBrand));
 const distinctBrands = [...new Set(foundBrands)];
 if (distinctBrands.length !== 1) return null;
 const titleModels = [...name.matchAll(/\b(?:iphone\s*\d{1,2}(?:\s*(?:pro\s*max|pro|plus|mini))?|galaxy\s*(?:[as]\s*\d{2}(?:\s*(?:ultra|plus|fe))?|z\s*(?:fold|flip)\s*\d)(?:\s*5g)?|(?:redmi\s*(?:note\s*)?|poco\s*)[a-z]?\d{1,2}(?:\s*pro(?:\s*plus)?)?(?:\s*5g)?)\b/g)]
  .map(match => compact(match[0]));
 const explicitModels = [row.model, row.modelCode, row.product_code, row.productCode].filter(value => text(value))
  .map(value => compact(words(value).replace(/^(?:apple|samsung|xiaomi)\s+/, '')));
 const modelSet = [...new Set(explicitModels.length ? explicitModels : titleModels)];
 if (modelSet.length !== 1 || !/[a-z]/.test(modelSet[0]) || !/\d/.test(modelSet[0])) return null;
 // A title identifying a different product is a conflict, even with a model field.
 if (titleModels.length > 1 || (explicitModels.length && titleModels.length && !titleModels.includes(modelSet[0]))) return null;
 const capacities = value => [...text(value).replace(/(\d+)\s*\/\s*(\d+)\s*(gb|tb)\b/g, '$1$3 $2$3')
  .matchAll(/\b(\d+(?:[.,]\d+)?)\s*(gb|tb|mb|mah|ml|l|kg|g)\b/g)].map(match => match[1].replace(',', '.') + match[2]);
 const capacity = [...new Set([row.name ?? row.title, row.capacity, row.storage, row.ram, row.variant]
  .flatMap(capacities))].sort();
 if (!capacity.length || capacity.some(value => Number.parseFloat(value) <= 0)) return null;
 // Two large storage options are a multi-variant listing, not one product.
 const memory = capacity.filter(value => /(?:gb|tb|mb)$/.test(value));
 if (memory.length > 1 && !(memory.length === 2 && memory.filter(value => /gb$/.test(value) && Number.parseFloat(value) <= 32).length === 1)) return null;
 // Retain color as evidence; it does not distinguish model/configuration groups.
 const colors = [...new Set([row.color, row.name ?? row.title, row.variant].flatMap(value =>
  [...words(value).matchAll(colorPattern)].map(match => colorNames[match[0]] ?? match[0])))].sort();
 if (colors.length > 1) return null;
 const model = modelSet[0], productBrand = distinctBrands[0];
 return {brand: productBrand, model, capacity, color: colors,
  key: JSON.stringify([productBrand, model, capacity])};
}

export function matchCrossMarketProducts(records = [], {now = Date.now()} = {}) {
 if (!Array.isArray(records)) throw new TypeError('CROSS_MARKET_RECORDS_INVALID');
 const latest = new Map();
 for (const row of records) {
  const marketplace = market(row?.marketplace ?? row?.platform), sku = String(row?.sku ?? row?.id ?? '').trim();
  const observed = typeof row?.observed_at === 'string' ? Date.parse(row.observed_at) : NaN;
  const source = row?.source;
  const sourced = typeof source === 'string' ? !!source.trim() : source && typeof source.url === 'string' && !!source.url.trim();
  const price = row?.price_vnd ?? row?.price;
  if (!markets.has(marketplace) || !sku || !sourced || !Number.isFinite(observed) || observed > now || now - observed >= ttl ||
   !Number.isSafeInteger(price) || price <= 0 || (row.expires_at != null && !(Date.parse(row.expires_at) > now))) continue;
  const id = JSON.stringify([marketplace, sku]), previous = latest.get(id);
  if (!previous || observed > Date.parse(previous.row.observed_at) ||
   (observed === Date.parse(previous.row.observed_at) && JSON.stringify(row) < JSON.stringify(previous.row)))
   latest.set(id, {row, marketplace, sku, price});
 }
 const groups = new Map();
 for (const {row, marketplace, sku, price} of latest.values()) {
  const identity = crossMarketIdentity(row);
  if (!identity) continue;
  const key = identity.key;
  if (!groups.has(key)) groups.set(key, {group_id: 'cross-market-' + createHash('sha256').update(key).digest('hex').slice(0, 24),
   key, members: [], marketplaces_count: 0});
  groups.get(key).members.push({marketplace, sku: String(row.sku ?? row.id), price,
   evidence_tier: row.evidence_tier ?? row.evidence_level ?? 'none', source: row.source, observed_at: row.observed_at});
 }
 return guardCrossMarketGroups([...groups.values()], member =>
  latest.get(JSON.stringify([member.marketplace, member.sku.trim()]))?.row)
 .sort((a, b) => a.key.localeCompare(b.key)).map(group => ({...group,
  members: group.members.sort((a, b) => a.marketplace.localeCompare(b.marketplace) || a.sku.localeCompare(b.sku)),
  marketplaces_count: new Set(group.members.map(member => member.marketplace)).size}));
}

export function crossMarketCounts(groups) {
 return {groups_total: groups.length, groups_2_plus: groups.filter(group => group.marketplaces_count >= 2).length,
  groups_3_plus: groups.filter(group => group.marketplaces_count >= 3).length};
}

export async function writeCrossMarketGroups(records, {now = Date.now(), outFile = 'state/out/cross-market-groups.json', dryRun = true} = {}) {
 const groups = matchCrossMarketProducts(records, {now});
 const result = {generated_at: new Date(now).toISOString(), ...crossMarketCounts(groups), groups};
 if (!dryRun) {
  await mkdir(dirname(outFile), {recursive: true});
  // Empty/halved input cannot overwrite the previous diagnostic silently.
  let previous;
  try { previous = JSON.parse(await readFile(outFile, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  const members = groups.reduce((sum, group) => sum + group.members.length, 0);
  const oldMembers = (previous?.groups ?? []).reduce((sum, group) => sum + group.members.length, 0);
  if (!members || members < oldMembers / 2) return {...result, status: 'HELD'};
  await writeFile(outFile + '.tmp', JSON.stringify(result, null, 1) + '\n');
  await rename(outFile + '.tmp', outFile);
 }
 return {...result, status: dryRun ? 'DRY_RUN' : 'WRITTEN'};
}

// Offline entry point: uses normalized catalog and cached history, never the network.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
 const args = process.argv.slice(2), option = name => args[args.indexOf(name) + 1];
 const input = JSON.parse(await readFile(args.includes('--input') ? option('--input') : 'state/cloud/snapshot-input.json', 'utf8'));
 const catalog = input.input?.catalog ?? input.catalog ?? input;
 const records = [...(catalog.records ?? catalog.items ?? (Array.isArray(catalog) ? catalog : []))];
 const directory = args.includes('--history-dir') ? option('--history-dir') : 'state/out';
 for (const file of ['shopee-history-candidates.json', 'tiktok-history-candidates.json']) {
  try { records.push(...(JSON.parse(await readFile(join(directory, file), 'utf8')).records ?? [])); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
 }
 const result = await writeCrossMarketGroups(records, {dryRun: !args.includes('--execute'),
  ...(args.includes('--out') ? {outFile: option('--out')} : {})});
 console.log(JSON.stringify({status: result.status, records: records.length, ...crossMarketCounts(result.groups)}));
}
