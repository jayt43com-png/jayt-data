#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
import {
 COMMUNITY_DEALS_SCHEMA,
 COMMUNITY_SOURCES,
 DEFAULT_MAX_AGE_MS,
 DEFAULT_MIN_HOSTS,
 DEFAULT_MIN_ITEMS,
 DEFAULT_MIN_MENTIONS,
 MIN_COMMUNITY_PRICE_VND,
 aggregateCommunityMentions,
 buildCorroboratedCanonicalCandidate,
 buildMarketplaceSearchQuery,
 extractCanonicalProductFromUrl,
 extractTelegramPagination,
 formatCommunityDealItem,
 isCandidateOutOfStock,
 isMentionOutOfStockInCatalog,
 isResolvableProductShortUrl,
 matchMentionToCandidates,
 normalizePlatformName,
 parseAddLiveTagHtml,
 parseBlogGiamGiaListHtml,
 parseBlogGiamGiaListPostsHtml,
 parseBlogGiamGiaPostHtml,
 parseDealFlashSaleHtml,
 parsePositivePriceVnd,
 parseRssXml,
 parseTelegramPublicHtml,
 parseWpPostsJson
} from '../lib/community-deals.mjs';

export {parsePositivePriceVnd};

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const DEFAULT_AT_DELAY_MS = 1650;
const DEFAULT_AT_BUDGET = 45;
const DEFAULT_TIMEOUT_MS = 9000;

function readJsonSafe(filePath) {
 if (!filePath || !fs.existsSync(filePath)) return null;
 try { return JSON.parse(fs.readFileSync(filePath, 'utf8')); } catch { return null; }
}

function writeJsonAtomic(filePath, data) {
 fs.mkdirSync(path.dirname(filePath), {recursive: true});
 const tmp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
 fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
 fs.renameSync(tmp, filePath);
}

export function heldPathFor(outputPath) {
 return String(outputPath).replace(/\.json$/i, '') + '.held.json';
}

function readTokenFromEnvFile(envFile) {
 if (!envFile || !fs.existsSync(envFile)) return '';
 try {
  const m = fs.readFileSync(envFile, 'utf8').match(/^ACCESSTRADE_API_TOKEN\s*=\s*(.+)$/m);
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : '';
 } catch { return ''; }
}

async function fetchWithTimeout(fetchImpl, url, headers = {}, timeoutMs = DEFAULT_TIMEOUT_MS) {
 const ctrl = new AbortController();
 const timer = setTimeout(() => ctrl.abort(), timeoutMs);
 try {
  const res = await fetchImpl(url, {method: 'GET', headers, signal: ctrl.signal});
  const text = typeof res?.text === 'function' ? await res.text() : '';
  return {status: Number(res?.status || 0), text};
 } catch (err) {
  return {status: 0, text: '', error: String(err?.message || err)};
 } finally {
  clearTimeout(timer);
 }
}

export function loadLocalMarketplaceCatalog(catalogRoot) {
 const candidates = [];
 const byKey = new Map();
 const seenFromLaz = new Set();
 const pushCand = (raw, fallbackPlatform = null, {fromLazadaFile = false} = {}) => {
  if (!raw || typeof raw !== 'object') return;
  const plat = normalizePlatformName(raw.platform ?? raw.merchant ?? fallbackPlatform);
  const title = String(raw.title ?? raw.name ?? raw.productName ?? '').trim();
  const id = String(raw.product_id ?? raw.sku ?? raw.id ?? '').trim();
  const productUrl = raw.product_url ?? raw.detail_link ?? raw.url ?? raw.source_url ?? '';
  if (!plat || !id) return;
  const key = `${plat}:${id}`;
  const outOfStock = isCandidateOutOfStock(raw);

  if (fromLazadaFile) {
   if (seenFromLaz.has(key)) return;
   seenFromLaz.add(key);
  }

  const rawPrice = [raw.price_vnd, raw.priceVnd, raw.discount_price, raw.sale_price, raw.price]
   .find(v => v !== undefined && v !== null && String(v).trim() !== '');
  const price = parsePositivePriceVnd(rawPrice);

  if (byKey.has(key)) {
   if (fromLazadaFile && outOfStock) {
    const existing = byKey.get(key);
    existing.in_stock = false;
    existing.out_of_stock = true;
   }
   return;
  }

  if (outOfStock) {
   const tombstone = {
    platform: plat,
    product_id: id,
    title,
    price_vnd: price || 0,
    product_url: productUrl,
    affiliate_url: null,
    in_stock: false,
    out_of_stock: true
   };
   byKey.set(key, tombstone);
   candidates.push(tombstone);
   return;
  }

  if (!title || !(price >= MIN_COMMUNITY_PRICE_VND)) return;
  const cand = {
   platform: plat,
   product_id: id,
   title,
   price_vnd: price,
   product_url: productUrl,
   affiliate_url: raw.affiliate_url ?? raw.aff_link ?? null,
   in_stock: true
  };
  byKey.set(key, cand);
  candidates.push(cand);
 };

 const snapInput = readJsonSafe(path.join(catalogRoot, 'state/cloud/snapshot-input.json'));
 for (const rec of snapInput?.catalog?.records || []) pushCand(rec);

 const shopeeHist = readJsonSafe(path.join(catalogRoot, 'state/out/shopee-history-candidates.json'));
 for (const rec of shopeeHist?.records || []) pushCand(rec, 'shopee');

 const lazDir = path.join(catalogRoot, 'state/inbox/lazada-affiliate');
 if (fs.existsSync(lazDir)) {
  try {
   const files = fs.readdirSync(lazDir).filter(f => /^lazada-portal-offers.*\.json$/i.test(f)).sort().slice(-3).reverse();
   for (const f of files) {
    const parsed = readJsonSafe(path.join(lazDir, f));
    for (const o of parsed?.offers || []) pushCand(o, 'lazada', {fromLazadaFile: true});
   }
  } catch { /* ignore */ }
 }
 return candidates;
}

async function fetchCommunityMentionsFromSources(sources, {fetchImpl, sleepImpl, bggDelayMs = 450, now, maxAgeMs, timeoutMs, maxBggPosts = 96}) {
 const rawMentions = [];
 const sourcesChecked = [];
 const sourceErrors = [];
 const blockedSources = [];

 for (const src of sources) {
  const headers = {'User-Agent': UA, 'Accept-Language': 'vi-VN,vi;q=0.9'};

  if (src.kind === 'bloggiamgia') {
   let gotCount = 0;
   let blocked = false;
   const postUrls = [];
   const seenUrls = new Set();
   const maxPages = src.maxPages || 5;
   let usedInlineList = false;

   for (let page = 1; page <= maxPages; page++) {
    if (page > 1 && bggDelayMs > 0) await sleepImpl(bggDelayMs);
    const listUrl = page === 1 ? src.baseUrl : `${src.baseUrl}?page=${page}`;
    const res = await fetchWithTimeout(fetchImpl, listUrl, headers, timeoutMs);
    if (res.status === 403 || res.status === 429) {
     blocked = true;
     blockedSources.push({source_id: src.id, url: listUrl, status: res.status});
     sourceErrors.push({source_id: src.id, url: listUrl, status: res.status, reason: `HTTP_${res.status}`});
     break;
    }
    if (res.status !== 200) {
     sourceErrors.push({source_id: src.id, url: listUrl, status: res.status, reason: res.error || `HTTP_${res.status}`});
     break;
    }
    const inline = parseBlogGiamGiaListPostsHtml(res.text, {now, maxAgeMs});
    if (inline.postsFound > 0) {
     usedInlineList = true;
     gotCount += inline.mentions.length;
     rawMentions.push(...inline.mentions);
     if (inline.allStale) break;
     continue;
    }
    const pageUrls = parseBlogGiamGiaListHtml(res.text);
    if (!pageUrls.length) break;
    for (const u of pageUrls) {
     if (!seenUrls.has(u)) { seenUrls.add(u); postUrls.push(u); }
    }
   }

   if (!blocked && !usedInlineList && postUrls.length) {
    const limited = postUrls.slice(0, maxBggPosts);
    let consecutiveStale = 0;
    for (let i = 0; i < limited.length; i++) {
     if (bggDelayMs > 0) await sleepImpl(bggDelayMs);
     const postUrl = limited[i];
     const r = await fetchWithTimeout(fetchImpl, postUrl, headers, timeoutMs);
     if (r.status === 403 || r.status === 429) {
      blocked = true;
      blockedSources.push({source_id: src.id, url: postUrl, status: r.status});
      sourceErrors.push({source_id: src.id, url: postUrl, status: r.status, reason: `HTTP_${r.status}`});
      break;
     }
     if (r.status !== 200) continue;
     const pubM = r.text.match(/article:published_time"\s*content="([^"]+)"/i);
     const pubMs = pubM ? Date.parse(pubM[1]) : NaN;
     if (Number.isFinite(pubMs) && now - pubMs > maxAgeMs) {
      consecutiveStale += 1;
      if (consecutiveStale >= 5) break;
      continue;
     }
     consecutiveStale = 0;
     const items = parseBlogGiamGiaPostHtml(r.text, postUrl, {now, maxAgeMs});
     gotCount += items.length;
     rawMentions.push(...items);
    }
   }
   sourcesChecked.push({source_id: src.id, host: src.host, source_kind: src.source_kind || 'community_board', mentions: gotCount, blocked});
   continue;
  }

  if (src.kind === 'telegram') {
   let gotCount = 0;
   let blocked = false;
   let before = null;
   const maxPages = src.maxPages || 1;
   for (let p = 0; p < maxPages; p++) {
    if (p > 0 && bggDelayMs > 0) await sleepImpl(Math.min(bggDelayMs, 250));
    const pageUrl = before ? `${src.url}?before=${before}` : src.url;
    const res = await fetchWithTimeout(fetchImpl, pageUrl, headers, timeoutMs);
    if (res.status === 403 || res.status === 429) {
     blocked = true;
     blockedSources.push({source_id: src.id, url: pageUrl, status: res.status});
     sourceErrors.push({source_id: src.id, url: pageUrl, status: res.status, reason: `HTTP_${res.status}`});
     break;
    }
    if (res.status !== 200) {
     sourceErrors.push({source_id: src.id, url: pageUrl, status: res.status, reason: res.error || `HTTP_${res.status}`});
     break;
    }
    const parsed = parseTelegramPublicHtml(res.text, src.url, {now, maxAgeMs});
    gotCount += parsed.length;
    rawMentions.push(...parsed);
    const {oldestId, hasFresh} = extractTelegramPagination(res.text, {now, maxAgeMs});
    if (!oldestId || !hasFresh || oldestId === before) break;
    before = oldestId;
   }
   sourcesChecked.push({source_id: src.id, host: src.host, source_kind: 'telegram', mentions: gotCount, blocked});
   continue;
  }

  if (src.kind === 'dealflashsale') {
   let gotCount = 0;
   let blocked = false;
   const seenIds = new Set();
   const urls = Array.isArray(src.urls) ? src.urls : [src.url];
   for (let idx = 0; idx < urls.length; idx++) {
    if (idx > 0 && bggDelayMs > 0) await sleepImpl(Math.min(bggDelayMs, 250));
    const pageUrl = urls[idx];
    const res = await fetchWithTimeout(fetchImpl, pageUrl, headers, timeoutMs);
    if (res.status === 403 || res.status === 429) {
     blocked = true;
     blockedSources.push({source_id: src.id, url: pageUrl, status: res.status});
     sourceErrors.push({source_id: src.id, url: pageUrl, status: res.status, reason: `HTTP_${res.status}`});
     break;
    }
    if (res.status !== 200) {
     sourceErrors.push({source_id: src.id, url: pageUrl, status: res.status, reason: res.error || `HTTP_${res.status}`});
     continue;
    }
    const parsed = parseDealFlashSaleHtml(res.text, pageUrl, {now});
    for (const item of parsed) {
     if (seenIds.has(item.canonical_product_id)) continue;
     seenIds.add(item.canonical_product_id);
     gotCount += 1;
     rawMentions.push(item);
    }
   }
   sourcesChecked.push({source_id: src.id, host: src.host, source_kind: 'flash_board', mentions: gotCount, blocked});
   continue;
  }

  const res = await fetchWithTimeout(fetchImpl, src.url, headers, timeoutMs);
  if (res.status === 403 || res.status === 429) {
   blockedSources.push({source_id: src.id, url: src.url, status: res.status});
   sourceErrors.push({source_id: src.id, url: src.url, status: res.status, reason: `HTTP_${res.status}`});
   sourcesChecked.push({source_id: src.id, host: src.host, source_kind: src.source_kind || 'community_board', mentions: 0, blocked: true});
   continue;
  }
  if (res.status !== 200) {
   sourceErrors.push({source_id: src.id, url: src.url, status: res.status, reason: res.error || `HTTP_${res.status}`});
   sourcesChecked.push({source_id: src.id, host: src.host, source_kind: src.source_kind || 'community_board', mentions: 0, blocked: false});
   continue;
  }

  let parsed = [];
  if (src.kind === 'addlivetag') parsed = parseAddLiveTagHtml(res.text, src.url, {now});
  else if (src.kind === 'rss') parsed = parseRssXml(res.text, src.url, {now, maxAgeMs});
  else if (src.kind === 'wp-json') {
   try { parsed = parseWpPostsJson(JSON.parse(res.text), src.url, {now, maxAgeMs}); } catch { parsed = []; }
  }
  sourcesChecked.push({source_id: src.id, host: src.host, source_kind: src.source_kind || 'community_board', mentions: parsed.length, blocked: false});
  rawMentions.push(...parsed);
 }

 return {rawMentions, sourcesChecked, sourceErrors, blockedSources};
}

async function searchAccessTradeTikTok(query, {token, fetchImpl, sleepImpl, delayMs, timeoutMs, lastCallRef}) {
 if (!token || !query) return {status: 0, candidates: []};
 const elapsed = Date.now() - (lastCallRef.at || 0);
 if (lastCallRef.at && elapsed < delayMs) await sleepImpl(delayMs - elapsed);
 lastCallRef.at = Date.now();
 const url = `https://api.accesstrade.vn/v2/tiktokshop_product_feeds?title_keywords=${encodeURIComponent(query)}&limit=10`;
 const res = await fetchWithTimeout(fetchImpl, url, {Authorization: `Token ${token}`, Accept: 'application/json'}, timeoutMs);
 if (res.status !== 200) return {status: res.status, candidates: []};
 let json = null;
 try { json = JSON.parse(res.text); } catch { return {status: res.status, candidates: []}; }
 const products = Array.isArray(json?.data?.products) ? json.data.products : [];
 return {
  status: 200,
  candidates: products.map(p => ({
   platform: 'tiktokshop',
   product_id: String(p?.id || '').trim(),
   title: String(p?.title || '').trim(),
   price_vnd: parsePositivePriceVnd(p?.sales_price?.minimum_amount || p?.original_price?.minimum_amount) || 0,
   product_url: String(p?.detail_link || '').trim(),
   in_stock: !isCandidateOutOfStock(p)
  })).filter(c => c.product_id && c.title && c.price_vnd >= MIN_COMMUNITY_PRICE_VND)
 };
}

async function resolveOneProductShortUrl(shortUrl, {fetchImpl, timeoutMs = 6000, maxHops = 3}) {
 const direct = extractCanonicalProductFromUrl(shortUrl);
 if (direct) return direct;
 if (!isResolvableProductShortUrl(shortUrl)) return null;
 let cur = shortUrl;
 for (let hop = 0; hop < maxHops; hop++) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(timeoutMs, 6000));
  try {
   const res = await fetchImpl(cur, {
    method: 'GET',
    redirect: 'manual',
    headers: {'User-Agent': UA},
    signal: ctrl.signal
   });
   const loc = typeof res?.headers?.get === 'function' ? (res.headers.get('location') || '') : '';
   if (!loc) return null;
   const nextUrl = /^https?:\/\//i.test(loc) ? loc : new URL(loc, cur).href;
   const canonical = extractCanonicalProductFromUrl(nextUrl);
   if (canonical) return canonical;
   if (isResolvableProductShortUrl(nextUrl)) {
    cur = nextUrl;
    continue;
   }
   return null;
  } catch {
   return null;
  } finally {
   clearTimeout(timer);
  }
 }
 return null;
}

async function resolveShortProductLinks(rawMentions, {fetchImpl, timeoutMs = DEFAULT_TIMEOUT_MS, concurrency = 16}) {
 const uniqueUrls = [...new Set(
  rawMentions
   .filter(m => m && !m.canonical_key && m.raw_product_url && isResolvableProductShortUrl(m.raw_product_url))
   .map(m => m.raw_product_url)
 )];
 if (!uniqueUrls.length) return 0;

 const resolvedMap = new Map();
 for (let i = 0; i < uniqueUrls.length; i += concurrency) {
  const batch = uniqueUrls.slice(i, i + concurrency);
  const results = await Promise.all(
   batch.map(async u => [u, await resolveOneProductShortUrl(u, {fetchImpl, timeoutMs})])
  );
  for (const [u, canonical] of results) {
   if (canonical) resolvedMap.set(u, canonical);
  }
 }

 let applied = 0;
 for (const m of rawMentions) {
  if (!m || m.canonical_key || !m.raw_product_url) continue;
  const canonical = resolvedMap.get(m.raw_product_url);
  if (!canonical) continue;
  Object.assign(m, canonical);
  if (!m.platform_hint) m.platform_hint = canonical.canonical_platform;
  applied += 1;
 }
 return applied;
}

function sortDeepDiscountFirst(items) {
 return [...items].sort((a, b) => {
  const discA = Number(a.discount_pct || 0);
  const discB = Number(b.discount_pct || 0);
  if (discB !== discA) return discB - discA;
  const saveA = a.community_price_vnd > 0 ? (a.community_price_vnd - a.price_vnd) / a.community_price_vnd : 0;
  const saveB = b.community_price_vnd > 0 ? (b.community_price_vnd - b.price_vnd) / b.community_price_vnd : 0;
  if (Math.abs(saveB - saveA) > 0.01) return saveB - saveA;
  return (b.distinct_hosts - a.distinct_hosts) ||
   (b.mentions_24h - a.mentions_24h) ||
   (Number(b.views_24h || 0) - Number(a.views_24h || 0)) ||
   (Date.parse(b.observed_at) - Date.parse(a.observed_at));
 });
}

export async function runCommunityDealsJob(options = {}) {
 const cwd = options.cwd || process.cwd();
 const catalogRoot = options.catalogRoot || cwd;
 const now = typeof options.now === 'number' ? options.now : Date.now();
 const maxAgeMs = (Number(options.maxAgeHours) > 0 ? Number(options.maxAgeHours) : 24) * 3600000;
 const minItems = Number.isInteger(options.minItems) && options.minItems >= 1 ? options.minItems : DEFAULT_MIN_ITEMS;
 const minMentions = Number.isInteger(options.minMentions) && options.minMentions >= 1 ? options.minMentions : DEFAULT_MIN_MENTIONS;
 const minHosts = Number.isInteger(options.minHosts) && options.minHosts >= 1 ? options.minHosts : DEFAULT_MIN_HOSTS;
 const minPriceVnd = Number.isInteger(options.minPriceVnd) && options.minPriceVnd >= 1000 ? options.minPriceVnd : MIN_COMMUNITY_PRICE_VND;
 const outputPath = options.outputPath || path.join(cwd, 'state/out/community-deals.json');
 const fetchImpl = options.fetchImpl || globalThis.fetch;
 const sleepImpl = options.sleepImpl || (ms => new Promise(r => setTimeout(r, ms)));
 const delayMs = Number.isFinite(options.delayMs) ? options.delayMs : DEFAULT_AT_DELAY_MS;
 const atBudget = Number.isFinite(options.atBudget) ? options.atBudget : DEFAULT_AT_BUDGET;
 const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
 const sources = Array.isArray(options.sources) ? options.sources : COMMUNITY_SOURCES;
 const config = options.config || permissions;

 if (options.fixture) {
  const fixturePath = options.fixturePath || path.join(cwd, 'fixtures/community-deals.fixture.json');
  const fx = readJsonSafe(fixturePath);
  if (!fx || !Array.isArray(fx.mentions) || !Array.isArray(fx.catalog)) {
   return {ok: false, code: 'FIXTURE_INVALID', items: [], flashItems: [], outputPath};
  }
  const nowIso = new Date(now).toISOString();
  const normalizedMentions = fx.mentions.map(m => {
   const isFlash = m.deal_kind === 'flash_slot';
   const slotStartIso = isFlash ? (m.slot_start_at || new Date(now - 30 * 60000).toISOString()) : m.slot_start_at;
   const slotEndIso = isFlash ? (m.slot_end_at || new Date(now + 90 * 60000).toISOString()) : m.slot_end_at;
   return {
    ...m,
    ...(isFlash ? {slot_label: m.slot_label || '19:00-21:00', slot_start_at: slotStartIso, slot_end_at: slotEndIso, expires_at: slotEndIso} : {}),
    observed_at: m.observed_at || nowIso
   };
  });
  const aggregated = aggregateCommunityMentions(normalizedMentions, {now, maxAgeMs, minMentions, minHosts});
  const communityItems = [];
  const flashItems = [];
  const seenKeys = new Set();
  for (const mention of aggregated) {
   const matched = matchMentionToCandidates(mention, fx.catalog, {config, minPriceVnd}) ||
    buildCorroboratedCanonicalCandidate(mention, {config, now, minPriceVnd, catalog: fx.catalog});
   if (!matched) continue;
   const dedupKey = `${matched.platform}:${matched.product_id}`;
   if (seenKeys.has(dedupKey)) continue;
   const formatted = formatCommunityDealItem(mention, matched, {now, config});
   if (!formatted) continue;
   seenKeys.add(dedupKey);
   if (formatted.deal_kind === 'community_mention' && mention.has_forum_or_telegram) {
    communityItems.push(formatted);
   } else if (formatted.deal_kind === 'flash_slot') {
    flashItems.push(formatted);
   }
  }
  const sortedItems = sortDeepDiscountFirst(communityItems);
  const sortedFlash = sortDeepDiscountFirst(flashItems);
  // Threshold >= 10 counts ONLY community_mention (forum/telegram, >=2 mentions, >=2 hosts). flash_items kept separately.
  const ok = sortedItems.length >= minItems;
  const payload = {
   schema: COMMUNITY_DEALS_SCHEMA,
   fixtureOnly: true,
   generated_at: nowIso,
   window_hours: Math.round(maxAgeMs / 3600000),
   min_items: minItems,
   min_mentions_24h: minMentions,
   min_distinct_hosts: minHosts,
   min_price_vnd: minPriceVnd,
   sources_checked: [{source_id: 'fixture', host: 'fixture.local', source_kind: 'forum', mentions: normalizedMentions.length, blocked: false}],
   source_errors: [],
   items: sortedItems,
   flash_items: sortedFlash
  };
  if (ok && options.write !== false) writeJsonAtomic(outputPath, payload);
  return {ok, code: ok ? 'OK' : (sortedItems.length === 0 ? 'ZERO_MATCHED_ITEMS' : 'BELOW_MIN_ITEMS'), payload, items: sortedItems, flashItems: sortedFlash, outputPath};
 }

 const bggDelayMs = Number.isFinite(options.bggDelayMs) ? options.bggDelayMs : 450;
 const {rawMentions, sourcesChecked, sourceErrors, blockedSources} = await fetchCommunityMentionsFromSources(
  sources,
  {fetchImpl, sleepImpl, bggDelayMs, now, maxAgeMs, timeoutMs, maxBggPosts: options.maxBggPosts || 96}
 );

 const shortlinksResolved = options.resolveShortLinks === false
  ? 0
  : await resolveShortProductLinks(rawMentions, {fetchImpl, timeoutMs});

 const allUnique = aggregateCommunityMentions(rawMentions, {now, maxAgeMs, minMentions: 1, minHosts: 1});
 const aggregated = aggregateCommunityMentions(rawMentions, {now, maxAgeMs, minMentions, minHosts});
 const communityQualified = aggregated.filter(m => m.deal_kind === 'community_mention' && m.has_forum_or_telegram);
 const flashQualified = aggregated.filter(m => m.deal_kind === 'flash_slot');

 const localCatalog = Array.isArray(options.localCatalog) ? options.localCatalog : loadLocalMarketplaceCatalog(catalogRoot);
 const envFile = options.envFile || process.env.ACCESSTRADE_ENV_FILE || '';
 const token = options.accessTradeToken !== undefined
  ? options.accessTradeToken
  : (readTokenFromEnvFile(envFile) || process.env.ACCESSTRADE_API_TOKEN || '');

 const communityItems = [];
 const flashItems = [];
 const enrichmentWarnings = [];
 const seenProd = new Set();
 const seenQueries = new Set();
 const lastCallRef = {at: 0};
 let atCalls = 0;
 let atDisabled = false;

 const resolveMention = async (mention, allowAccessTrade) => {
  if (isMentionOutOfStockInCatalog(mention, localCatalog)) return {matched: null};
  let matched = matchMentionToCandidates(mention, localCatalog, {config, minPriceVnd});
  if (!matched) {
   matched = buildCorroboratedCanonicalCandidate(mention, {config, now, minPriceVnd, catalog: localCatalog});
  }
  if (!matched && allowAccessTrade && !atDisabled && token && atCalls < atBudget) {
   const query = buildMarketplaceSearchQuery(mention.phrase || mention.model_key);
   if (query && !seenQueries.has(query)) {
    seenQueries.add(query);
    atCalls += 1;
    const atRes = await searchAccessTradeTikTok(query, {token, fetchImpl, sleepImpl, delayMs, timeoutMs, lastCallRef});
    if (atRes.status === 403 || atRes.status === 429) {
     // Auxiliary enrichment error MUST NOT poison primary job status or block remaining local/canonical matches.
     atDisabled = true;
     enrichmentWarnings.push({
      source_id: 'accesstrade-tiktok-v2',
      url: 'https://api.accesstrade.vn/v2/tiktokshop_product_feeds',
      status: atRes.status,
      reason: `HTTP_${atRes.status}`
     });
     return {matched: null};
    }
    if (atRes.candidates.length) {
     matched = matchMentionToCandidates(mention, atRes.candidates, {config, minPriceVnd});
    }
   }
  }
  return {matched};
 };

 for (const mention of communityQualified) {
  const {matched} = await resolveMention(mention, true);
  if (!matched) continue;
  const dedupKey = `${matched.platform}:${matched.product_id}`;
  if (seenProd.has(dedupKey)) continue;
  const formatted = formatCommunityDealItem(mention, matched, {now, config});
  if (!formatted) continue;
  seenProd.add(dedupKey);
  communityItems.push(formatted);
 }

 for (const mention of flashQualified) {
  const {matched} = await resolveMention(mention, false);
  if (!matched) continue;
  const dedupKey = `${matched.platform}:${matched.product_id}`;
  if (seenProd.has(dedupKey)) continue;
  const formatted = formatCommunityDealItem(mention, matched, {now, config});
  if (!formatted) continue;
  seenProd.add(dedupKey);
  flashItems.push(formatted);
 }

 const sortedItems = sortDeepDiscountFirst(communityItems);
 const sortedFlash = sortDeepDiscountFirst(flashItems);
 const nowIso = new Date(now).toISOString();
 // Only primary community sources count as blocked; auxiliary enrichment warnings (e.g. AT 403) stay isolated.
 const hasBlocked = blockedSources.length > 0;
 // Hard threshold: >= minItems counts ONLY community_mention (forum/telegram, >=2 mentions, >=2 hosts).
 const ok = !hasBlocked && sortedItems.length >= minItems;
 const code = hasBlocked
  ? 'HTTP_403_OR_429'
  : (sortedItems.length === 0 ? 'ZERO_MATCHED_ITEMS' : (sortedItems.length < minItems ? 'BELOW_MIN_ITEMS' : 'OK'));

 const payload = {
  schema: COMMUNITY_DEALS_SCHEMA,
  generated_at: nowIso,
  window_hours: Math.round(maxAgeMs / 3600000),
  min_items: minItems,
  min_mentions_24h: minMentions,
  min_distinct_hosts: minHosts,
  min_price_vnd: minPriceVnd,
  mentions_scanned: rawMentions.length,
  shortlinks_resolved: shortlinksResolved,
  mentions_unique_24h: allUnique.length,
  mentions_qualified_community: communityQualified.length,
  mentions_qualified_flash: flashQualified.length,
  sources_checked: sourcesChecked,
  source_errors: sourceErrors,
  enrichment_warnings: enrichmentWarnings,
  items: sortedItems,
  flash_items: sortedFlash
 };

 // Circuit breaker: never overwrite existing file with < minItems community_mention items or failed run.
 if (ok && options.write !== false) {
  writeJsonAtomic(outputPath, payload);
 } else if (options.write !== false) {
  // 06/12 TĐH: lượt hỏng không đè tệp chính, nhưng ghi tệp chẩn đoán .held.json (số theo nguồn, lỗi nguồn) để biết nguồn nào rớt món.
  writeJsonAtomic(heldPathFor(outputPath), {...payload, held: true, code});
 }

 return {ok, code, payload, items: sortedItems, flashItems: sortedFlash, blockedSources, sourceErrors, enrichmentWarnings, outputPath};
}

function parseCli(argv) {
 const opts = {fixture: false};
 for (let i = 2; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--fixture' || a === '--fixtures') opts.fixture = true;
  else if (a === '--live') opts.fixture = false;
  else if (a === '--out' && argv[i + 1]) opts.outputPath = argv[++i];
  else if (a === '--catalog-root' && argv[i + 1]) opts.catalogRoot = argv[++i];
  else if (a === '--env-file' && argv[i + 1]) opts.envFile = argv[++i];
  else if (a === '--min-items' && argv[i + 1]) opts.minItems = Number(argv[++i]);
  else if (a === '--max-age-hours' && argv[i + 1]) opts.maxAgeHours = Number(argv[++i]);
 }
 return opts;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
 const cli = parseCli(process.argv);
 const res = await runCommunityDealsJob(cli);
 const summary = `[community-deals] status=${res.code} ok=${res.ok} community_items=${res.items.length} flash_items=${(res.flashItems || []).length} enrichment_warnings=${(res.enrichmentWarnings || []).length} out=${res.outputPath}`;
 console.log(summary);
 if (res.enrichmentWarnings?.length) {
  for (const w of res.enrichmentWarnings) console.warn(`  [WARN] ${w.source_id}: ${w.reason}`);
 }
 if (res.sourceErrors?.length) {
  for (const err of res.sourceErrors) console.error(`  [ERR] ${err.source_id}: ${err.reason}`);
 }
 if (!res.ok) process.exit(2);
}
