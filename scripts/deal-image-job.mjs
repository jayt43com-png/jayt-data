import {createHash} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {harvestImages, writeImageBundle, gateHarvestImages} from './image-auto-harvester.mjs';
import {AUTO_OWNER, photoCredits, campaignRights, aiName} from '../lib/image-auto-gate.mjs';
import {buildDealImageLedger, buildBookImageLedger, productUrlOf} from './deal-image-ledger-job.mjs';
import {selectorInput} from './deal-selector.mjs';
import {platformKey} from '../lib/fair-ranking.mjs';
import {feedImagePolicy} from '../lib/image-picker.mjs';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';
import {REDIRECT_PROOF_TTL_MS} from '../lib/redirect-proof-age.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};

// Deal pictures from the official feed (QD-05). The generic harvester is all-or-nothing: one
// item without a passing picture holds the whole bundle. Here the items that fail download,
// quality or redirect checks are DROPPED from the ledger (and so from the deal shelf, which now
// only shows cards with a proven picture); the rest is gated again and written atomically.
const clean = value => String(value).replace(/^﻿/, '');
const json = async (file, fallback) => { try { return JSON.parse(clean(await readFile(file, 'utf8'))); } catch (error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw error; } };
const KNOWN_PLATFORMS = new Set(['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones', 'unknown']);
const KNOWN_REASON_CODES = new Set([
 'NO_ID', 'STALE_FEED', 'NO_FEED_IMAGE', 'NO_PRODUCT_URL', 'NO_RIGHTS_REVIEW',
 'INVALID_FEED_PRODUCT', 'ID_COLLISION', 'RIGHTS_UNAPPROVED', 'RIGHTS_EXPIRED',
 'RIGHTS_MISSING_EVIDENCE', 'RIGHTS_CAMPAIGN_MISMATCH', 'RIGHTS_REVIEWER_MISSING',
 'RIGHTS_REVIEW_MISSING', 'RIGHTS_CHANNEL_MISSING', 'AI_GENERATED',
 'IMAGE_DOWNLOAD_OR_QUALITY_FAILED', 'IMAGE_AFFILIATE_PROOF_REQUIRED',
 'IMAGE_DOWNLOAD_FAILED', 'IMAGE_QUALITY_FAILED', 'IMAGE_DECODE_FAILED',
 'IMAGE_TOO_SMALL', 'IMAGE_WHITE_RATIO', 'IMAGE_TOP_BAND', 'IMAGE_NOT_REAL_PHOTO',
 'IMAGE_CONTENT_TYPE_INVALID', 'IMAGE_REDIRECT_FAILED', 'IMAGE_PROOF_EXPIRED',
 'IMAGE_PROVENANCE_MISSING', 'NO_IMAGE_PASSED', 'IMAGE_GATE_HELD', 'GATE_FAILED',
 'NO_DEAL_CANDIDATES',
 'IMAGE_CAMPAIGN_RIGHTS_REQUIRED', 'IMAGE_SOURCE_LEDGER_ENTRY_MISSING',
 'IMAGE_SOURCE_UNAVAILABLE', 'IMAGE_PROVENANCE_INVALID', 'IMAGE_FIXTURE_FORBIDDEN',
 'IMAGE_OFFICIAL_FEED_REQUIRED', 'IMAGE_RECORD_MISSING_OR_DUPLICATE',
 'IMAGE_QUALITY_OR_ATTRIBUTION_INVALID', 'IMAGE_HARVEST_SCHEMA_INVALID',
 'NO_ROW', 'NO_CAMPAIGN',
 'OTHER',
]);
const safePlatform = value => { const s = String(value ?? '').trim().toLowerCase(); return KNOWN_PLATFORMS.has(s) ? s : 'unknown'; };
const safeCode = value => { const s = String(value ?? '').trim().toUpperCase(); return KNOWN_REASON_CODES.has(s) ? s : 'OTHER'; };
function summarizeImageStats(items, kept, failures = [], skipped = {}) {
 const platformById = new Map();
 const byPlatformConsidered = {};
 for (const item of items) {
  const p = safePlatform(item?.product?.platform);
  platformById.set(item?.id, p);
  byPlatformConsidered[p] = (byPlatformConsidered[p] ?? 0) + 1;
 }
 const byPlatform = {};
 for (const item of kept) {
  const p = safePlatform(item?.product?.platform);
  byPlatform[p] = (byPlatform[p] ?? 0) + 1;
 }
 const dropReasons = {};
 const dropReasonsByPlatform = {};
 for (const failure of Array.isArray(failures) ? failures : []) {
  const reason = safeCode(failure?.reason);
  const p = safePlatform(platformById.get(failure?.itemId ?? failure?.id) || failure?.platform);
  dropReasons[reason] = (dropReasons[reason] ?? 0) + 1;
  if (!dropReasonsByPlatform[p]) dropReasonsByPlatform[p] = {};
  dropReasonsByPlatform[p][reason] = (dropReasonsByPlatform[p][reason] ?? 0) + 1;
 }
 const safeSkipped = {};
 for (const [k, v] of Object.entries(skipped || {})) {
  if (Number.isFinite(Number(v))) safeSkipped[safeCode(k)] = Number(v);
 }
 return {byPlatformConsidered, byPlatform, dropReasons, dropReasonsByPlatform, skipped: safeSkipped};
}

// Feed pictures also serve PDPs and history candidates before a discount is proven.
// Deliberately do not promote pdp.images (API/page pictures) to official-feed evidence.
export function buildFeedImageItems(records, rights, {now = Date.now(), skipped = {}} = {}) {
 const items = [];
 for (const row of records) {
  if (!row || row.fixtureOnly === true) continue;
  const platform = platformKey(row), policy = permissions.channels[platform], right = rights.channels?.[platform];
  if (!['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].includes(platform)) continue;
  const affiliate = row.affiliate_url ?? row.aff_link, productUrl = productUrlOf(affiliate);
  const observedAt = row.observed_at ?? row.observedAt, at = Date.parse(observedAt);
  const image = row.image ?? row.image_url;
  const reason = !/^[a-zA-Z0-9_:.-]{1,180}$/.test(String(row.id ?? '')) ? 'NO_ID' :
   !Number.isFinite(at) || at > now || now - at >= 72 * 3600000 ? 'STALE_FEED' :
   !image || typeof image !== 'string' || row.aiGenerated === true || aiName(image) ? 'NO_FEED_IMAGE' :
   !productUrl || row.product_url && row.product_url !== productUrl ? 'NO_PRODUCT_URL' : !right ? 'NO_RIGHTS_REVIEW' : null;
  if (reason) { skipped[reason] = (skipped[reason] ?? 0) + 1; continue; }
  const spid = new URL(productUrl).searchParams.get('spid') ?? undefined;
  const item = {id: String(row.id), kind: 'deal', rights: {...right, campaignId: policy.campaignId},
   product: {id: String(row.id), platform, product_id: String(row.product_id ?? row.id), ...(spid ? {spid} : {}),
    product_url: productUrl, aff_link: affiliate, images: [image],
    feed: {type: 'product-feed', official: true, provider: 'ACCESSTRADE_DATAFEED',
     source_url: 'https://api.accesstrade.vn' + (platform === 'tiktokshop' ? '/v1/tiktokshop_product_feeds' : '/v1/datafeeds?domain=' + policy.domain),
     observed_at: observedAt, campaignId: policy.campaignId}}};
  const failure = campaignRights(item, {now}) ?? (feedImagePolicy(item.product, {now}).status !== 'ELIGIBLE' ? 'INVALID_FEED_PRODUCT' : null);
  if (failure) { skipped[failure] = (skipped[failure] ?? 0) + 1; continue; }
  items.push(item);
 }
 return items;
}

export async function runDealImageJob({root = '.', now = Date.now(), transport, snapshot, proofOnly = false, deadline = Infinity, decoder = process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'linux' ? 'convert' : 'magick'), maxItems = Number(process.env.JAYT_DEAL_IMAGE_MAX || 600)} = {}) {   // 29/11: 160 deals/run capped the live shelves at ~50 per platform while D1 held 14,000+ discounted deals
 if (!Number.isInteger(maxItems) || maxItems < 1 || maxItems > 2000) throw Error('DEAL_IMAGE_LIMIT_INVALID');
 const input = snapshot ?? await json(root + '/state/cloud/snapshot-input.json');
 if(proofOnly && (input.fixtureOnly || !input.catalog))return {status:'HELD',reason:'NO_VERIFIED_CATALOG'};
 const rights = await json(root + '/config/deal-image-rights.json');
 const localVerified = await json(root + '/state/redirect-verified-local.json', {});
 const ledger = buildDealImageLedger(input.catalog, rights, {now, traffic: input.traffic, brandPriceReferences: input.brandPriceReferences ?? []});
 const books = await json(root + '/state/books.status.json', null);
 const stored = (await json(root + '/state/cloud/images/IMAGE_REGISTRY.json', await json(root + '/IMAGE_REGISTRY.json', {schema: 'jayt-image-registry-v1', images: []}))) ?? {schema: 'jayt-image-registry-v1', images: []};
 const validReportFor = (report, product) => report?.schema === 'jayt-redirect-evidence-v1' && report.channel === product.platform &&
  report.mode === 'HOST' && report.fixtureOnly === false && Date.parse(report.checked_at) <= now && now - Date.parse(report.checked_at) <= REDIRECT_PROOF_TTL_MS &&
  report.results?.some(res => res?.start_url === product.aff_link && res?.source_url === product.product_url &&
   redirectResultPass(res, product.platform, undefined, {product_url: product.product_url, aff_link: product.aff_link})) ? report : null;
 const linkReportByAff = new Map();
 for (const link of Array.isArray(input.links) ? input.links : []) {
  if (!link?.aff_link || !link?.redirect_report) continue;
  if(proofOnly && (link.status!=='verified'||link.fixtureOnly!==false||
   !validReportFor(link.redirect_report,{platform:link.platform,aff_link:link.aff_link,product_url:link.destination_url})))continue;
  const previous=linkReportByAff.get(link.aff_link);
  if(!previous || Date.parse(previous.checked_at)<Date.parse(link.redirect_report.checked_at))linkReportByAff.set(link.aff_link,link.redirect_report);
 }
 const storedReportByKey = new Map();
 for (const image of Array.isArray(stored?.images) ? stored.images : []) {
  const report = image?.owner === AUTO_OWNER ? image.candidate?.redirectReport : null;
  const stamp = Date.parse(report?.checked_at);
  if (!Number.isFinite(stamp) || stamp > now || now - stamp > REDIRECT_PROOF_TTL_MS) continue;
  for (const res of Array.isArray(report?.results) ? report.results : []) {
   if (!res?.start_url || !res?.source_url) continue;
   const key = res.start_url + '\0' + res.source_url;
   const prev = storedReportByKey.get(key);
   if (!prev || stamp > Date.parse(prev.checked_at)) storedReportByKey.set(key, report);
  }
 }
 const attachProof = (item, fallbackReport = null) => {
  const product = item?.product;
  if (!product) return item;
  const hash = createHash('sha256').update(String(product.aff_link)).digest('hex');
  const cached = localVerified?.[hash];
  const wrapped = cached?.checked_at && cached?.result
   ? {schema: 'jayt-redirect-evidence-v1', channel: product.platform, mode: 'HOST', fixtureOnly: false, checked_at: cached.checked_at, results: [cached.result]} : null;
  let best = null, bestStamp = -Infinity;
  for (const candidate of [item.redirectReport, fallbackReport, linkReportByAff.get(product.aff_link), storedReportByKey.get(product.aff_link + '\0' + product.product_url), wrapped]) {
   const valid = validReportFor(candidate, product);
   if (!valid) continue;
   const stamp = Date.parse(valid.checked_at);
   if (stamp > bestStamp) { best = valid; bestStamp = stamp; }
  }
  return best ? (best === item.redirectReport ? item : {...item, redirectReport: best}) : item;
 };
 const ledgerByKey = new Map(ledger.items.map(item => [item.product.platform + ':' + item.id, item]));
 const directory = root + '/state/out';
 const files = await readdir(directory).catch(error => { if (error.code === 'ENOENT') return []; throw error; });
 const history = [];
 for (const file of files.filter(file => /-history-candidates\.json$/.test(file)).sort()) {
  const batch = await json(directory + '/' + file, {});
  if (batch.fixtureOnly !== true) history.push(...(batch.records ?? []));
 }
 const extra = buildFeedImageItems([...history, ...selectorInput(input.catalog).records], rights, {now, skipped: ledger.skipped});
 // A PDP and a history file can contain the same SKU from different captures.
 // Keep the freshest eligible feed picture; catalog wins a tie (it is read last).
 const replacements = new Map();
 for (const item of extra) {
  const key = item.product.platform + ':' + item.id, previous = replacements.get(key);
  const enriched = attachProof(item, previous?.redirectReport ?? ledgerByKey.get(key)?.redirectReport);
  if (!previous || Date.parse(enriched.product.feed.observed_at) >= Date.parse(previous.product.feed.observed_at)) replacements.set(key, enriched);
 }
 const seen = new Map();
 const candidates = [...ledger.items.filter(item => !['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].includes(item.product.platform) ||
   replacements.has(item.product.platform + ':' + item.id))
  .map(item => attachProof(replacements.get(item.product.platform + ':' + item.id) ?? item, item.redirectReport)), ...replacements.values(),
  ...(books && !books.fixtureOnly ? buildBookImageLedger(books, rights).map(item => attachProof(item)) : [])]
  .filter(item => {
   if (seen.has(item.id)) {
    if (seen.get(item.id) !== item.product.platform) ledger.skipped.ID_COLLISION = (ledger.skipped.ID_COLLISION ?? 0) + 1;
    return false;
   }
   seen.set(item.id, item.product.platform); return true;
  });
 // maxItems bounds deal/PDP work; keep the existing independent book queue.
 // The work budget is shared round-robin across platforms: with Tiki/CellphoneS first in line, the budget used to be spent before a Shopee/TikTok/Lazada item was ever looked at.
 const activeKeys=snapshot && new Set(selectorInput(snapshot.catalog).records.map(row=>platformKey(row)+':'+row.id));
 const verified=candidates.filter(item=>(!proofOnly || validReportFor(item.redirectReport,item.product)) && (!activeKeys || item.kind==='book' || activeKeys.has(item.product.platform+':'+item.id)));
 const queues = new Map();
 for (const item of verified.filter(item => item.kind !== 'book')) queues.set(item.product.platform, [...(queues.get(item.product.platform) ?? []), item]);
 const fair = [];
 for (let round = 0; fair.length < candidates.length; round++) { let added = false; for (const list of queues.values()) if (list[round]) { fair.push(list[round]); added = true; } if (!added) break; }
 const items = [...fair.slice(0, maxItems),
  ...verified.filter(item => item.kind === 'book')].slice(0, 2000);
 if (!items.length) return {status: 'NEEDS_DATA', reason: 'NO_DEAL_CANDIDATES', candidates:candidates.length, skipped: ledger.skipped};
 const harvestInput = {schema: ledger.schema, fixtureOnly: false, items};
 const before = items.filter(item => stored.images?.some(image => image.owner === AUTO_OWNER && image.itemId === item.id && image.kind === item.kind && image.aiGenerated === false && image.publication === 'READY') &&
  gateHarvestImages(stored, {schema: ledger.schema, fixtureOnly: false, items: [item]}, {now}).status === 'PASS').length;
 // Deal pictures are re-harvested every run (prices and feed rows change): drop the previous deal records, keep other kinds.
 const registry = {...stored, images: (stored.images ?? []).filter(image => !(image.owner === AUTO_OWNER && (image.kind === 'deal' || image.kind === 'book')))};
 const result = await harvestImages(harvestInput, {registry, transport, decoder, now, proofOnly, deadline, previousImages:proofOnly?stored.images:[]});
 const have = new Set(result.registry.images.filter(image => image.owner === AUTO_OWNER).map(image => image.itemId));
 const kept = items.filter(item => have.has(item.id));
 const keptInput = {...harvestInput, items: kept};
 const stats = summarizeImageStats(items, kept, result.failures, ledger.skipped);
 if (!kept.length) return {status: 'HELD', reason: 'NO_IMAGE_PASSED', considered: items.length, kept: 0, dropped: items.length,
  byPlatformConsidered: stats.byPlatformConsidered, dropReasons: stats.dropReasons, dropReasonsByPlatform: stats.dropReasonsByPlatform, skipped: stats.skipped};
 const gate = gateHarvestImages(result.registry, keptInput, {now});
 if (gate.status !== 'PASS') return {status: 'HELD', reason: 'IMAGE_GATE_HELD', failureCount: gate.failures.length,
  gateFailureCodes: gate.failures.slice(0, 10).map(f => safeCode(f?.reason ?? f?.code ?? 'GATE_FAILED')),
  considered: items.length, kept: kept.length, dropped: items.length - kept.length,
  byPlatformConsidered: stats.byPlatformConsidered, byPlatform: stats.byPlatform, dropReasons: stats.dropReasons, dropReasonsByPlatform: stats.dropReasonsByPlatform, skipped: stats.skipped};
 const credits = photoCredits(result.registry, keptInput);
 for (const image of result.registry.images.filter(image => image.owner === AUTO_OWNER && kept.some(item => item.id === image.itemId))) {
  const item = kept.find(item => item.id === image.itemId);
  image.retrievedAt ??= new Date(now).toISOString();
  credits.images.push({id: image.id, itemId: image.itemId, imageUrl: image.imageUrl,
   sourceUrl: item.product.aff_link, originalUrl: image.candidate.url,
   feedSourceUrl: image.candidate.sourceUrl, observedAt: image.candidate.observedAt, retrievedAt: image.retrievedAt});
 }
 const keptDeals=kept.filter(i=>i.kind==='deal').length;
 const priorDeals=items.filter(i=>i.kind==='deal' && gateHarvestImages(stored,{schema:ledger.schema,fixtureOnly:false,items:[i]},{now}).status==='PASS').length;
 if(proofOnly && snapshot && (!keptDeals || (priorDeals && keptDeals*2<priorDeals)))return {
  status:'HELD',reason:'IMAGE_COVERAGE_DROP',priorDeals,keptDeals,considered:items.length,byPlatform:stats.byPlatform,dropReasons:stats.dropReasons};
 await writeImageBundle([
  [root + '/state/cloud/images/deal-image-ledger.json', keptInput],
  [root + '/state/cloud/images/IMAGE_REGISTRY.json', result.registry],
  [root + '/state/cloud/images/photo-credits.json', credits]]);
 return {status: 'READY', considered: items.length, keptDeals, kept: kept.length, dropped: items.length - kept.length, byPlatform: stats.byPlatform, byPlatformConsidered: stats.byPlatformConsidered,
  dropReasons: stats.dropReasons, dropReasonsByPlatform: stats.dropReasonsByPlatform,
  imageCoverage: {before, after: kept.length, withProvenance: kept.length}, skipped: stats.skipped};
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try { const result = await runDealImageJob(); console.log(JSON.stringify(result)); if (result.status === 'HELD') process.exitCode = 2; }
 catch (error) { console.error('DEAL_IMAGE_JOB_FAILED', error.message); process.exitCode = 1; }
}
