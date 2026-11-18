// Offline normalized inputs only. AccessTrade statuses follow conversions-job:
// 0 = pending, 1 = approved, 2 = cancelled. Revenue is commission, not order value.
const statuses = ['pending', 'approved', 'cancelled'];
const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones'];
const need = (ok, code) => { if (!ok) throw Error('EPC_' + code); };
const text = value => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200;
const count = value => Number.isSafeInteger(value) && value >= 0;
function add(left, right) {
 const sum = left + right;
 need(count(sum), 'TOTAL_INVALID');
 return sum;
}
function provenance(row) {
 need(text(row?.source) && typeof row.observed_at === 'string'
  && Number.isFinite(Date.parse(row.observed_at)), 'SOURCE_INVALID');
}
function group() {
 return {clicks: null, states: statuses.map(() => ({orders: 0, commissionMinor: 0}))};
}
function finish(value) {
 const byStatus = Object.fromEntries(statuses.map((status, index) => {
  const state = value.states[index], revenue = state.commissionMinor / 100;
  return [status, {orders: state.orders, revenue, epc: value.clicks ? revenue / value.clicks : null,
   conversionRate: value.clicks ? state.orders / value.clicks : null}];
 }));
 return {clicks: value.clicks, revenue: byStatus.approved.revenue, epc: byStatus.approved.epc,
  conversionRate: byStatus.approved.conversionRate, byStatus};
}

export function epcDashboard({conversions, clicks} = {}) {
 if (conversions == null || clicks == null) return {status: 'MISSING_INPUT', totals: null, byBlock: null, byPlatform: null};
 need(Array.isArray(conversions) && Array.isArray(clicks), 'INPUT_INVALID');
 const blocks = new Map(), channels = new Map(), total = group(), seen = new Map();
 const groups = (block, platform) => {
  if (!blocks.has(block)) blocks.set(block, group());
  if (!channels.has(platform)) channels.set(platform, group());
  return [blocks.get(block), channels.get(platform), total];
 };
 for (const row of clicks) {
  provenance(row);
  need(text(row.block) && platforms.includes(row.platform) && count(row.clicks), 'CLICK_INVALID');
  for (const value of groups(row.block, row.platform)) value.clicks = add(value.clicks ?? 0, row.clicks);
 }
 for (const row of conversions) {
  provenance(row);
  const attribution = typeof row.utm_content === 'string' && row.utm_content.match(/^(.+)-([1-9]\d*)$/);
  need(text(row.tx_id) && platforms.includes(row.platform) && attribution && text(attribution[1])
   && Number.isSafeInteger(Number(attribution[2])) && [0, 1, 2].includes(row.status), 'CONVERSION_INVALID');
  need(typeof row.commission === 'number' && /^\d+(?:\.\d{1,2})?$/.test(String(row.commission)), 'MONEY_INVALID');
  const [whole, fraction = ''] = String(row.commission).split('.');
  const commissionMinor = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  need(count(commissionMinor), 'MONEY_INVALID');
  const identity = JSON.stringify([row.platform, row.utm_content, row.status, commissionMinor]);
  if (seen.has(row.tx_id)) {
   need(seen.get(row.tx_id) === identity, 'CONVERSION_CONFLICT');
   continue;
  }
  seen.set(row.tx_id, identity);
  for (const value of groups(attribution[1], row.platform)) {
   const state = value.states[row.status];
   state.orders = add(state.orders, 1);
   state.commissionMinor = add(state.commissionMinor, commissionMinor);
  }
 }
 const output = (map, key) => [...map].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
  .map(([id, value]) => ({[key]: id, ...finish(value)}));
 return {status: 'READY', revenueBasis: 'approved_commission', rateBasis: 'orders_per_click',
  totals: finish(total), byBlock: output(blocks, 'block'), byPlatform: output(channels, 'platform')};
}
