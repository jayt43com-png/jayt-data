import {mkdir, readFile, writeFile, rename} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {collectTransactions, reconcileTransactions, dayWindow, vnDay, ENDPOINT} from '../lib/at-transactions.mjs';

export const TRANSACTIONS_JOB = 'at-transactions';
const needs = ['V2-148: bản /v1/transactions thật đã xóa thông tin khách; xác nhận một dòng là một đơn, mã đơn, campaign, tiền VND và nghĩa trạng thái.',
 'V2-239: bản xuất /go thành công có aff_sid ngẫu nhiên duy nhất, created_at, merchant, industry, src và mã UTM bài công khai; bao phủ thời gian bấm trước ngày đơn.',
 'HOST: bộ cắm request đã xác thực và lịch hằng ngày; đối soát hợp đồng giả định bằng dữ liệu thật trước khi dùng số vận hành.'];
export const transactionDay = now => vnDay(now - 86400000);

export async function buildTransactionsReport(input = {}, {day = input.day, now = Date.now(), request, sleep} = {}) {
 dayWindow(day);
 const base = {schema: 'jayt-at-transactions-report-v1', item: 'V2-258', day,
  generated_at: new Date(now).toISOString(), timezone: 'Asia/Ho_Chi_Minh', mode: 'DRY_RUN',
  internal_only: true, fixtureOnly: input.fixtureOnly === true, currency: 'VND', d1_writes: 0,
  contract: 'ASSUMED', status: 'NEEDS_DATA', needs_data: needs,
  source: {endpoint: ENDPOINT, complete: false, pages: null, calls: 0}, transactions: [], totals: null,
  rows: [], reconciliation: null, funnel_input: null};
 if (input.day && input.day !== day) return {...base, needs_data: [`V2-258: cần bản chụp giao dịch đúng ngày ${day}; bản hiện có khác ngày.`, ...needs]};
 if (!request && !Array.isArray(input.responses)) return base;
 if (!request && input.schema !== 'jayt-at-transactions-input-v1') throw Error('AT_INPUT_INVALID');
 let index = 0;
 const replay = async ({page}) => {
  const response = input.responses[index++];
  if (!response || response.page !== page) throw Error('SNAPSHOT_MISSING');
  return response;
 };
 const feed = await collectTransactions({day, request: request ?? replay, sleep: sleep ?? (request ? undefined : async () => {})});
 if (!request && index !== input.responses.length) throw Error('AT_UNUSED_RESPONSES');
 const reconciled = reconcileTransactions(feed, {day, click_events: input.click_events, articles: input.articles});
 return {...base, source: {endpoint: ENDPOINT, complete: true, pages: feed.pages, calls: feed.calls,
  duplicates: feed.duplicates, window: feed.window}, transactions: feed.transactions, ...reconciled};
}

export function transactionsMarkdown(report) {
 const labels = {pending: 'Chờ', approved: 'Duyệt', cancelled: 'Hủy'};
 const lines = [`# Đối soát đơn AccessTrade ngày ${report.day}`, '',
  'Nội bộ OPC. GIẢ ĐỊNH hợp đồng; NEEDS_DATA. Số từ fixture chỉ dùng kiểm thử, không phải doanh thu thật.',
  'Đơn theo ngày Việt Nam, không phải đoàn hệ ngày bấm. Hoa hồng duyệt chưa phải tiền đã nhận.', '',
  '| Trạng thái | Đơn | Giá trị VND | Hoa hồng VND |', '| --- | ---: | ---: | ---: |'];
 if (report.totals) for (const [status, value] of Object.entries(report.totals)) {
  lines.push(`| ${labels[status]} | ${value.orders} | ${value.order_value_minor / 100} | ${value.commission_minor / 100} |`);
 }
 else lines.push('| Thiếu dữ liệu | thiếu | thiếu | thiếu |');
 lines.push('', `Khớp aff_sid: ${report.reconciliation?.match_rate == null ? 'thiếu' : (report.reconciliation.match_rate * 100).toFixed(2) + '%'}.`,
  `Độ trễ trung bình bấm → đơn (giây): ${report.reconciliation?.latency.mean_seconds ?? 'thiếu'}.`, '',
  '| Sàn | Ngành | Khối | Bài | Bấm trong ngày | Đơn chờ | Đơn duyệt | Đơn hủy | Đơn khớp |',
  '| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |');
 for (const row of report.rows) lines.push('| ' + [row.merchant, row.industry, row.src, row.utm_content,
  row.go_clicks, row.pending.orders, row.approved.orders, row.cancelled.orders, row.matched_orders].map(value => value ?? 'thiếu').join(' | ') + ' |');
 lines.push('', 'Thiếu khóa nối được giữ riêng, không đoán nguồn bài. Tổng hoa hồng trong đầu vào V2-227 gồm mọi trạng thái; xem các cột chờ/duyệt/hủy ở báo cáo này.',
  'Tỉ lệ khớp dùng tất cả đơn làm mẫu số; không có dữ liệu click thì tỉ lệ là thiếu.', '', ...needs.map(value => '- NEEDS_DATA: ' + value), '');
 return lines.join('\n');
}

async function optional(file) {
 try { return JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, '')); }
 catch (error) { if (error.code === 'ENOENT') return null; throw Error('AT_INPUT_INVALID'); }
}
async function atomic(file, content) {
 await mkdir(dirname(file), {recursive: true});
 await writeFile(file + '.tmp', content, 'utf8'); await rename(file + '.tmp', file);
}

// Only one completed daily snapshot is consumed; missing input can be supplied later.
// A fixture run never suppresses a subsequent non-fixture run for the same day.
export async function runTransactionsJob({input, inputFile, day, now = Date.now(),
 outputDir = 'state/at-transactions', statusFile = 'state/V2-258.status.json'} = {}) {
 const bundle = input ?? await optional(inputFile ?? 'state/inbox/at-transactions.json') ?? {};
 day ??= bundle.day ?? transactionDay(now);
 dayWindow(day);
 const previous = await optional(statusFile);
 if (previous?.last_complete_day === day && previous.fixtureOnly === (bundle.fixtureOnly === true)) {
  return {...previous, skipped: 'ALREADY_RAN_TODAY'};
 }
 const report = await buildTransactionsReport(bundle, {day, now});
 const prefix = join(outputDir, day);
 await atomic(prefix + '.json', JSON.stringify(report, null, 2) + '\n');
 await atomic(prefix + '.md', transactionsMarkdown(report));
 const status = {item: 'V2-258', status: 'NEEDS_DATA', implementation: 'DONE_M1_M4_OFFLINE',
  day, last_complete_day: report.source.complete && Array.isArray(bundle.click_events) ? day : null, fixtureOnly: report.fixtureOnly,
  mode: 'DRY_RUN', internal_only: true, schedule: {interval_hours: 24, timezone: 'Asia/Ho_Chi_Minh', day: 'previous_completed_day'},
  source_complete: report.source.complete, needs_data: report.needs_data, contract: 'ASSUMED',
  report_json: prefix + '.json', report_markdown: prefix + '.md', d1_writes: 0};
 await atomic(statusFile, JSON.stringify(status, null, 2) + '\n');
 return status;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  const options = {}, keys = {'--input': 'inputFile', '--day': 'day', '--output-dir': 'outputDir', '--status-file': 'statusFile'};
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
   if (args[i] === '--dry-run') continue;
   const key = keys[args[i]], value = args[++i];
   if (!key || !value || value.startsWith('--') || Object.hasOwn(options, key)) throw Error('AT_ARGUMENT_INVALID');
   options[key] = value;
  }
  const status = await runTransactionsJob(options);
  process.stdout.write(JSON.stringify({status: status.status, day: status.day, mode: status.mode, skipped: status.skipped}) + '\n');
 } catch { process.stderr.write('AT_TRANSACTIONS_JOB_FAILED\n'); process.exitCode = 1; }
}
