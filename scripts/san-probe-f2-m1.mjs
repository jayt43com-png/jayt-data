import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  SOURCE_REGISTRY,
  detectBlockOrCaptcha,
  harvestSources,
} from './lib/san-an-uong/sources-f1-f3.mjs';
import {
  parseBySourceType,
  parseRenderedJsonResponses,
} from './lib/live-source-parsers.mjs';
import {
  DEFAULT_MAX_PAGES_PER_RUN,
  DEFAULT_PAGE_TIMEOUT_MS,
  RENDER_STATUS,
  createRenderSession,
  isRenderEnabled,
} from './lib/san-render.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_M1_CONFIG_PATH = path.resolve(__dirname, '../config/san-live-sources-m1.json');

function parseCliArgs(argv = []) {
  const args = {
    outPath: '',
    render: undefined,
    dataRoot: '',
    m1ConfigPath: DEFAULT_M1_CONFIG_PATH,
  };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === '--out' && argv[i + 1]) {
      args.outPath = argv[++i];
    } else if (token === '--data-root' && argv[i + 1]) {
      args.dataRoot = argv[++i];
    } else if (token === '--m1-config' && argv[i + 1]) {
      args.m1ConfigPath = argv[++i];
    } else if (token === '--render') {
      args.render = true;
    } else if (token === '--no-render') {
      args.render = false;
    }
  }
  return args;
}

function buildExtraM1Candidates(rawList) {
  if (typeof rawList !== 'string' || !rawList.trim()) return [];
  const urls = rawList
    .split(/[\s,;]+/)
    .map((item) => item.trim())
    .filter((item) => /^https?:\/\//i.test(item));
  const out = [];
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    let platform = 'all';
    let parser = 'public-json-feed';
    let skipRender = false;
    try {
      const host = new URL(url).hostname.toLowerCase();
      if (host === 't.me' || host === 'telegram.me') {
        parser = 'telegram-public';
        skipRender = true;
      } else if (host.includes('lazada')) {
        platform = 'lazada';
        parser = 'lazmall-html';
      } else if (host.includes('tiktok')) {
        platform = 'tiktok';
        parser = 'tiktok-public-html';
      }
    } catch {
      continue;
    }
    out.push({
      id: `probe-extra-${i + 1}`,
      name: `Nguồn M1 bổ sung ${i + 1}`,
      platform,
      parser,
      officialScope: false,
      skipRender,
      url,
    });
  }
  return out;
}

export async function probeM1Candidates(candidates, options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : 15000;
  const env = options.env || process.env;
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

  const list = Array.isArray(candidates) ? candidates : [];
  const results = [];

  try {
    for (const candidate of list) {
      if (!candidate || typeof candidate !== 'object' || !candidate.url) continue;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetchImpl(candidate.url, {
          method: 'GET',
          headers: {
            'user-agent': 'JayT-SanLive-Probe/1.0 (+https://jayt43.com/san; public-schedule-probe)',
            accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
            'accept-language': 'vi-VN,vi;q=0.9,en;q=0.5',
          },
          signal: controller.signal,
        });
        const httpCode = Number(res?.status || 0);
        const body = typeof res?.text === 'function' ? await res.text() : '';
        clearTimeout(timer);

        const blockCheck = detectBlockOrCaptcha(httpCode, body);
        if (blockCheck.blocked) {
          results.push({
            id: candidate.id,
            name: candidate.name || candidate.id,
            platform: candidate.platform || 'unknown',
            url: candidate.url,
            httpCode,
            status: blockCheck.reason,
            liveCount: 0,
            renderUsed: false,
            note: 'Dừng đọc nguồn theo quy tắc không vượt chặn hay captcha',
          });
          continue;
        }

        const parsedStatic = parseBySourceType(body, candidate, { now: options.now }) || {
          candidates: [],
          jsOnly: false,
        };
        let liveCount = Array.isArray(parsedStatic.candidates) ? parsedStatic.candidates.length : 0;
        let status = liveCount > 0 ? 'ok' : parsedStatic.jsOnly ? 'js_only_empty' : 'empty_200';
        let renderUsed = false;
        let renderSource = null;
        let note = parsedStatic.parseError || '';

        if (liveCount === 0 && renderEnabled && candidate.skipRender !== true) {
          if (!renderSession) {
            renderSession = createSession({
              maxPages: maxRenderPages,
              pageTimeoutMs: renderTimeoutMs,
              env,
            });
            ownsRenderSession = true;
          }
          const rendered = await renderSession.renderPage(candidate.url, { pageTimeoutMs: renderTimeoutMs });
          if (rendered?.status === RENDER_STATUS.BLOCKED || rendered?.blocked) {
            renderUsed = true;
            status = 'blocked';
            note = rendered.reason || 'Gặp captcha hoặc yêu cầu đăng nhập khi dựng trang';
          } else if (rendered?.status === RENDER_STATUS.TIMEOUT) {
            renderUsed = true;
            status = 'render_timeout';
            note = rendered.reason || `Quá trần thời gian dựng trang (${renderTimeoutMs} ms)`;
          } else if (rendered?.ok) {
            renderUsed = true;
            const fromJson = parseRenderedJsonResponses(rendered.jsonResponses, candidate, {
              now: options.now,
            });
            if (Array.isArray(fromJson.candidates) && fromJson.candidates.length > 0) {
              liveCount = fromJson.candidates.length;
              status = 'ok';
              renderSource = 'xhr_json';
            } else {
              const fromDom = parseBySourceType(rendered.html || '', candidate, { now: options.now });
              liveCount = Array.isArray(fromDom.candidates) ? fromDom.candidates.length : 0;
              status = liveCount > 0 ? 'ok' : 'empty_after_render';
              renderSource = liveCount > 0 ? 'dom' : 'none';
            }
          }
        }

        results.push({
          id: candidate.id,
          name: candidate.name || candidate.id,
          platform: candidate.platform || 'unknown',
          url: candidate.url,
          httpCode,
          status,
          liveCount,
          jsOnly: Boolean(parsedStatic.jsOnly),
          renderUsed,
          ...(renderSource ? { renderSource } : {}),
          ...(note ? { note } : {}),
        });
      } catch (err) {
        results.push({
          id: candidate.id,
          name: candidate.name || candidate.id,
          platform: candidate.platform || 'unknown',
          url: candidate.url,
          httpCode: null,
          status: 'fetch_error',
          liveCount: 0,
          renderUsed: false,
          note: err instanceof Error ? err.message : String(err),
        });
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    if (ownsRenderSession && renderSession && typeof renderSession.close === 'function') {
      await renderSession.close();
    }
  }

  return results;
}

async function loadM1Config(configPath) {
  try {
    const raw = await fs.readFile(configPath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return {
      primarySource: 'shopee-live-api',
      m1ProbeCandidates: [],
    };
  }
}

export async function probeF2AndM1(options = {}) {
  const env = options.env || process.env;
  const nowDate = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const dataRoot = options.dataRoot || env.SAN_DATA_ROOT || process.cwd();

  const sanResult = await harvestSources({
    fetchImpl: options.fetchImpl,
    now: nowDate,
    timeoutMs: options.timeoutMs,
    env,
    sources: Array.isArray(options.sources) ? options.sources : SOURCE_REGISTRY,
    render: options.render,
    renderTimeoutMs: options.renderTimeoutMs,
    maxRenderPages: options.maxRenderPages,
    renderSession: options.renderSession,
    createRenderSession: options.createRenderSession,
    dataRoot,
    localDealsFile: options.localDealsFile,
    localFiles: options.localFiles,
    fsImpl: options.fsImpl,
  });

  const m1Config =
    options.m1Config || (await loadM1Config(options.m1ConfigPath || DEFAULT_M1_CONFIG_PATH));
  const extraTelegram = buildExtraM1Candidates(env.M1_TELEGRAM_LIVE_URLS || '');
  const extraUrls = buildExtraM1Candidates(env.M1_EXTRA_PROBE_URLS || '');
  const allM1Candidates = [
    ...(Array.isArray(m1Config?.m1ProbeCandidates) ? m1Config.m1ProbeCandidates : []),
    ...extraTelegram,
    ...extraUrls,
  ];

  const m1Results = await probeM1Candidates(allM1Candidates, {
    fetchImpl: options.fetchImpl,
    timeoutMs: options.timeoutMs,
    env,
    now: nowDate,
    render: options.render,
    renderTimeoutMs: options.renderTimeoutMs,
    maxRenderPages: options.maxRenderPages,
    renderSession: options.renderSession,
    createRenderSession: options.createRenderSession,
  });

  const nonShopeeLiveTotal = m1Results
    .filter((item) => item.platform === 'lazada' || item.platform === 'tiktok')
    .reduce((sum, item) => sum + (Number(item.liveCount) || 0), 0);

  const m1Decision =
    nonShopeeLiveTotal > 0
      ? `Tìm thấy ${nonShopeeLiveTotal} phiên live công khai từ Lazada hoặc TikTok; tiếp tục đối chiếu gian chính hãng và giữ Shopee Live API làm nguồn chính.`
      : 'Không có URL công khai ổn định cho lịch LazLive hoặc TikTok Live từ IP chạy máy; giữ Shopee Live API làm nguồn chính và Telegram công khai làm nguồn phụ khi cấu hình.';

  return {
    checkedAt: sanResult.checkedAt,
    sanAnUong: {
      totalRawDeals: sanResult.rawDeals.length,
      sourceReports: sanResult.sourceReports,
      rawDealsSample: sanResult.rawDeals.slice(0, 10).map((d) => ({
        sourceId: d.sourceId,
        machine: d.machine,
        brand: d.brand,
        title: d.title,
        destinationUrl: d.destinationUrl,
      })),
    },
    m1Live: {
      primarySource: m1Config?.primarySource || 'shopee-live-api',
      nonShopeeLiveTotal,
      decision: m1Decision,
      probeResults: m1Results,
    },
  };
}

export function formatProbeMarkdown(report) {
  if (!report || typeof report !== 'object') return 'Không có dữ liệu báo cáo dò nguồn.';
  const lines = [];
  lines.push(`# Báo cáo dò nguồn thật Săn ăn uống (F1-F3) và M1 (${report.checkedAt || ''})`);
  lines.push('');
  lines.push(`Tổng số kèo thô Săn ăn uống: ${report.sanAnUong?.totalRawDeals ?? 0}`);
  lines.push('');
  lines.push('## Săn ăn uống (F1, F2, F3)');
  lines.push('| Nguồn | Máy | Trạng thái | Mã HTTP | Số kèo | URL đã thử / Tệp khớp |');
  lines.push('|---|---|---|---|---|---|');

  const reports = Array.isArray(report.sanAnUong?.sourceReports) ? report.sanAnUong.sourceReports : [];
  for (const r of reports) {
    const tried =
      Array.isArray(r.triedUrls) && r.triedUrls.length > 0
        ? r.triedUrls.map((t) => `${t.url} (${t.httpCode ?? 'lỗi'}:${t.status})`).join('; ')
        : Array.isArray(r.matchedFiles) && r.matchedFiles.length > 0
          ? r.matchedFiles.join(', ')
          : r.url || r.knownIssue || r.note || '-';
    lines.push(
      `| ${r.name || r.id} | ${r.machine || '-'} | ${r.status || '-'} | ${r.httpCode ?? '-'} | ${r.rawCount ?? 0} | ${tried} |`
    );
  }

  lines.push('');
  lines.push('## M1 Lịch Live (LazLive, TikTok Live, Shopee)');
  lines.push(`Nguồn chính: ${report.m1Live?.primarySource || 'shopee-live-api'}`);
  lines.push(`Kết luận: ${report.m1Live?.decision || ''}`);
  lines.push('');
  lines.push('| Nguồn | Sàn | Trạng thái | Mã HTTP | Số phiên | URL |');
  lines.push('|---|---|---|---|---|---|');

  const m1List = Array.isArray(report.m1Live?.probeResults) ? report.m1Live.probeResults : [];
  for (const m of m1List) {
    lines.push(
      `| ${m.name || m.id} | ${m.platform || '-'} | ${m.status || '-'} | ${m.httpCode ?? '-'} | ${m.liveCount ?? 0} | ${m.url || '-'} |`
    );
  }

  return lines.join('\n');
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  const report = await probeF2AndM1({
    render: args.render,
    dataRoot: args.dataRoot || undefined,
    m1ConfigPath: args.m1ConfigPath,
  });
  const markdown = formatProbeMarkdown(report);

  if (args.outPath) {
    const absOut = path.resolve(args.outPath);
    await fs.mkdir(path.dirname(absOut), { recursive: true });
    await fs.writeFile(absOut, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    await fs.appendFile(process.env.GITHUB_STEP_SUMMARY, `${markdown}\n`, 'utf8');
  }

  process.stdout.write(`${markdown}\n`);
}

const isDirectRun =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  main().catch((err) => {
    process.stderr.write(`Lỗi chạy máy dò nguồn thật: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
