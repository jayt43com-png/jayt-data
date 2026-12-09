#!/usr/bin/env node
// Job cho jayt-data (chạy trên GitHub Actions hoặc kiểm tra cục bộ):
// - --dry-run: đọc snapshot phiên/kèo (nếu có), chạy evaluateWatches và báo cáo kết quả không gọi mạng.
// - --estimate: in bảng ước tính dòng D1 mỗi ngày ở 3 quy mô (100 / 1.000 / 5.000 khách).
// - --check-health: gọi endpoint /api/san/notify/health của Worker để báo LỖI nếu kênh vượt ngưỡng > 5%.
// - --prune-sql: in câu lệnh SQL dọn bản ghi cũ > 14 ngày để giữ D1 gọn.

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  evaluateWatches,
  estimateDailyD1Usage,
} from '../lib/san-notify-core.mjs';

function readJsonSafe(filePath, fallback) {
  if (!filePath) return fallback;
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function buildPruneSql(nowMs = Date.now(), retentionDays = 14) {
  const cutoffMs = Math.floor(nowMs - retentionDays * 24 * 60 * 60 * 1000);
  return [
    `DELETE FROM san_notify_log WHERE created_at < ${cutoffMs};`,
    `DELETE FROM san_tg_bind_token WHERE expires_at < ${Math.floor(nowMs)};`,
    `DELETE FROM san_watch WHERE status IN ('sent', 'unsubscribed') AND updated_at < ${cutoffMs};`,
  ].join('\n');
}

export async function runCli(argv = [], env = process.env) {
  const args = new Set(argv);
  const getArgValue = (prefix, fallback = '') => {
    const found = argv.find((a) => a.startsWith(prefix));
    return found ? found.slice(prefix.length) : fallback;
  };

  if (args.has('--prune-sql')) {
    const sql = buildPruneSql(Date.now(), 14);
    console.log(sql);
    return { exitCode: 0, sql };
  }

  if (args.has('--check-health')) {
    const healthUrl = getArgValue('--health-url=', env.SAN_NOTIFY_HEALTH_URL || '');
    if (!healthUrl) {
      const msg = { ok: true, skipped: true, reason: 'Chưa cấu hình SAN_NOTIFY_HEALTH_URL.' };
      console.log(JSON.stringify(msg, null, 2));
      return { exitCode: 0, result: msg };
    }
    const res = await fetch(healthUrl, { method: 'GET' });
    if (!res.ok) {
      console.error(`Kiem suc khoe kenh nhac that bai: HTTP ${res.status}`);
      return { exitCode: 1, status: res.status };
    }
    const body = await res.json();
    console.log(JSON.stringify(body, null, 2));
    const webpushPaused = Boolean(body?.channels?.webpush?.paused);
    const tgPaused = Boolean(body?.channels?.telegram?.paused);
    if (webpushPaused || tgPaused) {
      console.error('Canh bao: co kenh nhac dang bi tam tat do vuot nguong loi 5%.');
      return { exitCode: 1, result: body };
    }
    return { exitCode: 0, result: body };
  }

  // Mặc định: --dry-run (kèm --estimate)
  const itemsPath = getArgValue('--items=', path.join('state', 'out', 'san-items.json'));
  const watchesPath = getArgValue('--watches=', '');
  const itemsPayload = readJsonSafe(itemsPath, []);
  const items = Array.isArray(itemsPayload)
    ? itemsPayload
    : (Array.isArray(itemsPayload?.items) ? itemsPayload.items : []);
  const watches = readJsonSafe(watchesPath, []);

  const evaluation = evaluateWatches({
    items,
    watches: Array.isArray(watches) ? watches : [],
    nowMs: Date.now(),
  });

  const d1Scales = {
    users_100: estimateDailyD1Usage({ activeUsers: 100 }),
    users_1000: estimateDailyD1Usage({ activeUsers: 1000 }),
    users_5000: estimateDailyD1Usage({ activeUsers: 5000 }),
  };

  const report = {
    ok: true,
    mode: 'dry-run',
    checkedAt: new Date().toISOString(),
    itemsLoaded: items.length,
    stats: evaluation.stats,
    d1Estimate: d1Scales.users_1000,
    ...(args.has('--estimate') ? { d1Scales } : {}),
  };

  console.log(JSON.stringify(report, null, 2));
  return { exitCode: 0, result: report };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2)).then(({ exitCode }) => {
    process.exitCode = exitCode;
  }).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
}
