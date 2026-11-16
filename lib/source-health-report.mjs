const median = values => {
 if (!values.length) return null;
 const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[mid] : sorted[mid - 1] + (sorted[mid] - sorted[mid - 1]) / 2;
};
const money = value => Number.isSafeInteger(value) && value >= 0;
const platforms = ['shopee', 'lazada', 'tiktok', 'tiki', 'cellphones'];
const canonical = platform => platform === 'tiktokshop' ? 'tiktok' : platform;
const entries = sources => {
 const normalized = Object.fromEntries(Object.entries(sources).map(([key, value]) => [canonical(key), value]));
 return [...Object.entries(normalized), ...platforms.filter(key => !Object.hasOwn(normalized, key)).map(key => [key, undefined])];
};
const healthCounts = (batch, records, held, now) => {
 let verified_deal_count = 0, missingSource = !batch || !Array.isArray(batch.records) || !Array.isArray(batch.held);
 const seen = new Set();
 for (const row of records) {
  const source = row?.source ?? row?.source_url;
  const sourced = typeof source === 'string' ? source.trim().length > 0 :
   source && typeof source === 'object' && typeof source.url === 'string' && source.url.trim().length > 0;
  const observed = typeof row?.observed_at === 'string' ? Date.parse(row.observed_at) : NaN;
  if (!sourced || !Number.isFinite(observed) || observed > now) { missingSource = true; continue; }
  const expires = typeof row.expires_at === 'string' ? Date.parse(row.expires_at) : NaN;
  if (row.status !== 'AVAILABLE' || typeof row.id !== 'string' || !row.id.trim() || seen.has(row.id) ||
   !money(row.price_vnd) || row.price_vnd === 0 || !money(row.listing_price_vnd) ||
   row.listing_price_vnd <= row.price_vnd || !(expires > now)) continue;
  seen.add(row.id);
  verified_deal_count++;
 }
 if (held.some(row => /SOURCE|PROVENANCE/.test(row?.reason))) missingSource = true;
 const present_count = records.length + held.length;
 return {present_count, verified_deal_count, junk_count: present_count - verified_deal_count,
  status: missingSource ? 'NO_SOURCE' : verified_deal_count > 0 ? 'OK' : 'NO_DEALS'};
};

// Input is keyed by source because held entries do not retain their platform.
export function sourceHealthReport(sources = {}, {now = Date.now()} = {}) {
 const result = [];
 for (const [source, batch] of entries(sources)) {
  const records = Array.isArray(batch?.records) ? batch.records : [];
  const held = Array.isArray(batch?.held) ? batch.held : [];
  const reasons = Object.create(null);
  for (const entry of held) {
   const reason = typeof entry?.reason === 'string' && entry.reason.trim() ? entry.reason : 'UNKNOWN_REASON';
   reasons[reason] = (reasons[reason] ?? 0) + 1;
  }
  const prices = records.map(row => row?.price_vnd).filter(money).sort((a, b) => a - b);
  const discounts = records.filter(row => money(row?.price_vnd) &&
   money(row.listing_price_vnd) && row.listing_price_vnd > 0 && row.price_vnd <= row.listing_price_vnd)
   .map(row => (1 - row.price_vnd / row.listing_price_vnd) * 100);
  const total = Number.isSafeInteger(batch?.total) && batch.total >= 0 ? batch.total : null;
  const max = prices.length ? prices[prices.length - 1] : null;
  result.push([source, {...healthCounts(batch, records, held, now), records: records.length, held: held.length, total, reasons: {...reasons},
   price: {min: prices.length ? prices[0] : null, median: median(prices), max},
   medianDiscountPercent: median(discounts), flags: [
    ...(max !== null && max < 1000 ? ['UNIT_SCALE_SUSPECT'] : []),
    ...(total === 0 ? ['SOURCE_ZERO'] : [])]}]);
 }
 return Object.fromEntries(result);
}

export function formatSourceHealthReport(report) {
 const json = JSON.stringify(report, null, 2);
 const lines = ['# Sức khỏe nguồn', '', '| Nguồn | Nhận | Giữ lại | Tổng | Giá min / trung vị / max | Giảm trung vị (%) | Lý do giữ lại | Cờ | Hiện diện | Deal đã kiểm | Rác | Trạng thái |', '| --- | ---: | ---: | ---: | --- | ---: | --- | --- | ---: | ---: | ---: | --- |'];
 const cell = value => String(value ?? '—').replace(/[&<>\\`|[\]]/g, char => `&#${char.codePointAt(0)};`).replace(/\r\n|[\r\n]/g, ' ');
 for (const [source, row] of Object.entries(report)) lines.push(`| ${cell(source)} | ${row.records} | ${row.held} | ${cell(row.total)} | ${cell(row.price.min)} / ${cell(row.price.median)} / ${cell(row.price.max)} | ${cell(row.medianDiscountPercent)} | ${cell(Object.entries(row.reasons).map(([reason, count]) => `${reason}: ${count}`).join(', ') || '—')} | ${cell(row.flags.join(', ') || '—')} | ${cell(row.present_count)} | ${cell(row.verified_deal_count)} | ${cell(row.junk_count)} | ${cell(row.status)} |`);
 if (!Object.values(report).some(row => row.total !== null)) lines.push('', 'Chưa có dữ liệu nguồn.');
 lines.push('', 'Thống kê không xác nhận giá gốc, không phê duyệt nguồn và không tự sửa giá.');
 return {json, markdown: lines.join('\n') + '\n'};
}

// Consume marketplaceDeals results by platform, before downstream shelf filters.
// Missing platforms carry NO_SOURCE; they are not evidence of a zero-row feed.
export function buildSourceHealthReport(results = {}, {now = Date.now()} = {}) {
 if (!results || typeof results !== 'object' || Array.isArray(results)) throw new TypeError('SOURCE_RESULTS_INVALID');
 const generated_at = new Date(now).toISOString();
 const sources = entries(results).map(([platform, supplied]) => {
  if (supplied !== undefined && (!supplied || !Array.isArray(supplied.records) || !Array.isArray(supplied.held) || !Number.isSafeInteger(supplied.total) || supplied.total < 0)) {
   throw new TypeError('SOURCE_RESULT_INVALID:' + platform);
  }
  if (supplied === undefined && Object.hasOwn(results, platform)) throw new TypeError('SOURCE_RESULT_INVALID:' + platform);
  const result = supplied ?? {records: [], held: [], total: null};
  const reasons = new Map(), prices = [], discounts = [];
  for (const row of result.held) {
   const reason = typeof row?.reason === 'string' && row.reason.trim() ? row.reason : 'UNKNOWN_REASON';
   reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  for (const row of result.records) {
   const price = row?.price_vnd, listing = row?.listing_price_vnd;
   // Zero is retained for diagnosis. Never rescale, coerce or invent a price.
   if (!money(price)) continue;
   prices.push(price);
   // Listing-relative feed diagnostic, not proof of an original price/discount.
   if (money(listing) && listing > 0 && listing >= price) discounts.push((listing - price) / listing * 100);
  }
  prices.sort((a, b) => a - b);
  discounts.sort((a, b) => a - b);
  const max = prices.at(-1) ?? null, flags = [];
  if (result.total === 0) flags.push('SOURCE_ZERO');
  if (max !== null && max < 1000) flags.push('UNIT_SCALE_SUSPECT');
  return {platform, ...healthCounts(supplied, result.records, result.held, now), total: result.total, records: result.records.length, held: result.held.length,
   held_by_reason: Object.fromEntries(reasons),
   price_vnd: {count: prices.length, min: prices[0] ?? null, median: median(prices), max},
   discount_pct: {count: discounts.length, median: median(discounts)}, flags};
 });
 return {schema: 'jayt-source-health-v1', generated_at, sources};
}

const cell = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
 .replace(/\\/g, '\\\\').replace(/[\r\n]+/g, ' ').replace(/([|`\[\]])/g, '\\$1');
const number = value => value === null ? '—' : String(value);

export function sourceHealthMarkdown(report) {
 const lines = ['# Sức khỏe nguồn deal', '', `Thời điểm lập báo cáo: ${cell(report.generated_at)}`, '',
  '| Sàn | Tổng dòng | Nhận | Giữ | Lý do giữ | Giá min / trung vị / max (đ) | Mẫu giá | Giảm niêm yết trung vị (%) | Mẫu giảm | Cờ | Hiện diện | Deal đã kiểm | Rác | Trạng thái |',
  '| --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | --- | ---: | ---: | ---: | --- |'];
 for (const source of report.sources) {
  const reasons = Object.entries(source.held_by_reason).map(([reason, count]) => `${reason}: ${count}`).join('; ') || '—';
  lines.push('| ' + [source.platform, source.total, source.records, source.held, reasons,
   [source.price_vnd.min, source.price_vnd.median, source.price_vnd.max].map(number).join(' / '),
   source.price_vnd.count, number(source.discount_pct.median), source.discount_pct.count,
   source.flags.join(', ') || '—', source.present_count, source.verified_deal_count, source.junk_count, source.status].map(cell).join(' | ') + ' |');
 }
 if (!report.sources.some(row => row.total !== null)) lines.push('', 'Chưa có kết quả nguồn được cung cấp.');
 lines.push('', 'Tỷ lệ giảm chỉ so với giá niêm yết trong đầu vào, không xác nhận giá gốc hay phê duyệt nguồn.',
  'Giá thiếu hoặc sai kiểu không được thay bằng 0; cờ đơn vị chỉ là cảnh báo, không tự sửa giá.');
 return lines.join('\n') + '\n';
}

// The caller chooses artifact paths; this module performs no I/O or approval.
export function sourceHealthArtifacts(results, options) {
 const report = buildSourceHealthReport(results, options);
 return {json: JSON.stringify(report, null, 2) + '\n', markdown: sourceHealthMarkdown(report)};
}

// Advisory only: the caller persists the previous report and decides where to show flags.
export function zeroDealBreaker(report, previous) {
 const rows = value => Array.isArray(value?.sources) ? Object.fromEntries(value.sources.map(row => [canonical(row.platform), row])) : value;
 const current = rows(report), before = rows(previous);
 return platforms.flatMap(platform => {
  const row = current && Object.hasOwn(current, platform) ? current[platform] : undefined;
  const prior = before && Object.hasOwn(before, platform) ? before[platform] : undefined;
  return row?.verified_deal_count === 0 && prior?.verified_deal_count === 0 ?
   [{platform, reason: row.status === 'NO_SOURCE' ? 'NO_SOURCE' : 'ZERO_VERIFIED_DEALS_TWO_RUNS'}] : [];
 });
}
