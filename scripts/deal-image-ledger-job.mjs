import {readFile, writeFile, mkdir} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {selectDeals, selectorInput} from './deal-selector.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

// Builds the harvester ledger for deal images from the OFFICIAL product feed rows already
// in the catalog (QD-05: only feed images, only for the exact affiliate link). It invents no
// rights: the campaign review comes from config/deal-image-rights.json, and the harvester
// still downloads the pixels, scores them and re-traces the affiliate redirect on the host.
const DEFAULT_TOP = 60, BUDGET_TOP = 100;
const clean = value => String(value ?? '').replace(/^﻿/, '');
const json = async file => JSON.parse(clean(await readFile(file, 'utf8')));

export function productUrlOf(affiliateUrl) {
 try { const url = new URL(affiliateUrl).searchParams.get('url'); return url && new URL(url).protocol === 'https:' ? new URL(url).href : null; } catch { return null; }
}

export function buildDealImageLedger(catalog, rights, {now = Date.now(), traffic, brandPriceReferences = []} = {}) {
 const normalized = selectorInput(catalog), byKey = new Map();
 for (const row of normalized.records) byKey.set(`${row.platform ?? row.domain}:${row.id ?? row.product_id}`, row);
 const options = {now, traffic, brandPriceReferences};
 const picks = [...selectDeals(catalog, {...options, topN: DEFAULT_TOP}).ranking,
  ...selectDeals(catalog, {...options, maxPriceVnd: 500000, topN: BUDGET_TOP}).ranking,
  ...selectDeals(catalog, {...options, maxPriceVnd: 100000, topN: 40}).ranking];
 const items = [], seen = new Set(), skipped = {};
 for (const deal of picks) {
  const id = String(deal.id); // build-snapshot matches harvested images on the raw row id (the platform prefix is added only for the shelf item id)
  if (seen.has(deal.platform + ':' + id)) continue;
  seen.add(deal.platform + ':' + id);
  const row = normalized.records.find(r => String(r.id) === String(deal.id) && (r.platform ?? r.domain) === deal.platform || r.platform === deal.platform && String(r.product_id) === String(deal.id)) ??
   normalized.records.find(r => String(r.id) === String(deal.id));
  const policy = permissions.channels[deal.platform], right = rights.channels?.[deal.platform];
  const affiliate = row?.affiliate_url ?? row?.aff_link, productUrl = productUrlOf(affiliate);
  const why = !row ? 'NO_ROW' : !policy?.campaignId ? 'NO_CAMPAIGN' : !right ? 'NO_RIGHTS_REVIEW' : !row.image ? 'NO_FEED_IMAGE' : !productUrl ? 'NO_PRODUCT_URL' : null;
  if (why) { skipped[why] = (skipped[why] ?? 0) + 1; continue; }
  const spid = new URL(productUrl).searchParams.get('spid') ?? undefined;
  items.push({id, kind: 'deal',
   rights: {status: right.status, campaignId: policy.campaignId, evidenceUrl: right.evidenceUrl, reviewedBy: right.reviewedBy, reviewedAt: right.reviewedAt, expiresAt: right.expiresAt},
   product: {id: String(deal.id), platform: deal.platform, product_id: String(row.product_id ?? deal.id), ...(spid ? {spid} : {}),
    product_url: productUrl, aff_link: affiliate, images: [row.image],
    feed: {type: 'product-feed', official: true, provider: 'ACCESSTRADE_DATAFEED',
     source_url: `https://api.accesstrade.vn/v1/datafeeds?domain=${policy.domain}`, observed_at: row.observed_at ?? row.observedAt, campaignId: policy.campaignId}}});
 }
 return {schema: 'jayt-image-harvest-v1', fixtureOnly: false, items, skipped, considered: seen.size};
}

// Books confirmed by scripts/books-feed-job.mjs: same official-feed picture path, kind 'book'.
export function buildBookImageLedger(books, rights) {
 const policy = permissions.channels.tiki, right = rights.channels?.tiki, items = [];
 if (!policy?.campaignId || !right) return items;
 for (const row of books?.candidates ?? []) {
  if (row.status !== 'AVAILABLE' || row.fixtureOnly === true || !row.image_url || !row.affiliate_url || !row.observed_at) continue;
  items.push({id: String(row.id), kind: 'book',
   rights: {status: right.status, campaignId: policy.campaignId, evidenceUrl: right.evidenceUrl, reviewedBy: right.reviewedBy, reviewedAt: right.reviewedAt, expiresAt: right.expiresAt},
   product: {id: String(row.id), platform: 'tiki', product_id: String(row.product_id), spid: String(row.spid), product_url: row.source_url, aff_link: row.affiliate_url, images: [row.image_url],
    feed: {type: 'product-feed', official: true, provider: 'ACCESSTRADE_DATAFEED', source_url: `https://api.accesstrade.vn/v1/datafeeds?domain=${policy.domain}`, observed_at: row.observed_at, campaignId: policy.campaignId}}});
 }
 return items;
}

export async function runDealImageLedger({root = '.', now = Date.now()} = {}) {
 const input = await json(root + '/state/cloud/snapshot-input.json');
 const rights = await json(root + '/config/deal-image-rights.json');
 const ledger = buildDealImageLedger(input.catalog, rights, {now, traffic: input.traffic, brandPriceReferences: input.brandPriceReferences ?? []});
 const file = root + '/state/inbox/image-auto-harvester.json';
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file, JSON.stringify({schema: ledger.schema, fixtureOnly: false, items: ledger.items}, null, 1) + '\n');
 return {status: ledger.items.length ? 'READY' : 'NEEDS_DATA', items: ledger.items.length, considered: ledger.considered, skipped: ledger.skipped};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { console.log(JSON.stringify(await runDealImageLedger())); } catch (error) { console.error('DEAL_IMAGE_LEDGER_FAILED', error.message); process.exitCode = 1; }
}
