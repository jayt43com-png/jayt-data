import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' ? value.trim() : '';
const id = value => {
 if (typeof value !== 'string' && !(Number.isSafeInteger(value) && value > 0)) return null;
 const valueText = String(value).trim();
 return /^[1-9]\d*$/.test(valueText) ? valueText : null;
};
const money = value => (typeof value === 'number' || typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim())) &&
 Number.isFinite(Number(value)) && Number(value) > 0 ? Number(value) : null;
const time = value => text(value) && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
function feedRows(feed) {
 if (feed?.success === false) throw Error('SHOPEE_FEED_INVALID');
 const rows = Array.isArray(feed) ? feed : feed?.data?.data ?? feed?.data ?? feed?.items;
 if (!Array.isArray(rows)) throw Error('SHOPEE_FEED_INVALID');
 return rows;
}

// Local feed projection only. Capture times come from the feed, never the run clock.
export function collectShopeeListings(feed) {
 const listings = new Map();
 for (const row of feedRows(feed)) {
  if (!row || typeof row !== 'object' || row.domain && row.domain !== 'shopee.vn' || row.platform && row.platform !== 'shopee') continue;
  const item_id = id(row.item_id), shop_id = id(row.shop_id), name = text(row.name), image = text(row.image), price = money(row.price);
  const fetched_at = time(row.fetched_at ?? row.observed_at ?? feed.fetched_at ?? feed.observed_at);
  if (!item_id || !shop_id || !name || !image || price === null || !fetched_at) continue;
  if (Number(row.price_before) > price) continue;
  if (!listings.has(item_id)) listings.set(item_id, {item_id, shop_id, name, price, image, fetched_at, label: 'LISTING_NOT_DEAL'});
 }
 return [...listings.values()].sort((a, b) => a.item_id.length - b.item_id.length ||
  (a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0)).slice(0, 500);
}

export async function runShopeeListingsJob({feedFile = 'state/inbox/shopee-affiliate/feed.json', outFile = 'state/shopee-listings.json'} = {}) {
 const feed = JSON.parse((await readFile(feedFile, 'utf8')).replace(/^\uFEFF/, ''));
 const listings = collectShopeeListings(feed), content = JSON.stringify(listings, null, 1) + '\n';
 let previous;
 try { previous = await readFile(outFile, 'utf8'); }
 catch (error) { if (error.code !== 'ENOENT') throw error; }
 const changed = previous !== content;
 if (changed) {
  await mkdir(dirname(outFile), {recursive: true});
  const temporary = outFile + '.' + process.pid + '.tmp';
  try { await writeFile(temporary, content); await rename(temporary, outFile); }
  finally { await rm(temporary, {force: true}); }
 }
 return {listings: listings.length, total_feed: feedRows(feed).length, changed};
}

export function argumentsFor(args) {
 const options = {}, fields = {'--feed': 'feedFile', '--out': 'outFile'};
 for (let i = 0; i < args.length; i += 2) {
  const key = fields[args[i]], value = args[i + 1];
  if (!key || !value || value.startsWith('--') || options[key] !== undefined) throw Error('SHOPEE_LISTINGS_ARGUMENT_INVALID');
  options[key] = value;
 }
 return options;
}

// Standalone entry point; scheduling and snapshot integration are a separate item.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { console.log(JSON.stringify(await runShopeeListingsJob(argumentsFor(process.argv.slice(2))))); }
 catch (error) { console.error('SHOPEE_LISTINGS_FAILED', error.code ?? error.message); process.exitCode = 1; }
}
