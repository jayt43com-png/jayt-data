const median = values => {
 if (!values.length) return null;
 const sorted = [...values].sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
 return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

// Input is keyed by source because held entries do not retain their platform.
export function sourceHealthReport(sources = {}) {
 const result = {};
 for (const [source, batch] of Object.entries(sources)) {
  const records = Array.isArray(batch?.records) ? batch.records : [];
  const held = Array.isArray(batch?.held) ? batch.held : [];
  const reasons = Object.create(null);
  for (const entry of held) if (typeof entry?.reason === 'string' && entry.reason) reasons[entry.reason] = (reasons[entry.reason] ?? 0) + 1;
  const prices = records.map(row => row?.price_vnd).filter(value => typeof value === 'number' && Number.isFinite(value) && value >= 0);
  const discounts = records.filter(row => typeof row?.price_vnd === 'number' && Number.isFinite(row.price_vnd) && row.price_vnd >= 0 &&
   typeof row.listing_price_vnd === 'number' && Number.isFinite(row.listing_price_vnd) && row.listing_price_vnd > 0 && row.price_vnd <= row.listing_price_vnd)
   .map(row => (1 - row.price_vnd / row.listing_price_vnd) * 100);
  const total = Number.isSafeInteger(batch?.total) && batch.total >= 0 ? batch.total : null;
  const max = prices.length ? Math.max(...prices) : null;
  result[source] = {records: records.length, held: held.length, total, reasons: {...reasons},
   price: {min: prices.length ? Math.min(...prices) : null, median: median(prices), max},
   medianDiscountPercent: median(discounts), flags: [
    ...(max !== null && max < 1000 ? ['UNIT_SCALE_SUSPECT'] : []),
    ...(total === 0 ? ['SOURCE_ZERO'] : [])]};
 }
 return result;
}

export function formatSourceHealthReport(report) {
 const json = JSON.stringify(report, null, 2);
 const lines = ['# Sức khỏe nguồn', '', '| Nguồn | Nhận | Giữ lại | Tổng | Giá min / trung vị / max | Giảm trung vị (%) | Lý do giữ lại | Cờ |', '| --- | ---: | ---: | ---: | --- | ---: | --- | --- |'];
 const cell = value => String(value ?? '—').replace(/[|\r\n]/g, ' ');
 for (const [source, row] of Object.entries(report)) lines.push(`| ${cell(source)} | ${row.records} | ${row.held} | ${cell(row.total)} | ${cell(row.price.min)} / ${cell(row.price.median)} / ${cell(row.price.max)} | ${cell(row.medianDiscountPercent)} | ${cell(Object.entries(row.reasons).map(([reason, count]) => `${reason}: ${count}`).join(', ') || '—')} | ${cell(row.flags.join(', ') || '—')} |`);
 return {json, markdown: lines.join('\n') + '\n'};
}
