const median = values => {
 if (!values.length) return null;
 const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[mid] : sorted[mid - 1] + (sorted[mid] - sorted[mid - 1]) / 2;
};
const money = value => Number.isSafeInteger(value) && value >= 0;

// Input is keyed by source because held entries do not retain their platform.
export function sourceHealthReport(sources = {}) {
 const result = [];
 for (const [source, batch] of Object.entries(sources)) {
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
  result.push([source, {records: records.length, held: held.length, total, reasons: {...reasons},
   price: {min: prices.length ? prices[0] : null, median: median(prices), max},
   medianDiscountPercent: median(discounts), flags: [
    ...(max !== null && max < 1000 ? ['UNIT_SCALE_SUSPECT'] : []),
    ...(total === 0 ? ['SOURCE_ZERO'] : [])]}]);
 }
 return Object.fromEntries(result);
}

export function formatSourceHealthReport(report) {
 const json = JSON.stringify(report, null, 2);
 const lines = ['# Sức khỏe nguồn', '', '| Nguồn | Nhận | Giữ lại | Tổng | Giá min / trung vị / max | Giảm trung vị (%) | Lý do giữ lại | Cờ |', '| --- | ---: | ---: | ---: | --- | ---: | --- | --- |'];
 const cell = value => String(value ?? '—').replace(/[&<>\\`|[\]]/g, char => `&#${char.codePointAt(0)};`).replace(/\r\n|[\r\n]/g, ' ');
 for (const [source, row] of Object.entries(report)) lines.push(`| ${cell(source)} | ${row.records} | ${row.held} | ${cell(row.total)} | ${cell(row.price.min)} / ${cell(row.price.median)} / ${cell(row.price.max)} | ${cell(row.medianDiscountPercent)} | ${cell(Object.entries(row.reasons).map(([reason, count]) => `${reason}: ${count}`).join(', ') || '—')} | ${cell(row.flags.join(', ') || '—')} |`);
 if (!Object.keys(report).length) lines.push('', 'Chưa có dữ liệu nguồn.');
 lines.push('', 'Thống kê không xác nhận giá gốc, không phê duyệt nguồn và không tự sửa giá.');
 return {json, markdown: lines.join('\n') + '\n'};
}
