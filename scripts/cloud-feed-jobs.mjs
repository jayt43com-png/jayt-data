import {readFile, readdir, writeFile, appendFile, mkdir, rm, rename} from 'node:fs/promises';
import {privateDirectory, sweepLegacyPrivate} from '../lib/thu-muc-rieng.mjs';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {spawnSync} from 'node:child_process';
import {runCouponJob, fetchCouponPages, ENDPOINT} from './coupon-job.mjs';
import {runDealJob, cellphonesWindow} from './deal-feed-job.mjs';
import {runFeedJob, d1Client, priceFeedSnapshotBatch} from './price-feed-job.mjs';
import {runUnknownPriceQueue} from './unknown-link-price-job.mjs';
import {runDeeplinkQueue, readDeeplinkRoutes} from './deeplink-queue-job.mjs';
import {runSourceHealthReport, updateCrossMarketHealth} from './source-health-report.mjs';
import {runPriceHistoryCoverage} from './price-history-coverage.mjs';
import {runCouponSnapshotJob} from './coupon-snapshot-job.mjs';
import {selectDeals, selectorInput} from './deal-selector.mjs';
import {readFeedPriceHistory, price_min_30d} from '../lib/feed-price-history.mjs';
import {dedupeHistoryCandidates} from '../lib/history-candidate-dedupe.mjs';
import {hydrateResolverLinks, unpackPayload} from '../lib/payload-compact.mjs';
import {docGoiDu} from '../lib/goi-phu.mjs';
import {priceObservationsFor} from '../lib/list-price-evidence.mjs';
import {buildDailyPicks} from '../lib/daily-picks.mjs';
import {fetchVenueSources} from './venue-source-job.mjs';
import {traceAffiliate} from './redirect-evidence.mjs';
import {redirectResultPass} from '../lib/truth-and-affiliate-guard.mjs';
import {REDIRECT_PROOF_TTL_MS} from '../lib/redirect-proof-age.mjs';
import {createHash} from 'node:crypto';
import {buildSnapshot, snapshotInputs, runBuildSnapshot} from './build-snapshot.mjs';
import {captureLeadWeek, recordsFromCrossMarketLookup} from '../lib/platform-lead-week.mjs';
import {runBestHoursJob} from './best-hours-job.mjs';
import {collectDanangCards, recoverDanangCards} from '../lib/danang-card-inventory.mjs';
import {normalizeDestination} from '../lib/deeplink-factory.mjs';
import {SNAPSHOT_READ} from '../lib/snapshot-store.mjs';
import {collectMultiCoupons, COUPON_JOBS} from './coupon-multi-job.mjs';
import {entertainmentAction} from '../lib/entertainment-links.mjs';
import {geminiRewrite, prepareCopyVariants} from './copy-engine.mjs';
import {refreshCopyMetrics} from './copy-metrics.mjs';
import {fetchSaleSources} from './sale-source-job.mjs';
import {readCouponVotes} from '../lib/coupon-votes.mjs';
import {readCommunity} from '../lib/community.mjs';
import communityThreshold from '../config/community-threshold.json' with {type: 'json'};
import {sourceTime} from '../lib/data-window.mjs';
import {mergePeakCoupons, retainedSnapshotPlatforms, GOLDEN_FILE, readShield, validGolden, peakLightEnabled, peakTransport, runPeakLight, peakFailures, peakFailedSources} from '../lib/peak-sale-shield.mjs';
import {checkPeakPrice} from '../lib/peak-price-check.mjs';
import {get, envelope} from '../src/accesstrade.js';
import {collectShopeeProducts} from './shopee-product-job.mjs';
import {runLazadaOffersJob} from './lazada-offers-job.mjs';
import {runPlatformCouponsJob} from './platform-coupons-job.mjs';
import {guardFeed, guardRecord} from '../lib/truth-and-affiliate-guard.mjs';
import {collectTikiDealPrice} from '../src/tiki.js';
import {runLiveCommand} from './cloud-feed-live-command.mjs';
import {morningOutbox} from './daily-picks.mjs';
import {dailyPicksInsert, outboxInsert} from '../lib/notification-outbox.mjs';

import {CLOUD_JOBS, runCloudJobs, recordCloudFailure} from '../lib/cloud-job-runtime.mjs';
import {redactHeldReason} from '../lib/redact-held-reason.mjs';
export {CLOUD_JOBS, runCloudJobs, recordCloudFailure};
const ROOT = 'state/cloud';
const skuKey = row => JSON.stringify([row.platform ?? row.merchant, String(row.id)]);
const need = (ok, code) => { if (!ok) throw Error(code); };
const save = (file, value) => writeFile(file, JSON.stringify(value, null, 1) + '\n');
// The hourly feed schedule includes 06:00 Vietnam. Missing evidence must never
// replace a previously accepted daily selection with an empty publication.
export async function publishMorningPicks(input, query, {now = Date.now()} = {}) {
 if (new Date(now + 7 * 3600000).getUTCHours() !== 6) return {status: 'OUTSIDE_MORNING'};
 const result = buildDailyPicks({fixtureOnly: input.fixtureOnly, deals: input.catalog?.records ?? [],
  coupons: input.feeds?.coupons?.records ?? [], priceObservations: input.catalog?.priceObservations ?? []}, {now});
 if (!result.page.deal || result.page.publication !== 'READY_OFFLINE') return {status: 'HELD_EVIDENCE'};
 const plan = dailyPicksInsert(result);
 try {
  await query(plan.sql, plan.params);
  return {status: 'PUBLISHED', day: result.page.day};
 } catch { return {status: 'HELD_STORAGE'}; }
}
async function optional(file) {
 try { return JSON.parse(await readFile(file, 'utf8')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw Error('CLOUD_STATE_INVALID'); }
}

const LAZADA_AT_PREFIX = 'https://go.isclix.com/deep_link/7056405346456083290/5087153089503673507?url=';
const validHttps = (value, hostTest) => {
 if (typeof value !== 'string') return null;
 try {
  const u = new URL(value);
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return null;
  return !hostTest || hostTest(u.hostname, u) ? u.href : null;
 } catch { return null; }
};

export async function loadLazadaPortalCandidates({now = Date.now(), directory = 'state/inbox/lazada-affiliate'} = {}) {
 let names;
 try { names = (await readdir(directory)).filter(name => /^lazada-portal-offers.*\.json$/i.test(name)).sort().map(name => ({name, filePath: join(directory, name), catalogCloud: false})); }
 catch (error) { if (error.code === 'ENOENT') names = []; else throw error; }
 names.push({name: 'lazada-catalog-cloud.json', filePath: join(directory, '..', 'lazada', 'lazada-catalog-cloud.json'), catalogCloud: true});
 const byId = new Map();
 for (const {name, filePath, catalogCloud} of names) {
  const sourceFile = filePath.replace(/\\/g, '/');
  const data = await optional(filePath);
  if (!data || data.fixtureOnly === true || (catalogCloud && data.schema !== 'lazada-deals-v1')) continue;
  const offers = Array.isArray(data.offers) ? data.offers : Array.isArray(data.records) ? data.records : [];
  for (const offer of offers) {
   if (!offer || typeof offer !== 'object' || offer.fixtureOnly === true) continue;
   const productId = offer.product_id != null && String(offer.product_id).trim() ? String(offer.product_id).trim() : null;
   const title = typeof (offer.name_vi ?? offer.name) === 'string' ? String(offer.name_vi ?? offer.name).trim() : '';
   const price = offer.price_vnd;
   const pct = offer.sale_pct_declared;
   const productUrl = validHttps(offer.product_url, (host, u) => (host === 'lazada.vn' || host === 'www.lazada.vn') && u.pathname.length > 1);
   const image = validHttps(offer.image);
   const observed = offer.verified_at ?? offer.observed_at ?? data.observed_at;
   const ts = sourceTime(observed);
    if (!productId || !title || !Number.isSafeInteger(price) || price <= 0 ||
        !Number.isInteger(pct) || pct < (catalogCloud ? 30 : 10) || pct > (catalogCloud ? 90 : 50) || !productUrl || !image ||
       !Number.isFinite(ts) || ts > now || now - ts >= 72 * 3600000) continue;
   const observedIso = new Date(ts).toISOString();
   const affiliateUrl = LAZADA_AT_PREFIX + encodeURIComponent(productUrl);
   const listingPrice = Number.isSafeInteger(offer.listing_price_vnd) && offer.listing_price_vnd > price ? offer.listing_price_vnd : null;
   const record = {
    id: 'lazada:' + productId, domain: 'lazada.vn', platform: 'lazada', merchant: 'lazada',
    product_id: productId, product_url: productUrl, name: title,
    category: typeof offer.category_id === 'string' && offer.category_id.trim() ? offer.category_id.trim() : null,
    price_vnd: price, listing_price_vnd: listingPrice, discount_rate: pct, declaredSalePct: pct, sale_pct_declared: pct,
    campaign: 'lazada', promotion: null, image, affiliate_url: affiliateUrl, aff_link: affiliateUrl,
    shop_name: typeof (offer.seller ?? offer.brand) === 'string' ? String(offer.seller ?? offer.brand).trim() : null,
    // 29/11: listing social proof as Lazada shows it (rating, review count); null when the source did not carry it.
    rating: Number.isFinite(offer.rating) && offer.rating > 0 && offer.rating <= 5 ? offer.rating : null,
    review_count: Number.isSafeInteger(offer.reviews) && offer.reviews >= 0 ? offer.reviews : null,
    source: `${sourceFile}#product_id:${productId}`,
    source_updated_at: observedIso, observed_at: observedIso, fixtureOnly: false
   };
   const prev = byId.get(record.id);
   if (!prev || ts > Date.parse(prev.observed_at)) byId.set(record.id, record);
  }
 }
 return [...byId.values()];
}

function projectWatchLinkRecord(row) {
 if (!row || typeof row !== 'object') return null;
 const observedAt = row.observed_at ?? row.checked_at;
 const productUrl = row.product_url ?? row.source_url;
 const affUrl = row.affiliate_url ?? row.aff_link;
 const platform = row.platform ?? 'tiktokshop';
 return {
  id: row.id,
  platform,
  domain: row.domain ?? 'tiktok.com',
  merchant: row.merchant ?? platform,
  name: row.name,
  priceKind: row.priceKind ?? 'LISTING',
  ...(row.price_vnd != null ? {price_vnd: row.price_vnd} : {}),
  ...(row.listingPrice != null ? {listingPrice: row.listingPrice} : {}),
  product_url: productUrl,
  source_url: row.source_url ?? productUrl,
  affiliate_url: affUrl,
  ...(row.aff_link ? {aff_link: row.aff_link} : {}),
  image: row.image,
  observed_at: observedAt,
  source_updated_at: row.source_updated_at ?? observedAt,
  ...(row.source ? {source: row.source} : {}),
  fixtureOnly: row.fixtureOnly ?? false
 };
}

export function candidateLinkRecords(catalogRecords = [], tiktokWatch = null, knownAffLinks = new Set()) {
 const catalogPending = (Array.isArray(catalogRecords) ? catalogRecords : []).filter(record =>
  record && record.fixtureOnly === false && ['shopee', 'tiktok', 'tiktokshop', 'lazada', 'tiki', 'cellphones'].includes(record.platform) &&
  (record.affiliate_url ?? record.aff_link) && !knownAffLinks.has(record.affiliate_url ?? record.aff_link));
 const watchPending = (Array.isArray(tiktokWatch?.records) ? tiktokWatch.records : Array.isArray(tiktokWatch) ? tiktokWatch : [])
  .map(projectWatchLinkRecord)
  .filter(row => row && row.fixtureOnly === false && row.affiliate_url && !knownAffLinks.has(row.affiliate_url));
 return [...catalogPending, ...watchPending];
}

// Sách bán chạy đã xác nhận giá (AVAILABLE, có popularity) -> dòng kiểm link dạng catalog Tiki.
// observed_at/expires_at bắt buộc: publicationGate giữ CẢ LÔ nếu một dòng thiếu giờ quan sát (CLOUD_HONESTY_GATE_HELD).
export function bookCandidateLinkRows(books, {now = Date.now()} = {}) {
 return (Array.isArray(books?.candidates) ? books.candidates : []).filter(c => c && c.fixtureOnly === false && c.status === 'AVAILABLE' && c.popularity?.sold > 0 && c.affiliate_url && c.source_url)
  .map(c => {
   const observedAt = c.observed_at || c.confirmed_at || c.last_attempt_at;
   return {id: c.id, platform: 'tiki', domain: 'tiki.vn', fixtureOnly: false, merchant: 'tiki', product_id: c.product_id, spid: c.spid,
    product_url: c.source_url, source_url: c.source_url, affiliate_url: c.affiliate_url, name: c.title, price_vnd: c.price_vnd, listing_price_vnd: c.listing_price_vnd, image: c.image_url,
    observed_at: observedAt, source_updated_at: observedAt, ...(c.expires_at ? {expires_at: c.expires_at} : {})};
  })
  .filter(row => {
   const at = Date.parse(row.observed_at || '');
   return Number.isFinite(at) && at <= now && now - at <= 72 * 3600000 && (row.expires_at == null || Date.parse(row.expires_at) > now);
  });
}

// Món trượt kiểm link theo sàn, lý do và host bước cuối (ip_sensitive = máy GitHub bị chặn mà bản kiểm máy nhà còn hạn).
export function theoSanTruot(rows, results = []) {
 const ra = {};
 for (const x of results || []) { const k = [rows[x.index]?.platform ?? '?', x.reason ?? '?', x.last_step_host ?? x.host ?? '?', x.http_status ?? '-', (() => { try { return '-> ' + new URL(x.steps?.at(-1)?.location ?? x.location ?? x.next_url).hostname; } catch { return ''; } })(), x.ip_sensitive ? 'ip_sensitive' : ''].filter(Boolean).join(' '); ra[k] = (ra[k] || 0) + 1; }
 return ra;
}
export async function verifyCandidateLinks(catalogRecords = [], tiktokWatch = null, knownLinks = [], gateOptions = {}) {
 const now = gateOptions.now ?? Date.now();
 const known = new Set((Array.isArray(knownLinks) ? knownLinks : []).map(link => link?.aff_link).filter(Boolean));
 const pending = candidateLinkRecords(catalogRecords, tiktokWatch, known);
 const watchIds = new Set((Array.isArray(tiktokWatch?.records) ? tiktokWatch.records : Array.isArray(tiktokWatch) ? tiktokWatch : [])
  .map(row => row?.id).filter(Boolean));
 const catalogAll = pending.filter(row => !watchIds.has(row.id) && row.platform !== 'tiktokshop');
 // 17/12 M1: món AT deep deals kiểm riêng từng món (tungMon), link trượt chỉ bỏ đúng món đó, không kéo cả kho chính.
 const atDeepPending = catalogAll.filter(row => row.source === 'at-deep-deals'), catalogPending = catalogAll.filter(row => row.source !== 'at-deep-deals');
 const watchPending = pending.filter(row => watchIds.has(row.id) || row.platform === 'tiktokshop');

 const runBucket = async (bucket, label, them = {}) => {
  if (!bucket.length) return {verified: new Set(), snapshotLinks: [], reasons: {}};
  const eligible = [], guardDropped = [], staleDropped = [], lyDoBo = {};
  // 04/12 TĐH: dòng thiếu/quá 72 giờ/hết hạn bị loại riêng tại đây; trước đây một dòng như vậy làm publicationGate giữ CẢ LÔ (CLOUD_HONESTY_GATE_HELD, 344 ứng viên rơi).
  const fresh = row => { const at = Date.parse(row?.observed_at); return row?.fixtureOnly !== true && Number.isFinite(at) && at <= now && now - at <= 72 * 3600000 && (row.expires_at == null || Date.parse(row.expires_at) > now); };
  for (const row of bucket) {
   if (!fresh(row)) staleDropped.push(row?.id);
   const g = fresh(row) ? guardRecord(row, {now}) : null;
   if (g?.status === 'AVAILABLE') eligible.push(row);
   else { guardDropped.push(row.id); const k = [row?.platform ?? '?', row?.source ?? '-', g ? (g.reasons ?? []).slice(0, 2).join('+') || g.status : 'STALE'].join(' '); lyDoBo[k] = (lyDoBo[k] || 0) + 1; }
  }
  // 04/12 TĐH (soát chéo làn pro3): dòng cũ bị loại không còn im lặng; cả lô cũ hiện thành số thay cho tín hiệu giữ lô trước đây.
  if (staleDropped.length) console.warn(`CANDIDATE_LINKS_STALE_DROPPED:${label} ${staleDropped.length}/${bucket.length}`);
  let gates = null;
  if (eligible.length) {
   try {
    gates = await publicationGate({records: eligible, guard: guardFeed(eligible, {now}), total_rows: eligible.length},
     {...gateOptions, now, minimumRecords: 1, ...them});
   } catch (error) {
    console.error(`CANDIDATE_LINKS_HELD:${label} ` + String(error.message).slice(0, 80) + ' ' +
     JSON.stringify({pending: eligible.length, ...(error.detail ? {reasons: error.detail.reasons, redirectChecked: error.detail.redirectChecked} : {})}));
   }
  }
  const verified = new Set((gates?.acceptedRecords ?? []).map(record => record.id));
  if (gates) console.error(`CANDIDATE_LINKS:${label} ` + JSON.stringify({pending: eligible.length, verified: verified.size, guardDropped: guardDropped.length, lyDoBo, reasons: gates.reasons, theoSan: theoSanTruot(eligible, gates.results)}));
  if (!gates && guardDropped.length) console.error(`CANDIDATE_LINKS_GUARD:${label} ` + JSON.stringify({guardDropped: guardDropped.length, lyDoBo}));
  return {verified, snapshotLinks: gates?.snapshotLinks ?? [], reasons: gates?.reasons ?? {}};
 };

 const [catRes, watchRes, deepRes] = await Promise.all([runBucket(catalogPending, 'catalog'), runBucket(watchPending, 'watch'), runBucket(atDeepPending, 'at-deep', {tungMon: true})]);
 const catDropped = new Set([...catalogPending.filter(r => !catRes.verified.has(r.id)), ...atDeepPending.filter(r => !deepRes.verified.has(r.id))].map(r => r.id));
 const watchDropped = new Set(watchPending.filter(r => !watchRes.verified.has(r.id)).map(r => r.id));
 return {
  catalogRecords: catalogRecords.filter(r => !catDropped.has(r?.id)),
  tiktokWatchRecords: (Array.isArray(tiktokWatch?.records) ? tiktokWatch.records : []).filter(r => !watchDropped.has(r?.id)),
  snapshotLinks: [...catRes.snapshotLinks, ...watchRes.snapshotLinks, ...deepRes.snapshotLinks]
 };
}

// History candidates join the catalog before the usual image, redirect and truth gates.
export async function appendHistoryCandidates(catalog, {now = Date.now(), directory = 'state/out', lazadaDirectory = join(directory, '..', 'inbox', 'lazada-affiliate')} = {}) {
 const shopeeHistory = dedupeHistoryCandidates([...((await optional(join(directory, 'shopee-history-candidates.json')))?.records ?? []), ...((await optional(join(directory, 'tiktok-history-candidates.json')))?.records ?? []), ...((await optional(join(directory, 'tiki-history-candidates.json')))?.records ?? [])]);
 const lazadaPortal = await loadLazadaPortalCandidates({now, directory: lazadaDirectory});
 // 12/12 M1 (TĐH): món đúng nhu cầu (scripts/nhu-cau-mon-job.mjs). Chỉ thêm; món Tiki đã có trong catalog thì giữ dòng sẵn có.
 const tikiCo = new Set(catalog.records.filter(r => r?.platform === 'tiki').map(r => String(r.product_id)));
 const nhuCau = ((await optional(join(directory, 'nhu-cau-history-candidates.json')))?.records ?? []).filter(r => r?.fixtureOnly === false && !tikiCo.has(String(r.product_id)) &&
  now - Date.parse(r.observed_at) <= 24 * 3600000);
 const combined = [...shopeeHistory, ...nhuCau, ...lazadaPortal];
 if (combined.length) {
  const known = new Set(catalog.records.map(record => record.id));
  catalog.records = [...catalog.records, ...combined.filter(record => {
   const ts = Date.parse(record?.observed_at);
   return record?.id && !known.has(record.id) && Number.isFinite(ts) && ts <= now && now - ts < 72 * 3600000;
  })];
 }
}

// Called inside each existing writer after normalization, before its first D1 write.
// Share eight trace slots across concurrent feed jobs, including their retries.
let redirectActive = 0;
const redirectWaiting = [];
async function boundedTrace(record, options) {
 if (redirectActive >= 8) await new Promise(resolve => redirectWaiting.push(resolve));
 else redirectActive++;
 try { return await traceAffiliate(record, options); }
 finally { const next = redirectWaiting.shift(); if (next) next(); else redirectActive--; }
}
let cacheWrites = Promise.resolve();
async function rememberRedirects(file, entries, now) {
 cacheWrites = cacheWrites.catch(() => {}).then(async () => {
  const stored = await optional(file) ?? {};
  const fresh = Object.fromEntries(Object.entries({...stored, ...entries}).filter(([, value]) =>
   Date.parse(value.checked_at) <= now && now - Date.parse(value.checked_at) < REDIRECT_PROOF_TTL_MS && value.result?.status === 'PASS'));
  await save(file + '.tmp', fresh);
  await rename(file + '.tmp', file);
 });
 await cacheWrites;
}
// A persisted partner Retry-After (AccessTrade, usually 60 s) is waited out inside the 40-minute local budget instead of deferring the whole job (SHIELD_DEFERRED).
export const LOCAL_MAX_WAIT_MS = 120000;
export async function publicationGate({records, guard, total_rows, purpose}, {http, now = Date.now(), clock = Date.now, budgetMs = 6 * 60000,
 cache = {}, localCache = {}, cacheFile, local = false, minimumRecords = 20, tungMon = false,
 wait = ms => new Promise(resolve => setTimeout(resolve, ms))} = {}) {
 need(guard?.status === 'AVAILABLE' && records?.length > 0 && total_rows >= records.length, 'CLOUD_TRUTH_GUARD_HELD');
 need(records.every(row => row.fixtureOnly !== true && Date.parse(row.observed_at) <= now &&
  now - Date.parse(row.observed_at) <= 72 * 3600000 &&
  (row.expires_at == null || Date.parse(row.expires_at) > now)), 'CLOUD_HONESTY_GATE_HELD');
 let checked = 0, cacheHits = 0;
 const deadline = clock() + budgetMs;
 const snapshotLinks = [];
 const checks = new Map();
 const accepted = [], rejected = [], updates = {};
 let cursor = 0;
 // 07/12: 7 ngày (lib/redirect-proof-age.mjs): mỗi lần dò là một lượt bấm thật trên AccessTrade.
 const valid = (entry, row, platform) => Date.parse(entry?.checked_at) <= now && now - Date.parse(entry?.checked_at) < REDIRECT_PROOF_TTL_MS &&
  entry.result?.source_url === row.product_url && entry.result?.start_url === row.aff_link &&
  JSON.stringify(entry.result?.affiliateEvidence) === JSON.stringify(row.affiliateEvidence) && redirectResultPass(entry.result, platform, undefined, {product_url: row.product_url, aff_link: row.aff_link});
 const verify = async () => { while (cursor < records.length) {
  const index = cursor++, row = records[index];
  const aff_link = row.aff_link ?? row.affiliate_url;
  let product_url = row.product_url ?? row.source_url;
  try {
   if (!product_url) {
    // Shopee and TikTok Shop: the registry MUST name the product itself; the product is never read back out of the affiliate link's own url parameter (no fallback, HELD). Tiki/CellphoneS keep it (their feed rows carry no product_url and their gates do not use a registry binding).
    const fromLink = new URL(aff_link).searchParams.get('url');
    if (/(^|\.)(shopee\.vn|tiktok\.com)$/.test(new URL(fromLink).hostname)) { rejected.push({index, reason: 'NO_PRODUCT_URL', attempts: 0}); continue; }
    product_url = fromLink;
   }
  } catch { /* Invalid links are rejected individually below. */ }
  // deal_feed merchant is a shop display name, not a channel identifier.
  let platform;
  try { platform = normalizeDestination(product_url).channel; } catch {
   rejected.push({index, reason: 'INVALID_SOURCE_URL', attempts: 0}); continue;
  }
  const record = {product_url, aff_link, affiliateEvidence: row.affiliateEvidence};
  const hash = createHash('sha256').update(String(aff_link)).digest('hex');
  const key = JSON.stringify([product_url, aff_link, row.affiliateEvidence]);
  if (!checks.has(key)) checks.set(key, (async () => {
   if (valid(cache[hash], record, platform)) { cacheHits++; return {result: cache[hash].result, attempts: 0, checked_at: cache[hash].checked_at}; }
   let result, attempts = 0;
   do {
    if (clock() >= deadline) { result = {status: 'HELD', reason: 'CLOUD_AFFILIATE_CHECK_BUDGET_HELD'}; break; }
    result = await boundedTrace(record, {http});
    attempts++;
    const retry = result.reason === 'REDIRECT_TRANSPORT_ERROR' || /TIMEOUT/i.test(result.reason ?? '') || result.http_status === 429 || result.http_status >= 500 ||
     platform === 'cellphones' && result.reason === 'DESTINATION_OR_TRACKING_UNCONFIRMED';
    if (result.status === 'PASS' || !retry || attempts >= 4 || clock() >= deadline) break;
    await wait(250 * 2 ** (attempts - 1));
   } while (clock() < deadline);
   const checked_at = new Date(now).toISOString();
   if (result.status === 'PASS') updates[hash] = {checked_at, result};
   return {result, attempts, checked_at};
  })());
  const {result, attempts, checked_at} = await checks.get(key);
  if (result.status !== 'PASS') {
   // Say WHY (fixed reason codes such as HTTP_403 / REDIRECT_TRANSPORT_ERROR, public destination host, how many links passed first): the cloud log is the only diagnosis.
   let host = null; try { host = new URL(product_url).hostname; } catch { /* keep null */ }
   rejected.push({index, reason: result.reason ?? null, host, http_status: result.http_status ?? null, attempts,
    ip_sensitive: !local && ['tiki', 'cellphones'].includes(platform) && ['UNSAFE_REDIRECT', 'DESTINATION_OR_TRACKING_UNCONFIRMED'].includes(result.reason) && valid(localCache[hash], record, platform),
    last_step_host: (() => { try { return new URL(result.steps?.at(-1)?.url).hostname; } catch { return null; } })()});
   continue;
  }
  snapshotLinks[index] = {platform,
   destination_url: product_url, aff_link, status: 'verified', fixtureOnly: false, affiliateEvidence: row.affiliateEvidence,
   goPath: '/go/snapshot-' + createHash('sha256').update(aff_link).digest('hex').slice(0, 24),
   redirect_report: {schema: 'jayt-redirect-evidence-v1', mode: 'HOST', fixtureOnly: false,
    channel: platform,
    checked_at, results: [result]}};
  accepted[index] = row;
  checked++;
 }};
 if (purpose !== 'price-observation') await Promise.all(Array.from({length: Math.min(local ? 6 : 8, records.length)}, verify));
 if (cacheFile) await rememberRedirects(cacheFile, updates, now);
 rejected.sort((a, b) => a.index - b.index);
 const detail = {redirectChecked: checked, rejected: rejected.length, reasons: {}, ip_sensitive: rejected.some(row => row.ip_sensitive), results: rejected};
 for (const row of rejected) detail.reasons[row.reason] = (detail.reasons[row.reason] ?? 0) + 1;
 // 17/12 M1 (TĐH P0, lặp lần 2 sau 14/12): tungMon = lô AT deep deals, link trượt kiểm chỉ bỏ đúng món đó; ngưỡng 60% giữ cho kho chính.
 if (purpose !== 'price-observation' && !tungMon && (checked < minimumRecords || checked / records.length < 0.6)) {
  const error = Error(checked === 0 && detail.reasons.CLOUD_AFFILIATE_CHECK_BUDGET_HELD ? 'CLOUD_AFFILIATE_CHECK_BUDGET_HELD' : 'CLOUD_AFFILIATE_REDIRECT_HELD');
  error.detail = {...rejected[0], ...detail, minimum_records: minimumRecords, minimum_ratio: 0.6}; throw error;
 }
 return {truthGuard: 'PASS', honestyGate: 'PASS', ...detail, cacheHits, acceptedRecords: accepted.filter(Boolean),
  removed: guard.removed ?? 0,
  scope: purpose === 'price-observation' ? 'PRIVATE_PRICE_OBSERVATIONS' : 'ALL_PUBLIC_LINKS', snapshotLinks: snapshotLinks.filter(Boolean)};
}

// Copy the established bounded HTML check; redirects remain under traceAffiliate's allowlist.
export function redirectHttp(fetchImpl) {
 return {async get(url, {referer = 'https://jayt43.com/', accept} = {}) {
  const isTikiApi = accept === 'application/json' && /^https:\/\/tiki\.vn\/api\/v2\/products\/\d+/.test(url);
  const response = await fetchImpl(url, {redirect: 'manual', credentials: 'omit', signal: AbortSignal.timeout(10000),
   // 28/11: ti.ki answers 403 to Chrome/131 and 200 to a current Chrome; with 131 every Tiki redirect proof failed (0 tiki rows in redirect-verified-local.json, 1 Tiki deal on the site).
   headers: {'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36',
    accept: isTikiApi ? 'application/json' : 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'accept-language': 'vi-VN,vi;q=0.9,en;q=0.8', referer}});
  const result = {status: response.status, headers: {location: response.headers.get('location')}};
  if (isTikiApi && response.status === 200 && /^application\/json/i.test(response.headers.get('content-type') ?? '')) {
   try { result.body = JSON.parse(await response.text()); } catch { result.status = 502; }
   return result;
  }
  if (response.status >= 200 && response.status < 300) {
   result.page_check = 'UNCONFIRMED_CONTENT_TYPE';
   if (/text\/html/i.test(response.headers.get('content-type') ?? '') && response.body) {
    const reader = response.body.getReader(), chunks = []; let bytes = 0;
    try {
     while (bytes < 32768) {
      const {value, done} = await reader.read(); if (done) break;
      const chunk = value.subarray(0, 32768 - bytes); chunks.push(chunk); bytes += chunk.length;
     }
    } finally { await reader.cancel(); }
    const html = Buffer.concat(chunks).toString('utf8');
    if (new URL(url).hostname === 'click.accesstrade.vn') {
     // AccessTrade's click page ends with a meta refresh to the merchant product; the gate checks that URL (host, path, utm pair).
     const refresh = html.match(/<meta[^>]+http-equiv=["']?refresh["']?[^>]*content=["']?\s*\d+\s*;\s*url=([^"'>\s]+)/i)?.[1];
     result.destination_url = refresh ? refresh.replace(/&amp;/g, '&') : null;
    }
    if (new URL(url).hostname === 'ti.ki') {
     // Tiki's short page names the product it serves; the gate compares that tiki.vn URL with the source and needs the affiliate tracking.
     const found = [...html.replace(/&amp;/g, '&').matchAll(/https:\/\/(?:www\.)?tiki\.vn\/[^"'\\<>\s]+/g)].map(match => match[0]);
     result.destination_url = found.find(value => /[?&]utm_source=accesstrade(?:&|$)/.test(value) && /[?&]utm_medium=tiki-aff(?:&|$)/.test(value)) ?? found[0] ?? null;
    }
    result.page_check = /cf-chl-|captcha|access denied|verify you are human|sign in to continue|log in to continue|đăng nhập để tiếp tục|<title[^>]*>[^<]*(?:login|đăng nhập)/i.test(html) ? 'BLOCKED_OR_LOGIN' : 'URL_REACHED';
   }
  }
  await response.body?.cancel().catch(() => {});
  return result;
 }};
}

// Replace only a feed that completed publication, never a beforePublish batch.
// Keep the original timestamps and affiliate evidence on every retained record.
export function mergeSnapshotFeeds(base, previous, staged, jobs, {now = Date.now(), resolverSources} = {}) {
 // Invalid Actions JSON must not stop unrelated feeds or discard the last source.
 try {
  if (resolverSources?.trim()) base = {...base, deeplinks: JSON.parse(resolverSources)};
 } catch { /* Keep the file-backed source or the previous validated envelope. */ }
 const failed = source => !source || typeof source !== 'object' ||
  [source.status, source.source_status, source.publication, source.truthGuard?.status, source.honestyGate?.status,
   source.status?.publication, source.status?.truthGuard?.status].some(status => typeof status === 'string' &&
   !['HELD_REDIRECT_NOT_CHECKED', 'HELD_FIXTURE'].includes(status) &&
   /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/.test(status));
 const list = value => Array.isArray(value) && value.every(row => row && typeof row === 'object' && !Array.isArray(row));
 const recordSource = value => list(value) || list(value?.records);
 const couponSource = value => {
  const capture = collectMultiCoupons(value, {jobs: COUPON_JOBS, now});
  return !capture.sourceErrors.length && !capture.held.length;
 };
 const take = (old, fresh, valid) => {
  try { return !failed(fresh) && valid(fresh) ? structuredClone(fresh) : old; }
  catch { return old; }
 };
 const input = structuredClone(previous ?? {});
 for (const [key, kind] of [['danangCoffeeCandidates', 'cafe'], ['danangEventCandidates', 'event']])
  input[key] = recoverDanangCards(base[key], previous?.[key], {kind, now});
 // A failed/missing weather refresh clears the capture; never revive an old
 // weather assertion through the last-good commerce envelope.
 if ('danangWeather' in base || 'danangWeather' in input) input.danangWeather =
  base.danangWeather?.fixtureOnly === true ? null : structuredClone(base.danangWeather ?? null);
 if (base.assistantLocations?.fixtureOnly !== true && Array.isArray(base.assistantLocations?.records)) input.assistantLocations = structuredClone(base.assistantLocations);
 const rechecks = new Map();
 for (const row of [...(previous?.couponRechecks?.recheckQueue ?? []), ...(base.couponRechecks?.recheckQueue ?? [])]) {
  const id = JSON.stringify([row.platform, row.id, row.code]), old = rechecks.get(id);
  if (!old || Date.parse(row.last_report_at) > Date.parse(old.last_report_at) ||
   Date.parse(row.last_report_at) === Date.parse(old.last_report_at) && !old.scope && ['toan_san', 'shop'].includes(row.scope)) rechecks.set(id, row);
 }
 if (rechecks.size) input.couponRechecks = {recheckQueue: [...rechecks.values()]};
 if (base.danang?.schema === 'jayt-danang-live-feed-v1' && base.danang.honestyGate === 'PASS' && !base.danang.fixtureOnly) input.danang = structuredClone(base.danang);
 if (base.fixtureOnly === true) input.fixtureOnly = true;
 // File-backed sources refresh independently of the cloud writer jobs. Missing,
 // malformed or held sources retain only their own last successful envelope.
 for (const [key, valid] of Object.entries({
  catalog: value => { try { selectorInput(value); return true; } catch { return false; } },
  books: value => recordSource(value) || list(value.candidates),
  bookCurated: value => typeof value === 'object', bookBlurbs: value => typeof value === 'object',
  venues: value => recordSource(value) || list(value.venues), quickPicks: recordSource,
  danangOsm: value => value.schema === 'jayt-dn-venues-v1' && list(value.venues),
  saleCalendar: value => list(value.records) && list(value.studio?.events),
  couponSnapshot: value => Array.isArray(value.data) && couponSource({snapshots: [value]}),
  deeplinks: value => value.fixtureOnly !== true && (Object.hasOwn(value, 'templates') || Object.hasOwn(value, 'issuedLinks')) &&
   (!Object.hasOwn(value, 'templates') || value.templates && typeof value.templates === 'object' && !Array.isArray(value.templates)) &&
   (!Object.hasOwn(value, 'issuedLinks') || list(value.issuedLinks)) && [...Object.values(value.templates ?? {}), ...(value.issuedLinks ?? [])].every(proof =>
    proof.verified === true && proof.fixtureOnly !== true && typeof proof.source === 'string' && proof.source.trim()),
  imageRegistry: value => value.schema === 'jayt-image-registry-v1' && list(value.images),
  // 14/11: the deal-image ledger travels with the registry; without it build-snapshot ignores every harvested picture.
  imageHarvest: value => value.schema === 'jayt-image-harvest-v1' && list(value.items),
  couponVotes: value => list(value.events),
  listings: value => list(value) || list(value?.listings),
  tiktokWatch: value => recordSource(value)
 })) input[key] = take(input[key], base[key], value => {
  if (!valid(value)) return false;
  buildSnapshot({[key]: value}, {now, allowFixtures: true});
  return true;
 });
 // Refresh each captured source independently, retaining captures absent from
 // the inbox (including the last successful cloud job) or rejected this run.
 const sourceKey = capture => JSON.stringify([capture.endpoint, capture.merchant ?? null, capture.merchant_id ?? null]);
 if (!failed(base.couponInput)) {
  const fresh = base.couponInput, old = input.couponInput ?? {};
  const captures = [...(old.snapshots ?? (old.accessTrade ? [old.accessTrade] : []))];
  for (const capture of list(fresh.snapshots) ? fresh.snapshots : fresh.accessTrade ? [fresh.accessTrade] : []) {
   const accepted = take(undefined, capture, value => couponSource({snapshots: [value]}));
   if (!accepted) continue;
   const index = captures.findIndex(value => sourceKey(value) === sourceKey(accepted));
   if (index < 0) captures.push(accepted);
   // An equal-time inbox may predate publication; keep the stored capture on ties.
   else if (!(Date.parse(captures[index].observed_at) >= Date.parse(accepted.observed_at))) captures[index] = mergePeakCoupons(captures[index], accepted);
  }
  input.couponInput = {...old, ...structuredClone(fresh), snapshots: captures};
  input.couponInput.lazAffiliateCsv = take({lazAffiliateCsv: old.lazAffiliateCsv}, {lazAffiliateCsv: fresh.lazAffiliateCsv},
   value => typeof value.lazAffiliateCsv === 'string' && couponSource(value)).lazAffiliateCsv;
  delete input.couponInput.accessTrade;
 }
 for (const [key, fields] of Object.entries({feeds: ['records', 'partnerRecords', 'coupons', 'venueSources'],
  entertainment: ['films', 'events', 'cinemaBlock', 'ledger']})) {
  input[key] ??= {};
  if (failed(base[key])) continue;
  for (const field of fields) {
   const valid = field === 'cinemaBlock' ? value => ['cheapDays', 'hotMovies', 'shortcuts'].every(name => list(value[name])) :
    ['coupons', 'venueSources'].includes(field) ? recordSource : field === 'ledger' ? value => list(value.records) : list;
   input[key][field] = take(input[key][field], base[key][field], valid);
  }
 }
 const records = value => Array.isArray(value) ? value : value?.records ?? [];
 input.catalog = input.catalog ? {...input.catalog, ...selectorInput(input.catalog)} : {records: []};
 delete input.catalog.batches;
 input.feeds = {...input.feeds, coupons: {records: records(input.feeds?.coupons)}};
 // Cloud-owned partitions are replaced only by a completed publication below.
 if (previous) for (const [target, old, platform] of [[input.catalog, previous.catalog, 'tiki'],
  [input.catalog, previous.catalog, 'cellphones'], [input.feeds.coupons, previous.feeds?.coupons, 'shopee']]) {
  const oldRows = old === previous.catalog && old ? selectorInput(old).records : records(old);
  target.records = target.records.filter(row => (row.platform ?? row.merchant) !== platform)
   .concat(oldRows.filter(row => (row.platform ?? row.merchant) === platform));
 }
 const affiliates = new Set();
 const referenced = value => {
  if (!value || typeof value !== 'object') return;
  if (value.aff_link || value.affiliate_url || value.affiliateUrl) affiliates.add(value.aff_link ?? value.affiliate_url ?? value.affiliateUrl);
  for (const child of Object.values(value)) referenced(child);
 };
 referenced({...input, links: undefined});
 const incomingLinks = Array.isArray(base.links) ? base.links.filter(link => link && typeof link === 'object') : [];
 const freshLinks = incomingLinks.filter(link =>
  entertainmentAction(link.destination_url, {links: incomingLinks, now, fixtureOnly: input.fixtureOnly === true}).href);
 let links = [...(previous?.links ?? []), ...freshLinks.filter(link =>
  !(previous?.links ?? []).some(old => old.goPath === link.goPath && old.aff_link !== link.aff_link && affiliates.has(old.aff_link)))];
 for (const [job, platform] of [['deal-tiki', 'tiki'], ['deal-cellphones', 'cellphones'], ['coupon-shopee', 'shopee']]) {
  if (jobs[job]?.status !== 'PUBLISHED') continue;
  need(staged[job], 'CLOUD_SNAPSHOT_BATCH_MISSING');
  const target = job === 'coupon-shopee' ? input.feeds.coupons : input.catalog;
  const old = target.records.filter(row => (row.platform ?? row.merchant) === platform);
  // The coupon job's raw rows name the shop in `merchant`; downstream consumers key coupons by `platform`.
  const fresh = job === 'coupon-shopee' ? staged[job].records.map(row => ({...row, platform})) : staged[job].records;
  target.records = target.records.filter(row => !old.includes(row)).concat(fresh);
  if (job !== 'coupon-shopee' && input.peakPriceRejections) input.peakPriceRejections = input.peakPriceRejections.filter(row =>
   row.platform !== platform || !staged[job].records.some(fresh => String(fresh.id) === String(row.id)));
  links = links.concat(staged[job].links);
 }
 if (jobs['price-job']?.status === 'PUBLISHED' && staged['price-job']) {
  const fresh = staged['price-job'];
  for (const row of fresh.records) {
   const index = input.catalog.records.findIndex(old => (old.platform ?? old.merchant) === 'tiki' && String(old.id) === String(row.id));
   if (index < 0) input.catalog.records.push(row);
   else if (Date.parse(row.observed_at) > Date.parse(input.catalog.records[index].observed_at)) input.catalog.records[index] = row;
  }
  links.push(...fresh.links);
 }
 if (jobs['coupon-snapshot']?.status === 'SNAPSHOT_WRITTEN' && staged['coupon-snapshot']) {
  // Replace only this captured source; other merchant captures and CSV survive.
  const fresh = structuredClone(staged['coupon-snapshot']);
  const multi = input.couponInput ?? {};
  const captures = [...(multi.snapshots ?? (multi.accessTrade ? [multi.accessTrade] : [])),
   ...(input.couponSnapshot ? [input.couponSnapshot] : [])];
  const retained = captures.find(capture => sourceKey(capture) === sourceKey(fresh));
  input.couponInput = {...multi, snapshots: captures.filter(capture => sourceKey(capture) !== sourceKey(fresh)).concat(mergePeakCoupons(retained, fresh))};
  delete input.couponInput.accessTrade;
  delete input.couponSnapshot;
 }
 if (jobs['venue-source']?.status === 'READY_OFFLINE' && staged['venue-source']) input.feeds.venueSources = staged['venue-source'];
 if (jobs['sale-source']?.status === 'READY_OFFLINE' && staged['sale-source']) input.saleCalendar = staged['sale-source'];
 // A failed Tiki refresh must not renew the last good prices indefinitely.
 // Only datafeed-owned rows expire here; independent price-check queue entries
 // keep their existing source policy. Apply after every source merge.
 input.catalog.records = input.catalog.records.filter(row => {
  if ((row.platform ?? row.merchant) !== 'tiki' || row.domain !== 'tiki.vn') return true;
  const observed = sourceTime(row.observed_at);
  return Number.isFinite(observed) && observed <= now && now - observed <= 6 * 3600000;
 });
 input.links = [...new Map(links.map(link => [link.destination_url, link])).values()];
 return input;
}

/* 10/12 M2: the cloud coupon capture was HELD 22 runs in a row because ONE ambiguous or
 * suspicious code held all 85 valid ones. Drop such codes individually; hold the whole
 * capture only for a source error, a fixture, no valid code, or a bulk anomaly (> half held). */
export const couponHeldReasons = rows => rows.reduce((out, row) => ({...out, [row.reason]: (out[row.reason] ?? 0) + 1}), {});
// A Shopee voucher may use /search, but only as a signed, code-bound offer.
export function exactShopeeVoucher(raw, code) {
 try {
  const u = new URL(raw);
  const one = k => u.searchParams.getAll(k).length === 1 ? u.searchParams.get(k) : null;
  return u.protocol === 'https:' && ['shopee.vn','www.shopee.vn'].includes(u.hostname) &&
   !u.port && !u.username && !u.password && !u.hash && ['/search','/voucher/details'].includes(u.pathname) &&
   [...u.searchParams.keys()].every(k=>['promotionId','signature','voucherCode','ref'].includes(k)) &&
   /^[1-9][0-9]*$/.test(one('promotionId') || '') && /^[0-9a-f]{64}$/i.test(one('signature') || '') &&
   typeof code === 'string' && !!code.trim() && one('voucherCode') === code;
 } catch { return false; }
}

// Independent discovery only. Never replace the primary batch or reuse its held records.
export async function addVerifiedVoucherBatch(merged, capture, normalized, options, verify = publicationGate) {
 if (!capture || capture.acquisition?.partial || capture.merchant || capture.merchant_id ||
     couponSnapshotHold(normalized)) return 0;
 const now = options.now ?? Date.now();
 const key = r => JSON.stringify([r.platform ?? r.merchant,String(r.id)]);
 const seen = new Set(merged.feeds.coupons.records.map(key));
 const counts = new Map();
 for (const r of normalized.records) counts.set(key(r),(counts.get(key(r)) ?? 0)+1);
 const records = normalized.records.filter(r => {
  if (r.id == null || !String(r.id).trim() || seen.has(key(r)) || counts.get(key(r)) !== 1 ||
      r.fixtureOnly || !r.platform || (r.not_before != null && !(Date.parse(r.not_before) <= now)) ||
      (r.stop_display_at != null && !(Date.parse(r.stop_display_at)>now)) ||
      (r.platform === 'shopee' && !exactShopeeVoucher(r.product_url ?? r.source_url, r.code)) ||
      !(Date.parse(r.observed_at) <= now && now-Date.parse(r.observed_at)<72*3600000 && Date.parse(r.expires_at)>now)) return false;
  try {
   const url = new URL(r.product_url ?? r.source_url), aff = new URL(r.aff_link ?? r.affiliate_url);
   return url.protocol === 'https:' && aff.protocol === 'https:' && !url.username && !url.password &&
    !aff.username && !aff.password && /[^/]/.test(url.pathname) && normalizeDestination(url.href).channel === r.platform;
  } catch { return false; }
 }).slice(0,50);
 if (records.length < 20) return 0;
 const proof = await verify({records,guard:{status:'AVAILABLE'},total_rows:records.length}, {...options, now});
 if (proof.truthGuard !== 'PASS' || proof.honestyGate !== 'PASS' || proof.scope !== 'ALL_PUBLIC_LINKS') return 0;
 const additions = [], links = [];
 for (const row of proof.acceptedRecords) {
  if (!records.includes(row)) continue;
  const link = proof.snapshotLinks.find(l => l.status === 'verified' && l.platform === row.platform &&
   l.destination_url === (row.product_url ?? row.source_url) && l.aff_link === (row.aff_link ?? row.affiliate_url) &&
   l.redirect_report?.results?.some(result => result.status === 'PASS' &&
    (row.platform !== 'shopee' || (result.source_url === l.destination_url && result.start_url === l.aff_link &&
     Date.parse(l.redirect_report.checked_at) <= now && now-Date.parse(l.redirect_report.checked_at)<REDIRECT_PROOF_TTL_MS &&
     redirectResultPass(result,'shopee',undefined,{product_url:l.destination_url, aff_link:l.aff_link}) &&
     new URL(result.final_url).pathname === new URL(l.destination_url).pathname &&
     ['promotionId','signature','voucherCode'].every(k=>{
      const final=new URL(result.final_url).searchParams;
      return final.getAll(k).length===1 && final.get(k)===new URL(l.destination_url).searchParams.get(k);
     })))) && /^\/go\/snapshot-[a-f0-9]{24}$/.test(l.goPath));
  if (!link || seen.has(key(row))) continue;
  const existing = [...merged.links,...links].find(l => l.goPath === link.goPath || l.destination_url === link.destination_url);
  if (existing && !links.includes(existing)) continue;
  if (existing && (existing.destination_url !== link.destination_url || existing.aff_link !== link.aff_link)) continue;
  seen.add(key(row)); additions.push(row);
  if (!existing) links.push(link);
 }
 if (additions.length < 20 || additions.length < records.length * 0.6) return 0;
 merged.links.push(...links);
 merged.feeds.coupons.records.push(...additions);
 return additions.length;
}

export function couponSnapshotHold(normalized) {
 const records = normalized.records.length, held = normalized.held.length;
 const bulk = held > records;
 if (records && !normalized.sourceErrors.length && !normalized.fixtureOnly && !bulk) return null;
 return {status: 'HELD', reason: 'CLOUD_COUPON_SNAPSHOT_HELD',
  detail: {records, held, fixtureOnly: normalized.fixtureOnly,
   reasons: [...new Set([...normalized.sourceErrors].map(row => row.reason)
    .concat(!records ? ['COUPON_NO_VALID_CURRENT_CODES'] : [], normalized.fixtureOnly ? ['COUPON_FIXTURE_HELD'] : [],
     bulk ? ['COUPON_BULK_HELD'] : []))].sort(), dropped: couponHeldReasons(normalized.held)}};
}

// The D1 row keeps the registry once (resolver.links); re-attach it to the retained input, which omits it to stay under the row size limit.
// 14/11: the catalog rows are stored once as well (resolver.catalog); recordsFromResolver re-attaches them.
export const retainedInput = payload => {
 const input = payload?.input;
 if (!input) return input;
 const withLinks = input.linksFromResolver ? {...input, links: hydrateResolverLinks(payload.resolver?.links ?? [], payload.routes ?? []), linksFromResolver: undefined} : input;
 return withLinks.catalog?.recordsFromResolver ? {...withLinks, catalog: {...withLinks.catalog, records: payload.resolver?.catalog ?? [], recordsFromResolver: undefined}} : withLinks;
};

export function isD1WriteSql(sql) {
 if (Array.isArray(sql)) return sql.some(item => isD1WriteSql(item));
 if (sql && typeof sql === 'object') return isD1WriteSql(sql.sql ?? sql.query ?? '');
 const text = String(sql ?? '').replace(/^(?:\s*(?:--[^\n]*\n?|\/\*[\s\S]*?\*\/))+/g, '').trim();
 if (!text) return false;
 return /(?:^|;)\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE|ALTER|DROP|ATTACH|DETACH|VACUUM|REINDEX)\b/i.test(text)
  || (/^WITH\b/i.test(text) && /\b(?:INSERT|UPDATE|DELETE|REPLACE)\b/i.test(text));
}

export function createDryPublishQuery(queryFn, {dryPublish = false, onBlocked} = {}) {
 if (!dryPublish || !queryFn) return queryFn;
 const emptyResult = () => Object.assign([], {results: [], success: true, meta: {changes: 0, dryPublish: true}});
 const intercept = (target, thisArg, args) => {
  if (isD1WriteSql(args[0])) {
   if (typeof onBlocked === 'function') onBlocked(args[0], args.slice(1));
   return Promise.resolve(emptyResult());
  }
  return Reflect.apply(target, thisArg, args);
 };
 return new Proxy(queryFn, {
  apply(target, thisArg, args) { return intercept(target, thisArg, args); },
  get(target, prop, receiver) {
   const value = Reflect.get(target, prop, receiver);
   if (typeof value !== 'function') return value;
   if (prop === 'bind' || prop === 'call' || prop === 'apply') return value.bind(receiver);
   return function (...args) { return intercept(value, target, args); };
  }
 });
}

// 16/12 M2 (TĐH): máy nhà có hai vòng cùng ghi coupon_feed_shopee (feed-jobs.ps1 -> coupon-job.mjs, và snapshot-local), mỗi vòng một sổ so sánh:
// 4.996/4.998 mã cùng nội dung mà vẫn ghi hai lần. Vòng máy nhà ghi thật dùng chung sổ với coupon-job.mjs (state/hash-cache); vòng mây (dry-publish) giữ sổ riêng.
export function couponStateDir(job, {root, local, dryPublish}) {
 return job === 'coupon-shopee' && local && !dryPublish && resolve(root) === resolve(ROOT) ? resolve('state/hash-cache') : join(root, 'hash-cache');
}
export function resolveSnapshotPublish(queryFn, {dryPublish = false} = {}) {
 return dryPublish ? null : queryFn;
}

export function parseCloudCliArgs(argv = process.argv) {
 const mode = argv[2];
 const flags = argv.slice(3);
 need(['--live', '--fixtures'].includes(mode) && flags.every(flag => ['--peak-light', '--local', '--dry-publish'].includes(flag)), 'CLOUD_MODE_REQUIRED');
 return {mode, peakLight: flags.includes('--peak-light'), local: flags.includes('--local'), dryPublish: flags.includes('--dry-publish')};
}

export async function runLive({env = process.env, fetchImpl = globalThis.fetch, root = ROOT, rewrite = geminiRewrite(fetchImpl), peakLight = false, local = false, dryPublish = false} = {}) {
 for (const key of ['ACCESSTRADE_API_TOKEN', 'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) need(env[key]?.trim(), 'CLOUD_SECRET_MISSING');
 need(!/[\r\n]/.test(env.ACCESSTRADE_API_TOKEN), 'CLOUD_SECRET_INVALID');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const cloudEnv = {...env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: env.CLOUDFLARE_API_TOKEN};
 // Resolve the transport at call time so final D1 reads/writes share the run budget.
 const rawFetch = fetchImpl;
 // Local runs give the D1 reads/writes their own per-call timeout instead of the (possibly spent) feed-collection budget.
 const rawQuery = d1Client(cloudEnv, (...args) => (local ? rawFetch : fetchImpl)(...args));
 const query = createDryPublishQuery(rawQuery, {dryPublish});
 // Queue is scanned before general feed collection, once per SKU per UTC day.
 if (!dryPublish && env.UNKNOWN_LINK_INGEST_ENABLED === 'true') {
  try { await runUnknownPriceQueue({query, env, fetchImpl: rawFetch}); }
  catch { /* Intake storage outages do not suppress established feeds. */ }
  try { await runDeeplinkQueue({execute: true, query, env, fetchImpl: rawFetch}); }
  catch { /* Keep established feeds and previously saved link receipts. */ }
 }
 await mkdir(root, {recursive: true});
 const storedGolden = await readShield(GOLDEN_FILE);
 const golden = validGolden(storedGolden) ? storedGolden : null;
 let cachedInput = await optional(join(root, 'snapshot-input.json')) ?? golden?.input;
 const calendar = cachedInput?.saleCalendar ?? await optional('state/sale-calendar.verification.json');
 // Cold starts need full collectors; an explicit light run may recheck coupons only.
 const lightMode = Boolean(cachedInput?.catalog && (peakLight || selectorInput(cachedInput.catalog).records.length)) &&
  peakLightEnabled(calendar, {explicit: peakLight}) &&
  // One-off operator override for a single --local run (env of that process only); the peak default is unchanged.
  !(local && env.JAYT_FORCE_FULL_RUN === '1' && !peakLight);
 const previousShield = await optional(join(root, 'status.json'));
 const transport = peakTransport(fetchImpl, {budgetMs: lightMode ? 44000 : local ? 40 * 60000 : 5 * 60000,
  timeoutMs: lightMode ? 4000 : 30000, maxWaitMs: lightMode || !local ? undefined : LOCAL_MAX_WAIT_MS, cooldowns: await optional(join(root, 'partner-cooldowns.json')) ?? {}});
 fetchImpl = transport.fetch;
 // 12/12 (TĐH, lộ khóa): tệp khóa nằm ngoài state, xóa cả khi bị ngắt; dọn luôn thư mục sót của bản cũ.
 await sweepLegacyPrivate(root);
 const {dir: privateDir, cleanup: dropPrivate} = await privateDirectory('jayt-cloud-private-');
 let cloudPhase = 'setup';
 try {
  const envFile = join(privateDir, 'collector.env');
  const tokenKey = ['ACCESSTRADE', 'API', 'TOKEN'].join('_');
  await writeFile(envFile, tokenKey + '=' + env.ACCESSTRADE_API_TOKEN + '\n', {mode: 0o600});
  cloudEnv.ACCESSTRADE_ENV_FILE = envFile;
  const batches = [], coupons = [], staged = {};
  let healthCoupons = [], healthDirectCoupons = [], healthCompletePlatforms = [];
  const cacheRoot = root === ROOT ? 'state' : root;
  const localFile = join(cacheRoot, 'redirect-verified-local.json');
  const cacheFile = local ? localFile : join(cacheRoot, 'redirect-verified.json');
  const cache = await optional(cacheFile) ?? {}, localCache = await optional(localFile) ?? {};
  const gateOptions = {cache, localCache, cacheFile, local, budgetMs: local ? 20 * 60000 : undefined};
  let light, lightRecords = [], lightSkus = [];
  const recoveredFeeds = new Set();
  if (lightMode) {
   const scopedFetch = signal => (url, options = {}) => fetchImpl(url, {...options,
    signal: options.signal ? AbortSignal.any([options.signal, signal]) : signal});
   const tables = await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'site_snapshot_current'");
   const currentRow = tables.results.length ? (await query(SNAPSHOT_READ)).results[0] : null;
   if (currentRow) cachedInput = retainedInput(unpackPayload(await docGoiDu(query, JSON.parse(currentRow.payload)))) ?? cachedInput;
   const records = selectorInput(cachedInput?.catalog).records;
   const rejected = new Set((cachedInput?.peakPriceRejections ?? []).map(skuKey));
   const goldenRecords = golden?.input?.catalog ? selectorInput(golden.input.catalog).records : [];
   for (const rejection of cachedInput?.peakPriceRejections ?? []) {
    // Recover earlier holds from golden when they predate retained SKU sources.
    const record = rejection.record ?? goldenRecords.find(row => skuKey(row) === skuKey(rejection));
    if (record && !records.some(row => skuKey(row) === skuKey(record))) records.push(record);
   }
   lightRecords = records;
   const current = await optional(join(root, 'site-snapshot.json'));
   const order = (current ?? golden?.snapshot)?.shelves.find(shelf => shelf.id === 'deals')?.items.map(item => item.id) ?? [];
   const head = lightRecords.filter(row => !rejected.has(skuKey(row))).sort((a, b) => {
    const rank = row => { const index = order.indexOf((row.platform ?? row.merchant) + ':' + row.id); return index < 0 ? Infinity : index; };
    return rank(a) - rank(b);
   });
   const retry = (cachedInput?.peakPriceRejections ?? []).map(row => lightRecords.find(record => skuKey(record) === skuKey(row))).filter(Boolean);
   // Reserve at most 20 retries while the shelf has enough SKUs; use spare slots otherwise.
   const retryCount = Math.min(retry.length, Math.max(20, 100 - head.length));
   // The head window favours the least recently checked SKUs among the first 100 on the shelf, so SKUs 81-100 are checked too when 20 slots go to retries.
   const headCount = 100 - retryCount, checkedAt = cachedInput?.peakChecked ?? {};
   const headWindow = head.slice(0, 100).map((row, rank) => ({row, rank, at: Date.parse(checkedAt[skuKey(row)]) || 0}))
    .sort((a, b) => a.at - b.at || a.rank - b.rank).slice(0, headCount).sort((a, b) => a.rank - b.rank).map(item => item.row);
   lightSkus = [...headWindow, ...retry.slice(0, retryCount)];
   light = await runPeakLight({skus: lightSkus, budgetMs: Math.max(1, transport.deadline - Date.now()),
    scanCoupons: async ({signal}) => {
     const lightFetch = scopedFetch(signal);
     const fetched = await fetchCouponPages(env.ACCESSTRADE_API_TOKEN, {fetchImpl: lightFetch, now: Date.now, maxPages: 1});
     // This is an additive page of discoveries, never a complete replacement feed.
     const captures = fetched.pages.map(page => ({endpoint: ENDPOINT, observed_at: page.evidence.observed_at,
      success: true, data: page.rows}));
     const normalized = collectMultiCoupons({snapshots: captures}, {jobs: COUPON_JOBS});
     healthCoupons = normalized.records;
     const accepted = [], links = [];
     await Promise.all(normalized.records.map(async row => {
      try {
       const gates = await publicationGate({records: [row], guard: {status: 'AVAILABLE'}, total_rows: 1}, {...gateOptions, minimumRecords: 1, http: redirectHttp(lightFetch)});
       accepted.push(row); links.push(...gates.snapshotLinks);
      } catch { /* A new coupon without redirect evidence remains private. */ }
     }));
     staged['peak-coupons'] = {records: accepted, links};
     return {status: 'READY_OFFLINE', discovered: normalized.records.length, accepted: accepted.length};
    },
    checkPrice: (record, {signal}) => checkPeakPrice(record, {fetchImpl: scopedFetch(signal), signal})});
   // Probe the product feed itself, even when Shopee is outside the first 100.
   // A bounded page is additive; it cannot replace the complete accepted feed.
   const held = previousShield?.failedPlatforms ?? cachedInput?.peakShield?.failedPlatforms ?? [];
   if (held.includes('shopee') && Date.now() < transport.deadline) {
    try {
     const signal = AbortSignal.timeout(Math.max(1, transport.deadline - Date.now()));
     const lightFetch = scopedFetch(signal), endpoint = 'https://api.accesstrade.vn/v1/datafeeds?domain=shopee.vn';
     const capture = await get(endpoint + '&limit=50&page=1', env.ACCESSTRADE_API_TOKEN, lightFetch);
     const feed = {success: true, observed_at: capture.observed_at, data: envelope(JSON.parse(capture.text)).rows};
     need(feed.data.length > 0 && feed.data.length <= 50, 'CLOUD_SHOPEE_RECOVERY_HELD');
     const normalized = collectShopeeProducts(feed);
     need(normalized.records.length > 0 && !normalized.held.length, 'CLOUD_SHOPEE_RECOVERY_HELD');
     const records = normalized.records.map(row => ({...row, observed_at: row.observed_at ?? row.observedAt}));
     const gates = await publicationGate({records, guard: guardFeed(records), total_rows: feed.data.length},
      {...gateOptions, http: redirectHttp(lightFetch), minimumRecords: 1});
     staged['peak-shopee'] = {records, links: gates.snapshotLinks};
     recoveredFeeds.add('https://api.accesstrade.vn?domain=shopee.vn');
     recoveredFeeds.add('https://shopee.vn'); // Upgrade legacy platform-only holds only after feed acceptance.
    } catch { /* Keep the last accepted feed and its hold until a valid page is accepted. */
    }
   }
   await save(join(root, 'partner-cooldowns.json'), transport.cooldowns);
  }
  const deferred = () => ({status: 'READY_OFFLINE', reason: 'PEAK_LIGHT_DEFERRED'});
  const deps = job => ({env: cloudEnv, fetchImpl, stateDir: couponStateDir(job, {root, local, dryPublish}),
   d1Options: {logFile: join(root, 'd1.log')},
   async beforePublish(feed) {
    if (job === 'coupon-shopee') {
     // Align the legacy collector's raw offer id with parseCoupon's per-code id.
     healthDirectCoupons = feed.records.map(row => ({...row, provider: 'ACCESSTRADE',
      id: `shopee:ACCESSTRADE:${row.id}:${row.code}`}));
     healthCompletePlatforms.push('shopee');
    }
    let gates;
    try { gates = await publicationGate(feed, {...gateOptions, http: redirectHttp(fetchImpl)}); }
    catch (error) { await save(join(root, 'results', job + '-gates.json'), {status: 'HELD', ...error.detail}); throw error; }
    if (feed.purpose !== 'price-observation') feed = {...feed, records: gates.acceptedRecords};
    staged[job] = {records: [], links: gates.snapshotLinks};
    await save(join(root, 'results', job + '-gates.json'), gates);
    // 12/12 M1 (TĐH luật 19): giữ bộ mã tốt gần nhất. Lượt sau hỏng giữa chừng (502 trang N) thì shopee-code-deals dùng bản này (đánh dấu stale kèm giờ), không về 0.
    if (job === 'coupon-shopee' && Array.isArray(gates?.acceptedRecords) && gates.acceptedRecords.length) await save(join(root, 'results', job + '-gates.lastgood.json'), {...gates, savedAt: new Date().toISOString()});
    if (job === 'coupon-shopee') { coupons.push(...feed.records); staged[job].records = feed.records; }
    else if (job === 'price-job') {
     const base = await snapshotInputs({tolerateSourceErrors: true});
     let deeplinks = base.deeplinks ?? base.resolverConfig ?? {};
     try { if (env.JAYT_RESOLVER_SOURCES?.trim()) deeplinks = JSON.parse(env.JAYT_RESOLVER_SOURCES); } catch { /* Retain file-backed sources. */ }
     staged[job] = await priceFeedSnapshotBatch(feed, {deeplinks, links: base.links, http: redirectHttp(fetchImpl),
      publicationGate: (input, options) => publicationGate(input, {...gateOptions, ...options, minimumRecords: 1})});
    } else {
     const batch = {records: feed.records.map(row => ({...row,
     id: row.domain + ':' + row.product_id, merchant: undefined,
     platform: row.domain === 'tiki.vn' ? 'tiki' : 'cellphones',
     discountEvidence: {source_kind: 'ACCESSTRADE_DATAFEED', source_url: row.affiliate_url,
      observed_at: row.observed_at, source_updated_at: row.source_updated_at,
      price_vnd: row.price_vnd, listing_price_vnd: row.listing_price_vnd}}))};
     batches.push(batch); staged[job].records = batch.records;
    }
    return gates;
   }});
  cloudPhase = 'collection';
  const cloudResult = await runCloudJobs({
   'coupon-shopee': () => lightMode ? deferred() : runCouponJob({execute: true, publisherId: '7056405346456083290', envFile, ...(local ? {pageCacheFile: join(root, 'coupon-pages-cache.json')} : {})}, deps('coupon-shopee')),
   'deal-tiki': () => lightMode ? deferred() : runDealJob({execute: true, domain: 'tiki.vn', envFile}, deps('deal-tiki')),
   'deal-cellphones': () => lightMode ? deferred() : runDealJob({execute: true, domain: 'cellphones.com.vn', envFile, startPage: cellphonesWindow(env.JAYT_CPS_START_PAGE)}, deps('deal-cellphones')),
   'price-job': async () => {
    if (lightMode) return deferred();
    const spids = await query('SELECT DISTINCT spid FROM tiki_products WHERE enabled = ? LIMIT 5000', [1]);
    const spidsFile = join(privateDir, 'spids.json');
    await save(spidsFile, spids.results.map(row => row.spid));
    return runFeedJob({execute: true, spidsFile}, deps('price-job'));
   },
   'coupon-snapshot': async () => {
    if (lightMode) return light.coupons;
    const result = await runCouponSnapshotJob({fetch: true, onPrivateShopee: capture => { staged.privateShopee = capture; }, outputFile: join(root, 'coupons-accesstrade.json')}, {env: cloudEnv, fetchImpl});
    if (result.status === 'SNAPSHOT_WRITTEN') {
     const capture = await optional(join(root, 'coupons-accesstrade.json'));
     const normalized = collectMultiCoupons({snapshots: [capture]}, {jobs: COUPON_JOBS});
     healthCoupons = normalized.records;
     // Only a complete, unfiltered capture covers all four marketplaces.
     if (!capture.acquisition?.partial && !capture.merchant && !capture.merchant_id && !normalized.sourceErrors.length)
      healthCompletePlatforms = ['shopee', 'tiktokshop', 'lazada', 'tiki'];
     const hold = couponSnapshotHold(normalized);
     if (hold) return hold;
     staged['coupon-snapshot'] = capture;
     // 10/12 M2: held codes are dropped one by one downstream (build-snapshot keeps .records only).
     return {...result, accepted: normalized.records.length, dropped: couponHeldReasons(normalized.held)};
    }
    return result;
   },
   'deal-selector': async () => {
    // Include only jobs that actually published, not a batch held by a baseline/D1 error.
    const published = (await optional(join(root, 'results', 'deal-tiki.json')))?.status === 'PUBLISHED';
    const cellphones = (await optional(join(root, 'results', 'deal-cellphones.json')))?.status === 'PUBLISHED';
    const selected = batches.flatMap(batch => batch.records).filter(row => row.platform === 'tiki' ? published : cellphones);
    const couponPublished = (await optional(join(root, 'results', 'coupon-shopee.json')))?.status === 'PUBLISHED';
    const priceObservations = await readFeedPriceHistory({minimumDays: 0, records: selected});
    const historyById = new Map();
    for (const point of priceObservations) {
     if (!historyById.has(point.item_id)) historyById.set(point.item_id, []);
     historyById.get(point.item_id).push(point);
    }
    const priceHistory = await Promise.all(selected.map(async record => ({id: record.id,
     ...await price_min_30d(record.id, {priceObservations: historyById.get(record.id) ?? []})})));
    const result = selectDeals({records: selected, coupons: couponPublished ? coupons : [], priceObservations},
     {traffic: await optional('state/out/traffic-snapshot.json')});
    await save(join(root, 'deal-ranking.json'), result);
    return {status: result.ranking.length > 0 && result.honestyGate.status === 'PASS' ? 'READY_OFFLINE' : 'NEEDS_DATA',
     reason: !selected.length ? 'DEAL_SELECTOR_NO_PUBLISHED_INPUT' : result.ranking.length === 0 ? 'DEAL_SELECTOR_NO_ELIGIBLE_DEALS' : result.honestyGate.status !== 'PASS' ? 'DEAL_SELECTOR_HONESTY_HELD' : 'DEAL_SELECTOR_READY',
     publication: 'HELD_REDIRECT_AND_WEB_INTEGRATION_REQUIRED', honestyGate: result.honestyGate, metrics: result.metrics, priceHistory};
   },
   'sale-source': async () => {
    if (lightMode) return deferred();
    const previous = (await optional(join(root, 'snapshot-input.json')))?.saleCalendar ?? await optional('state/sale-calendar.verification.json');
    const configured = env.SALE_CALENDAR_SOURCES ? JSON.parse(env.SALE_CALENDAR_SOURCES) :
     await optional('config/sale-calendar-sources.json') ?? [];
    need(Array.isArray(configured), 'SALE_SOURCE_CONFIG_INVALID');
    const sources = [...configured];
    // Re-read existing official listing pages to discover the next campaign.
    for (const row of previous?.records ?? []) if (row.evidence?.source_type === 'campaign_page' && row.datePrecision !== 'day' &&
     !sources.some(source => source.url === row.evidence.source_url)) sources.push({platform: row.platform, url: row.evidence.source_url});
    const result = await fetchSaleSources({sources, previous}, {fetchImpl});
    if (result.status === 'READY_OFFLINE') staged['sale-source'] = result.calendar;
    return result;
   },
   'venue-source': async () => {
    if (lightMode) return deferred();
    const input = await optional('state/inbox/venue-source.json');
    if (!input || input.fixtureOnly === true) return {status: 'NEEDS_DATA', reason: 'VENUE_SOURCE_MISSING', publication: 'HELD', writes: 0, waiting_for: 'V2-308', needs: 'state/inbox venue source (cafe and weekly events, at least 8 verified cards per block) produced by V2-308'};
    const result = await fetchVenueSources(input, {http: fetchImpl});
    staged['venue-source'] = result;
    return {...result, status: result.truthGuard.status === 'PASS' && result.honestyGate.status === 'PASS' ? 'READY_OFFLINE' : 'NEEDS_DATA'};
   }
  }, {root});
  await runPriceHistoryCoverage({outFile: join(root, 'price-history-coverage.json')});
  await runSourceHealthReport({records: [...healthDirectCoupons, ...healthCoupons], completePlatforms: healthCompletePlatforms, query, root});
  // 02/12 (B1): refresh public Lazada offers in the cloud pipeline (non-peak-light); 0 rows or below-floor is explicitly recorded as HELD.
  if (!lightMode) {
   const lazadaOutDir = root === ROOT ? 'state/inbox/lazada' : join(root, 'inbox', 'lazada');
   let lzSummary;
   try {
    const lz = await runLazadaOffersJob({outDir: lazadaOutDir, fetchImpl: rawFetch, retries: local ? 2 : 0});
    const lzOk = Boolean(lz?.ok && lz.count > 0);
    lzSummary = {
     job: 'lazada-offers',
     status: lzOk ? 'OK' : 'HELD',
     code: lzOk ? 'OK' : (lz?.count === 0 ? 'ZERO_OFFERS' : (lz?.code || 'BELOW_MIN_OFFERS')),
     total_rows: lz?.count ?? 0,
     records: lz?.count ?? 0,
     complete_count: lz?.complete_count ?? 0,
     warnings: lz?.warnings ?? [],
     ...(lzOk ? {file: lz.file} : {})
    };
   } catch (error) {
    lzSummary = {job: 'lazada-offers', status: 'HELD', code: 'LAZADA_OFFERS_ERROR', total_rows: 0, records: 0, complete_count: 0, warnings: [String(error?.message || error).slice(0, 80)]};
   }
   cloudResult.lazadaOffers = lzSummary;
   await save(join(root, 'results', 'lazada-offers.json'), lzSummary);
   if (lzSummary.status !== 'OK') console.error('LAZADA_OFFERS_HELD ' + JSON.stringify(lzSummary));

   // 02-03/12 (B1): refresh official-first platform & program copy-code vouchers + Tiki platform Freeship; 0 rows is explicitly recorded as HELD.
   const pcOutDir = root === ROOT ? 'state/inbox/platform-coupons' : join(root, 'inbox', 'platform-coupons');
   let pcSummary;
   try {
    const pc = await runPlatformCouponsJob({outDir: pcOutDir, fetchImpl: rawFetch, retries: local ? 2 : 0});
    const pcTotal = (pc?.count ?? 0) + (pc?.freeship_count ?? 0);
    const pcOk = Boolean(pc?.ok && pcTotal > 0);
    pcSummary = {
     job: 'platform-coupons',
     status: pcOk ? 'OK' : 'HELD',
     code: pcOk ? 'OK' : (pcTotal === 0 ? 'ZERO_OFFERS' : (pc?.code || 'BELOW_MIN_OFFERS')),
     total_rows: pcTotal,
     records: pc?.count ?? 0,
     platform_wide_count: pc?.platform_wide_count ?? 0,
     program_count: pc?.program_count ?? 0,
     freeship_count: pc?.freeship_count ?? 0,
     counts_by_platform: pc?.counts_by_platform ?? {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0},
     program_counts_by_platform: pc?.program_counts_by_platform ?? {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0},
     freeship_counts_by_platform: pc?.freeship_counts_by_platform ?? {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0},
     warnings: pc?.warnings ?? [],
     ...(pcOk ? {file: pc.file} : {})
    };
   } catch (error) {
    pcSummary = {job: 'platform-coupons', status: 'HELD', code: 'PLATFORM_COUPONS_ERROR', total_rows: 0, records: 0, platform_wide_count: 0, program_count: 0, freeship_count: 0, counts_by_platform: {shopee: 0, tiki: 0, lazada: 0, tiktokshop: 0}, warnings: [String(error?.message || error).slice(0, 80)]};
   }
   cloudResult.platformCoupons = pcSummary;
   await save(join(root, 'results', 'platform-coupons.json'), pcSummary);
   if (pcSummary.status !== 'OK') console.error('PLATFORM_COUPONS_HELD ' + JSON.stringify(pcSummary));
  }
  cloudPhase = 'snapshot';
  // Headers alone do not prove recovery: a 200 response body may still time out.
  const recovered = new Set(lightMode ? [] : transport.successes);
  if (light?.coupons?.status === 'READY_OFFLINE') recovered.add('https://api.accesstrade.vn');
  for (const source of recoveredFeeds) recovered.add(source);
  for (const row of light?.prices ?? []) if (row.platform !== 'shopee' && row?.source_url && row.observed_at &&
   [null, 'OUT_OF_STOCK', 'SELLER_PRICE_MISMATCH'].includes(row.reason)) recovered.add(new URL(row.source_url).origin);
  const recovery = {...transport, successes: recovered};
  const previousFailures = previousShield?.failedPlatforms ?? cachedInput?.peakShield?.failedPlatforms ?? [];
  cloudResult.failedSources = peakFailedSources(recovery, previousFailures, previousShield?.failedSources);
  cloudResult.failedPlatforms = peakFailures(recovery, previousFailures, previousShield?.failedSources);
  await save(join(root, 'partner-cooldowns.json'), transport.cooldowns);
  await save(join(root, 'status.json'), cloudResult);
  const usable = (cloudResult.jobs['price-job']?.status === 'PUBLISHED' && staged['price-job']?.records.length > 0) || ['coupon-shopee', 'deal-tiki', 'deal-cellphones', 'coupon-snapshot', 'venue-source', 'sale-source'].some(job =>
   ['PUBLISHED', 'SNAPSHOT_WRITTEN', 'READY_OFFLINE'].includes(cloudResult.jobs[job].status));
  // Price observations and selector status alone never publish a public snapshot.
  const danang = await optional('state/out/danang-live-feed.json');
  const liveDanang = danang?.honestyGate === 'PASS' && !danang.fixtureOnly &&
   (danang.ledger?.records?.length || danang.entertainment?.films?.length);
  const tables = await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'site_snapshot_current'");
  const row = tables.results.length ? (await query(SNAPSHOT_READ)).results[0] : null;
  const previous = row ? unpackPayload(await docGoiDu(query, JSON.parse(row.payload))) : null;
  if (previous?.input) previous.input = retainedInput(previous);
  // A retained accepted input can refresh the journey even while feeds are held.
  const sourceInput = await snapshotInputs({tolerateSourceErrors: true});
  const liveCards = [['danangCoffeeCandidates', 'cafe'], ['danangEventCandidates', 'event']].some(([key, kind]) =>
   collectDanangCards(sourceInput[key], {kind}).records.length);
  if (!usable && !liveDanang && !liveCards && !previous?.input && !golden?.input) {
   // No accepted data exists: export an honest empty contract for the offline
   // gate, without creating a public D1 publication or reusing stale artifacts.
   await runBuildSnapshot({input: {}, outputFile: join(root, 'site-snapshot.json'),
    routesFile: join(root, 'snapshot-routes.json'), inputOutputFile: join(root, 'snapshot-input.json')});
   cloudResult.status = 'HELD';
   cloudResult.publication = 'HELD';
   cloudResult.reason = 'CLOUD_NO_ACCEPTED_SNAPSHOT_INPUT';
   await save(join(root, 'status.json'), cloudResult);
   return cloudResult;
  }
  let previousInput = previous?.input ?? golden?.input;
  if (previous && !previousInput) {
   // Upgrade older publications only with a cache proven to produce that pair.
   const cached = await optional(join(root, 'snapshot-input.json'));
   const {buildSnapshot} = await import('./build-snapshot.mjs');
   need(cached && JSON.stringify(buildSnapshot(cached, {now: Date.parse(previous.snapshot.generatedAt)})) === JSON.stringify(previous.snapshot), 'CLOUD_SNAPSHOT_PREVIOUS_INPUT_REQUIRED');
   previousInput = cached;
  }
  // Provider-issued templates/receipts can be provisioned in Actions without a local machine.
  // No default template: an example short link does not authorize arbitrary destinations.
  let merged = mergeSnapshotFeeds(sourceInput, previousInput, staged, cloudResult.jobs, {resolverSources: env.JAYT_RESOLVER_SOURCES});
  if (env.UNKNOWN_LINK_INGEST_ENABLED === 'true') {
   try {
    const issuedLinks = await readDeeplinkRoutes();
    merged.deeplinks = {...merged.deeplinks, issuedLinks: [...new Map([
     ...(merged.deeplinks?.issuedLinks ?? []), ...issuedLinks].map(row => [row.url, row])).values()]};
   } catch { /* Invalid route artifacts cannot replace accepted receipts. */ }
  }
  if (!lightMode && cloudResult.jobs['coupon-shopee']?.status === 'HELD' &&
      cloudResult.jobs['coupon-snapshot']?.status === 'SNAPSHOT_WRITTEN' && staged['coupon-snapshot']) {
   const capture = staged.privateShopee ?? staged['coupon-snapshot'];
   try {
    const normalized = collectMultiCoupons({snapshots:[capture]}, {jobs:COUPON_JOBS});
    const added = await addVerifiedVoucherBatch(merged,capture,normalized,{...gateOptions,http:redirectHttp(fetchImpl),budgetMs:45000});
    console.error('SUPPLEMENTAL_COUPONS added=' + added);
   } catch { console.error('SUPPLEMENTAL_COUPONS HELD'); }
  }
  if (staged['peak-coupons']) {
   const fresh = staged['peak-coupons'];
   const old = merged.feeds.coupons.records;
   merged.feeds.coupons.records = old.filter(row => !fresh.records.some(value =>
    (value.platform ?? value.merchant) === (row.platform ?? row.merchant) && value.id === row.id)).concat(fresh.records);
   merged.links.push(...fresh.links.filter(link => !merged.links.some(old => old.goPath === link.goPath)));
  }
  if (staged['peak-shopee']) {
   const fresh = staged['peak-shopee'];
   merged.catalog.records = merged.catalog.records.filter(row => !fresh.records.some(value =>
    (row.platform ?? row.merchant) === 'shopee' && String(value.id) === String(row.id))).concat(fresh.records);
   merged.links.push(...fresh.links.filter(link => !merged.links.some(old => old.goPath === link.goPath)));
  }
  if (light) {
   // Reinsert retained sources only for evaluation; unresolved holds are removed below.
   for (const record of lightRecords) if ((merged.peakPriceRejections ?? []).some(row => skuKey(row) === skuKey(record)) &&
    !merged.catalog.records.some(row => skuKey(row) === skuKey(record))) merged.catalog.records.push(record);
   const rejections = light.prices.filter(row => row && (['OUT_OF_STOCK', 'PRICE_MISSING_OR_INVALID', 'SELLER_PRICE_MISMATCH'].includes(row.reason) ||
    !row.reason && merged.catalog.records.some(record => skuKey(record) === skuKey(row) && (record.price_vnd ?? record.salePrice) !== row.price_vnd)))
    .map(row => ({...row, record: merged.catalog.records.find(record => skuKey(record) === skuKey(row))}));
   const confirmed = light.prices.filter(row => row && !row.reason && row.observed_at && row.price_vnd > 0);
   const previousRejections = (merged.peakPriceRejections ?? []).filter(row => !confirmed.some(value =>
    skuKey(value) === skuKey(row)));
   merged.peakChecked = Object.fromEntries(Object.entries({...(cachedInput?.peakChecked ?? {}), ...Object.fromEntries(light.prices.flatMap((row, index) => row ? [[skuKey(lightSkus[index]), new Date().toISOString()]] : []))})
    .sort((a, b) => Date.parse(b[1]) - Date.parse(a[1])).slice(0, 400));
   // Persist a round-robin queue, including failed probes, so 503s cannot starve later holds.
   const attempted = new Set(light.prices.flatMap((row, index) => row ? [skuKey(lightSkus[index])] : []));
   merged.peakPriceRejections = [...new Map([...previousRejections, ...rejections].map(row =>
    [skuKey(row), row])).values()].sort((a, b) => Number(attempted.has(skuKey(a))) - Number(attempted.has(skuKey(b))));
   merged.catalog.records = merged.catalog.records.filter(row => !merged.peakPriceRejections.some(value =>
    skuKey(value) === skuKey(row)));
  }
  // D1 is authoritative. A read failure must retain the accepted publication.
  merged.couponVotes = await readCouponVotes(query);
  merged.traffic = await optional('state/out/traffic-snapshot.json');
  // 08/12 Chủ tịch: deal giảm >=30% từ quét toàn trang AccessTrade (nhánh at-scan) vào catalog TRƯỚC bước kiểm link,
  // để mỗi link được bấm kiểm như mọi deal; trượt kiểm thì không lên kệ. Lỗi nguồn giữ nguyên catalog cũ.
  // Bật bằng AT_DEEP_DEALS=1 (vòng nhà feed-jobs.ps1, workflow mây); test không đụng git/mạng.
  if (!lightMode && env.AT_DEEP_DEALS === '1') {
   try {
    const {extractAtScanBranch, mergeAtDeepIntoInput} = await import('../lib/at-deep-deals-catalog.mjs');
    const {runAtDeepDealsJob} = await import('./at-deep-deals-job.mjs');
    const scan = await extractAtScanBranch({root});
    const deepDoc = scan ? await runAtDeepDealsJob({scanDir: scan.dir, outFile: join(root, 'state/out/at-deep-deals.json'), now: Date.now(),
     capPerPlatform: Number(env.AT_DEEP_CAP || 200)}) : await optional('state/out/at-deep-deals.json');
    if (deepDoc) {
     const result = mergeAtDeepIntoInput(merged, deepDoc, {now: Date.now(), normalizeCatalog: selectorInput});
     console.error('AT_DEEP_DEALS ' + JSON.stringify({files: scan?.files ?? 0, status: deepDoc.status, by_platform: deepDoc.counts?.by_platform, added: result.added}));
    }
   } catch (error) {
    console.error(`AT_DEEP_DEALS_WARN ${String(error?.message ?? error).slice(0, 160)}`);
   }
  }
  const catalog = selectorInput(merged.catalog);
  const now = Date.now();
  // Shopee deals from JayT's own price history (scripts/observe-prices-job.mjs): only products at least 20% below a higher price seen on an earlier day.
  // They join the catalog like any other record, so the usual image, redirect and truth gates still apply.
  if (!lightMode) {
   await appendHistoryCandidates(catalog, {now});
   // V2-11122: a history/declared-percent candidate (Shopee, Lazada, TikTok Shop) only becomes a public card when its own affiliate link passes the same host redirect check as a feed row;
   // the verified link joins the registry (so it gets a /go route and an image redirect proof), a candidate that fails the check is dropped, never shown on trust.
   const verifiedLinks = await verifyCandidateLinks(catalog.records, merged.tiktokWatch, merged.links ?? [], {...gateOptions, now, http: redirectHttp(fetchImpl)});
   catalog.records = verifiedLinks.catalogRecords;
   if (merged.tiktokWatch && Array.isArray(merged.tiktokWatch.records)) {
    merged.tiktokWatch = {...merged.tiktokWatch, records: verifiedLinks.tiktokWatchRecords};
   }
   if (verifiedLinks.snapshotLinks.length) {
    merged.links = [...(merged.links ?? []), ...verifiedLinks.snapshotLinks.filter(link => !(merged.links ?? []).some(old => old.goPath === link.goPath))];
   }
   // 03/12: sách bán chạy giảm sâu (books-feed-job + lib/books-hot.mjs) mang link Tiki chưa có trong registry; kiểm redirect như mọi link, trượt thì không có /go và không lên kệ.
   const bookLinkRows = bookCandidateLinkRows(merged.books, {now});
   if (bookLinkRows.length) {
    const bookLinks = await verifyCandidateLinks(bookLinkRows, null, merged.links ?? [], {...gateOptions, now, http: redirectHttp(fetchImpl)});
    merged.links = [...(merged.links ?? []), ...bookLinks.snapshotLinks.filter(link => !(merged.links ?? []).some(old => old.goPath === link.goPath))];
   }
  }
  await updateCrossMarketHealth(catalog.records, {root, now});
  if (env.COPY_METRICS_ENABLED === '1') merged = refreshCopyMetrics(merged, {now});
  // Null keeps publication independent of an unapproved community source.
  delete merged.communityCounts;
  if (Number.isSafeInteger(communityThreshold.copies_24h) && communityThreshold.copies_24h > 0)
   merged.communityCounts = await readCommunity(query, {now});
  const history = [...catalog.priceObservations, ...await readFeedPriceHistory({now, minimumDays: 0, records: catalog.records})];
  merged.catalog = {...catalog, priceObservations: catalog.records.flatMap(record =>
   priceObservationsFor(record, {now, priceObservations: history}).filter(point => sourceTime(point.observed_at) >= now - 30 * 86400000))};
  // The accepted D1 input is the weekly latch, also retained through cache loss.
  const crossMarketLookup = await optional('state/out/cross-market-lookup.json');
  merged.platformLeadWeek = captureLeadWeek(catalog.records, previousInput?.platformLeadWeek, {now, extraRecords: recordsFromCrossMarketLookup(crossMarketLookup)});
  // Weekly best-hours report (scripts/best-hours-job.mjs); compute locally when price-history exists, otherwise keep existing/last accepted report.
  let freshBestHours = null;
  try {
   const bh = await runBestHoursJob({now});
   if (bh && bh.points > 0) freshBestHours = bh;
  } catch { /* Missing local price-history or read-only env falls back cleanly below. */ }
  merged.bestHours = freshBestHours ?? await optional('state/out/best-hours.json') ?? previousInput?.bestHours;
  // 21/11 DN-03: Metiz showtimes (scripts/movie-showtimes-job.mjs); the snapshot shows them only while observed_at is within 24 h.
  merged.movieShowtimes = await optional('state/out/movie-showtimes.json') ?? undefined;
  // 09/12 Chủ tịch "sân chơi live săn sale": lịch Shopee Live (scripts/shopee-live-schedule-job.mjs chạy trước bước này trong feed-jobs.yml).
  merged.shopeeLive = await optional('state/out/shopee-live-schedule.json') ?? undefined;
  merged.danangLandmarks = await optional('state/cloud/images/danang-landmark-ledger.json') ?? undefined;
  // 08/12 TĐH: review JayT của sách vào snapshot D1 trang thật đọc (trước chỉ ở gói tĩnh, khách thấy 0/48).
  merged.bookJaytReviews = await optional('data/review-jayt/sach.json') ?? undefined;
  // 08/12: nạp deal Lazada thật (tệp hợp nhất hoặc inbox 72h) vào catalog + links của D1, không giữ khóa thô trên merged.
  try {
   const {loadLazadaD1Offers, mergeLazadaD1IntoInput} = await import('../lib/lazada-d1-offers.mjs');
   const lazadaSource = await optional('state/out/lazada-offers-d1.json') ?? undefined;
   const lazadaBundle = await loadLazadaD1Offers({root, now, source: lazadaSource, readInbox: true});
   mergeLazadaD1IntoInput(merged, lazadaBundle, {now, normalizeCatalog: selectorInput});
  } catch (error) {
   console.error(`LAZADA_D1_LOAD_WARN ${error?.message ?? error}`);
  }
  // Proofs and catalog must belong to this collection. Do not load the stale
  // snapshot-input from a failed run or trace an affiliate URL a second time.
  if (!lightMode && local && env.JAYT_REQUIRE_DEAL_IMAGES==='1' && root===ROOT) {
   const {runDealImageJob}=await import('./deal-image-job.mjs');
   const pictures=await runDealImageJob({snapshot:merged,proofOnly:true,now,deadline:Date.now()+540000,transport:rawFetch});
   console.error('DEAL_IMAGES_CURRENT '+JSON.stringify(pictures));
   if(pictures.status==='READY'){
    merged.imageRegistry=await optional('state/cloud/images/IMAGE_REGISTRY.json');
    merged.imageHarvest=await optional('state/cloud/images/deal-image-ledger.json');
   }
   need(merged.imageHarvest?.items?.some(item=>item.kind==='deal') && merged.imageRegistry?.images?.length,
    'CURRENT_IMAGE_LEDGER_REQUIRED');
  }
  const copyDeadline = Date.now() + 15000;
  const input = lightMode ? merged : await prepareCopyVariants(merged, buildSnapshot(merged, {now}).copy, {
   rewrite: args => { need(Date.now() < copyDeadline, 'CLOUD_COPY_BUDGET_HELD'); return rewrite(args); }, apiKey: env.GEMINI_API_KEY ?? ''});
  const publishedSnapshot = await runBuildSnapshot({input, now, outputFile: join(root, 'site-snapshot.json'), routesFile: join(root, 'snapshot-routes.json'), publish: resolveSnapshotPublish(query, {dryPublish}), carryVouchersFrom: previous, d1PayloadOutputFile: dryPublish ? join(root, 'site-snapshot-d1-payload.json') : undefined, retainInput: true, optimizedOutputFile: 'state/out/coupons-optimized.json', failedPlatforms: cloudResult.failedPlatforms,
   retainedPlatforms: retainedSnapshotPlatforms(buildSnapshot(previousInput ?? {}, {now}), buildSnapshot(merged, {now}), cloudResult.failedPlatforms),
   inputOutputFile: join(root, 'snapshot-input.json'), light: light ? {selected: light.selected, checked: light.checked, elapsedMs: light.elapsedMs,
    missingAdapters: light.prices.filter(row => row?.reason === 'PRICE_ADAPTER_MISSING').length,
    unconfirmedPrices: light.selected - light.checked,
    priceSourceContract: {status: 'NEEDS_DATA', assumption: 'GIẢ ĐỊNH: Product/Offer JSON-LD theo source-audit; cần xác minh trang sản phẩm thật của Shopee, Lazada, TikTok Shop và CellphoneS.'}} : undefined});
  cloudResult.dailyPicks = dryPublish ? {skipped: true, reason: 'DRY_PUBLISH', published: 0} : await publishMorningPicks(merged, query, {now});
  // Hourly Actions feed: morning only; disable with JAYT_MORNING_BULLETIN=off.
  if (!dryPublish && env.JAYT_MORNING_BULLETIN !== 'off') {
   const outbox = morningOutbox(input, publishedSnapshot, {now, channel: env.JAYT_NOTIFICATION_CHANNEL});
   const rows = outbox.filter(row => row.type === 'daily_picks');
   if (rows.length) {
    try {
    const daily = dailyPicksInsert({page: rows[0].content.page, markdown: rows[0].content.markdown});
    await query(daily.sql, daily.params);
    for (const row of rows) { const plan = outboxInsert(row); await query(plan.sql, plan.params); }
    await save(join(root, 'outbox', 'daily-picks.json'), rows);
    cloudResult.morningBulletin = {status: 'PENDING', pending: rows.length};
    } catch { cloudResult.morningBulletin = {status: 'HELD_STORAGE'}; }
   }
  }
  const shield = await readShield('state/V2-300.status.json');
  cloudResult.publication = 'PUBLISHED';
  if (shield?.SHIELD_FALLBACK_ACTIVE) {
   cloudResult.SHIELD_FALLBACK_ACTIVE = true;
   cloudResult.jobs['peak-sale-shield'] = {status: 'SHIELD_FALLBACK_ACTIVE', failed: false, consecutiveFailures: 0};
  }
  await save(join(root, 'status.json'), cloudResult);
  return cloudResult;
 } catch (error) { error.cloudPhase = cloudPhase; throw error; }
 finally { await dropPrivate(); }
}

// Not a top-level await: build-snapshot -> image-auto-harvester imports this module, so awaiting the run during module
// evaluation made the later dynamic import of snapshot-gate wait for this very evaluation (exit 13, unsettled await).
async function cliMain() {
 try {
  const cli = parseCloudCliArgs(process.argv);
  if (cli.mode === '--fixtures') {
   const root = 'state/cloud-fixtures'; await mkdir(root, {recursive: true});
   const result = spawnSync(process.execPath, ['--test', 'scripts/resolver-wiring-gate.mjs', 'tests/cloud-feed-jobs.test.mjs', 'tests/coupon-snapshot.test.mjs',
    'tests/deal-selector.test.mjs', 'tests/venue-source-job.test.mjs', 'tests/peak-sale-shield.test.mjs'], {encoding: 'utf8'});
   await writeFile(join(root, 'jobs.log'), (result.stdout ?? '') + (result.stderr ?? ''));
   await save(join(root, 'status.json'), {fixtureOnly: true, network: 'FORBIDDEN', exitCode: result.status, writes: 0});
   console.log('Fixture exit:', result.status); process.exitCode = result.status === 0 ? 0 : 1;
  } else {
   const result = await runLiveCommand(
    {peakLight: cli.peakLight, local: cli.local, dryPublish: cli.dryPublish},
    opts => runLive({...opts, dryPublish: opts?.dryPublish ?? cli.dryPublish})
   );
   if (result.publication !== 'PUBLISHED' && !(cli.dryPublish && result.publication === 'DRY_PUBLISH')) process.exitCode = 1;
  }
 } catch (error) {
  if (process.argv[2] === '--live') {
   try { await recordCloudFailure(error); }
   catch { await mkdir(ROOT, {recursive: true}); await appendFile(join(ROOT, 'jobs.log'), 'CLOUD_STATE_OR_SETUP_HELD\n'); }
  }
  console.error('CLOUD_FEED_JOBS_HELD ' + redactHeldReason(error)); process.exitCode = 1; /* 04/12 TĐH: in đủ lý do (status.json chỉ giữ mã lỗi, mất phần sau dấu ':') */
 }
}
// 10/12 M1: job bị cắt theo trần thời gian (JOB_TIME_BUDGET) có thể còn chạy nền; xong việc thì thoát, không chờ.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) cliMain().finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 1500).unref());
