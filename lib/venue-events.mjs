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
  const start = parseLocal(raw?.starts_at ?? raw?.start);
  const endRaw = raw?.ends_at ?? raw?.end;
  // A date-only end means "through that day" (23:59), not midnight at its start.
  const end = endRaw ? (/^\d{4}-\d{2}-\d{2}$|^\d{1,2}\/\d{1,2}\/\d{4}$/.test(String(endRaw).trim()) ? (parseLocal(endRaw) ?? NaN) + (23 * 60 + 59) * 60000 : parseLocal(endRaw)) : start;
  if (title.length < 6 || /^(sự kiện|su kien|event)$/i.test(title)) { drop('TITLE_INVALID'); continue; }
  if (!allowed) { drop('SOURCE_NOT_ALLOWED'); continue; }
  if (start === null || end === null || !Number.isFinite(end) || end < start) { drop('DATE_INVALID'); continue; }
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
// ---- Extraction of the event window from the TEXT of a portal article (13/11 inbox: WordPress posts of danangfantasticity.com) ----
const ENTITIES = {'&amp;': '&', '&nbsp;': ' ', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#8211;': '–', '&#8212;': '—', '&#8217;': "'", '&#8220;': '"', '&#8221;': '"', '&#8230;': '…'};
export const plainText = html => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&#\d+;|&[a-z]+;/g, m => ENTITIES[m] ?? ' ').replace(/\s+/g, ' ').trim();
const EVENT_WORDS = /(lễ hội|liên hoan|triển lãm|trưng bày|hội chợ|biểu diễn|khai mạc|chương trình|đêm nhạc|hòa nhạc|giải chạy|marathon|festival|chợ đêm|hội thảo|workshop|diễn ra|tổ chức|miễn phí vé|bắn pháo hoa|pháo hoa)/iu;
const DEADLINE = /(nhận (?:tác phẩm|bài|hồ sơ)|hạn (?:chót|nộp|đăng ký)|đăng ký (?:đến|trước)|nộp (?:bài|hồ sơ)|gửi (?:bài|tác phẩm))/iu;
const pad = n => String(n).padStart(2, '0');
function iso(d, m, y) { d = +d; m = +m; y = +y; const t = Date.UTC(y, m - 1, d); const x = new Date(t); return m >= 1 && m <= 12 && d >= 1 && x.getUTCMonth() === m - 1 && x.getUTCDate() === d ? y + '-' + pad(m) + '-' + pad(d) : null; }
// Window of the event in Vietnamese calendar dates, or null. Years before the post year (anniversaries: 2005, 1945) are ignored, deadlines are not events.
export function extractWindow(text, postDate) {
 const post = Date.parse(postDate), py = Number.isFinite(post) ? new Date(post + 7 * 3600000).getUTCFullYear() : null, pm = Number.isFinite(post) ? new Date(post + 7 * 3600000).getUTCMonth() + 1 : null;
 if (!py) return null;
 const year = (m, y) => y ? +y : (m < pm - 6 ? py + 1 : py);
 const ok = y => y >= py && y <= py + 1;
 const body = text.slice(0, 2500);
 const range = /(?:từ\s+)?(?:ngày\s+)?(\d{1,2})(?:\s*[\/\-.]\s*(\d{1,2}))?(?:\s*[\/\-.]\s*(\d{4}))?\s*(?:đến|tới|–|—|-)\s*(?:hết\s+)?(?:ngày\s+)?(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{4}))?/giu;
 for (const m of body.matchAll(range)) {
  if (DEADLINE.test(body.slice(Math.max(0, m.index - 70), m.index + 5))) continue;
  const m2 = +m[5], y2 = year(m2, m[6]), m1 = m[2] ? +m[2] : m2, y1 = m[3] ? +m[3] : (m[2] && m1 > m2 ? y2 - 1 : y2);
  if (!ok(y1) || !ok(y2)) continue;
  const a = iso(m[1], m1, y1), b = iso(m[4], m2, y2);
  if (a && b && b >= a) return {start_date: a, end_date: b, basis: 'range'};
 }
 const single = /(?:ngày\s+)?(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{4}))?/giu;
 for (const m of body.matchAll(single)) {
  if (DEADLINE.test(body.slice(Math.max(0, m.index - 70), m.index + 5))) continue;
  if (!m[3] && !/ngày\s*$/iu.test(body.slice(Math.max(0, m.index - 8), m.index)) && !/ngày\s+\d/iu.test(m[0])) continue;
  const y = year(+m[2], m[3]); if (!ok(y)) continue;
  const a = iso(m[1], m[2], y); if (a) return {start_date: a, end_date: a, basis: 'single'};
 }
 return null;
}
export function extractEventFromPost(post) {
 const title = plainText(post?.title?.rendered ?? post?.title), text = plainText(post?.content?.rendered ?? post?.content ?? post?.excerpt?.rendered ?? post?.excerpt);
 if (!title || !text) return {reason: 'EMPTY_POST'};
 if (!EVENT_WORDS.test(title + ' ' + text.slice(0, 700))) return {reason: 'NO_EVENT_WORD'};
 // A title that names a later year ("Lễ hội ... 2027") is not an event of the dates found in the body.
 const postYear = new Date(Date.parse(post.date) + 7 * 3600000).getUTCFullYear(), titleYear = Math.max(0, ...(title.match(/\b20\d\d\b/g) ?? []).map(Number));
 if (titleYear > postYear) return {reason: 'NO_EVENT_DATE'};
 const window = extractWindow(title + '. ' + text, post.date);
 if (!window) return {reason: 'NO_EVENT_DATE'};
 const loc = text.slice(0, 900).match(/\btại\s+([^,.;:()\n]{4,80})/iu);
 return {row: {title, starts_at: window.start_date, ends_at: window.end_date, location: loc && loc[1].trim().length <= 50 && !/(tổ chức|diễn ra|với nhiều|\bcả\b)/iu.test(loc[1]) ? loc[1].trim() : null, source_url: post.link, date_basis: window.basis}};
}
// Posts -> normalized events + honest statistics (events per ISO week of their start date).
export function eventsFromPosts(posts, {now = Date.now()} = {}) {
 const rows = [], dropped = {};
 for (const post of Array.isArray(posts) ? posts : []) {
  const out = extractEventFromPost(post);
  if (out.reason) dropped[out.reason] = (dropped[out.reason] ?? 0) + 1; else rows.push(out.row);
 }
 const norm = normalizeVenueEvents(rows, {now});
 for (const [k, v] of Object.entries(norm.dropped)) dropped[k] = (dropped[k] ?? 0) + v;
 const perWeek = {};
 for (const e of norm.events) { const d = new Date(Date.parse(e.starts_at) + 7 * 3600000); const thursday = new Date(d); thursday.setUTCDate(d.getUTCDate() + 3 - (d.getUTCDay() + 6) % 7);
  const week = thursday.getUTCFullYear() + '-W' + pad(Math.ceil(((thursday - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)); perWeek[week] = (perWeek[week] ?? 0) + 1; }
 return {events: norm.events, dropped, kept: norm.events.length, input: Array.isArray(posts) ? posts.length : 0, per_week: perWeek};
}
