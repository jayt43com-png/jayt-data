export const trafficDay = now => new Date(now + 7 * 3600000).toISOString().slice(0, 10);
export const TRAFFIC_READ = 'SELECT day, kind, platform, item, source, device, total FROM traffic_daily WHERE day >= ? ORDER BY day, kind, platform, item, source, device';
const platforms = ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones', 'partner'];
const validDay = day => /^\d{4}-\d{2}-\d{2}$/.test(day) &&
 Number.isFinite(Date.parse(day)) && new Date(day).toISOString().slice(0, 10) === day;
export function trafficPlatform(value) {
 const key = String(value ?? '').toLowerCase().replace(/[^a-z]/g, '');
 return platforms.includes(key) ? key : 'partner';
}
export function trafficSource(value, origin) {
 if (!value) return 'direct';
 try {
  const url = new URL(value);
  if (url.origin === origin) return 'internal';
  if (/(^|\.)(google\.(?:com|com\.vn|vn|co\.uk|com\.sg)|bing\.com|duckduckgo\.com)$/.test(url.hostname)) return 'search';
  if (/(^|\.)(facebook\.com|tiktok\.com|instagram\.com|zalo\.me)$/.test(url.hostname)) return 'social';
 } catch {}
 return 'other';
}
export function trafficDevice(agent) {
 return /ipad|tablet/i.test(agent) ? 'tablet' : /mobile|android|iphone/i.test(agent) ? 'mobile' : 'desktop';
}
// This is a filtered request count, not a count of unique people. Without an
// identity we cannot prove uniqueness or eliminate sophisticated automation.
export function eligibleTraffic(request) {
 return !/bot|crawler|spider|headless|preview|slurp/i.test(request.headers.get('User-Agent') ?? '') &&
  !/prefetch|prerender/i.test(request.headers.get('Sec-Purpose') ?? request.headers.get('Purpose') ?? '') &&
  request.headers.get('DNT') !== '1' && request.headers.get('Sec-GPC') !== '1';
}
export function trafficSnapshot(rows, {now = Date.now(), startedAt, fixtureOnly = false} = {}) {
 if (!Number.isFinite(Date.parse(startedAt)) || Date.parse(startedAt) > now) throw Error('TRAFFIC_COVERAGE_REQUIRED');
 const today = trafficDay(now), days = {};
 for (const row of rows) {
  if (!validDay(row.day) || row.day > today || row.day < trafficDay(now - 34 * 86400000) || row.day < trafficDay(Date.parse(startedAt)) ||
   !['view', 'click'].includes(row.kind) || !platforms.concat('site').includes(row.platform) ||
   (row.kind === 'view' ? row.platform !== 'site' || row.item !== 'page' : row.platform === 'site' || row.item === 'page') ||
   !/^(?:page|[a-f0-9]{32})$/.test(row.item) ||
   !['direct', 'internal', 'search', 'social', 'other'].includes(row.source) ||
   !['mobile', 'tablet', 'desktop'].includes(row.device) || !Number.isSafeInteger(row.total) || row.total <= 0) throw Error('TRAFFIC_HONESTY_FAILED');
  const day = days[row.day] ??= {views: 0, clicks: 0, byPlatform: {}, byItem: {}, bySource: {}, byDevice: {}};
  day[row.kind === 'view' ? 'views' : 'clicks'] += row.total;
  if (!Number.isSafeInteger(day.views) || !Number.isSafeInteger(day.clicks)) throw Error('TRAFFIC_HONESTY_FAILED');
  for (const [group, key] of [['byPlatform', row.platform], ['byItem', row.item], ['bySource', row.source], ['byDevice', row.device]]) {
   const cell = day[group][key] ??= {views: 0, clicks: 0};
   cell[row.kind === 'view' ? 'views' : 'clicks'] += row.total;
  }
 }
 days[today] ??= {views: 0, clicks: 0, byPlatform: {}, byItem: {}, bySource: {}, byDevice: {}};
 for (const day of Object.values(days)) day.clicksPerView = day.views ? day.clicks / day.views : null;
 return {schema: 'jayt-traffic-v1', status: 'MEASURED', fixtureOnly, generatedAt: new Date(now).toISOString(),
  startedAt, timezone: 'Asia/Ho_Chi_Minh', basis: 'filtered_requests_not_unique_people',
  attribution: 'request_referrer_category_not_person_level', days};
}
export function currentTraffic(snapshot, now = Date.now()) {
 if (snapshot?.schema !== 'jayt-traffic-v1' || snapshot.status !== 'MEASURED' || snapshot.fixtureOnly ||
  snapshot.basis !== 'filtered_requests_not_unique_people' || snapshot.timezone !== 'Asia/Ho_Chi_Minh' ||
  !Number.isFinite(Date.parse(snapshot.startedAt)) || Date.parse(snapshot.startedAt) > now ||
  !Number.isFinite(Date.parse(snapshot.generatedAt)) || Date.parse(snapshot.generatedAt) > now || now - Date.parse(snapshot.generatedAt) > 26 * 3600000) return null;
 try {
  for (const [day, cell] of Object.entries(snapshot.days ?? {})) {
   if (!validDay(day) || day > trafficDay(Date.parse(snapshot.generatedAt)) || day < trafficDay(Date.parse(snapshot.startedAt)) ||
    !Number.isSafeInteger(cell.views) || cell.views < 0 || !Number.isSafeInteger(cell.clicks) || cell.clicks < 0) return null;
   const allowed = {byPlatform: key => platforms.concat('site').includes(key), byItem: key => /^(?:page|[a-f0-9]{32})$/.test(key),
    bySource: key => ['direct', 'internal', 'search', 'social', 'other'].includes(key), byDevice: key => ['mobile', 'tablet', 'desktop'].includes(key)};
   for (const [group, valid] of Object.entries(allowed)) {
    if (!cell[group] || typeof cell[group] !== 'object' || Array.isArray(cell[group])) return null;
    let views = 0, clicks = 0;
    for (const [key, value] of Object.entries(cell[group] ?? {})) {
     if (!valid(key) || !Number.isSafeInteger(value.views) || value.views < 0 || !Number.isSafeInteger(value.clicks) || value.clicks < 0) return null;
     if ((group === 'byPlatform' || group === 'byItem') &&
      (['site', 'page'].includes(key) ? value.clicks !== 0 : value.views !== 0)) return null;
     views += value.views; clicks += value.clicks;
    }
    if (views !== cell.views || clicks !== cell.clicks) return null;
   }
  }
  const today = snapshot.days[trafficDay(now)];
  return today ? {...today, clicksPerView: today.views ? today.clicks / today.views : null} : null;
 } catch { return null; }
}
