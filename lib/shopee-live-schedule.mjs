// 09/12 Chủ tịch: "sân chơi live săn sale real time" — lịch phiên Shopee Live của các hãng, khách vào phòng live qua link JayT.
// Nguồn: API công khai của trang live.shopee.vn (GET, không đăng nhập): /api/v1/homepage/plan (phiên đặt lịch, có start_time thật)
// và /api/v1/homepage/live (phiên đang phát). Tab "Tất cả/Sắp diễn ra" (/lptab/item) trả 403 chống máy: không vượt.
// Hạn thật: phiên đặt lịch hết hạn đúng giờ bắt đầu (sau đó chỉ hiện nếu API báo đang phát); phiên đang phát chỉ tin 90 phút
// sau lần đọc, job chạy mỗi giờ đọc lại. Không có số người xem/đếm ngược giả: remind_count là số Shopee trả, âm hoặc lạ thì bỏ.
export const SHOPEE_LIVE_API = 'https://live.shopee.vn/api/v1';
export const SHOPEE_LIVE_PLAN_URL = SHOPEE_LIVE_API + '/homepage/plan';
export const SHOPEE_LIVE_NOW_URL = SHOPEE_LIVE_API + '/homepage/live';
export const JAYT_PUBLISHER_ID = '7056405346456083290';
export const SHOPEE_CAMPAIGN_ID = '4751584435713464237'; // lib/deeplink-creator.mjs CAMPAIGNS['shopee.vn']
export const SHOPEE_LIVE_AFF_PREFIX = `https://go.isclix.com/deep_link/${JAYT_PUBLISHER_ID}/${SHOPEE_CAMPAIGN_ID}?url=`;
export const LIVE_HORIZON_MS = 7 * 86400000;
export const LIVE_TRUST_MS = 90 * 60000;
export const LIVE_BLOCK_MAX_AGE_MS = 3 * 3600000;
export const LIVE_BLOCK_MAX = 24;
export const LIVE_JOB_MAX = 60;

const clean = (value, max) => {
 if (typeof value !== 'string') return '';
 const s = value.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim();
 return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
};
const posId = value => (Number.isSafeInteger(value) && value > 0 ? String(value) : /^[1-9]\d{0,18}$/.test(String(value ?? '')) ? String(value) : null);
const imageOf = cover => (typeof cover === 'string' && /^[a-z0-9][a-z0-9-]{8,80}$/i.test(cover) ? `https://down-vn.img.susercontent.com/file/${cover}` : undefined);

export function wrapShopeeAffiliate(raw) {
 let u;
 try { u = new URL(String(raw ?? '')); } catch { return null; }
 const host = u.hostname.toLowerCase();
 if (u.protocol !== 'https:' || u.username || u.password || !(host === 'shopee.vn' || host.endsWith('.shopee.vn'))) return null;
 u.hash = '';
 return SHOPEE_LIVE_AFF_PREFIX + encodeURIComponent(u.href);
}

export function normalizeShopeeLive({plans = [], lives = [], now = Date.now(), horizonMs = LIVE_HORIZON_MS, trustMs = LIVE_TRUST_MS} = {}) {
 const observed_at = new Date(now).toISOString();
 const rows = new Map();
 for (const s of Array.isArray(lives) ? lives : []) {
  const session = posId(s?.session_id), title = clean(s?.title, 120), brand = clean(s?.username, 60);
  if (!session || !title || !brand) continue;
  const room_url = `https://live.shopee.vn/p/share?from=live&session=${session}`;
  const start = Number(s?.start_time);
  const row = {id: `shopee-live:session:${session}`, platform: 'shopee', status: 'LIVE', brand, title,
   ...(Number.isFinite(start) && start > 0 && start <= now ? {starts_at: new Date(start).toISOString()} : {}),
   room_url, aff_link: wrapShopeeAffiliate(room_url), source_url: SHOPEE_LIVE_NOW_URL, observed_at,
   expires_at: new Date(now + trustMs).toISOString()};
  const image = imageOf(s?.cover);
  if (image) row.image = image;
  if (!rows.has(row.id)) rows.set(row.id, row);
 }
 for (const p of Array.isArray(plans) ? plans : []) {
  const planId = posId(p?.plan_id), shop = posId(p?.shop_id), title = clean(p?.title, 120), brand = clean(p?.username, 60);
  const start = typeof p?.start_time === 'number' ? p.start_time : NaN;
  if (!planId || !shop || !title || !brand || !Number.isFinite(start) || start <= now || start > now + horizonMs) continue;
  // M4 10/12: share_url Shopee tra trong /plan/<id> = live.shopee.vn/share?from=plan&uid=<uid> (phong cua nguoi phat);
  // trang shop chi la duong phu khi nguon thieu uid.
  const uid = posId(p?.uid);
  const shop_url = `https://shopee.vn/shop/${shop}`;
  const room_url = uid ? `https://live.shopee.vn/share?from=plan&uid=${uid}` : shop_url;
  const starts_at = new Date(start).toISOString();
  const row = {id: `shopee-live:plan:${planId}`, platform: 'shopee', status: 'UPCOMING', brand, title, starts_at,
   room_url, shop_url, link_kind: uid ? 'streamer_room' : 'shop', aff_link: wrapShopeeAffiliate(room_url), source_url: SHOPEE_LIVE_PLAN_URL, observed_at, expires_at: starts_at};
  const image = imageOf(p?.cover);
  if (image) row.image = image;
  if (Number.isSafeInteger(p?.remind_count) && p.remind_count >= 0) row.remind_count = p.remind_count;
  if (!rows.has(row.id)) rows.set(row.id, row);
 }
 return [...rows.values()].filter(r => r.aff_link).sort((a, b) =>
  (a.status === 'LIVE' ? 0 : 1) - (b.status === 'LIVE' ? 0 : 1) || Date.parse(a.starts_at ?? a.observed_at) - Date.parse(b.starts_at ?? b.observed_at));
}

const stillValid = (rows, now) => (Array.isArray(rows) ? rows : []).filter(r => r && typeof r.id === 'string' && Date.parse(r.expires_at) > now);

// Cầu chì: nguồn lỗi / 0 dòng / tụt quá nửa so với bản cũ còn hạn -> HELD, giữ bản cũ còn hạn; không có gì để giữ -> ERROR.
export function guardLiveSchedule({rows = [], previous = null, now = Date.now(), fetchOk = true} = {}) {
 const prev = stillValid(previous?.rows, now);
 if (!fetchOk || !rows.length) return prev.length
  ? {status: 'HELD', reason: fetchOk ? 'SOURCE_ZERO_ROWS' : 'SOURCE_FETCH_FAILED', rows: prev}
  : {status: 'ERROR', reason: fetchOk ? 'SOURCE_ZERO_ROWS' : 'SOURCE_FETCH_FAILED', rows: []};
 if (rows.length * 2 < prev.length) {
  const merged = new Map(rows.map(r => [r.id, r]));
  for (const r of prev) if (!merged.has(r.id)) merged.set(r.id, r);
  return {status: 'HELD', reason: 'ROWS_DROPPED_OVER_HALF', rows: [...merged.values()].sort((a, b) =>
   (a.status === 'LIVE' ? 0 : 1) - (b.status === 'LIVE' ? 0 : 1) || Date.parse(a.starts_at ?? a.observed_at) - Date.parse(b.starts_at ?? b.observed_at))};
 }
 return {status: 'OK', rows};
}

// Trường snapshot liveSchedule: chỉ dòng còn hạn, đọc trong 3 giờ, link JayT; không có gì thì không có trường.
export function liveScheduleBlock(doc, now = Date.now()) {
 if (!doc || typeof doc !== 'object' || !Array.isArray(doc.rows)) return undefined;
 const rows = doc.rows.filter(r => r && typeof r === 'object' && Date.parse(r.observed_at) <= now && now - Date.parse(r.observed_at) <= LIVE_BLOCK_MAX_AGE_MS &&
  Date.parse(r.expires_at) > now && typeof r.aff_link === 'string' && r.aff_link.startsWith(SHOPEE_LIVE_AFF_PREFIX)).slice(0, LIVE_BLOCK_MAX);
 return rows.length ? rows : undefined;
}

// Cổng: link phải là deep_link JayT trỏ đúng room_url; window=true thì kiểm thêm hạn (snapshot-gate dùng window=false để
// một phiên vừa tới giờ không làm hỏng cả lượt đăng; khách tự lọc theo expires_at).
export function liveScheduleErrors(rows, now = Date.now(), {window = true} = {}) {
 const errors = new Set();
 for (const r of Array.isArray(rows) ? rows : []) {
  if (r?.aff_link !== wrapShopeeAffiliate(r?.room_url)) errors.add('LIVE_SCHEDULE_AFFILIATE');
  const observed = Date.parse(r?.observed_at);
  if (!(observed <= now) || window && !(Date.parse(r?.expires_at) > now)) errors.add('LIVE_SCHEDULE_WINDOW');
 }
 return [...errors];
}
