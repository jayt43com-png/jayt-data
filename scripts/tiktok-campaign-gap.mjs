import {readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const text = value => typeof value === 'string' ? value.trim() : Number.isSafeInteger(value) ? String(value) : '';
const merchant = value => text(value).toLowerCase().replace(/^tiktok(?:shop|_shop| shop)?$/, 'tiktok');
const campaignId = row => text(row.campaign_id ?? row.campaignId ?? row.provenance?.campaign_id);
const merchantId = row => text(row.merchant_id ?? row.provenance?.merchant_id);
const merchantName = row => merchant(row.merchant ?? row.provenance?.merchant);
const isTikTok = row => ['tiktok', 'tiktokshop', 'tiktok_shop', 'tiktok shop'].includes(text(row?.platform ?? row?.merchant).toLowerCase());
const instant = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) ? Date.parse(value) : NaN;
const observed = row => instant(row.observed_at ?? row.observedAt ?? row.source?.checkedAt);

function matches(row, campaign) {
 const id = campaignId(row), mid = merchantId(row), name = merchantName(row);
 return Boolean(text(campaign.campaign_id ?? campaign.campaignId ?? campaign.id)) && Boolean(id || mid || name) &&
  (!id || id === text(campaign.campaign_id ?? campaign.campaignId ?? campaign.id)) &&
  (!mid || mid === merchantId(campaign)) && (!name || name === merchantName(campaign));
}

function expired(campaign, now) {
 // refresh_by is a refresh deadline, never a campaign's real expiration.
 return [campaign.expires_at, campaign.end_time, campaign.end_date, campaign.stop_time]
  .some(value => Number.isFinite(instant(value)) && instant(value) <= now);
}

function hasRealPrice(row, now) {
 if (row.priceKind === 'VARIANT_RANGE' || row.priceScope === 'CURRENT_SOURCE_RANGE_NOT_SELECTED_VARIANT' ||
     row.priceMin != null && row.priceMax != null && row.priceMin !== row.priceMax) return false;
 const price = row.salePrice ?? row.sale_price ?? row.sales_price ?? row.sale_price_vnd ??
  row.observedPrice ?? row.price_vnd ?? row.priceVnd ?? row.price;
 if (!['number', 'string'].includes(typeof price) || !/^[1-9]\d*(?:\.0+)?$/.test(String(price)) || !Number.isSafeInteger(Number(price))) return false;
 const evidence = [
  [row.source_url ?? row.provenance?.source_url ?? (typeof row.source === 'string' ? row.source : row.source?.label), row.observed_at ?? row.observedAt],
  [row.priceSource?.source_url, row.priceSource?.observed_at],
  [row.source?.label, row.source?.checkedAt]
 ];
 return evidence.some(([source, time]) => text(source) && Number.isFinite(instant(time)) && instant(time) <= now);
}

// Matching is about source coverage only; it does not certify affiliate links or shelf eligibility.
// expired_campaign is a subset of with_campaign; missing_real_sale_price can overlap either group.
export function buildTikTokCampaignGap(records = [], campaigns = [], {now = Date.now()} = {}) {
 if (!Number.isFinite(now) || !Number.isFinite(new Date(now).getTime())) throw Error('TIKTOK_GAP_CLOCK_INVALID');
 if (!Array.isArray(records) || !Array.isArray(campaigns)) throw Error('TIKTOK_GAP_ROWS_INVALID');
 const unique = new Map();
 let input_records = 0;
 for (const row of records) {
  if (!row || !isTikTok(row)) continue;
  const id = text(row.product_id ?? row.item_id ?? row.id).replace(/^tiktok(?:shop)?-/, '');
  const key = id ? 'id:' + id : Symbol();
  input_records++;
  const previous = unique.get(key);
  // Latest observation wins; equal/unknown times keep the first row deterministically.
  if (!previous || (Number.isFinite(observed(row)) && (!Number.isFinite(observed(previous)) || observed(row) > observed(previous)))) unique.set(key, row);
 }
 const counts = {total_records: unique.size, with_campaign: 0, without_campaign: 0, expired_campaign: 0, missing_real_sale_price: 0};
 for (const row of unique.values()) {
  const found = campaigns.filter(campaign => campaign && typeof campaign === 'object' && matches(row, campaign));
  if (!found.length) counts.without_campaign++;
  else {
   counts.with_campaign++;
   if (found.every(campaign => expired(campaign, now))) counts.expired_campaign++;
  }
  if (!hasRealPrice(row, now)) counts.missing_real_sale_price++;
 }
 return {platform: 'tiktok', as_of: new Date(now).toISOString(), input_records,
  duplicate_records: input_records - unique.size, counts};
}

function rowsFrom(value) {
 if (Array.isArray(value)) return value;
 if (!value || typeof value !== 'object') throw Error('TIKTOK_GAP_ENVELOPE_INVALID');
 for (const key of ['records', 'items', 'products', 'data', 'campaigns']) {
  if (value[key] !== undefined) return rowsFrom(value[key]);
 }
 throw Error('TIKTOK_GAP_ENVELOPE_INVALID');
}

async function json(file) {
 return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
}

async function entries(directory) {
 try { return await readdir(directory, {withFileTypes: true}); }
 catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}

async function campaignFiles(directory) {
 const files = [];
 for (const entry of await entries(directory)) {
  const file = join(directory, entry.name);
  if (entry.isDirectory()) {
   if (!['price-history', 'at-transactions'].includes(entry.name)) files.push(...await campaignFiles(file));
  } else if (entry.isFile() && /campaigns?(?:[._-]|$)/i.test(entry.name) && /\.json$/i.test(entry.name) && !/status|permissions/i.test(entry.name)) files.push(file);
 }
 return files.sort();
}

// Standalone read-only entry point. No network, state writes, or workflow registration.
// V2-10784 accepts this CLI directly; automatic scheduling is a separate task.
export async function runTikTokCampaignGap({stateDir = 'state', campaignsFile, now = Date.now()} = {}) {
 const directory = join(stateDir, 'out');
 const recordFiles = (await entries(directory)).filter(entry => entry.isFile() && /tiktok.*\.json$/i.test(entry.name) && !/campaign/i.test(entry.name))
  .map(entry => join(directory, entry.name)).sort();
 const loadedCampaignFiles = campaignsFile ? [campaignsFile] : await campaignFiles(stateDir);
 const records = [], campaigns = [];
 for (const file of recordFiles) {
  const body = await json(file);
  for (const row of rowsFrom(body)) {
   if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('TIKTOK_GAP_ROW_INVALID');
   const hasEvidence = row.source || row.source_url || row.provenance || row.observed_at || row.observedAt;
   const provenance = hasEvidence ? {} : {source: body.source ?? body.endpoint, observed_at: body.observed_at};
   // TikTok-only filenames may omit platform; an explicit different platform is preserved.
   records.push({...provenance, platform: row.merchant ?? 'tiktok', ...row});
  }
 }
 for (const file of loadedCampaignFiles) campaigns.push(...rowsFrom(await json(file)));
 return {...buildTikTokCampaignGap(records, campaigns, {now}), record_files: recordFiles,
  campaign_files: loadedCampaignFiles, campaign_records: campaigns.length,
  warnings: [...(!recordFiles.length ? ['TIKTOK_FILES_MISSING'] : []),
   ...(!loadedCampaignFiles.length ? ['CAMPAIGN_FILES_MISSING'] : [])]};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2), options = {}, seen = new Set();
  const flags = {'--state-dir': 'stateDir', '--campaigns': 'campaignsFile', '--now': 'now'};
  for (let i = 0; i < args.length; i++) {
   const flag = args[i];
   if (seen.has(flag)) throw Error('TIKTOK_GAP_ARGUMENT_INVALID');
   seen.add(flag);
   if (flag === '--json') continue;
   const value = args[++i];
   if (!flags[flag] || !value || value.startsWith('--')) throw Error('TIKTOK_GAP_ARGUMENT_INVALID');
   options[flags[flag]] = flag === '--now' ? instant(value) : value;
  }
  const report = await runTikTokCampaignGap(options);
  if (!seen.has('--json')) console.table(report.counts);
  console.log(JSON.stringify(report));
 } catch (error) { console.error(error.message); process.exitCode = 1; }
}
