import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {d1Client} from './price-feed-job.mjs';
import {trafficDay} from '../lib/traffic.mjs';

const DAY = 86400000;
const tones = ['neutral', 'friendly', 'concise'];
const contexts = ['home', 'product', 'voucher', 'saved', 'shelf'];
const kinds = {copy_view: 'views', copy_tap: 'taps', go: 'go'};
const safeId = value => typeof value === 'string' && /^[\p{L}\p{N}_:. \-]{1,250}$/u.test(value);
export const metricId = (id, template, variant) => `${id}:m:${template}:v${variant}`;

export function aggregateCopyMetrics(rows, {now = Date.now()} = {}) {
 const first = trafficDay(now - 7 * DAY), end = trafficDay(now), groups = new Map();
 for (const row of rows) {
  if (!row || !safeId(row.copy_id) || !tones.includes(row.tone) || !contexts.includes(row.context) ||
   !Object.hasOwn(kinds, row.kind) || !/^\d{4}-\d{2}-\d{2}$/.test(row.day ?? '') ||
   !Number.isFinite(Date.parse(row.day)) || new Date(row.day).toISOString().slice(0, 10) !== row.day ||
   row.day < first || row.day >= end || !Number.isSafeInteger(row.total) || row.total <= 0) throw Error('COPY_METRICS_INVALID');
  const key = JSON.stringify([row.copy_id, row.tone]);
  const group = groups.get(key) ?? {copy_id: row.copy_id, tone: row.tone, views: 0, taps: 0, go: 0};
  group[kinds[row.kind]] += row.total;
  if (!Number.isSafeInteger(group[kinds[row.kind]])) throw Error('COPY_METRICS_OVERFLOW');
  groups.set(key, group);
 }
 return [...groups.values()].sort((a, b) => a.copy_id.localeCompare(b.copy_id) || a.tone.localeCompare(b.tone))
  .map(row => ({...row, rate: row.taps > 0 ? row.go / row.taps : null}));
}

// No inference from legacy IDs: each measured template alternative has its own ID.
export function rankCopyVariants(ids, metrics, tone = 'neutral') {
 const original = [...ids];
 if (!Array.isArray(metrics) || !tones.includes(tone) || new Set(ids).size !== ids.length) return original;
 const matches = ids.map(id => metrics.filter(row => row?.copy_id === id && row.tone === tone));
 if (matches.some(rows => rows.length !== 1)) return original;
 const rows = matches.map(rows => rows[0]);
 if (rows.some(row => !Number.isSafeInteger(row.views) || row.views < 200 ||
  !Number.isSafeInteger(row.taps) || row.taps <= 0 || row.taps > row.views ||
  !Number.isSafeInteger(row.go) || row.go < 0 || row.go > row.taps || row.rate !== row.go / row.taps)) return original;
 return original.sort((a, b) => rows[ids.indexOf(b)].rate - rows[ids.indexOf(a)].rate);
}

export function readCopyMetrics(file = 'state/copy-metrics.json', now = Date.now()) {
 try {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const age = now - Date.parse(data.observed_at);
  return data.source === 'D1:copy_daily' && data.status === 'READY' && age >= 0 && age < 8 * DAY &&
   Array.isArray(data.metrics) ? data.metrics : [];
 } catch { return []; }
}

// Live feed: replace any retained metrics with the weekly cache; stale or missing cache means daily rotation (no pinned variants or rewrites).
export function refreshCopyMetrics(input = {}, {file = 'state/copy-metrics.json', now = Date.now()} = {}) {
 const {copyVariants, copyRewrites, ...rest} = input ?? {};
 return {...rest, copyMetricsEnabled: true, copyMetrics: readCopyMetrics(file, now)};
}
export function copyMetricsReport(data) {
 const eligible = data.metrics.filter(row => row.views >= 200 && row.taps > 0 && row.go <= row.taps && row.taps <= row.views);
 const ordered = [...eligible].sort((a, b) => b.rate - a.rate || a.copy_id.localeCompare(b.copy_id));
 const list = rows => rows.length ? rows.map(row => `| ${row.copy_id} | ${row.tone} | ${row.views} | ${row.taps} | ${row.go} | ${(row.rate * 100).toFixed(2)}% |`).join('\n') : '| Không đủ 200 lượt xem | — | — | — | — | — |';
 return `# Câu chữ trong tuần\n\nNguồn: ${data.source}; giờ đọc: ${data.observed_at}. Kỳ: ${data.from} đến trước ${data.until} (UTC+7).\n` +
  `Trạng thái: ${data.status}. Tỉ lệ = go / copy_tap; không phải số người hay bằng chứng nhân quả.\n` +
  `Chỉ dùng số đếm ẩn danh copy_daily; không đọc copy_rate, phiên, IP, cookie hoặc URL.\n\n` +
  `## 5 câu tốt nhất\n| Mã câu | Giọng | Xem | Chạm | Sang sàn | Tỉ lệ |\n|---|---|---:|---:|---:|---:|\n${list(ordered.slice(0, 5))}\n\n` +
  `## 5 câu thấp nhất\n| Mã câu | Giọng | Xem | Chạm | Sang sàn | Tỉ lệ |\n|---|---|---:|---:|---:|---:|\n${list([...ordered].reverse().slice(0, 5))}\n\n` +
  `Giọng theo giờ: thiếu sự kiện có giờ; copy_daily chỉ lưu ngày, không kết luận giọng thắng theo giờ.\n` +
  `Mã cũ không phân biệt biến thể bị bỏ qua khi chọn khuôn. Thiếu bảng hoặc sự kiện: ${data.metrics.length ? 'không thay bằng số 0; chỉ so biến thể đủ mẫu' : 'NEEDS' + '_DATA'}.\n`;
}

export async function runCopyMetrics({query, now = Date.now(), execute = false,
 outputFile = 'state/copy-metrics.json', reportFile = process.env.GITHUB_STEP_SUMMARY} = {}) {
 if (!execute) return {status: 'DRY_RUN'};
 const from = trafficDay(now - 7 * DAY), until = trafficDay(now);
 const tables = (await query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'copy_daily'")).results;
 if (!Array.isArray(tables)) throw Error('COPY_METRICS_READ_FAILED');
 const rows = [];
 if (tables.length) {
  let cursor = ['', '', '', '', ''];
  for (;;) {
   const page = (await query(`SELECT day, kind, copy_id, tone, context, total FROM copy_daily
    WHERE day >= ? AND day < ? AND (day, kind, copy_id, tone, context) > (?, ?, ?, ?, ?)
    ORDER BY day, kind, copy_id, tone, context LIMIT 2000`, [from, until, ...cursor])).results;
   if (!Array.isArray(page) || page.length > 2000 || rows.length + page.length > 1000000) throw Error('COPY_METRICS_CAPACITY');
   rows.push(...page);
   if (page.length < 2000) break;
   const next = ['day', 'kind', 'copy_id', 'tone', 'context'].map(key => page.at(-1)[key]);
   if (JSON.stringify(next) === JSON.stringify(cursor)) throw Error('COPY_METRICS_CURSOR');
   cursor = next;
  }
 }
 const data = {source: 'D1:copy_daily', observed_at: new Date(now).toISOString(), from, until,
  status: rows.length ? 'READY' : 'EMPTY', metrics: aggregateCopyMetrics(rows, {now})};
 await mkdir(dirname(outputFile), {recursive: true});
 await writeFile(outputFile + '.tmp', JSON.stringify(data, null, 1) + '\n');
 await rename(outputFile + '.tmp', outputFile);
 if (reportFile) await writeFile(reportFile, copyMetricsReport(data));
 return data;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const args = process.argv.slice(2);
  if (args.length > 1 || args.some(arg => !['--execute', '--dry-run'].includes(arg))) throw Error('COPY_METRICS_ARGUMENT');
  let query;
  if (args.includes('--execute')) {
   const config = await readFile('wrangler.toml', 'utf8');
   query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1],
    CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN});
  }
  const data = await runCopyMetrics({query, execute: args.includes('--execute')});
  console.log('COPY_METRICS', data.status);
 } catch { console.error('COPY_METRICS_HELD'); process.exitCode = 1; }
}
