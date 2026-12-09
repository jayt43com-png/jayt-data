import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { formatVnIso } from './lib/san-an-uong/time-vn.mjs';
import {
  loadGateConfig,
  mergeGateConfig,
  evaluateDeal,
  rankDeals,
  sweepExpiredDeals,
} from './lib/san-an-uong/gate.mjs';
import { harvestSources, SOURCE_REGISTRY } from './lib/san-an-uong/sources-f1-f3.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_CONFIG_PATH = path.resolve(__dirname, '../config/san-gate.json');

export function parseCliArgs(argv = []) {
  const opts = {
    mode: 'full',
    outDir: path.resolve(process.cwd(), 'data/san-an-uong'),
    configPath: DEFAULT_CONFIG_PATH,
    previousPath: null,
    repoRoot: null,
    f1LocalFiles: null,
    telegramUrls: null,
    f3JsonApiUrls: null,
    now: null,
    preferredDistrict: null,
    dryRun: false,
    strictExit: false,
  };

  const appendListOpt = (prop, rawVal) => {
    const parts = String(rawVal || '')
      .split(/[\r\n,]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length === 0) return;
    if (!Array.isArray(opts[prop])) opts[prop] = [];
    for (const part of parts) {
      if (!opts[prop].includes(part)) opts[prop].push(part);
    }
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i] || '');
    if (!arg.startsWith('--')) continue;
    const eqIdx = arg.indexOf('=');
    const key = eqIdx >= 0 ? arg.slice(2, eqIdx) : arg.slice(2);
    const consumeVal = () => {
      if (eqIdx >= 0) return arg.slice(eqIdx + 1);
      i += 1;
      return argv[i];
    };

    if (key === 'mode') opts.mode = consumeVal();
    else if (key === 'out-dir') opts.outDir = path.resolve(consumeVal());
    else if (key === 'config') opts.configPath = path.resolve(consumeVal());
    else if (key === 'previous') opts.previousPath = path.resolve(consumeVal());
    else if (key === 'repo-root') {
      const val = consumeVal();
      if (val) opts.repoRoot = path.resolve(val);
    } else if (key === 'f1-files' || key === 'f1-file') appendListOpt('f1LocalFiles', consumeVal());
    else if (key === 'telegram-urls' || key === 'telegram-url') {
      appendListOpt('telegramUrls', consumeVal());
    } else if (key === 'f3-json-urls' || key === 'f3-json-url') {
      appendListOpt('f3JsonApiUrls', consumeVal());
    } else if (key === 'now') opts.now = consumeVal();
    else if (key === 'district') opts.preferredDistrict = consumeVal();
    else if (key === 'dry-run') opts.dryRun = true;
    else if (key === 'strict-exit') opts.strictExit = true;
  }

  return opts;
}

async function readJsonSafe(filePath) {
  if (!filePath) return null;
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export function buildGoMap(items = [], checkedAt = null) {
  const routes = {};
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || !item.goUrl || !item.destinationUrl) continue;
    routes[item.goUrl] = {
      id: item.id,
      brand: item.brand || null,
      destinationUrl: item.destinationUrl,
      sourceUrl: item.sourceUrl || null,
      expiresAt: item.expiresAt || null,
    };
  }
  return {
    schemaVersion: 1,
    checkedAt,
    routeCount: Object.keys(routes).length,
    routes,
  };
}

export function summarizeDeals(items = []) {
  const byType = {
    free_or_gift: 0,
    bogo: 0,
    discount_pct: 0,
    flat_price: 0,
  };
  let expiringSoon = 0;
  let stale = 0;

  for (const item of Array.isArray(items) ? items : []) {
    if (!item) continue;
    if (item.dealType && Object.prototype.hasOwnProperty.call(byType, item.dealType)) {
      byType[item.dealType] += 1;
    }
    if (item.needsRecheck) expiringSoon += 1;
    if (item.stale) stale += 1;
  }

  return { byType, expiringSoon, stale };
}

function buildRejectionHistogram(rejected = []) {
  const counts = {};
  for (const entry of rejected) {
    for (const reason of entry.reasons || []) {
      counts[reason] = (counts[reason] || 0) + 1;
    }
  }
  return counts;
}

export async function runSanAnUongJob(options = {}) {
  const mode = options.mode || 'full';
  if (mode !== 'full' && mode !== 'sweep') {
    throw new Error(`Chế độ không hợp lệ: ${mode} (chỉ hỗ trợ full hoặc sweep)`);
  }

  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error('Mốc thời gian now không hợp lệ');
  }
  const runAt = formatVnIso(nowDate);
  const outDir = options.outDir || path.resolve(process.cwd(), 'data/san-an-uong');
  const nowFilePath = path.join(outDir, 'san-an-uong-now.json');
  const reportFilePath = path.join(outDir, 'san-an-uong-report.json');
  const goMapFilePath = path.join(outDir, 'san-an-uong-go-map.json');
  const previousPath = options.previousPath || nowFilePath;
  const previousReportPath = options.previousReportPath || reportFilePath;

  let config;
  if (options.config) {
    config = mergeGateConfig(options.config);
  } else {
    const cfgPath = options.configPath || DEFAULT_CONFIG_PATH;
    try {
      config = await loadGateConfig(cfgPath);
    } catch {
      config = mergeGateConfig(null);
    }
  }
  const gateCfg = config.sanAnUong;

  const previousNow = await readJsonSafe(previousPath);
  const previousReport = await readJsonSafe(previousReportPath);
  const prevItems = Array.isArray(previousNow?.items) ? previousNow.items : [];

  // MODE SWEEP (F5 Soat han - 15 phut/lan, khong goi mang, luon go keo het han)
  if (mode === 'sweep') {
    const alerts = [];
    if (!previousNow) {
      alerts.push({
        code: 'NO_EXISTING_SNAPSHOT',
        message: 'Chưa có bản dữ liệu Săn ăn uống trước đó để soát hạn',
      });
    }

    const swept = sweepExpiredDeals(prevItems, { now: nowDate, config });
    const rankedActive = rankDeals(swept.active, {
      preferredDistrict: options.preferredDistrict,
    });
    const stats = summarizeDeals(rankedActive);

    if (swept.stale.length > 0) {
      alerts.push({
        code: 'STALE_ITEMS',
        count: swept.stale.length,
        message: `Có ${swept.stale.length} kèo quá ${gateCfg.maxAgeHours} giờ chưa đọc lại nguồn`,
      });
    }

    const nowPayload = {
      schemaVersion: 1,
      muc: 'an',
      mode: 'sweep',
      checkedAt: previousNow?.checkedAt || runAt,
      sweptAt: runAt,
      timezone: config.timezone,
      degraded: Boolean(previousNow?.degraded),
      publishBlocked: false,
      summary: {
        scanned: prevItems.length,
        passed: rankedActive.length,
        rejected: 0,
        published: rankedActive.length,
        expiredRemoved: swept.removedExpired.length,
        expiringSoon: stats.expiringSoon,
        stale: stats.stale,
        byType: stats.byType,
      },
      alerts,
      items: rankedActive,
    };

    const goMapPayload = buildGoMap(rankedActive, runAt);
    const reportPayload = {
      schemaVersion: 1,
      muc: 'an',
      mode: 'sweep',
      runAt,
      previousCount: prevItems.length,
      publishedCount: rankedActive.length,
      expiredRemovedCount: swept.removedExpired.length,
      expiredRemovedIds: swept.removedExpired.map((x) => x.id),
      expiringSoonIds: swept.expiringSoon.map((x) => x.id),
      staleIds: swept.stale.map((x) => x.id),
      alerts,
      sources: Array.isArray(previousReport?.sources) ? previousReport.sources : [],
    };

    if (!options.dryRun) {
      await fs.mkdir(outDir, { recursive: true });
      await fs.writeFile(nowFilePath, `${JSON.stringify(nowPayload, null, 2)}\n`, 'utf8');
      await fs.writeFile(reportFilePath, `${JSON.stringify(reportPayload, null, 2)}\n`, 'utf8');
      await fs.writeFile(goMapFilePath, `${JSON.stringify(goMapPayload, null, 2)}\n`, 'utf8');
    }

    return {
      nowPayload,
      reportPayload,
      goMapPayload,
      paths: { nowFilePath, reportFilePath, goMapFilePath },
    };
  }

  // MODE FULL (F1-F3 gom keo + F4 doc dieu kien + Cong 4 dieu + F5 soat han + chong roi >50%)
  const harvest = await harvestSources({
    fetchImpl: options.fetchImpl,
    readFileImpl: options.readFileImpl,
    sources: options.sources || SOURCE_REGISTRY,
    now: nowDate,
    timeoutMs: options.timeoutMs,
    env: options.env,
    repoRoot: options.repoRoot,
    f1LocalFiles: options.f1LocalFiles,
    telegramUrls: options.telegramUrls,
    f3JsonApiUrls: options.f3JsonApiUrls,
  });

  const extraRawDeals = Array.isArray(options.extraRawDeals) ? options.extraRawDeals : [];
  const allRawDeals = [...harvest.rawDeals, ...extraRawDeals];

  const seenIds = new Set();
  const passedDeals = [];
  const rejectedDeals = [];

  for (const raw of allRawDeals) {
    const res = evaluateDeal(raw, { config, now: nowDate });
    if (res.passed && res.deal) {
      if (seenIds.has(res.deal.id)) continue;
      seenIds.add(res.deal.id);
      passedDeals.push(res.deal);
    } else {
      rejectedDeals.push({
        sourceId: raw?.sourceId || 'unknown',
        title: raw?.title || '',
        sourceUrl: raw?.sourceUrl || '',
        reasons: res.reasons,
        copyViolations: res.copyViolations,
      });
    }
  }

  // F5 sweep ngay tren ket qua moi de dam bao 0 keo het han
  const freshSwept = sweepExpiredDeals(passedDeals, { now: nowDate, config });
  const freshRanked = rankDeals(freshSwept.active, {
    preferredDistrict: options.preferredDistrict,
  });

  const alerts = [];
  const prevSourceMap = new Map();
  if (Array.isArray(previousReport?.sources)) {
    for (const ps of previousReport.sources) {
      if (ps && ps.id) prevSourceMap.set(ps.id, ps);
    }
  }

  let activeSourceCount = 0;
  let healthySourceCount = 0;

  for (const sr of harvest.sourceReports) {
    if (sr.status === 'skipped_known_issue' || sr.status === 'skipped_missing_url') {
      continue;
    }
    activeSourceCount += 1;

    if (sr.status === 'ok') {
      healthySourceCount += 1;
      const prevSrc = prevSourceMap.get(sr.id);
      const prevRaw = Number(prevSrc?.rawCount || 0);
      if (prevRaw > 0 && sr.rawCount < prevRaw * (1 - gateCfg.sourceDropThresholdRatio)) {
        alerts.push({
          code: 'SOURCE_DROP_OVER_50PCT',
          sourceId: sr.id,
          previousCount: prevRaw,
          currentCount: sr.rawCount,
          message: `Nguồn ${sr.name} giảm từ ${prevRaw} xuống ${sr.rawCount} dòng (rơi quá 50%)`,
        });
      }
    } else {
      alerts.push({
        code: 'SOURCE_ERROR',
        sourceId: sr.id,
        status: sr.status,
        httpCode: sr.httpCode,
        message: `Nguồn ${sr.name} gặp lỗi trạng thái ${sr.status}`,
      });
    }
  }

  const prevCount = prevItems.length;
  const allActiveFailed = activeSourceCount > 0 && healthySourceCount === 0;
  const droppedOverHalf =
    prevCount > 0 && freshRanked.length < prevCount * (1 - gateCfg.dropThresholdRatio);

  if (allActiveFailed) {
    alerts.push({
      code: 'ALL_SOURCES_FAILED',
      message:
        'Tất cả nguồn hoạt động đều lỗi hoặc trả về 0 dòng, giữ bản tốt gần nhất sau khi gỡ kèo hết hạn',
    });
  }

  if (droppedOverHalf) {
    alerts.push({
      code: 'TOTAL_DROP_OVER_50PCT',
      previousCount: prevCount,
      currentCount: freshRanked.length,
      message: `Số kèo qua cổng giảm từ ${prevCount} xuống ${freshRanked.length} (rơi quá 50%), chặn đẩy bản lỗi và giữ bản tốt gần nhất sau khi gỡ kèo hết hạn`,
    });
  }

  const degraded = allActiveFailed || droppedOverHalf;
  const publishBlocked = degraded;

  let publishItems = freshRanked;
  let expiredRemoved = freshSwept.removedExpired;

  if (degraded) {
    // Muc 6.3: Nguon loi hoac roi >50% thi giu ban tot gan nhat, NHUNG van go keo da qua han.
    const fallbackSwept = sweepExpiredDeals(prevItems, { now: nowDate, config });
    publishItems = rankDeals(fallbackSwept.active, {
      preferredDistrict: options.preferredDistrict,
    });
    expiredRemoved = fallbackSwept.removedExpired;
  }

  const stats = summarizeDeals(publishItems);

  const nowPayload = {
    schemaVersion: 1,
    muc: 'an',
    mode: 'full',
    checkedAt: runAt,
    sweptAt: runAt,
    timezone: config.timezone,
    degraded,
    publishBlocked,
    summary: {
      scanned: allRawDeals.length,
      passed: freshRanked.length,
      rejected: rejectedDeals.length,
      published: publishItems.length,
      expiredRemoved: expiredRemoved.length,
      expiringSoon: stats.expiringSoon,
      stale: stats.stale,
      byType: stats.byType,
    },
    alerts,
    items: publishItems,
  };

  const goMapPayload = buildGoMap(publishItems, runAt);
  const reportPayload = {
    schemaVersion: 1,
    muc: 'an',
    mode: 'full',
    runAt,
    degraded,
    publishBlocked,
    previousCount: prevCount,
    scannedCount: allRawDeals.length,
    freshPassedCount: freshRanked.length,
    publishedCount: publishItems.length,
    rejectedCount: rejectedDeals.length,
    expiredRemovedCount: expiredRemoved.length,
    rejectionReasons: buildRejectionHistogram(rejectedDeals),
    rejectedSamples: rejectedDeals.slice(0, 30),
    expiredRemovedIds: expiredRemoved.map((x) => x.id),
    alerts,
    sources: harvest.sourceReports,
  };

  if (!options.dryRun) {
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(nowFilePath, `${JSON.stringify(nowPayload, null, 2)}\n`, 'utf8');
    await fs.writeFile(reportFilePath, `${JSON.stringify(reportPayload, null, 2)}\n`, 'utf8');
    await fs.writeFile(goMapFilePath, `${JSON.stringify(goMapPayload, null, 2)}\n`, 'utf8');
  }

  return {
    nowPayload,
    reportPayload,
    goMapPayload,
    paths: { nowFilePath, reportFilePath, goMapFilePath },
  };
}

const isDirectRun = (() => {
  if (!process.argv[1]) return false;
  try {
    return path.resolve(__filename) === path.resolve(process.argv[1]);
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  runSanAnUongJob(cliOpts)
    .then(({ nowPayload, reportPayload }) => {
      const summaryOut = {
        mode: nowPayload.mode,
        checkedAt: nowPayload.checkedAt,
        sweptAt: nowPayload.sweptAt,
        degraded: nowPayload.degraded,
        publishBlocked: nowPayload.publishBlocked,
        summary: nowPayload.summary,
        alertCount: nowPayload.alerts.length,
        alerts: nowPayload.alerts.map((a) => a.code),
        activeSourcesOk: (reportPayload.sources || []).filter((s) => s.status === 'ok').length,
      };
      console.log(JSON.stringify(summaryOut, null, 2));
      if (cliOpts.strictExit && nowPayload.alerts.length > 0) {
        process.exitCode = 1;
      }
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.stack || err.message : String(err));
      process.exitCode = 1;
    });
}
