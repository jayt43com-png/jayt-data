#!/usr/bin/env node
// May M2 (Gia trong live) + M5 (Ma live gan dung phien, gia cuoi sau ma) cho jayt-data.
// Chay tren GitHub Actions moi 10 phut (hoac goi tu Worker cron qua workflow_dispatch).
// Khong vuot captcha; nguon bi chan IP thi ghi ro, ngat mach va dung sach (exit khac 0 khi 0 dong).

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXIT_CODES,
  toEpochMs,
  toIsoUtc,
  selectActiveLiveSessions,
  isForbiddenEndpoint,
  detectBlockSignal,
  normalizePriceItem,
  extractPriceFromJsonLdHtml,
  normalizeVouchers,
  matchVouchersForSession,
  buildLivePriceRows,
  evaluateDropGuard,
  determineExitCode,
} from './lib/live-price-core.mjs';
import { createD1LivePriceStore } from './lib/d1-live-price-store.mjs';

const DEFAULT_USER_AGENT = 'JayT-LivePrice-M2/1.0 (+https://jayt.vn)';

export function parseCliArgs(argv = []) {
  const flags = {
    dryRun: false,
    strictNonEmpty: false,
    now: null,
  };
  for (const arg of argv) {
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--strict-non-empty') flags.strictNonEmpty = true;
    else if (arg.startsWith('--now=')) flags.now = arg.slice('--now='.length);
  }
  return flags;
}

function safeGetHost(rawUrl) {
  try {
    return new URL(rawUrl).host.toLowerCase();
  } catch {
    return null;
  }
}

export async function safeFetchText(
  url,
  { fetchImpl = globalThis.fetch, timeoutMs = 12000, headers = {}, blockedHosts = null } = {}
) {
  if (!url || typeof url !== 'string') {
    return { ok: false, blocked: false, error: 'URL trong', httpStatus: null, body: null };
  }
  if (isForbiddenEndpoint(url)) {
    return {
      ok: false,
      blocked: true,
      reason: 'Duong dan thuoc danh sach bi chan chong may (/lptab/item), khong goi',
      httpStatus: null,
      body: null,
    };
  }

  const host = safeGetHost(url);
  if (host && blockedHosts && blockedHosts.has(host)) {
    return {
      ok: false,
      blocked: true,
      reason: `Bo qua host da bi chan trong luot nay: ${host}`,
      httpStatus: null,
      body: null,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'User-Agent': DEFAULT_USER_AGENT,
        Accept: 'application/json, text/html;q=0.9',
        ...headers,
      },
      redirect: 'follow',
      signal: controller.signal,
    });
    const body = await res.text();
    const signal = detectBlockSignal({
      status: res.status,
      headers: res.headers,
      body,
      finalUrl: res.url || url,
    });

    if (signal.blocked) {
      if (host && blockedHosts) blockedHosts.add(host);
      return {
        ok: false,
        blocked: true,
        reason: signal.reason,
        httpStatus: res.status,
        body: null,
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        blocked: false,
        error: `HTTP ${res.status}`,
        httpStatus: res.status,
        body: null,
      };
    }

    return {
      ok: true,
      blocked: false,
      httpStatus: res.status,
      body,
      finalUrl: res.url || url,
    };
  } catch (err) {
    return {
      ok: false,
      blocked: false,
      error: err instanceof Error ? err.message : String(err),
      httpStatus: null,
      body: null,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonFileIfExists(filePath) {
  if (!filePath) return { exists: false, data: null, error: null };
  try {
    const text = await fs.readFile(filePath, 'utf8');
    return { exists: true, data: JSON.parse(text), error: null };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      return { exists: false, data: null, error: null };
    }
    return { exists: true, data: null, error: err instanceof Error ? err.message : String(err) };
  }
}

async function writeJsonFile(filePath, payload) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

function extractItemsArray(parsed) {
  if (!parsed) return [];
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed.items)) return parsed.items;
  if (Array.isArray(parsed.data)) return parsed.data;
  if (Array.isArray(parsed.products)) return parsed.products;
  if (Array.isArray(parsed.data?.items)) return parsed.data.items;
  if (Array.isArray(parsed.data?.products)) return parsed.data.products;
  return [];
}

function expandUrlTemplate(template, session) {
  return template
    .replaceAll('{session_id}', encodeURIComponent(session.sessionId))
    .replaceAll('{shop_id}', encodeURIComponent(session.shopId || session.shop))
    .replaceAll('{shop}', encodeURIComponent(session.shop));
}

function hasTemplatePlaceholder(url) {
  return /\{(session_id|shop_id|shop)\}/.test(String(url || ''));
}

export async function runLivePriceJob(options = {}) {
  const env = options.env || process.env;
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const logger = options.logger || console;
  const nowMs = toEpochMs(options.now ?? Date.now()) ?? Date.now();
  const nowIso = toIsoUtc(nowMs);

  const scheduleUrl = options.scheduleUrl ?? env.LIVE_SCHEDULE_URL ?? '';
  const schedulePath = options.schedulePath ?? env.LIVE_SCHEDULE_PATH ?? 'state/out/shopee-live-schedule.json';
  const atFeedUrl = options.atFeedUrl ?? env.AT_FEED_URL ?? '';
  const atFeedPath = options.atFeedPath ?? env.AT_FEED_PATH ?? '';
  const atApiToken = options.atApiToken ?? env.AT_API_TOKEN ?? '';
  const liveItemApiTemplate = options.liveItemApiTemplate ?? env.LIVE_ITEM_API_TEMPLATE ?? '';
  const itemPageUrlsPath = options.itemPageUrlsPath ?? env.ITEM_PAGE_URLS_PATH ?? '';
  const vouchersUrl = options.vouchersUrl ?? env.VOUCHERS_URL ?? '';
  const vouchersPath = options.vouchersPath ?? env.VOUCHERS_PATH ?? '';
  const outPath = options.outPath ?? env.LIVE_PRICE_OUT_PATH ?? 'state/out/live-price-latest.json';
  const reportPath = options.reportPath ?? env.LIVE_PRICE_REPORT_PATH ?? 'state/out/live-price-run-report.json';

  const heartbeatMinutes = Number(options.heartbeatMinutes ?? env.LIVE_PRICE_HEARTBEAT_MINUTES ?? 120) || 120;
  const maxItemsPerShop = Number(options.maxItemsPerShop ?? env.LIVE_PRICE_MAX_ITEMS_PER_SHOP ?? 40) || 40;
  const timeoutMs = Number(options.timeoutMs ?? env.LIVE_PRICE_REQUEST_TIMEOUT_MS ?? 12000) || 12000;
  const dryRun = options.dryRun === true || env.DRY_RUN === '1' || env.DRY_RUN === 'true';
  const strictNonEmpty =
    options.strictNonEmpty === true ||
    env.LIVE_PRICE_REQUIRE_ROWS === '1' ||
    env.LIVE_PRICE_REQUIRE_ROWS === 'true';

  const blockedHosts = new Set();
  const blockedSources = [];
  const sourceErrors = [];
  const d1Metrics = { rows_read: 0, rows_written: 0, statements: 0 };

  // 1. Tai lich live M1 (liveSchedule)
  let rawSchedule = null;
  let inputBlocked = false;
  let inputError = false;

  if (scheduleUrl) {
    const res = await safeFetchText(scheduleUrl, { fetchImpl, timeoutMs, blockedHosts });
    if (res.ok) {
      try {
        rawSchedule = JSON.parse(res.body);
      } catch (err) {
        sourceErrors.push({ source: 'm1_schedule_url', reason: `JSON khong hop le: ${err.message}` });
      }
    } else if (res.blocked) {
      inputBlocked = true;
      blockedSources.push({ source: 'm1_schedule_url', url: scheduleUrl, http_status: res.httpStatus, reason: res.reason });
    } else {
      sourceErrors.push({ source: 'm1_schedule_url', url: scheduleUrl, reason: res.error });
    }
  }

  if (!rawSchedule && !inputBlocked && schedulePath) {
    const fileRes = await readJsonFileIfExists(schedulePath);
    if (fileRes.exists && !fileRes.error) {
      rawSchedule = fileRes.data;
    } else if (fileRes.error) {
      sourceErrors.push({ source: 'm1_schedule_file', path: schedulePath, reason: fileRes.error });
    } else if (!scheduleUrl) {
      sourceErrors.push({ source: 'm1_schedule_file', path: schedulePath, reason: 'Khong tim thay tep lich M1' });
    }
  }

  if (!rawSchedule) {
    inputError = !inputBlocked;
    const exitCode = determineExitCode({ inputBlocked, inputError, strictNonEmpty });
    const report = {
      run_at: nowIso,
      status: inputBlocked ? 'blocked' : 'input_error',
      exit_code: exitCode,
      dry_run: dryRun,
      active_sessions: 0,
      rows_observed: 0,
      rows_to_write: 0,
      rows_skipped_unchanged: 0,
      vouchers_matched: 0,
      step_changes: [],
      blocked_sources: blockedSources,
      source_errors: sourceErrors,
      d1_metrics: d1Metrics,
    };
    await writeJsonFile(reportPath, report);
    logger.error(`[M2] Dung som (${report.status}): khong doc duoc liveSchedule M1`);
    return { exitCode, report, snapshot: null };
  }

  const activeSessions = selectActiveLiveSessions(rawSchedule, nowMs);
  if (activeSessions.length === 0) {
    const exitCode = determineExitCode({ activeSessionCount: 0, strictNonEmpty });
    const report = {
      run_at: nowIso,
      status: strictNonEmpty ? 'empty_rows' : 'idle_no_active_live',
      exit_code: exitCode,
      dry_run: dryRun,
      active_sessions: 0,
      rows_observed: 0,
      rows_to_write: 0,
      rows_skipped_unchanged: 0,
      vouchers_matched: 0,
      step_changes: [],
      blocked_sources: blockedSources,
      source_errors: sourceErrors,
      d1_metrics: d1Metrics,
    };
    await writeJsonFile(reportPath, report);
    logger.log(`[M2] Khong co phien nao dang live luc ${nowIso} (exit ${exitCode})`);
    return { exitCode, report, snapshot: null };
  }

  // 2. Tai ban tot truoc do (de tinh prev_price, khong ghi de khi roi qua 50%)
  const prevOutFile = await readJsonFileIfExists(outPath);
  const previousMap = new Map();
  let previousGoodCount = 0;

  if (prevOutFile.exists && prevOutFile.data && Array.isArray(prevOutFile.data.rows)) {
    const activeIdSet = new Set(activeSessions.map((s) => s.sessionId));
    let matchingSessionRows = 0;
    for (const r of prevOutFile.data.rows) {
      if (!r || !r.session_id || !r.shop || !r.item) continue;
      previousMap.set(`${r.session_id}::${r.shop}::${r.item}`, {
        price: Number(r.price),
        final_price: Number(r.final_price),
        voucher_code: r.voucher_code ?? null,
        in_stock: r.in_stock != null ? Number(r.in_stock) : null,
        at: r.at,
      });
      if (activeIdSet.has(r.session_id)) matchingSessionRows += 1;
    }
    const prevGeneratedMs = toEpochMs(prevOutFile.data.generated_at);
    const prevIsFresh = prevGeneratedMs != null && nowMs - prevGeneratedMs <= 30 * 60 * 1000;
    previousGoodCount = matchingSessionRows > 0 ? matchingSessionRows : prevIsFresh ? prevOutFile.data.rows.length : 0;
  }

  // Khoi tao D1 store neu co cau hinh va khong dry-run
  let d1Store = options.d1Store || null;
  if (!d1Store && !dryRun && env.CF_ACCOUNT_ID && env.CF_D1_DATABASE_ID && env.CF_API_TOKEN) {
    d1Store = createD1LivePriceStore({
      accountId: env.CF_ACCOUNT_ID,
      databaseId: env.CF_D1_DATABASE_ID,
      apiToken: env.CF_API_TOKEN,
      fetchImpl,
      timeoutMs,
    });
  }

  if (d1Store && !dryRun) {
    const sinceIso = toIsoUtc(nowMs - (heartbeatMinutes + 15) * 60 * 1000);
    const recent = await d1Store.fetchRecentLatestMap(
      activeSessions.map((s) => s.sessionId),
      sinceIso
    );
    d1Metrics.rows_read += recent.rowsRead;
    for (const [k, v] of recent.map.entries()) {
      previousMap.set(k, v);
    }
  }

  // 3. Tai kho ma M5 (Shopee 255 ma... + ma hang cong bo)
  const rawVoucherSources = [];
  if (vouchersUrl) {
    const vRes = await safeFetchText(vouchersUrl, { fetchImpl, timeoutMs, blockedHosts });
    if (vRes.ok) {
      try {
        rawVoucherSources.push(...normalizeVouchers(JSON.parse(vRes.body)));
      } catch (err) {
        sourceErrors.push({ source: 'm5_vouchers_url', reason: `JSON ma khong hop le: ${err.message}` });
      }
    } else if (vRes.blocked) {
      blockedSources.push({ source: 'm5_vouchers_url', url: vouchersUrl, http_status: vRes.httpStatus, reason: vRes.reason });
    } else {
      sourceErrors.push({ source: 'm5_vouchers_url', url: vouchersUrl, reason: vRes.error });
    }
  }
  if (vouchersPath) {
    const vFile = await readJsonFileIfExists(vouchersPath);
    if (vFile.exists && !vFile.error) {
      rawVoucherSources.push(...normalizeVouchers(vFile.data));
    } else if (vFile.error) {
      sourceErrors.push({ source: 'm5_vouchers_file', path: vouchersPath, reason: vFile.error });
    }
  }

  // 4. Tai nguon gia M2 dung chung (Feed AccessTrade bulk / danh sach URL trang mon)
  const hasAnyPriceSource = Boolean(atFeedUrl || atFeedPath || liveItemApiTemplate || itemPageUrlsPath);
  if (!hasAnyPriceSource) {
    sourceErrors.push({
      source: 'm2_config',
      reason: 'Chua cau hinh nguon gia M2 (AT_FEED_URL, AT_FEED_PATH, LIVE_ITEM_API_TEMPLATE hoac ITEM_PAGE_URLS_PATH)',
    });
  }

  const atHeaders = atApiToken ? { Authorization: `Bearer ${atApiToken}` } : {};
  let bulkAtFeedItems = null;

  if (atFeedUrl && !hasTemplatePlaceholder(atFeedUrl)) {
    const fRes = await safeFetchText(atFeedUrl, { fetchImpl, timeoutMs, headers: atHeaders, blockedHosts });
    if (fRes.ok) {
      try {
        bulkAtFeedItems = extractItemsArray(JSON.parse(fRes.body));
      } catch (err) {
        sourceErrors.push({ source: 'accesstrade_feed', url: atFeedUrl, reason: `JSON feed khong hop le: ${err.message}` });
      }
    } else if (fRes.blocked) {
      blockedSources.push({ source: 'accesstrade_feed', url: atFeedUrl, http_status: fRes.httpStatus, reason: fRes.reason });
    } else {
      sourceErrors.push({ source: 'accesstrade_feed', url: atFeedUrl, reason: fRes.error });
    }
  }

  if (atFeedPath) {
    const fFile = await readJsonFileIfExists(atFeedPath);
    if (fFile.exists && !fFile.error) {
      const fileItems = extractItemsArray(fFile.data);
      bulkAtFeedItems = [...(bulkAtFeedItems || []), ...fileItems];
    } else if (fFile.error) {
      sourceErrors.push({ source: 'accesstrade_feed_file', path: atFeedPath, reason: fFile.error });
    }
  }

  let itemPageMap = null;
  if (itemPageUrlsPath) {
    const pFile = await readJsonFileIfExists(itemPageUrlsPath);
    if (pFile.exists && !pFile.error && pFile.data && typeof pFile.data === 'object') {
      itemPageMap = pFile.data;
    } else if (pFile.error) {
      sourceErrors.push({ source: 'item_page_urls', path: itemPageUrlsPath, reason: pFile.error });
    }
  }

  // 5. Quet tung phien dang live va gan M5
  const allRows = [];
  const allRowsToWrite = [];
  const allMatchedVouchers = [];
  const allStepChanges = [];
  let totalSkippedUnchanged = 0;

  for (const session of activeSessions) {
    const normalizedItems = [];

    // Nguon 1a: Feed AccessTrade dang bulk
    if (Array.isArray(bulkAtFeedItems)) {
      for (const rawItem of bulkAtFeedItems) {
        const norm = normalizePriceItem(rawItem, { session, source: 'accesstrade_feed', at: nowIso });
        if (norm) normalizedItems.push(norm);
      }
    }

    // Nguon 1b: Feed AccessTrade theo tung gian (URL co {shop_id}/{shop}/{session_id})
    if (atFeedUrl && hasTemplatePlaceholder(atFeedUrl)) {
      const targetUrl = expandUrlTemplate(atFeedUrl, session);
      const res = await safeFetchText(targetUrl, { fetchImpl, timeoutMs, headers: atHeaders, blockedHosts });
      if (res.ok) {
        try {
          for (const rawItem of extractItemsArray(JSON.parse(res.body))) {
            const norm = normalizePriceItem(
              { _boundToSession: true, ...rawItem },
              { session, source: 'accesstrade_feed', at: nowIso }
            );
            if (norm) normalizedItems.push(norm);
          }
        } catch (err) {
          sourceErrors.push({ source: 'accesstrade_feed', session_id: session.sessionId, reason: err.message });
        }
      } else if (res.blocked) {
        blockedSources.push({
          source: 'accesstrade_feed',
          session_id: session.sessionId,
          shop: session.shop,
          url: targetUrl,
          http_status: res.httpStatus,
          reason: res.reason,
        });
      } else {
        sourceErrors.push({
          source: 'accesstrade_feed',
          session_id: session.sessionId,
          shop: session.shop,
          reason: res.error,
        });
      }
    }

    // Nguon 2: Endpoint JSON cong khai cau hinh ngoai (cam /lptab/item)
    if (liveItemApiTemplate) {
      const apiUrl = expandUrlTemplate(liveItemApiTemplate, session);
      const res = await safeFetchText(apiUrl, { fetchImpl, timeoutMs, blockedHosts });
      if (res.ok) {
        try {
          for (const rawItem of extractItemsArray(JSON.parse(res.body))) {
            const norm = normalizePriceItem(
              { _boundToSession: true, ...rawItem },
              { session, source: 'live_api', at: nowIso }
            );
            if (norm) normalizedItems.push(norm);
          }
        } catch (err) {
          sourceErrors.push({ source: 'live_api', session_id: session.sessionId, reason: err.message });
        }
      } else if (res.blocked) {
        blockedSources.push({
          source: 'live_api',
          session_id: session.sessionId,
          shop: session.shop,
          url: apiUrl,
          http_status: res.httpStatus,
          reason: res.reason,
        });
      } else {
        sourceErrors.push({
          source: 'live_api',
          session_id: session.sessionId,
          shop: session.shop,
          reason: res.error,
        });
      }
    }

    // Nguon 3: Trang mon cong khai (chi doc JSON-LD Product/Offer, khong vuot chan)
    if (itemPageMap && normalizedItems.length === 0) {
      const urls = itemPageMap[session.shopId] || itemPageMap[session.shop] || [];
      for (const itemEntry of Array.isArray(urls) ? urls.slice(0, maxItemsPerShop) : []) {
        const pageUrl = typeof itemEntry === 'string' ? itemEntry : itemEntry?.url;
        const fallbackId = typeof itemEntry === 'object' ? itemEntry?.item_id : null;
        if (!pageUrl) continue;
        const res = await safeFetchText(pageUrl, { fetchImpl, timeoutMs, blockedHosts });
        if (res.ok) {
          const extracted = extractPriceFromJsonLdHtml(res.body, {
            session,
            itemIdFallback: fallbackId,
            source: 'item_page',
            at: nowIso,
          });
          normalizedItems.push(...extracted);
        } else if (res.blocked) {
          blockedSources.push({
            source: 'item_page',
            session_id: session.sessionId,
            shop: session.shop,
            url: pageUrl,
            http_status: res.httpStatus,
            reason: res.reason,
          });
          break; // Dung quet trang mon cua gian nay khi bi chan
        } else {
          sourceErrors.push({
            source: 'item_page',
            session_id: session.sessionId,
            url: pageUrl,
            reason: res.error,
          });
        }
      }
    }

    const sessionVouchers = matchVouchersForSession(rawVoucherSources, session, nowMs);
    allMatchedVouchers.push(...sessionVouchers);

    const built = buildLivePriceRows({
      items: normalizedItems,
      session,
      sessionVouchers,
      previousMap,
      nowMs,
      heartbeatMinutes,
      maxItemsPerShop,
    });

    allRows.push(...built.allRows);
    allRowsToWrite.push(...built.rowsToWrite);
    allStepChanges.push(...built.stepChanges);
    totalSkippedUnchanged += built.skippedUnchangedCount;
  }

  // 6. Kiem cong bao ve roi du lieu >50% va chot ma thoat
  const hadSourceErrorsOrBlocks = blockedSources.length > 0 || sourceErrors.length > 0;
  const dropGuard = evaluateDropGuard({
    previousGoodCount,
    currentRowCount: allRows.length,
    hadSourceErrorsOrBlocks,
  });

  const exitCode = determineExitCode({
    activeSessionCount: activeSessions.length,
    totalRowsObserved: allRows.length,
    blockedSourcesCount: blockedSources.length,
    dropGuardTriggered: dropGuard.keepPrevious,
    strictNonEmpty,
  });

  let status = 'ok';
  if (exitCode === EXIT_CODES.BLOCKED_IP_OR_CAPTCHA) status = 'blocked';
  else if (exitCode === EXIT_CODES.DROP_GUARD_HELD) status = 'drop_guard_held';
  else if (exitCode === EXIT_CODES.ERROR_OR_EMPTY) status = 'empty_rows';

  let snapshot = null;
  if (exitCode === EXIT_CODES.OK && allRows.length > 0) {
    if (d1Store && !dryRun) {
      if (allRowsToWrite.length > 0) {
        const priceWrite = await d1Store.writeLivePrices(allRowsToWrite);
        d1Metrics.rows_written += priceWrite.rowsWritten;
        d1Metrics.statements += priceWrite.statements;
      }
      if (allMatchedVouchers.length > 0) {
        const voucherWrite = await d1Store.writeLiveVouchers(allMatchedVouchers, nowIso);
        d1Metrics.rows_written += voucherWrite.rowsWritten;
        d1Metrics.statements += voucherWrite.statements;
      }
    }

    snapshot = {
      generated_at: nowIso,
      active_sessions: activeSessions.length,
      total_rows: allRows.length,
      rows_written_to_d1: dryRun ? 0 : allRowsToWrite.length,
      step_changes: allStepChanges,
      matched_vouchers: allMatchedVouchers.map((v) => ({
        session_id: v.session_id,
        shop: v.shop,
        code: v.code,
        scope: v.scope,
        discount_type: v.discount_type,
        discount_value: v.discount_value,
        max_discount: v.max_discount,
        min_spend: v.min_spend,
        stackable: v.stackable,
        expires_at: v.expires_at,
      })),
      rows: allRows,
    };
    await writeJsonFile(outPath, snapshot);
  }

  const report = {
    run_at: nowIso,
    status,
    exit_code: exitCode,
    dry_run: dryRun,
    active_sessions: activeSessions.length,
    rows_observed: allRows.length,
    rows_to_write: exitCode === EXIT_CODES.OK ? allRowsToWrite.length : 0,
    rows_skipped_unchanged: totalSkippedUnchanged,
    vouchers_matched: allMatchedVouchers.length,
    step_changes: allStepChanges,
    drop_guard: {
      triggered: dropGuard.keepPrevious,
      previous_good_count: previousGoodCount,
      retention_ratio: Number(dropGuard.ratio.toFixed(4)),
    },
    blocked_sources: blockedSources,
    source_errors: sourceErrors,
    d1_metrics: d1Metrics,
  };
  await writeJsonFile(reportPath, report);

  if (exitCode === EXIT_CODES.BLOCKED_IP_OR_CAPTCHA) {
    logger.error(
      `[M2] NGUON_BI_CHAN: ${blockedSources.length} nguon bi chan IP/captcha, thu duoc 0 dong; khong vuot captcha, giu ban cu va dung sach (exit 2)`
    );
  } else if (exitCode === EXIT_CODES.DROP_GUARD_HELD) {
    logger.error(
      `[M2] GIU_BAN_CU: so dong giam tu ${previousGoodCount} con ${allRows.length} khi co loi/chan nguon; khong day du lieu te hon (exit 3)`
    );
  } else if (exitCode === EXIT_CODES.ERROR_OR_EMPTY) {
    logger.error(
      `[M2] RONG: co ${activeSessions.length} phien dang live nhung doc duoc 0 dong gia hop le (exit 1)`
    );
  } else {
    logger.log(
      `[M2] Hoan tat: ${activeSessions.length} phien live, ${allRows.length} dong gia, ghi moi ${allRowsToWrite.length} dong (bo qua ${totalSkippedUnchanged} khong doi), ${allMatchedVouchers.length} ma M5`
    );
  }

  return { exitCode, report, snapshot };
}

const isDirectRun =
  process.argv[1] != null && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const cli = parseCliArgs(process.argv.slice(2));
  runLivePriceJob({
    dryRun: cli.dryRun || undefined,
    strictNonEmpty: cli.strictNonEmpty || undefined,
    now: cli.now || undefined,
  })
    .then(({ exitCode }) => {
      process.exitCode = exitCode;
    })
    .catch((err) => {
      console.error(`[M2] Loi khong mong doi: ${err instanceof Error ? err.message : String(err)}`);
      process.exitCode = EXIT_CODES.ERROR_OR_EMPTY;
    });
}
