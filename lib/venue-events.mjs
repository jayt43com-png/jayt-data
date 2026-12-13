// Da Nang events: raw rows read from a public page (by the infrastructure engineer's headless reader) -> evidence rows the snapshot accepts as
// input.entertainment.events. Pure: no network. A row without a real title, a valid start, an https source on an allowed host, or a recorded
// usage right is DROPPED and counted, never completed with guesses.
export const ALLOWED_SOURCES = Object.freeze({'danangfantasticity.com': {source_type: 'gov_portal', right: 'cong thong tin du lich thanh pho; robots.txt cho phep; chi dan nguon, khong sao chep anh/van ban dai'}});
const UPLOAD_EXT = /\.(?:jpe?g|png|webp|avif)$/i;
const DEFAULT_EVENT_CREDIT = 'Cổng thông tin Du lịch Đà Nẵng (danangfantasticity.com)';
export function isAllowedEventImageUrl(value) {
 if (typeof value !== 'string') return false;
 const raw = value.trim();
 if (!/^https:\/\/[^/?#:@\\]+\//i.test(raw)) return false;
 try {
  const u = new URL(raw);
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  return u.protocol === 'https:' && !u.username && !u.password && !u.port && Object.prototype.hasOwnProperty.call(ALLOWED_SOURCES, host) && u.pathname.startsWith('/wp-content/uploads/') && !/%(?:2e|2f|5c)/i.test(u.pathname) && UPLOAD_EXT.test(u.pathname);
 } catch { return false; }
}
export function canonicalEventImageKey(value) {
 if (!isAllowedEventImageUrl(value)) return null;
 try {
  const u = new URL(value.trim());
  return u.hostname.replace(/^www\./, '').toLowerCase() + u.pathname.replace(/-\d+x\d+(?=\.[a-z]+$)/i, '').toLowerCase();
 } catch { return null; }
}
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
export function normalizeVenueEvents(rows, {now = Date.now(), observedAt = new Date(now).toISOString(), verifiedBy = 'venue-source-reader', ttlHours = 72, horizonDays = 30, matchPhoto = null} = {}) {
 if (!Array.isArray(rows)) throw Error('VENUE_EVENTS_INPUT_INVALID');
 const events = [], dropped = {}, seen = new Set(), photoFn = typeof matchPhoto === 'function' ? matchPhoto : null, usedPhotoSrc = new Set();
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
  const photoCandidates = Array.isArray(raw?.photo_candidates) ? raw.photo_candidates.filter(c => c && isAllowedEventImageUrl(c.url)).map(c => ({
   url: c.url.trim(),
   width: Number.isSafeInteger(c.width) && c.width > 0 ? c.width : null,
   height: Number.isSafeInteger(c.height) && c.height > 0 ? c.height : null,
   alt: typeof c.alt === 'string' && c.alt.trim() ? c.alt.trim().slice(0, 160) : null,
   credit: typeof c.credit === 'string' && c.credit.trim() ? c.credit.trim().slice(0, 80) : DEFAULT_EVENT_CREDIT,
   ...(typeof c.page_url === 'string' && new RegExp('^https://(?:www\\.)?danangfantasticity\\.com/[^/?#]+', 'i').test(c.page_url) ? {page_url: c.page_url} : {})
  })) : [];
  const ev = {id: 'dn-event-' + Buffer.from(key).toString('base64url').slice(0, 24), title: tenSuKien(title), location: location || null, ...(clean(raw?.address) ? {address: clean(raw.address).slice(0, 140)} : {}), status: 'verified', source_type: allowed.source_type,
   source_url: raw.source_url, verified_by: verifiedBy, verified_at: new Date(verified).toISOString(), expires_at: new Date(verified + ttlHours * 3600000).toISOString(),
   starts_at: new Date(start).toISOString(), ends_at: new Date(Math.max(end, start + 3600000)).toISOString(), selection_reason: [clean(raw?.hours), clean(raw?.ticket)].filter(Boolean).join(' · ') || 'Giờ và vé xem ở bài gốc', usage_right: allowed.right};
  if (photoCandidates.length) ev.photo_candidates = photoCandidates;
  if (photoFn) {
   const img = photoFn(ev);
   if (img && typeof img.src === 'string' && img.src && !usedPhotoSrc.has(img.src)) { usedPhotoSrc.add(img.src); ev.media = img; }
  }
  events.push(ev);
 }
 return {events, dropped, kept: events.length, input: rows.length};
}
// ---- Extraction of the event window from the TEXT of a portal article (13/11 inbox: WordPress posts of danangfantasticity.com) ----
const ENTITIES = {'&amp;': '&', '&nbsp;': ' ', '&quot;': '"', '&lt;': '<', '&gt;': '>', '&#8211;': '–', '&#8212;': '—', '&#8217;': "'", '&#8220;': '"', '&#8221;': '"', '&#8230;': '…'};
export const plainText = html => String(html ?? '').replace(/<[^>]*>/g, ' ').replace(/&#\d+;|&[a-z]+;/g, m => ENTITIES[m] ?? ' ').replace(/\s+/g, ' ').trim();
export const ROUNDUP = /(lễ hội,\s*sự kiện|sự kiện,\s*lễ hội|(?:những|các|loạt)\s+(?:sự kiện|lễ hội|hoạt động|điểm đến|trải nghiệm)|trải nghiệm\s[^–—:]{0,40}\btừ\s[^–—:]{1,40}\sđến\s|cẩm nang|gợi ý|lịch trình|\btop\s*\d|thời tiết|có gì|đi đâu|cuối năm\s+20\d\d\s*[–—-])/iu;
export const NOT_FOR_LOCALS = /(duty free|khu cách ly|cửa hàng sân bay|ra mắt sản phẩm|khai trương cửa hàng|pop-?up store)/iu;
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
 const body = String(text ?? '').slice(0, 2500);
 const blocked = [];
 const range = /(?:từ\s+)?(?:ngày\s+)?(\d{1,2})(?:\s*[\/\-.]\s*(\d{1,2}))?(?:\s*[\/\-.]\s*(\d{4}))?\s*(?:đến|tới|–|—|-)\s*(?:hết\s+)?(?:ngày\s+)?(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{4}))?/giu;
 for (const m of body.matchAll(range)) {
  const d1 = +m[1], d2 = +m[4], m2 = +m[5], y2 = year(m2, m[6]), m1 = m[2] ? +m[2] : m2, y1 = m[3] ? +m[3] : (m[2] && m1 > m2 ? y2 - 1 : y2);
  const validRangeNums = d1 >= 1 && d1 <= 31 && m1 >= 1 && m1 <= 12 && d2 >= 1 && d2 <= 31 && m2 >= 1 && m2 <= 12;
  if (DEADLINE.test(body.slice(Math.max(0, m.index - 70), m.index + 5)) || !ok(y1) || !ok(y2)) {
   if (validRangeNums) blocked.push([m.index, m.index + m[0].length]);
   continue;
  }
  const a = iso(m[1], m1, y1), b = iso(m[4], m2, y2);
  if (a && b && b >= a) return {start_date: a, end_date: b, basis: 'range'};
 }
 const single = /(?:(?<!\p{L})(?:ngày|sáng|trưa|chiều|tối|đêm)\s+)?(\d{1,2})\s*[\/\-.]\s*(\d{1,2})(?:\s*[\/\-.]\s*(\d{4}))?(?!\d)/giu;
 for (const m of body.matchAll(single)) {
  if (blocked.some(([s, e]) => m.index < e && m.index + m[0].length > s)) continue;
  if (DEADLINE.test(body.slice(Math.max(0, m.index - 70), m.index + 5))) continue;
  const prevYear = body.slice(Math.max(0, m.index - 12), m.index).match(/\b(\d{4})\s*[–—-]\s*$/);
  if (prevYear && !ok(+prevYear[1])) continue;
  if (!m[3] && !/(?<!\p{L})(?:ngày|sáng|trưa|chiều|tối|đêm)\s*$/iu.test(body.slice(Math.max(0, m.index - 10), m.index)) && !/^(?:ngày|sáng|trưa|chiều|tối|đêm)\s+\d/iu.test(m[0])) continue;
  if (!m[3] && /^\s*(?:h\b|giờ|phút|:\d)/iu.test(body.slice(m.index + m[0].length, m.index + m[0].length + 10))) continue;
  const y = year(+m[2], m[3]); if (!ok(y)) continue;
  const a = iso(m[1], m[2], y); if (a) return {start_date: a, end_date: a, basis: 'single'};
 }
 return null;
}
// 13/12 TĐH: thẻ sự kiện nói giờ, vé, địa điểm ĐỌC TỪ BÀI GỐC; bài không ghi thì bỏ mục đó, không viết câu chung chung.
export const tenSuKien = title => { const t = clean(title), ngan = t.replace(/^(?:tất tần tật(?: thông tin)?(?: về)?|thông tin(?: chi tiết)? về|mọi điều cần biết về|những điều cần biết về)\s+/iu, ''); return ngan.length >= 6 ? ngan.charAt(0).toLocaleUpperCase('vi') + ngan.slice(1) : t; };
const GIO = '(\\d{1,2})\\s*(?:[h:]|giờ)\\s*(\\d{2})?', NOI = '\\s*(?:–|-|—|đến|tới)\\s*';
const gioDep = (h, m) => +h <= 24 && +(m ?? 0) < 60 ? String(+h).padStart(2, '0') + ':' + (m ?? '00') : null;
export function extractEventFacts(html) {
 const dong = String(html ?? '').replace(/<(?:br|\/(?:p|li|h\d|div|tr|td|th|figcaption|blockquote))[^>]*>/gi, '\n').split('\n').map(plainText).filter(Boolean), out = {};
 for (const d of dong) {
  const m = d.match(/(?:^|\.\s+)địa điểm(?:\s+(?:tổ chức|diễn ra))?\s*(?::|là)\s*(.+)$/iu); if (!m) continue;
  const dc = m[1].split(/\.\s|;|\s\(/)[0].replace(/[.,\s]+$/u, '').replace(/,\s*(?:lối vào|sảnh)[^,]*$/iu, '').replace(/(?:,\s*(?:thành phố |tp\.?\s*)?đà nẵng)+$/iu, '').trim();
  if (dc.length >= 5 && dc.length <= 110 && !/^đà nẵng\b/iu.test(dc)) { out.address = dc; break; }
 }
 const khoang = (re, gan) => { for (const d of dong) { const m = d.match(re); if (!m) continue; const a = gioDep(m[1], m[2]), b = gioDep(m[3], m[4]); if (a && b && a < b) return gan(a + '–' + b, d); } return null; };
 out.hours = khoang(new RegExp('^(?:đại nhạc hội|đêm nhạc|đêm diễn|giờ diễn|chương trình chính)\\s*:\\s*(?:từ\\s*)?' + GIO + NOI + GIO, 'iu'), (g, d) => { const n = d.match(/(\d{1,2})\/(\d{1,2})(?:\/\d{4})?/); return g + (n ? ' ngày ' + n[1].padStart(2, '0') + '/' + n[2].padStart(2, '0') : ''); })
  ?? khoang(new RegExp('(?:khung giờ|giờ mở cửa|mở cửa(?: từ)?)\\s*:?\\s*(?:từ\\s*)?' + GIO + NOI + GIO, 'iu'), g => g)
  ?? (() => { for (const d of dong) { const m = d.match(new RegExp('suất chiếu buổi tối[^.]{0,40}?bắt đầu (?:lúc|từ)\\s*' + GIO, 'iu')), a = m && gioDep(m[1], m[2]); if (a) return 'Suất tối ' + a; } return null; })();
 for (const d of dong) {
  const gia = d.match(/^giá vé(?:\s+(?:vào cửa|tham dự))?\s*:\s*([^.;]{0,30}?\d{2,3}(?:[.,]\d{3})+\s*(?:đồng|vnđ|vnd|đ))/iu);
  if (gia) { out.ticket = 'Vé ' + gia[1].trim(); break; }
  if (/(?:miễn phí vào cửa|vào cửa (?:tự do|miễn phí)|không thu vé|mở cửa tự do|miễn phí tham dự|suất chiếu miễn phí)/iu.test(d)) { out.ticket = /ngoại trừ[^.]*\bzone\b[^.]*\bvip\b/iu.test(d) ? 'Vào tự do, Zone và VIP cần vé' : /ngoại trừ/iu.test(d) ? 'Vào tự do, một số khu cần vé' : 'Miễn phí vào cửa'; break; }
 }
 for (const k of Object.keys(out)) if (!out[k]) delete out[k];
 return out;
}
export function extractEventFromPost(post) {
 const title = plainText(post?.title?.rendered ?? post?.title), text = plainText(post?.content?.rendered ?? post?.content ?? post?.excerpt?.rendered ?? post?.excerpt);
 if (!title || !text) return {reason: 'EMPTY_POST'};
 if (!EVENT_WORDS.test(title + ' ' + text.slice(0, 700))) return {reason: 'NO_EVENT_WORD'};
 // 13/12 TĐH: bài tổng hợp nhiều sự kiện/điểm đến không phải MỘT sự kiện có ngày, loại
 if (ROUNDUP.test(title)) return {reason: 'ROUNDUP_POST'};
 // 13/12 TĐH, Điều 0: khách là sinh viên, dân văn phòng ĐN; bỏ quảng cáo bán hàng của thương hiệu và nơi khách thường không vào được (khu cách ly sân bay)
 if (NOT_FOR_LOCALS.test(title)) return {reason: 'NOT_FOR_LOCALS'};
 // A title that names a later year ("Lễ hội ... 2027") is not an event of the dates found in the body.
 const postYear = new Date(Date.parse(post.date) + 7 * 3600000).getUTCFullYear(), titleYear = Math.max(0, ...(title.match(/\b20\d\d\b/g) ?? []).map(Number));
 if (titleYear > postYear) return {reason: 'NO_EVENT_DATE'};
 const window = extractWindow(title + '. ' + text, post.date);
 if (!window) return {reason: 'NO_EVENT_DATE'};
 const loc = text.slice(0, 900).match(/\btại\s+([^,.;:()\n]{4,80})/iu);
 const photo_candidates = extractEventImagesFromHtml(post?.content?.rendered ?? post?.content ?? '');
 // 13/12: ảnh nổi bật của bài (WordPress) là ảnh đại diện chính thức, đặt trước ảnh trong thân bài
 const featured = featuredImageUrl(post);
 if (featured && isAllowedEventImageUrl(featured) && !photo_candidates.some(c => canonicalEventImageKey(c.url) === canonicalEventImageKey(featured))) photo_candidates.unshift({url: featured, width: null, height: null, alt: title.slice(0, 160), credit: DEFAULT_EVENT_CREDIT, featured: true});
 const row = {title, starts_at: window.start_date, ends_at: window.end_date, location: loc && loc[1].trim().length <= 50 && !/(tổ chức|diễn ra|với nhiều|\bcả\b)/iu.test(loc[1]) ? loc[1].trim() : null, source_url: post.link, date_basis: window.basis, ...extractEventFacts(post?.content?.rendered ?? post?.content ?? '')};
 if (photo_candidates.length) row.photo_candidates = photo_candidates;
 return {row};
}
const decodeAttr = s => String(s ?? '').replace(/&amp;/g, '&').trim();
const htmlAttr = (tag, name) => {
 const m = tag.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
 return m ? decodeAttr(m[1] ?? m[2]) : '';
};
export function extractEventImagesFromHtml(html) {
 const raw = String(html ?? '');
 if (!raw) return [];
 const seen = new Set(), items = [];
 let order = 0;
 for (const m of raw.matchAll(/<img\b[^>]*>/gi)) {
  const tag = m[0];
  const src = htmlAttr(tag, 'src'), srcset = htmlAttr(tag, 'srcset'), alt = plainText(htmlAttr(tag, 'alt'));
  const attrW = Number.parseInt(htmlAttr(tag, 'width'), 10), attrH = Number.parseInt(htmlAttr(tag, 'height'), 10);
  const hasAttrDims = Number.isSafeInteger(attrW) && attrW > 0 && Number.isSafeInteger(attrH) && attrH > 0;
  const srcDim = src.match(/-(\d+)x(\d+)\.[a-z]+$/i);
  let bestUrl = isAllowedEventImageUrl(src) ? src : null;
  let bestW = hasAttrDims ? attrW : (srcDim ? +srcDim[1] : 0);
  const srcLooksScaled = Boolean(srcDim);
  for (const entry of srcset.matchAll(/(https:\/\/[^\s,]+)\s+(\d+)w\b/gi)) {
   const candidateUrl = decodeAttr(entry[1]), w = Number.parseInt(entry[2], 10);
   if (!isAllowedEventImageUrl(candidateUrl) || !Number.isSafeInteger(w) || w <= 0) continue;
   const candScaled = /-\d+x\d+\.[a-z]+$/i.test(candidateUrl);
   if (!bestUrl || w > bestW || (bestW === 0 && !candScaled && srcLooksScaled)) {
    if (bestUrl && bestW === 0 && !srcLooksScaled && candScaled) continue;
    bestUrl = candidateUrl;
    bestW = w;
   }
  }
  if (!bestUrl) continue;
  const key = canonicalEventImageKey(bestUrl);
  if (!key || seen.has(key)) continue;
  seen.add(key);
  let width = null, height = null;
  if (hasAttrDims) {
   width = bestW > 0 ? bestW : attrW;
   height = bestW > 0 && bestW !== attrW ? Math.round((bestW * attrH) / attrW) : attrH;
  } else {
   const dimMatch = bestUrl.match(/-(\d+)x(\d+)\.[a-z]+$/i);
   if (dimMatch) { width = +dimMatch[1]; height = +dimMatch[2]; }
   else if (bestW > 0) width = bestW;
  }
  const after = raw.slice(m.index + tag.length, m.index + tag.length + 320);
  const capBlock = after.match(/^\s*(?:<\/a>\s*)?(?:<figcaption\b[^>]*>([\s\S]*?)<\/figcaption>|<\/figure>\s*<p\b[^>]*>([\s\S]*?)<\/p>)/i);
  const capText = capBlock ? plainText(capBlock[1] ?? capBlock[2]) : '';
  const capMatch = capText.match(/^(?:Ảnh|Nguồn(?:\s+ảnh)?)\s*:\s*([^|\n]{2,80})/iu);
  const cap = capMatch ? capMatch[1].replace(/[.\s]+$/, '').trim() : '';
  const credit = cap && !/[<>]|https?:\/\//i.test(cap) ? `${cap} / Cổng thông tin Du lịch Đà Nẵng`.slice(0, 80).trim() : DEFAULT_EVENT_CREDIT;
  items.push({url: bestUrl, width, height, alt: alt || null, credit, order: order++});
 }
 const score = item => {
  const hasDims = Number.isSafeInteger(item.width) && Number.isSafeInteger(item.height) && item.width > 0 && item.height > 0;
  const landscape = hasDims && item.width >= item.height ? 0 : (hasDims ? 1 : 2);
  const ratioDiff = hasDims ? Math.abs(item.width / item.height - 1.5) : 99;
  return [landscape, ratioDiff, item.order];
 };
 items.sort((a, b) => {
  const sa = score(a), sb = score(b);
  return sa[0] - sb[0] || sa[1] - sb[1] || sa[2] - sb[2];
 });
 return items.map(({order: _order, ...rest}) => rest);
}
// Thiếu ảnh nổi bật thì dùng og:image của CHÍNH bài (Yoast), vẫn là ảnh thật của sự kiện, cùng nguồn.
export function featuredImageUrl(post) {
 const pick = v => typeof v === 'string' ? v.trim() : '';
 return pick(post?.jetpack_featured_media_url) || pick(post?.yoast_head_json?.og_image?.[0]?.url);
}
const TITLE_STOP = new Set(['tai', 'da', 'nang', 'nam', 'thang', 'va', 'o', 'cua', 'trong', 'su', 'kien', 'le', 'hoi', 'tu', 'den']);
const titleTokens = post => new Set(String(post?.title?.rendered ?? post?.title ?? '').replace(/&#?\w+;/g, ' ').normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase()
 .split(/[^a-z0-9]+/).filter(w => w && !/^\d+$/.test(w) && !TITLE_STOP.has(w)));
// 13/12 TĐH: ảnh của bài khác cùng nguồn viết về CÙNG sự kiện (mọi từ riêng của tên bài này nằm trọn trong tên bài kia, ít nhất 4 từ); xếp sau ảnh của chính bài, ghi page_url của bài có ảnh.
export function siblingEventImages(post, posts) {
 const mine = titleTokens(post), out = [];
 for (const other of Array.isArray(posts) ? posts : []) {
  const url = other && other !== post && other.link !== post?.link ? featuredImageUrl(other) : '';
  if (!url || !isAllowedEventImageUrl(url)) continue;
  const its = titleTokens(other), [small, big] = its.size <= mine.size ? [its, mine] : [mine, its];
  if (small.size >= 4 && [...small].every(w => big.has(w))) out.push({url, width: null, height: null, credit: DEFAULT_EVENT_CREDIT, page_url: other.link});
 }
 return out;
}
// Posts -> normalized events + honest statistics (events per ISO week of their start date).
export function eventsFromPosts(posts, {now = Date.now(), matchPhoto = null} = {}) {
 const rows = [], dropped = {};
 for (const post of Array.isArray(posts) ? posts : []) {
  const out = extractEventFromPost(post);
  if (out.reason) { dropped[out.reason] = (dropped[out.reason] ?? 0) + 1; continue; }
  const own = out.row.photo_candidates ?? [], keys = new Set(own.map(c => canonicalEventImageKey(c.url)));
  const borrowed = siblingEventImages(post, posts).filter(c => !keys.has(canonicalEventImageKey(c.url)));
  if (borrowed.length) out.row.photo_candidates = [...own, ...borrowed];
  rows.push(out.row);
 }
 const norm = normalizeVenueEvents(rows, {now, matchPhoto});
 for (const [k, v] of Object.entries(norm.dropped)) dropped[k] = (dropped[k] ?? 0) + v;
 const perWeek = {};
 for (const e of norm.events) { const d = new Date(Date.parse(e.starts_at) + 7 * 3600000); const thursday = new Date(d); thursday.setUTCDate(d.getUTCDate() + 3 - (d.getUTCDay() + 6) % 7);
  const week = thursday.getUTCFullYear() + '-W' + pad(Math.ceil(((thursday - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7)); perWeek[week] = (perWeek[week] ?? 0) + 1; }
 return {events: norm.events, dropped, kept: norm.events.length, input: Array.isArray(posts) ? posts.length : 0, per_week: perWeek};
}
