import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_M6_CONFIG,
  detectBlockedHttpResponse,
  matchWatchesAgainstPrices,
  mergeM6Config
} from '../lib/san-m6-watch-core.mjs';

export const EXIT_OK = 0;
export const EXIT_ERROR = 1;
export const EXIT_BLOCKED = 2;
export const EXIT_EMPTY_PRICES = 3;
export const EXIT_EMPTY_WATCHES = 4;

export class BlockedSourceError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = 'BlockedSourceError';
    this.details = details;
  }
}

export function loadM6Config(configPath = path.resolve('config/san-m6-config.json')) {
  try {
    if (configPath && fs.existsSync(configPath)) {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      return mergeM6Config(parsed);
    }
  } catch (err) {
    throw new Error(`Không đọc được tệp cấu hình ${configPath}: ${err.message}`);
  }
  return { ...DEFAULT_M6_CONFIG };
}

export function createCloudflareD1Client({
  accountId,
  databaseId,
  apiToken,
  fetchImpl = globalThis.fetch
}) {
  if (!accountId || !databaseId || !apiToken) {
    throw new Error('Thiếu biến môi trường Cloudflare D1 (CF_ACCOUNT_ID, CF_D1_DATABASE_ID, CF_API_TOKEN)');
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Môi trường chạy không hỗ trợ fetch');
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/d1/database/${encodeURIComponent(databaseId)}/query`;

  return {
    async query(sql, params = []) {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${apiToken}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({ sql, params })
      });

      const rawText = await response.text();
      const blockCheck = detectBlockedHttpResponse(response.status, rawText, response.headers);
      if (blockCheck.blocked) {
        throw new BlockedSourceError(blockCheck.reason, {
          status: response.status,
          source: 'cloudflare-d1-api'
        });
      }

      if (!response.ok) {
        throw new Error(`Lỗi gọi Cloudflare D1 API (HTTP ${response.status}): ${rawText.slice(0, 300)}`);
      }

      let payload;
      try {
        payload = JSON.parse(rawText);
      } catch {
        throw new Error('Cloudflare D1 API trả về dữ liệu không phải JSON hợp lệ');
      }

      if (!payload || payload.success !== true || !Array.isArray(payload.result) || !payload.result[0]) {
        const msg = payload?.errors?.map((e) => e.message).join('; ') || 'Phản hồi D1 không hợp lệ';
        throw new Error(`Truy vấn D1 thất bại: ${msg}`);
      }

      return payload.result[0];
    }
  };
}

function readPricesFromJsonFile(priceFile) {
  const raw = fs.readFileSync(priceFile, 'utf8');
  const parsed = JSON.parse(raw);
  if (Array.isArray(parsed)) return parsed;
  if (Array.isArray(parsed?.items)) return parsed.items;
  if (Array.isArray(parsed?.rows)) return parsed.rows;
  return [];
}

function writeSummaryFile(outFile, summary) {
  if (!outFile) return;
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
}

export async function runSanM6Job(options = {}) {
  const cfg = mergeM6Config(options.config);
  const nowDate = options.now instanceof Date ? options.now : new Date();
  const nowIso = nowDate.toISOString();
  const windowStartIso = new Date(nowDate.getTime() - cfg.priceWindowMinutes * 60 * 1000).toISOString();
  const dryRun = Boolean(options.dryRun);
  const failOnEmptyWatch = Boolean(options.failOnEmptyWatch);
  const logger = options.logger ?? console;
  const d1 = options.d1Client;

  if (!d1 || typeof d1.query !== 'function') {
    throw new Error('Thiếu d1Client hợp lệ để chạy job M6');
  }

  try {
    let rawPrices = [];
    if (options.priceFile) {
      rawPrices = readPricesFromJsonFile(options.priceFile);
    } else {
      const priceRes = await d1.query(
        // 10/12 TĐH: khớp cột bảng live_price của migrations/001_live_price_m2_m5.sql (shop, item, price, at).
        `SELECT id, session_id, platform, NULL AS item_key, shop AS shop_id, item AS item_id,
                NULL AS product_url, NULL AS live_url, price AS live_price, final_price,
                in_stock, NULL AS is_official, at AS observed_at
         FROM live_price
         WHERE at >= ?
         ORDER BY at DESC
         LIMIT ?`,
        [windowStartIso, cfg.maxPriceRowsPerRun]
      );
      rawPrices = Array.isArray(priceRes?.results) ? priceRes.results : [];
    }

    const watchRes = await d1.query(
      `SELECT id, device_id, platform, item_key, source_url, item_title,
              target_price, status, expires_at
       FROM san_watch
       WHERE status = 'watching'
       ORDER BY created_at ASC
       LIMIT ?`,
      [cfg.maxWatchRowsPerRun]
    );
    const rawWatches = Array.isArray(watchRes?.results) ? watchRes.results : [];

    const matched = matchWatchesAgainstPrices(rawWatches, rawPrices, {
      config: cfg,
      now: nowDate
    });

    if (matched.freshPriceCount === 0) {
      const summary = {
        run_at: nowIso,
        dry_run: dryRun,
        status: 'empty_prices',
        reason: `0 dòng giá live_price hợp lệ trong cửa sổ ${cfg.priceWindowMinutes} phút gần nhất`,
        counts: {
          prices_raw: rawPrices.length,
          prices_valid: matched.validPriceCount,
          prices_fresh: matched.freshPriceCount,
          watches_raw: rawWatches.length,
          watches_active: matched.activeWatchCount,
          expired_marked: 0,
          hits_detected: 0,
          hits_marked: 0
        },
        skipped_prices: matched.skippedPrices,
        hits: []
      };
      writeSummaryFile(options.outFile, summary);
      logger.error(`[M6] Dừng sạch (mã ${EXIT_EMPTY_PRICES}): ${summary.reason}`);
      return { exitCode: EXIT_EMPTY_PRICES, status: summary.status, summary };
    }

    if (matched.activeWatchCount === 0 && matched.expiredIds.length === 0 && failOnEmptyWatch) {
      const summary = {
        run_at: nowIso,
        dry_run: dryRun,
        status: 'empty_watches',
        reason: '0 mục canh đang chờ trong bảng san_watch',
        counts: {
          prices_raw: rawPrices.length,
          prices_valid: matched.validPriceCount,
          prices_fresh: matched.freshPriceCount,
          watches_raw: rawWatches.length,
          watches_active: 0,
          expired_marked: 0,
          hits_detected: 0,
          hits_marked: 0
        },
        skipped_prices: matched.skippedPrices,
        hits: []
      };
      writeSummaryFile(options.outFile, summary);
      logger.error(`[M6] Dừng sạch (mã ${EXIT_EMPTY_WATCHES}): ${summary.reason}`);
      return { exitCode: EXIT_EMPTY_WATCHES, status: summary.status, summary };
    }

    let expiredMarked = 0;
    let hitsMarked = 0;

    if (!dryRun) {
      if (matched.expiredIds.length > 0) {
        const expRes = await d1.query(
          `UPDATE san_watch
           SET status = 'expired', updated_at = ?
           WHERE status = 'watching' AND expires_at <= ?`,
          [nowIso, nowIso]
        );
        expiredMarked = Number(expRes?.meta?.changes ?? 0);
      }

      for (const hit of matched.hits) {
        const updRes = await d1.query(
          `UPDATE san_watch
           SET status = 'hit',
               matched_price = ?,
               matched_session_id = ?,
               matched_price_id = ?,
               matched_url = ?,
               matched_at = ?,
               updated_at = ?
           WHERE id = ? AND status = 'watching'`,
          [
            hit.matched_price,
            hit.matched_session_id,
            hit.matched_price_id,
            hit.matched_url,
            hit.matched_at,
            nowIso,
            hit.watch_id
          ]
        );
        hitsMarked += Number(updRes?.meta?.changes ?? 0);
      }
    }

    const summary = {
      run_at: nowIso,
      dry_run: dryRun,
      status: 'ok',
      counts: {
        prices_raw: rawPrices.length,
        prices_valid: matched.validPriceCount,
        prices_fresh: matched.freshPriceCount,
        watches_raw: rawWatches.length,
        watches_active: matched.activeWatchCount,
        expired_detected: matched.expiredIds.length,
        expired_marked: expiredMarked,
        hits_detected: matched.hits.length,
        hits_marked: hitsMarked
      },
      skipped_prices: matched.skippedPrices,
      hits: matched.hits
    };

    writeSummaryFile(options.outFile, summary);
    logger.log(
      `[M6] prices=${matched.freshPriceCount} watches=${matched.activeWatchCount} hits_detected=${matched.hits.length} hits_marked=${hitsMarked} expired_marked=${expiredMarked} dry_run=${dryRun}`
    );
    return { exitCode: EXIT_OK, status: 'ok', summary };
  } catch (err) {
    if (err instanceof BlockedSourceError) {
      const summary = {
        run_at: nowIso,
        dry_run: dryRun,
        status: 'blocked',
        reason: err.message,
        details: err.details,
        hits: []
      };
      writeSummaryFile(options.outFile, summary);
      logger.error(`[M6] Nguồn bị chặn IP hoặc captcha, dừng sạch không vượt chặn (mã ${EXIT_BLOCKED}): ${err.message}`);
      return { exitCode: EXIT_BLOCKED, status: 'blocked', summary };
    }
    throw err;
  }
}

async function main() {
  const cfg = loadM6Config(process.env.SAN_M6_CONFIG_FILE || path.resolve('config/san-m6-config.json'));
  const d1Client = createCloudflareD1Client({
    accountId: process.env.CF_ACCOUNT_ID,
    databaseId: process.env.CF_D1_DATABASE_ID,
    apiToken: process.env.CF_API_TOKEN
  });

  const result = await runSanM6Job({
    config: cfg,
    d1Client,
    priceFile: process.env.SAN_M6_PRICE_FILE || null,
    outFile: process.env.SAN_M6_OUT_FILE || path.resolve('state/out/san-m6-hits.json'),
    dryRun: process.env.SAN_M6_DRY_RUN === '1' || process.env.SAN_M6_DRY_RUN === 'true',
    failOnEmptyWatch: process.env.SAN_M6_FAIL_ON_EMPTY_WATCH === '1'
  });

  process.exit(result.exitCode);
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  main().catch((err) => {
    console.error('[M6] Lỗi thực thi:', err?.message || err);
    process.exit(EXIT_ERROR);
  });
}
