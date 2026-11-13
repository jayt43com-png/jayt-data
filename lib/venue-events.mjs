// Da Nang events: raw rows read from a public page (by the infrastructure engineer's headless reader) -> evidence rows the snapshot accepts as
// input.entertainment.events. Pure: no network. A row without a real title, a valid start, an https source on an allowed host, or a recorded
// usage right is DROPPED and counted, never completed with guesses.
export const ALLOWED_SOURCES = Object.freeze({'danangfantasticity.com': {source_type: 'gov_portal', right: 'cong thong tin du lich thanh pho; robots.txt cho phep; chi dan nguon, khong sao chep anh/van ban dai'}});
const OFFSET = '+07:00';
// Accepts ISO with offset, "YYYY-MM-DD HH:mm", or "DD/MM/YYYY[ HH:mm]" (Vietnamese local time).
export function parseLocal(value) {
 const text = String(value ?? '').trim();
 if (/^\d{4}-\d{2}-\d{2}T[\d:.]+(?:Z|[+-]\d{2}:\d{2})$/.test(text)) { const t = Date.parse(text); return Number.isFinite(t) ? t : null; }
 let m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/), y, mo, d, h = '00', mi = '00';
 if (m) [, y, mo, d, h = '00', mi = '00'] = m;
 else if ((m = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2}))?$/))) { [, d, mo, y, h = '00', mi = '00'] = m; d = d.padStart(2, '0'); mo = mo.padStart(2, '0'); h = h.padStart(2, '0'); }
 else return null;
 const t = Date.parse(`${y}-${mo}-${d}T${h}:${mi}:00${OFFSET}`);
 return Number.isFinite(t) && new Date(t + 7 * 3600000).toISOString().slice(5, 10) === `${mo}-${d}` ? t : null;
}
const clean = value => typeof value === 'string' ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : '';
export function normalizeVenueEvents(rows, {now = Date.now(), observedAt = new Date(now).toISOString(), verifiedBy = 'venue-source-reader', ttlHours = 72, horizonDays = 30} = {}) {
 if (!Array.isArray(rows)) throw Error('VENUE_EVENTS_INPUT_INVALID');
 const events = [], dropped = {}, seen = new Set();
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 for (const raw of rows) {
  const title = clean(raw?.title), location = clean(raw?.location ?? raw?.venue);
  let host = null; try { const u = new URL(raw?.source_url); host = u.protocol === 'https:' && !u.username && !u.password ? u.hostname.replace(/^www\./, '') : null; } catch { /* below */ }
  const allowed = host && ALLOWED_SOURCES[host];
  const start = parseLocal(raw?.starts_at ?? raw?.start), end = raw?.ends_at ?? raw?.end ? parseLocal(raw?.ends_at ?? raw?.end) : start;
  if (title.length < 6 || /^(sự kiện|su kien|event)$/i.test(title)) { drop('TITLE_INVALID'); continue; }
  if (!allowed) { drop('SOURCE_NOT_ALLOWED'); continue; }
  if (start === null || end === null || end < start) { drop('DATE_INVALID'); continue; }
  if (end < now) { drop('ALREADY_ENDED'); continue; }
  if (start > now + horizonDays * 86400000) { drop('BEYOND_HORIZON'); continue; }
  const key = title.toLowerCase() + '|' + start;
  if (seen.has(key)) { drop('DUPLICATE'); continue; }
  seen.add(key);
  const verified = Date.parse(observedAt);
  events.push({id: 'dn-event-' + Buffer.from(key).toString('base64url').slice(0, 24), title, location: location || null, status: 'verified', source_type: allowed.source_type,
   source_url: raw.source_url, verified_by: verifiedBy, verified_at: new Date(verified).toISOString(), expires_at: new Date(verified + ttlHours * 3600000).toISOString(),
   starts_at: new Date(start).toISOString(), ends_at: new Date(Math.max(end, start + 3600000)).toISOString(), selection_reason: 'Sự kiện đang diễn ra hoặc sắp diễn ra ở Đà Nẵng theo cổng du lịch thành phố', usage_right: allowed.right});
 }
 return {events, dropped, kept: events.length, input: rows.length};
}