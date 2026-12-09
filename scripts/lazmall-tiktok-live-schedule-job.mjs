#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_SESSION_DURATION_MS,
  EXIT_CODES,
  MAX_LIVE_SCHEDULE_ITEMS,
  SOURCE_STATUS,
  buildLiveSchedule,
  classifyHttpResponse,
  evaluatePublishSafety,
  readPreviousLiveSchedule,
  writeJsonAtomic,
} from './lib/live-schedule-common.mjs';
import { parseBySourceType, parseRenderedJsonResponses } from './lib/live-source-parsers.mjs';
import {
  DEFAULT_MAX_PAGES_PER_RUN,
  DEFAULT_PAGE_TIMEOUT_MS,
  RENDER_STATUS,
  createRenderSession,
  isRenderEnabled,
} from './lib/san-render.mjs';

const DEFAULT_CONFIG_PATH = 'config/live-sources-lazmall-tiktok.json';
const DEFAULT_OUT_PATH = 'state/out/lazmall-tiktok-live-schedule.json';
const DEFAULT_REPORT_PATH = 'state/out/lazmall-tiktok-live-report.json';
const DEFAULT_PROBE_PATH = 'state/out/lazmall-tiktok-live-probe.json';
const DEFAULT_TIMEOUT_MS = 12_000;
const DEFAULT_USER_AGENT = 'JayT-LiveSchedule-M1/1.0 (+https://jayt.vn; public-source-probe)';

export function parseCliArgs(argv = []) {
  const opts = {
    probeOnly: false,
    configPath: DEFAULT_CONFIG_PATH,
    outPath: DEFAULT_OUT_PATH,
    reportPath: DEFAULT_REPORT_PATH,
    probeOutPath: DEFAULT_PROBE_PATH,
    platform: 'all',
    timeoutMs: DEFAULT_TIMEOUT_MS,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--probe-only') {
      opts.probeOnly = true;
    } else if (arg === '--config' && argv[i + 1]) {
      opts.configPath = argv[++i];
    } else if (arg === '--out' && argv[i + 1]) {
      opts.outPath = argv[++i];
    } else if (arg === '--report-out' && argv[i + 1]) {
      opts.reportPath = argv[++i];
    } else if (arg === '--probe-out' && argv[i + 1]) {
      opts.probeOutPath = argv[++i];
    } else if (arg === '--platform' && argv[i + 1]) {
      const p = String(argv[++i]).trim().toLowerCase();
      if (p === 'all' || p === 'lazada' || p === 'tiktok') {
        opts.platform = p;
      }
    } else if (arg === '--timeout-ms' && argv[i + 1]) {
      const ms = Number(argv[++i]);
      if (Number.isFinite(ms) && ms >= 1000 && ms <= 60_000) {
        opts.timeoutMs = Math.trunc(ms);
      }
    }
  }
  return opts;
}

export function buildLinkConfigFromEnv(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  return {
    lazadaBaseUrl: safeEnv.JAYT_DEEPLINK_LAZADA_BASE || '',
    tiktokBaseUrl: safeEnv.JAYT_DEEPLINK_TIKTOK_BASE || '',
    lazadaTemplate: safeEnv.JAYT_DEEPLINK_LAZADA_TEMPLATE || '',
    tiktokTemplate: safeEnv.JAYT_DEEPLINK_TIKTOK_TEMPLATE || '',
    defaultBaseUrl: safeEnv.JAYT_DEEPLINK_DEFAULT_BASE || '',
    defaultTemplate: safeEnv.JAYT_DEEPLINK_DEFAULT_TEMPLATE || '',
    utmSource: safeEnv.JAYT_DEEPLINK_UTM_SOURCE || 'jayt',
    utmMedium: safeEnv.JAYT_DEEPLINK_UTM_MEDIUM || 'live_schedule',
    utmCampaign: safeEnv.JAYT_DEEPLINK_UTM_CAMPAIGN || 'm1_lazmall_tiktok',
  };
}

function splitHttpsUrls(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => {
      if (!s.startsWith('https://')) return false;
      try {
        new URL(s);
        return true;
      } catch {
        return false;
      }
    });
}

export function loadExtraSourcesFromEnv(env = process.env) {
  const safeEnv = env && typeof env === 'object' ? env : {};
  const extras = [];

  splitHttpsUrls(safeEnv.JAYT_LAZMALL_FEED_URLS).forEach((url, idx) => {
    extras.push({
      id: `env-lazmall-feed-${idx + 1}`,
      platform: 'lazada',
      parser: 'public-json-feed',
      url,
      officialScope: false,
      trustOfficialDeclared: true,
      enabled: true,
    });
  });

  splitHttpsUrls(safeEnv.JAYT_TIKTOK_FEED_URLS).forEach((url, idx) => {
    extras.push({
      id: `env-tiktok-feed-${idx + 1}`,
      platform: 'tiktok',
      parser: 'public-json-feed',
      url,
      officialScope: false,
      trustOfficialDeclared: true,
      enabled: true,
    });
  });

  splitHttpsUrls(safeEnv.JAYT_LAZMALL_TELEGRAM_URLS).forEach((url, idx) => {
    extras.push({
      id: `env-lazmall-telegram-${idx + 1}`,
      platform: 'lazada',
      parser: 'telegram-public',
      url,
      officialScope: false,
      trustOfficialDeclared: false,
      enabled: true,
    });
  });

  splitHttpsUrls(safeEnv.JAYT_TIKTOK_TELEGRAM_URLS).forEach((url, idx) => {
    extras.push({
      id: `env-tiktok-telegram-${idx + 1}`,
      platform: 'tiktok',
      parser: 'telegram-public',
      url,
      officialScope: false,
      trustOfficialDeclared: false,
      enabled: true,
    });
  });

  return extras;
}

export async function loadConfigFile(configPath = DEFAULT_CONFIG_PATH) {
  const raw = await fs.readFile(configPath, 'utf8');
  return JSON.parse(raw);
}

export async function fetchSource(
  source,
  { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, userAgent = DEFAULT_USER_AGENT } = {}
) {
  const started = Date.now();
  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      httpStatus: 0,
      latencyMs: 0,
      classification: {
        status: SOURCE_STATUS.NETWORK_ERROR,
        reason: 'Môi trường Node không hỗ trợ fetch',
        evidence: 'no-fetch',
      },
      body: '',
      finalUrl: source?.url || '',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(source.url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': userAgent,
        accept:
          source.parser === 'public-json-feed'
            ? 'application/json,text/plain;q=0.8'
            : 'text/html,application/xhtml+xml,application/json;q=0.8',
        'accept-language': 'vi-VN,vi;q=0.9,en;q=0.5',
      },
    });
    const body = await res.text();
    const latencyMs = Date.now() - started;
    const finalUrl = res.url || source.url;
    const classification = classifyHttpResponse({
      status: res.status,
      headers: res.headers,
      body,
      finalUrl,
    });
    return {
      ok: classification.status === SOURCE_STATUS.OK,
      httpStatus: res.status,
      latencyMs,
      classification,
      body,
      finalUrl,
    };
  } catch (err) {
    const latencyMs = Date.now() - started;
    const isAbort = err?.name === 'AbortError';
    return {
      ok: false,
      httpStatus: 0,
      latencyMs,
      classification: {
        status: SOURCE_STATUS.NETWORK_ERROR,
        reason: isAbort
          ? `Quá thời gian chờ (${timeoutMs} ms) khi đọc nguồn công khai`
          : `Lỗi kết nối mạng: ${err?.message || 'không rõ nguyên nhân'}`,
        evidence: isAbort ? 'timeout' : 'network',
      },
      body: '',
      finalUrl: source?.url || '',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runJob(options = {}) {
  const env = options.env || process.env;
  const nowMs =
    typeof options.now === 'number' && Number.isFinite(options.now)
      ? options.now
      : typeof options.now === 'string' && Number.isFinite(Date.parse(options.now))
        ? Date.parse(options.now)
        : Date.now();
  const probeOnly = Boolean(options.probeOnly);
  const platformFilter = options.platform || 'all';
  const outPath = options.outPath || DEFAULT_OUT_PATH;
  const reportPath = probeOnly
    ? options.probeOutPath || DEFAULT_PROBE_PATH
    : options.reportPath || DEFAULT_REPORT_PATH;
  const timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  let config = options.config || null;
  if (!config) {
    try {
      config = await loadConfigFile(options.configPath || DEFAULT_CONFIG_PATH);
    } catch (err) {
      const report = {
        generated_at: new Date(nowMs).toISOString(),
        mode: probeOnly ? 'probe' : 'collect',
        exit_code: EXIT_CODES.CONFIG_ERROR,
        reason: `Không đọc được tệp cấu hình nguồn: ${err?.message || 'lỗi tệp'}`,
        overwrote_schedule: false,
        summary: {
          sources_total: 0,
          sources_ok: 0,
          sources_blocked_or_captcha: 0,
          sources_js_only: 0,
          candidates_parsed: 0,
          sessions_kept: 0,
          previous_active_sessions: 0,
          dropped_by_reason: {},
        },
        sources: [],
      };
      if (options.writeFiles !== false) {
        await writeJsonAtomic(reportPath, report);
      }
      return { exitCode: EXIT_CODES.CONFIG_ERROR, report, schedulePayload: null, overwroteSchedule: false };
    }
  }

  const baseSources =
    env?.JAYT_DISABLE_DEFAULT_WEB_SOURCES === '1'
      ? []
      : Array.isArray(config?.sources)
        ? config.sources
        : [];
  const allSources = [...baseSources, ...loadExtraSourcesFromEnv(env)].filter(
    (s) =>
      s &&
      s.enabled !== false &&
      typeof s.url === 'string' &&
      s.url.startsWith('https://') &&
      (platformFilter === 'all' || s.platform === platformFilter || s.platform === 'all')
  );

  if (allSources.length === 0) {
    const report = {
      generated_at: new Date(nowMs).toISOString(),
      mode: probeOnly ? 'probe' : 'collect',
      exit_code: EXIT_CODES.CONFIG_ERROR,
      reason: 'Không có nguồn công khai nào đang bật phù hợp phạm vi sàn đã chọn',
      overwrote_schedule: false,
      summary: {
        sources_total: 0,
        sources_ok: 0,
        sources_blocked_or_captcha: 0,
        sources_js_only: 0,
        candidates_parsed: 0,
        sessions_kept: 0,
        previous_active_sessions: 0,
        dropped_by_reason: {},
      },
      sources: [],
    };
    if (options.writeFiles !== false) {
      await writeJsonAtomic(reportPath, report);
    }
    return { exitCode: EXIT_CODES.CONFIG_ERROR, report, schedulePayload: null, overwroteSchedule: false };
  }

  const officialRegistry = Array.isArray(config?.officialRegistry) ? config.officialRegistry : [];
  const limits = config?.limits && typeof config.limits === 'object' ? config.limits : {};
  const linkConfig = options.linkConfig || buildLinkConfigFromEnv(env);

  const renderEnabled = options.render === true || (options.render !== false && isRenderEnabled(env));
  const renderTimeoutMs = Number.isFinite(options.renderTimeoutMs)
    ? options.renderTimeoutMs
    : DEFAULT_PAGE_TIMEOUT_MS;
  const maxRenderPages = Number.isFinite(options.maxRenderPages)
    ? options.maxRenderPages
    : DEFAULT_MAX_PAGES_PER_RUN;
  const createSession =
    typeof options.createRenderSession === 'function' ? options.createRenderSession : createRenderSession;
  let renderSession = options.renderSession || null;
  let ownsRenderSession = false;

  const sourceReports = [];
  const allCandidates = [];

  try {
    for (const source of allSources) {
      const fetched = await fetchSource(source, { fetchImpl, timeoutMs });
      if (!fetched.ok) {
        sourceReports.push({
          sourceId: source.id,
          platform: source.platform,
          parser: source.parser,
          url: source.url,
          httpStatus: fetched.httpStatus,
          status: fetched.classification.status,
          blockedReason: fetched.classification.reason,
          evidence: fetched.classification.evidence,
          latencyMs: fetched.latencyMs,
          itemsParsed: 0,
          itemsKept: 0,
        });
        continue;
      }

      const parsed = parseBySourceType(fetched.body, source, { now: nowMs, officialRegistry });
      let candidates = Array.isArray(parsed.candidates) ? parsed.candidates : [];
      let count = candidates.length;
      let httpStatus = fetched.httpStatus;
      let latencyMs = fetched.latencyMs;
      let evidence = fetched.classification.evidence;
      let finalStatus = SOURCE_STATUS.OK;
      let reason = '';
      let renderUsed = false;
      let renderStatus = null;
      let renderSource = null;

      if (parsed.parseError) {
        finalStatus = SOURCE_STATUS.HTTP_ERROR;
        reason = parsed.parseError;
      } else if (parsed.jsOnly) {
        finalStatus = SOURCE_STATUS.JS_ONLY;
        reason = 'Trang trả HTTP 200 nhưng tải dữ liệu bằng JS, không có lịch phiên trong HTML công khai';
      } else if (count === 0) {
        finalStatus = SOURCE_STATUS.EMPTY;
        reason = 'Đọc được trang công khai nhưng không thấy phiên live hợp lệ';
      }

      const isRenderableParser =
        source.parser === 'lazmall-html' || source.parser === 'tiktok-public-html';
      const needsRender =
        renderEnabled &&
        isRenderableParser &&
        !parsed.parseError &&
        (finalStatus === SOURCE_STATUS.JS_ONLY || finalStatus === SOURCE_STATUS.EMPTY);

      if (needsRender) {
        if (!renderSession) {
          renderSession = createSession({
            maxPages: maxRenderPages,
            pageTimeoutMs: renderTimeoutMs,
            env,
          });
          ownsRenderSession = true;
        }
        const rendered = await renderSession.renderPage(source.url, { pageTimeoutMs: renderTimeoutMs });
        latencyMs += Number.isFinite(rendered?.latencyMs) ? rendered.latencyMs : 0;
        renderStatus = rendered?.status || null;

        if (rendered?.status === RENDER_STATUS.BLOCKED || rendered?.blocked) {
          renderUsed = true;
          httpStatus = rendered.httpStatus || httpStatus;
          finalStatus =
            rendered.blockType === 'captcha' ? SOURCE_STATUS.CAPTCHA : SOURCE_STATUS.BLOCKED_IP;
          reason =
            rendered.reason || 'Gặp captcha hoặc yêu cầu đăng nhập khi dựng trang, dừng sạch không vượt';
          evidence = `render:blocked:${rendered.blockType || 'unknown'}`;
          candidates = [];
          count = 0;
        } else if (rendered?.status === RENDER_STATUS.TIMEOUT) {
          renderUsed = true;
          httpStatus = rendered.httpStatus || httpStatus;
          finalStatus = SOURCE_STATUS.NETWORK_ERROR;
          reason = rendered.reason || `Quá trần thời gian dựng trang (${renderTimeoutMs} ms)`;
          evidence = 'render:timeout';
          candidates = [];
          count = 0;
        } else if (rendered?.ok) {
          renderUsed = true;
          httpStatus = rendered.httpStatus || httpStatus;
          const jsonParsed = parseRenderedJsonResponses(rendered.jsonResponses, source, {
            now: nowMs,
            officialRegistry,
          });
          if (Array.isArray(jsonParsed.candidates) && jsonParsed.candidates.length > 0) {
            candidates = jsonParsed.candidates;
            count = candidates.length;
            finalStatus = SOURCE_STATUS.OK;
            reason = '';
            evidence = 'render:xhr-json';
            renderSource = 'xhr_json';
          } else {
            const domParsed = parseBySourceType(rendered.html, source, { now: nowMs, officialRegistry });
            const domCandidates = Array.isArray(domParsed.candidates) ? domParsed.candidates : [];
            if (domCandidates.length > 0) {
              candidates = domCandidates;
              count = domCandidates.length;
              finalStatus = SOURCE_STATUS.OK;
              reason = '';
              evidence = 'render:dom';
              renderSource = 'dom';
            } else if (domParsed.jsOnly) {
              finalStatus = SOURCE_STATUS.JS_ONLY;
              reason = 'Đã dựng trang bằng trình duyệt nhưng không bắt được JSON hay phiên live hợp lệ';
              evidence = 'render:js-only';
              renderSource = 'none';
            } else {
              finalStatus = SOURCE_STATUS.EMPTY;
              reason = 'Đã dựng trang bằng trình duyệt nhưng không thấy phiên live hợp lệ';
              evidence = 'render:empty';
              renderSource = 'none';
            }
          }
        } else {
          evidence = `render:${rendered?.status || 'fallback'}`;
          if (rendered?.reason) {
            reason = `${reason} (${rendered.reason})`;
          }
        }
      }

      if (finalStatus === SOURCE_STATUS.OK && candidates.length > 0) {
        allCandidates.push(...candidates);
      }

      sourceReports.push({
        sourceId: source.id,
        platform: source.platform,
        parser: source.parser,
        url: source.url,
        httpStatus,
        status: finalStatus,
        blockedReason: reason,
        evidence,
        latencyMs,
        itemsParsed: count,
        itemsKept: 0,
        ...(renderEnabled ? { renderUsed, renderStatus, renderSource } : {}),
      });
    }
  } finally {
    if (ownsRenderSession && renderSession && typeof renderSession.close === 'function') {
      await renderSession.close();
    }
  }

  const built = buildLiveSchedule(allCandidates, {
    now: nowMs,
    maxItems: Number.isInteger(limits.maxItems) ? limits.maxItems : MAX_LIVE_SCHEDULE_ITEMS,
    maxHorizonDays: typeof limits.maxHorizonDays === 'number' ? limits.maxHorizonDays : 7,
    defaultSessionDurationMs:
      typeof limits.defaultSessionDurationMinutes === 'number' && limits.defaultSessionDurationMinutes > 0
        ? limits.defaultSessionDurationMinutes * 60 * 1000
        : DEFAULT_SESSION_DURATION_MS,
    officialRegistry,
    linkConfig,
    requireJaytLink: !probeOnly,
  });

  for (const sr of sourceReports) {
    sr.itemsKept = built.liveSchedule.filter(
      (item) => item.source_id === sr.sourceId || item.source_id.startsWith(`${sr.sourceId}:`)
    ).length;
  }

  const previousItems = probeOnly ? [] : await readPreviousLiveSchedule(outPath);
  const safety = evaluatePublishSafety({
    nextItems: built.liveSchedule,
    previousItems,
    nowMs,
    sourceReports,
    minPreviousForGuard: Number.isInteger(limits.minPreviousForDropGuard) ? limits.minPreviousForDropGuard : 4,
    maxDropRatio: typeof limits.maxDropRatioOnSourceError === 'number' ? limits.maxDropRatioOnSourceError : 0.5,
    probeOnly,
  });

  const schedulePayload = {
    schema_version: 'liveSchedule.v1',
    generated_at: new Date(nowMs).toISOString(),
    platforms: platformFilter === 'all' ? ['lazada', 'tiktok'] : [platformFilter],
    count: built.liveSchedule.length,
    max_items: Number.isInteger(limits.maxItems) ? limits.maxItems : MAX_LIVE_SCHEDULE_ITEMS,
    liveSchedule: built.liveSchedule,
  };

  let overwroteSchedule = false;
  if (options.writeFiles !== false && safety.allowOverwrite) {
    await writeJsonAtomic(outPath, schedulePayload);
    overwroteSchedule = true;
  }

  const report = {
    generated_at: new Date(nowMs).toISOString(),
    mode: probeOnly ? 'probe' : 'collect',
    exit_code: safety.exitCode,
    reason: safety.reason,
    overwrote_schedule: overwroteSchedule,
    summary: {
      sources_total: sourceReports.length,
      sources_ok: sourceReports.filter((s) => s.status === SOURCE_STATUS.OK).length,
      sources_blocked_or_captcha: sourceReports.filter(
        (s) => s.status === SOURCE_STATUS.BLOCKED_IP || s.status === SOURCE_STATUS.CAPTCHA
      ).length,
      sources_js_only: sourceReports.filter((s) => s.status === SOURCE_STATUS.JS_ONLY).length,
      candidates_parsed: built.stats.inputCount,
      sessions_kept: built.stats.keptCount,
      previous_active_sessions: safety.activePreviousCount,
      dropped_by_reason: built.stats.droppedByReason,
    },
    sources: sourceReports,
  };

  if (options.writeFiles !== false) {
    await writeJsonAtomic(reportPath, report);
  }

  return {
    exitCode: safety.exitCode,
    report,
    schedulePayload,
    overwroteSchedule,
  };
}

async function main() {
  const cli = parseCliArgs(process.argv.slice(2));
  const result = await runJob(cli);
  for (const s of result.report.sources) {
    const note = s.blockedReason ? ` — ${s.blockedReason}` : '';
    console.log(
      `[M1] ${s.sourceId} (${s.platform}) | HTTP ${s.httpStatus} | ${s.status} | đọc ${s.itemsParsed} / giữ ${s.itemsKept} | ${s.latencyMs}ms${note}`
    );
  }
  console.log(
    `[M1] Kết quả (${result.report.mode}): giữ ${result.report.summary.sessions_kept} phiên | ghi đè=${result.overwroteSchedule} | mã thoát=${result.exitCode} | ${result.report.reason}`
  );
  process.exitCode = result.exitCode;
}

const isMainModule =
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  main().catch((err) => {
    console.error('[M1] Lỗi chạy máy lịch live LazMall và TikTok Official:', err?.message || String(err));
    process.exitCode = EXIT_CODES.ZERO_ROWS;
  });
}
