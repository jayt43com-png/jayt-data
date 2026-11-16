const money = value => Number.isSafeInteger(value) && value >= 0;
const median = sorted => {
 const middle = Math.floor(sorted.length / 2);
 return !sorted.length ? null : sorted.length % 2 ? sorted[middle] : sorted[middle - 1] + (sorted[middle] - sorted[middle - 1]) / 2;
};

// Consume marketplaceDeals results by platform, before downstream shelf filters.
// Missing platforms are unknown, not evidence of a zero-row source.
export function buildSourceHealthReport(results = {}, {now = Date.now()} = {}) {
 if (!results || typeof results !== 'object' || Array.isArray(results)) throw new TypeError('SOURCE_RESULTS_INVALID');
 const generated_at = new Date(now).toISOString();
 const sources = Object.entries(results).map(([platform, result]) => {
  if (!result || !Array.isArray(result.records) || !Array.isArray(result.held) || !Number.isSafeInteger(result.total) || result.total < 0) {
   throw new TypeError('SOURCE_RESULT_INVALID:' + platform);
  }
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
  return {platform, total: result.total, records: result.records.length, held: result.held.length,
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
  '| Sàn | Tổng dòng | Nhận | Giữ | Lý do giữ | Giá min / trung vị / max (đ) | Mẫu giá | Giảm niêm yết trung vị (%) | Mẫu giảm | Cờ |',
  '| --- | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | --- |'];
 for (const source of report.sources) {
  const reasons = Object.entries(source.held_by_reason).map(([reason, count]) => `${reason}: ${count}`).join('; ') || '—';
  lines.push('| ' + [source.platform, source.total, source.records, source.held, reasons,
   [source.price_vnd.min, source.price_vnd.median, source.price_vnd.max].map(number).join(' / '),
   source.price_vnd.count, number(source.discount_pct.median), source.discount_pct.count,
   source.flags.join(', ') || '—'].map(cell).join(' | ') + ' |');
 }
 if (!report.sources.length) lines.push('', 'Chưa có kết quả nguồn được cung cấp.');
 lines.push('', 'Tỷ lệ giảm chỉ so với giá niêm yết trong đầu vào, không xác nhận giá gốc hay phê duyệt nguồn.',
  'Giá thiếu hoặc sai kiểu không được thay bằng 0; cờ đơn vị chỉ là cảnh báo, không tự sửa giá.');
 return lines.join('\n') + '\n';
}

// The caller chooses artifact paths; this module performs no I/O or approval.
export function sourceHealthArtifacts(results, options) {
 const report = buildSourceHealthReport(results, options);
 return {json: JSON.stringify(report, null, 2) + '\n', markdown: sourceHealthMarkdown(report)};
}
