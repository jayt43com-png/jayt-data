import {readFile, writeFile} from 'node:fs/promises';
import {DatabaseSync} from 'node:sqlite';
import {pathToFileURL} from 'node:url';

const dimensions = ['merchant', 'industry', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content'];
const merchants = new Set(['shopee', 'tiktokshop', 'lazada', 'tikivn']);
const sources = new Set(['facebook', 'tiktok', 'zalo', 'google', 'instagram', 'telegram', 'direct', 'jayt']);
const media = new Set(['social', 'organic', 'cpc', 'referral', 'email', 'none']);
const industries = new Set(['dien-tu', 'gia-dung', 'lam-dep', 'thoi-trang', 'sach', 'an-uong', 'du-lich', 'khac']);
const missing = 'thiếu';
function need(value) { if (!value) throw Error('FUNNEL_INPUT_INVALID'); }
function validDay(day) {
 return typeof day === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(day)
  && Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
}
function count(value) { need(Number.isSafeInteger(value) && value >= 0); return value; }
function money(value) {
 need((typeof value === 'number' || typeof value === 'string') && /^\d+(?:\.\d{1,2})?$/.test(String(value)));
 const [whole, fraction = ''] = String(value).split('.');
 return count(Number(whole) * 100 + Number(fraction.padEnd(2, '0')));
}
function eventDay(time) {
 need(typeof time === 'string' && /(?:Z|[+-]\d{2}:\d{2})$/.test(time) && Number.isFinite(Date.parse(time)));
 return new Date(Date.parse(time) + 7 * 3600000).toISOString().slice(0, 10);
}

// Only public editorial codes may leave memory. Unregistered/raw UTM strings,
// URLs, customer fields and transaction identifiers are never stored or emitted.
function taxonomy(raw, articles) {
 let merchant = ({tiki: 'tikivn', tiktok: 'tiktokshop'})[raw.merchant] || raw.merchant;
 if (!merchants.has(merchant)) merchant = missing;
 const article = articles.find(item => item.utm_campaign === raw.utm_campaign && item.utm_content === raw.utm_content);
 return [merchant, industries.has(raw.industry) ? raw.industry : missing,
  sources.has(raw.utm_source) ? raw.utm_source : missing,
  media.has(raw.utm_medium) ? raw.utm_medium : missing,
  article?.utm_campaign ?? missing, article?.utm_content ?? missing];
}

function orderInput(source) {
 if (source.schema !== 'jayt-affiliate-report-v1') return source;
 need(source.source?.complete === true && source.source.contract_verified === true
  && source.status !== 'SOURCE_FAILED' && Array.isArray(source.merchants));
 const rows = [];
 for (const merchant of source.merchants) {
  need(Array.isArray(merchant.daily));
  for (const raw of merchant.daily) {
   // Existing report has no article/industry key and may not confirm currency.
   // Preserve known order counts, but never label unknown money units as VND.
   if (raw.orders === null) continue;
   rows.push({day: raw.day, merchant: merchant.merchant, orders: raw.orders,
    commission_vnd: source.currency === 'VND' ? raw.commission : null,
    confirmed_orders: raw.confirmed_orders,
    confirmed_commission_vnd: source.currency === 'VND' ? raw.confirmed_commission : null});
  }
 }
 return {schema: 'jayt-at-daily-v1', complete: true, currency: 'VND',
  from_day: source.window?.from_day, to_day: source.window?.to_day, rows};
}

export async function dailyFunnel(input, day) {
 need(validDay(day) && input?.schema === 'jayt-funnel-input-v1' && Array.isArray(input.click_events));
 need(Array.isArray(input.articles));
 // Codes are publisher campaign/post numbers, never visitor identifiers.
 for (const item of input.articles) {
  need(/^campaign-[1-9]\d{0,3}$/.test(item?.utm_campaign) && /^post-[1-9]\d{0,3}$/.test(item?.utm_content));
 }
 const db = new DatabaseSync(':memory:');
 try {
  const columns = dimensions.map(name => name + ' TEXT NOT NULL').join(', ');
  db.exec(`CREATE TABLE click_events (day TEXT NOT NULL, ${columns});
   CREATE TABLE accesstrade_daily (day TEXT NOT NULL, ${columns}, orders INTEGER NOT NULL,
    commission_minor INTEGER, confirmed_orders INTEGER, confirmed_commission_minor INTEGER);`);
  const click = db.prepare('INSERT INTO click_events VALUES (?, ?, ?, ?, ?, ?, ?)');
  for (const raw of input.click_events) {
   // Caller exports successful /go events only; other actions are excluded.
   need(raw && typeof raw === 'object');
   if (raw.event !== 'go' || raw.redirected !== true) continue;
   const date = eventDay(raw.created_at);
   if (date === day) click.run(date, ...taxonomy(raw, input.articles));
  }
  const order = db.prepare('INSERT INTO accesstrade_daily VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  let orderSource = 'thiếu';
  if (input.accesstrade !== undefined && input.accesstrade !== null) {
   const source = orderInput(input.accesstrade);
   need(source.schema === 'jayt-at-daily-v1' && source.complete === true && source.currency === 'VND'
    && Array.isArray(source.rows) && validDay(source.from_day) && validDay(source.to_day)
    && source.from_day <= source.to_day);
   orderSource = day >= source.from_day && day <= source.to_day ? 'AccessTrade' : missing;
   const seen = new Set();
   for (const raw of source.rows) {
    need(validDay(raw.day) && raw.day >= source.from_day && raw.day <= source.to_day);
    const dims = taxonomy(raw, input.articles);
    const key = JSON.stringify([raw.day, ...dims]);
    // One aggregate per key; reject duplicates rather than double-counting.
    need(!seen.has(key)); seen.add(key);
    const orders = count(raw.orders), commission = raw.commission_vnd == null ? null : money(raw.commission_vnd);
    const confirmed = raw.confirmed_orders == null ? null : count(raw.confirmed_orders);
    const confirmedMoney = raw.confirmed_commission_vnd == null ? null : money(raw.confirmed_commission_vnd);
    need(confirmed === null || confirmed <= orders);
    need(confirmedMoney === null || confirmed !== null && commission !== null && confirmedMoney <= commission);
    if (raw.day === day) order.run(day, ...dims, orders, commission, confirmed, confirmedMoney);
   }
  }
  const sql = await readFile(new URL('daily-funnel.sql', import.meta.url), 'utf8');
  const rows = db.prepare(sql).all({day}).map(raw => {
   const reasons = [];
   if (dimensions.some(key => raw[key] === missing)) reasons.push('DIMENSION_MISSING');
   if (raw.go_clicks === null) reasons.push('CLICK_DATA_MISSING');
   if (raw.orders === null) reasons.push('ORDER_DATA_MISSING');
   if (raw.commission_minor === null) reasons.push('COMMISSION_DATA_MISSING');
   if (raw.confirmed_orders === null || raw.confirmed_commission_minor === null) reasons.push('CONFIRMED_DATA_MISSING');
   for (const key of ['go_clicks', 'orders', 'commission_minor', 'confirmed_orders', 'confirmed_commission_minor']) {
    if (raw[key] !== null) count(raw[key]);
   }
   return {...Object.fromEntries(dimensions.map(key => [key, raw[key]])), go_clicks: raw.go_clicks,
    orders: raw.orders, commission_vnd: raw.commission_minor === null ? null : raw.commission_minor / 100,
    confirmed_orders: raw.confirmed_orders,
    confirmed_commission_vnd: raw.confirmed_commission_minor === null ? null : raw.confirmed_commission_minor / 100,
    attribution: dimensions.some(key => raw[key] === missing) || raw.go_clicks === null || raw.orders === null
     ? 'thiếu' : 'cùng khóa tổng hợp', missing: reasons};
  });
  return {schema: 'jayt-daily-funnel-v1', day, timezone: 'Asia/Ho_Chi_Minh', currency: 'VND',
   status: !rows.length || rows.some(row => row.missing.length) || orderSource === missing ? 'MISSING_DATA' : 'COMPLETE',
   order_source: orderSource, rows,
   notes: ['Ngày hoạt động tại Việt Nam; đơn theo ngày giao dịch, không phải đoàn hệ ngày bấm.',
    'Chỉ các nhóm đủ khóa mới có đối chiếu nguồn bài; nhóm thiếu khóa là tổng chưa quy nguồn, không phân bổ đoán.',
    'Null là thiếu; số 0 chỉ đến từ dòng tổng hợp nguồn có số 0 rõ ràng.',
    'Hoa hồng mọi trạng thái và hoa hồng xác nhận được tách riêng; không phải tiền đã nhận.'], d1_writes: 0};
 } finally { db.close(); }
}

export function funnelMarkdown(report) {
 const value = item => item === null ? missing : String(item);
 return [`# Phễu doanh thu ngày ${report.day}`, '',
  'Múi giờ Việt Nam · Đơn vị tiền: VND · Nguồn đơn: ' + report.order_source, '',
  '| Sàn | Ngành | UTM nguồn | UTM kênh | UTM chiến dịch | UTM bài | Bấm /go | Đơn | Hoa hồng | Đơn xác nhận | Hoa hồng xác nhận |',
  '| --- | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: |',
  ...report.rows.map(row => '| ' + [...dimensions.map(key => row[key]), row.go_clicks, row.orders,
   row.commission_vnd, row.confirmed_orders, row.confirmed_commission_vnd].map(value).join(' | ') + ' |'),
  ...(report.rows.length ? [] : ['Chưa có dữ liệu: thiếu.']), '', ...report.notes.map(note => '- ' + note), ''].join('\n');
}

// Explicit local file arguments; no transport, D1 binding or token reader.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
 try {
  need(process.argv.length === 5);
  const [, , inputPath, day, outputPrefix] = process.argv;
  const report = await dailyFunnel(JSON.parse(await readFile(inputPath, 'utf8')), day);
  await writeFile(outputPrefix + '.json', JSON.stringify(report, null, 2) + '\n', 'utf8');
  await writeFile(outputPrefix + '.md', funnelMarkdown(report), 'utf8');
  console.log(JSON.stringify({status: report.status, day, rows: report.rows.length}));
 } catch {
  console.error('FUNNEL_INPUT_OR_OUTPUT_INVALID'); process.exitCode = 1;
 }
}
