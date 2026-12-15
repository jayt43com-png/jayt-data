import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {
  DEFAULT_FETCH_POLICY,
  validateSourceConfig,
  createHostRateLimiter,
  fetchExternalSourceSafe,
  parseRssOrAtom,
  parseWpJsonPosts,
  parseTelegramHtml,
  parseHtmlDealPage,
  extractYoutubeFeedUrl,
  extractDealsAndCodesFromEntry,
  extractFnbOffersFromHtml,
  buildJaytGoUrl,
  stableId,
  dedupeDeals,
  dedupeCodes,
  dedupeFnbOffers,
  lyDoKhongPhaiDealThat,
  maConMoi,
} from '../lib/community-cloud-core.mjs';

function buildPageUrl(source, page) {
  if (page <= 1) return source.url;
  const u = new URL(source.url);
  if (source.kind === 'wpjson') {
    if (!u.searchParams.has('per_page')) u.searchParams.set('per_page', '50');
    u.searchParams.set('page', String(page));
    return u.href;
  }
  if (source.kind === 'rss' && source.paginate_mode === 'wp_rss_paged') {
    u.searchParams.set('paged', String(page));
    return u.href;
  }
  if (source.kind === 'html' && source.paginate_mode === 'query_page') {
    u.searchParams.set('page', String(page));
    return u.href;
  }
  if (source.kind === 'html' && source.paginate_mode === 'path_page') {
    const cleanPath = u.pathname.replace(/\/+$/, '');
    u.pathname = `${cleanPath}/page/${page}/`;
    return u.href;
  }
  return null;
}

async function scanSingleSource(source, ctx) {
  const stat = {
    id: source.id,
    name: source.name,
    category: source.category,
    kind: source.kind,
    url: source.url,
    ok: false,
    blocked: false,
    http: null,
    pages_fetched: 0,
    deals: 0,
    codes: 0,
    fnb: 0,
    error: null,
  };

  const deals = [];
  const codes = [];
  const fnbOffers = [];
  const seenEntryKeys = new Set();
  const maxPages = Math.min(ctx.maxPagesOverride ?? source.max_pages ?? 1, 15);
  const timeoutMs = source.timeout_ms ?? ctx.policy.timeout_ms;

  const processEntryList = entries => {
    let addedNew = 0;
    for (const entry of entries) {
      const eKey = `${entry.url || ''}|${(entry.title || '').slice(0, 80)}`;
      if (seenEntryKeys.has(eKey)) continue;
      seenEntryKeys.add(eKey);
      addedNew++;
      const res = extractDealsAndCodesFromEntry(entry, source, {
        minDiscountPct: ctx.policy.min_discount_pct,
        fetchedAt: ctx.fetchedAt,
        goPath: ctx.goPath,
        goParam: ctx.goParam,
      });
      deals.push(...res.deals);
      codes.push(...res.codes);
    }
    return addedNew;
  };

  let nextTelegramBefore = null;
  let wpTotalPages = maxPages;

  for (let page = 1; page <= maxPages; page++) {
    if (ctx.nowImpl() >= ctx.deadlineMs) {
      stat.error = 'TIME_BUDGET_REACHED';
      break;
    }

    let pageUrl;
    if (source.kind === 'telegram') {
      if (page === 1) {
        pageUrl = source.url;
      } else if (nextTelegramBefore) {
        const u = new URL(source.url);
        u.searchParams.set('before', String(nextTelegramBefore));
        pageUrl = u.href;
      } else {
        break;
      }
    } else {
      if (source.kind === 'wpjson' && page > wpTotalPages) break;
      pageUrl = buildPageUrl(source, page);
      if (!pageUrl) break;
    }

    let resp;
    try {
      resp = await fetchExternalSourceSafe(pageUrl, {
        fetchImpl: ctx.fetchImpl,
        rateLimiter: ctx.rateLimiter,
        expectedHost: source.host,
        timeoutMs,
        maxBytes: ctx.policy.max_bytes,
        maxRedirects: ctx.policy.max_redirects,
      });
    } catch (e) {
      stat.error = String(e.message || e).slice(0, 120);
      break;
    }

    stat.http = resp.status;
    stat.pages_fetched++;

    if (resp.blocked) {
      stat.blocked = true;
      stat.error = 'BLOCKED_BY_CHALLENGE_OR_WAF';
      break;
    }
    if (!resp.ok) {
      if (page === 1) stat.error = resp.error || `HTTP_${resp.status}`;
      break;
    }
    stat.ok = true;

    if (source.category === 'fnb') {
      const items = extractFnbOffersFromHtml(resp.text, source, {
        fetchedAt: ctx.fetchedAt,
        goPath: ctx.goPath,
        goParam: ctx.goParam,
      });
      fnbOffers.push(...items);
      if (items.length === 0) break;
      continue;
    }

    if (source.kind === 'rss') {
      const entries = parseRssOrAtom(resp.text, source);
      const added = processEntryList(entries);
      if (entries.length === 0 || added === 0) break;
    } else if (source.kind === 'wpjson') {
      const hdrTotal = Number(resp.headers?.get?.('x-wp-totalpages') || 0);
      if (Number.isInteger(hdrTotal) && hdrTotal > 0) {
        wpTotalPages = Math.min(maxPages, hdrTotal);
      }
      const entries = parseWpJsonPosts(resp.text, source);
      const added = processEntryList(entries);
      if (entries.length === 0 || added === 0) break;
    } else if (source.kind === 'telegram') {
      const {entries, nextBeforeId} = parseTelegramHtml(resp.text, source);
      const added = processEntryList(entries);
      if (!nextBeforeId || nextBeforeId === nextTelegramBefore || added === 0) break;
      nextTelegramBefore = nextBeforeId;
    } else if (source.kind === 'html') {
      if (source.subtype === 'youtube_handle') {
        const feedUrl = extractYoutubeFeedUrl(resp.text);
        if (!feedUrl) break;
        let feedResp;
        try {
          feedResp = await fetchExternalSourceSafe(feedUrl, {
            fetchImpl: ctx.fetchImpl,
            rateLimiter: ctx.rateLimiter,
            expectedHost: 'youtube.com',
            timeoutMs,
            maxBytes: ctx.policy.max_bytes,
            maxRedirects: ctx.policy.max_redirects,
          });
        } catch (e) {
          stat.ok = false;
          stat.error = String(e.message || e).slice(0, 120);
          break;
        }
        stat.pages_fetched++;
        if (feedResp.blocked) {
          stat.blocked = true;
          stat.ok = false;
          stat.error = 'BLOCKED_BY_CHALLENGE_OR_WAF';
          break;
        }
        if (feedResp.ok) {
          const entries = parseRssOrAtom(feedResp.text, {...source, url: feedUrl});
          processEntryList(entries);
        } else {
          stat.ok = false;
          stat.error = feedResp.error || `HTTP_${feedResp.status}`;
        }
        break;
      }

      const {entries, jsonLdProducts} = parseHtmlDealPage(resp.text, source);
      for (const prod of jsonLdProducts) {
        if (prod.discount_pct !== null && prod.discount_pct >= ctx.policy.min_discount_pct) {
          deals.push({
            id: stableId('deal', `${prod.link.platform}|${prod.link.url}`),
            title: prod.title || `Ưu đãi ${prod.link.platform} giảm ${prod.discount_pct}%`,
            platform: prod.link.platform,
            target_url: prod.link.url,
            click_url: buildJaytGoUrl(prod.link.url, {platform: prod.link.platform, source_id: source.id, kind: 'deal'}, {
              goPath: ctx.goPath,
              goParam: ctx.goParam,
            }),
            is_shortlink: prod.link.is_shortlink,
            price_vnd: prod.price_vnd,
            original_price_vnd: prod.original_price_vnd,
            discount_pct: prod.discount_pct,
            source_id: source.id,
            source_name: source.name,
            source_url: source.url,
            published_at: null,
            fetched_at: ctx.fetchedAt,
          });
        }
      }
      const added = processEntryList(entries);
      if (added === 0 && jsonLdProducts.length === 0) break;
    }
  }

  stat.deals = deals.length;
  stat.codes = codes.length;
  stat.fnb = fnbOffers.length;
  return {stat, deals, codes, fnbOffers};
}

export async function runCommunityCloudScan(options = {}) {
  const config = options.config;
  if (!config || !Array.isArray(config.sources)) {
    throw new Error('INVALID_COMMUNITY_CONFIG');
  }

  const nowImpl = typeof options.nowImpl === 'function' ? options.nowImpl : () => Date.now();
  const fetchedAt = new Date(nowImpl()).toISOString();
  const policy = {
    min_discount_pct: Number(config.policy?.min_discount_pct ?? 30),
    target_deals_min: Number(config.policy?.target_deals_min ?? 50),
    target_deep_codes_min: Number(config.policy?.target_deep_codes_min ?? 20),
    timeout_ms: Number(config.policy?.timeout_ms ?? DEFAULT_FETCH_POLICY.timeout_ms),
    min_interval_ms: Number(config.policy?.min_interval_ms ?? DEFAULT_FETCH_POLICY.min_interval_ms),
    max_bytes: Number(config.policy?.max_bytes ?? DEFAULT_FETCH_POLICY.max_bytes),
    max_redirects: Number(config.policy?.max_redirects ?? DEFAULT_FETCH_POLICY.max_redirects),
  };

  const validationErrors = [];
  const enabledSources = [];
  for (const src of config.sources) {
    const check = validateSourceConfig(src);
    if (!check.ok) {
      validationErrors.push({id: src?.id || 'unknown', errors: check.errors});
      continue;
    }
    if (src.enabled === true && src.can_xac_minh_url !== true) {
      enabledSources.push(src);
    }
  }

  const timeBudgetMs = Number(options.timeBudgetMs ?? 15 * 60 * 1000);
  const ctx = {
    fetchImpl: options.fetchImpl ?? globalThis.fetch,
    rateLimiter: createHostRateLimiter({
      minIntervalMs: policy.min_interval_ms,
      nowImpl,
      sleepImpl: options.sleepImpl,
    }),
    policy,
    fetchedAt,
    nowImpl,
    deadlineMs: nowImpl() + timeBudgetMs,
    goPath: options.goPath || '/go',
    goParam: options.goParam || 'url',
    maxPagesOverride: Number.isInteger(Number(options.maxPagesOverride)) && Number(options.maxPagesOverride) >= 1
      ? Math.min(15, Number(options.maxPagesOverride))
      : null,
  };

  const allDeals = [];
  const allCodes = [];
  const allFnb = [];
  const sourceStats = [];

  for (const src of enabledSources) {
    const res = await scanSingleSource(src, ctx);
    sourceStats.push(res.stat);
    allDeals.push(...res.deals);
    allCodes.push(...res.codes);
    allFnb.push(...res.fnbOffers);
  }

  const deals = dedupeDeals(allDeals);
  // 15/12 M2 (S70, TĐH): mã chỉ sống trong NGÀY của bài đăng (giờ VN). Bỏ mã đợt cũ (12.12, 9.9, bài 2023) và mã không có giờ đăng.
  const ngayVN = t => new Date(t + 7 * 3600000).toISOString().slice(0, 10);
  const homNay = ngayVN(Date.parse(fetchedAt));
  const codesTatCa = dedupeCodes(allCodes);
  const codes = codesTatCa.filter(c => { const t = Date.parse(c?.published_at || ''); return Number.isFinite(t) && ngayVN(t) === homNay; });
  const codesCuBo = codesTatCa.length - codes.length;
  const fnbOffers = dedupeFnbOffers(allFnb);
  const deepCodesCount = codes.filter(c => c.is_deep).length;
  const luc = Date.parse(fetchedAt), dealsBo = {};
  for (const d of deals) { const ly = lyDoKhongPhaiDealThat(d, luc); d.deal_that = !ly; if (ly) { d.ly_do_bo = ly; dealsBo[ly] = (dealsBo[ly] || 0) + 1; } }
  const dealThat = deals.filter(d => d.deal_that).length, maSauMoi = codes.filter(c => c.is_deep && maConMoi(c, luc)).length;

  const output = {
    schema_version: 'community-cloud.v1',
    generated_at: fetchedAt,
    runner: process.env.GITHUB_ACTIONS === 'true' ? 'github-actions' : 'local-cli',
    go_route_base: ctx.goPath,
    summary: {
      sources_configured: config.sources.length,
      sources_enabled: enabledSources.length,
      sources_invalid: validationErrors.length,
      sources_ok: sourceStats.filter(s => s.ok).length,
      sources_blocked: sourceStats.filter(s => s.blocked).length,
      sources_error: sourceStats.filter(s => !s.ok && !s.blocked).length,
      pages_fetched: sourceStats.reduce((sum, s) => sum + s.pages_fetched, 0),
      deals_count: deals.length,
      codes_count: codes.length,
    codes_cu_bo: codesCuBo,
      deep_codes_count: deepCodesCount,
      deals_that: dealThat,
      deals_bo: dealsBo,
      deep_codes_moi: maSauMoi,
      fnb_count: fnbOffers.length,
      targets: {
        deals_min: policy.target_deals_min,
        deep_codes_min: policy.target_deep_codes_min,
        deals_met: dealThat >= policy.target_deals_min,
        deep_codes_met: maSauMoi >= policy.target_deep_codes_min,
      },
    },
    validation_errors: validationErrors,
    source_stats: sourceStats,
    deals,
    codes,
    fnb_offers: fnbOffers,
  };

  if (options.outPath) {
    await mkdir(dirname(options.outPath), {recursive: true});
    await writeFile(options.outPath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  }
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const argVal = (flag, fallback) => {
    const idx = args.indexOf(flag);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const configPath = argVal('--config', 'config/community-sources.json');
  const outPath = argVal('--out', 'state/out/community-cloud.json');
  const config = JSON.parse(await readFile(configPath, 'utf8'));
  const result = await runCommunityCloudScan({
    config,
    outPath,
    goPath: process.env.JAYT_GO_PATH || '/go',
    goParam: process.env.JAYT_GO_PARAM || 'url',
    maxPagesOverride: process.env.COMMUNITY_MAX_PAGES ? Number(process.env.COMMUNITY_MAX_PAGES) : null,
    timeBudgetMs: process.env.COMMUNITY_TIME_BUDGET_MS ? Number(process.env.COMMUNITY_TIME_BUDGET_MS) : 15 * 60 * 1000,
  });
  console.log('COMMUNITY_CLOUD_SUMMARY', JSON.stringify(result.summary));
  if (result.summary.sources_enabled === 0) {
    console.error('ERROR: No enabled valid sources configured.');
    process.exit(1);
  }
}
