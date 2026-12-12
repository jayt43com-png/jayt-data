// 11/12 M4 (TĐH): Worker jayt-san-live. Cron 10 phút đọc live.shopee.vn homepage/live + homepage/plan (công khai, không đăng nhập),
// ghi MỘT dòng nhỏ health_state monitor='san-live-now' (không dồn vào gói lớn). GET /now trả bản đó, đệm 60 s.
// Trung thực: chỉ trường nguồn trả; không có giờ kết thúc/số người xem/cờ chính hãng thì bỏ trường. Nguồn lỗi hoặc 403/90309999: DỪNG,
// không đổi IP/header/cookie; giữ bản tốt cũ, observed_at đứng yên để bộ dò (cũ > 20 phút) báo.
export const MONITOR = 'san-live-now', STALE_MS = 20 * 60e3;
const API = 'https://live.shopee.vn/api/v1/homepage/';
const AFF = 'https://go.isclix.com/deep_link/7056405346456083290/4751584435713464237?url=';
const H = {'user-agent': 'Mozilla/5.0 (compatible; JayT/1.0; +https://jayt43.com)', accept: 'application/json', referer: 'https://live.shopee.vn/'};

const PERK_RE = /\bxu\b|voucher|\bmã\b|giảm|quà|freeship|deal|sale|1k|1đ|đồng giá/i;
const num = (v) => (v === '' || v === null || v === undefined || !Number.isFinite(Number(v)) ? null : Number(v));
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
export function img(c) {
  const id = String(c || '').replace(/^https:\/\/(?:cf\.shopee\.vn|down-vn\.img\.susercontent\.com)\/file\//, '');
  return /^[A-Za-z0-9_-]{8,80}$/.test(id) ? 'https://down-vn.img.susercontent.com/file/' + id : null;
}
function pickNum(x, keys) { for (const k of keys) { const n = num(x[k]); if (n !== null && n >= 0) return n; } return null; }
function pickBool(x, keys) { for (const k of keys) if (typeof x[k] === 'boolean' || x[k] === 0 || x[k] === 1) return !!x[k]; return null; }

export function voucherPct(title) {
  const m = String(title || '').match(/voucher[^\d%]{0,12}(\d{1,2})\s*%(?:\s*[-–]\s*(\d{1,2})\s*%)?/i);
  if (!m) return null;
  const a = Number(m[1]), b = m[2] ? Number(m[2]) : null;
  if (!(a > 0 && a < 100) || (b !== null && !(b > 0 && b < 100))) return null;
  return {min: b ? Math.min(a, b) : null, max: b ? Math.max(a, b) : a};
}

// 12/12 TĐH A2: món/mã trong phòng cần API session (403 đòi đăng nhập, dừng). Chỉ đọc thêm điều hãng ghi bằng chữ
// trên tên phiên/tên shop: ngành (từ khóa có sẵn), "deal 1K", "voucher lên đến 4tr". Không đoán theo tên thương hiệu.
const CATS = [
  ['Công nghệ', /\bapple\b|iphone|samsung|xiaomi|điện thoại|laptop|tai nghe|công nghệ/i],
  ['Đồ ăn, tạp hóa', /tạp hóa|mukbang/i],
  ['Đồ ăn', /shopeefood|đồ ăn|ăn vặt/i],
  ['Thời trang', /shopee\s*style|thời trang|mặc trend|quần áo|giày dép/i],
  ['Làm đẹp', /mỹ phẩm|skincare|làm đẹp|son môi|\bbeauty\b/i],
  ['Mẹ và bé', /mẹ\s*(và|&)\s*bé|mẹ bé|bỉm sữa/i],
];
const vnd = (n, u) => Math.round(Number(String(n).replace(',', '.')) * (/^tr|triệu/i.test(u) ? 1e6 : 1e3));
export function titleFacts(title, shop) {
  const t = String(title || ''), f = {};
  const c = CATS.find(([, re]) => re.test(t + ' | ' + String(shop || ''))); if (c) f.category = c[0];
  const d = t.match(/deal\s*(\d{1,3})\s*k\b/i); if (d) f.deal_from_vnd = vnd(d[1], 'k');
  const v = t.match(/voucher[^\d%]{0,20}(?:lên đến|đến|tới)\s*(\d{1,3}(?:[.,]\d)?)\s*(tr|triệu|k|nghìn)\b/i); if (v) f.voucher_max_vnd = vnd(v[1], v[2]);
  return f;
}

function row(x, kind, now) {
  const uid = String(x.uid || '').trim(), sid = String(x.session_id || '').trim();
  if (!/^\d+$/.test(uid) || (kind === 'live' && !/^\d+$/.test(sid))) return null;
  const start = num(x.start_time), end = num(x.end_time);
  const room = kind === 'live' ? 'https://live.shopee.vn/p/share?from=live&session=' + sid : 'https://live.shopee.vn/share?from=plan&uid=' + uid;
  const image = img(x.cover) || img(x.avatar);
  const r = {
    id: kind === 'live' ? 'shopee-live:session:' + sid : 'shopee-live:plan:' + String(x.plan_id || uid),
    platform: 'Shopee', uid, shop_id: String(x.shop_id || '') || null, shop_name: String(x.username || '').trim() || null,
    title: String(x.title || '').trim() || null,
    is_live: kind === 'live' && !(end && end <= now),
    start_time: iso(start), room_url: room, go_url: AFF + encodeURIComponent(room),
    image, image_source: image ? 'live.shopee.vn' : null,
  };
  if (end) r.end_time = iso(end);
  const v = pickNum(x, ['ccu', 'viewer_count', 'view_count', 'member_cnt']); if (kind === 'live' && v !== null) r.viewers = v;
  const o = pickBool(x, ['is_official_shop', 'is_official']); if (o !== null) r.official = o;
  const rc = num(x.remind_count); if (rc !== null) r.remind_count = rc;
  if (start) { const v = new Date(start + 7 * 3600e3).toISOString(); r.start_vn = v.slice(11, 16); r.day_vn = v.slice(0, 10); }
  // Điều 0 (khách sinh viên, văn phòng): ưu đãi chỉ lấy NGUYÊN câu phụ đề nguồn khi có nhắc xu/voucher/mã/giảm/quà, không tự viết.
  const sub = String(x.subtitle || '').trim();
  if (sub && PERK_RE.test(sub)) r.perk = sub.slice(0, 60);
  // 12/12 TĐH: tách % voucher trong tên phiên thành trường riêng để hiện chip (chỉ số hãng ghi, không suy).
  const vp = voucherPct(r.title);
  if (vp) { r.voucher_pct = vp.max; r.voucher_label = vp.min && vp.min !== vp.max ? `Voucher ${vp.min}–${vp.max}%` : `Voucher ${vp.max}%`; }
  const tf = titleFacts(r.title, r.shop_name);
  if (Object.keys(tf).length) Object.assign(r, tf, {facts_source: 'tên phiên live.shopee.vn', facts_observed_at: iso(now)});
  // Không có ảnh bìa/đại diện: để giao diện dùng logo sàn, không ghép ảnh khác.
  if (!image) r.image_fallback = 'platform_logo';
  return r;
}

// 11/12 19:40 TĐH P0: homepage/live trả 0 đúng giờ cao điểm, phiên 19:00 rời lịch. Giữ phiên đã tới giờ trong 3 giờ,
// dò từng kênh qua API công khai của chính phòng (shop_page/live/ongoing?uid=). Xác nhận mới ghi "đang live"; không xác nhận
// thì chỉ "bắt đầu lúc HH:MM"; nguồn 403/captcha/đòi chữ ký thì DỪNG dò, ghi lại, không đoán.
export const STARTED_KEEP_MS = 3 * 3600e3, MAX_CHECK = 35;

// ongoing: {uid: ongoing_live|null} cho kênh đã dò được; prev: bản lượt trước (để giữ phiên đã rời lịch).
export function buildSanLive({live = [], plan = [], ongoing = {}, prev = null, check = null}, now = Date.now()) {
  const ids = new Set(), liveUid = new Set(), sessions = [];
  const meta = {};
  for (const it of plan) { const x = it?.item || it || {}; if (x.uid) meta[String(x.uid)] = x; }
  for (const s of prev?.sessions || []) if (s.uid && !meta[s.uid]) meta[s.uid] = {username: s.shop_name, shop_id: s.shop_id, avatar: s.image};
  const addLive = (r) => { if (r && r.is_live && !ids.has(r.id) && !liveUid.has(r.uid)) { ids.add(r.id); liveUid.add(r.uid); sessions.push(r); } };
  for (const it of live) addLive(row(it?.item || it || {}, 'live', now));
  for (const [uid, o] of Object.entries(ongoing)) {
    if (!o || !o.session_id) continue;
    const m = meta[uid] || {};
    const r = row({...o, view_count: undefined, uid, shop_id: m.shop_id, username: m.username, avatar: m.avatar}, 'live', now);
    if (!r) continue;
    r.live_checked_at = iso(now); r.live_source = 'live.shopee.vn shop_page/live/ongoing';
    const vc = num(o.view_count); if (vc !== null) r.view_count = vc; // lượt xem cộng dồn của phòng, không phải người đang xem
    addLive(r);
  }
  const keep = (r, st) => {
    if (!r || ids.has(r.id) || !(st > now - STARTED_KEEP_MS) || (liveUid.has(r.uid) && st <= now + 3600e3)) return;
    if (st <= now) { r.started = true; r.is_live = false; }
    ids.add(r.id); sessions.push(r);
  };
  for (const it of plan) { const x = it?.item || it || {}; keep(row(x, 'plan', now), num(x.start_time)); }
  // Phiên lượt trước đã tới giờ nhưng nguồn lịch bỏ: giữ tới 3 giờ, KHÔNG mang cờ đang live sang (phải dò lại).
  for (const s of prev?.sessions || []) {
    const st = Date.parse(s.start_time || '');
    if (Number.isFinite(st) && st <= now) {
      const {is_live, live_checked_at, live_source, view_count, viewers, ...rest} = s;
      keep({...rest, id: String(s.id).replace(':session:', ':started:'), is_live: false}, st);
    }
  }
  const today = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  sessions.sort((a, b) => (b.is_live - a.is_live) || ((b.day_vn === today) - (a.day_vn === today)) || (!!b.started - !!a.started)
    || String(a.day_vn).localeCompare(String(b.day_vn)) || (!!b.perk - !!a.perk) || String(a.start_time).localeCompare(String(b.start_time)));
  const liveN = sessions.filter((s) => s.is_live).length, startedN = sessions.filter((s) => s.started).length;
  const doc = {v: 2, source: 'live.shopee.vn homepage/live+plan + shop_page/live/ongoing', observed_at: iso(now),
    counts: {live: liveN, started: startedN, upcoming: sessions.length - liveN - startedN, total: sessions.length, today: sessions.filter((s) => s.day_vn === today).length, perk: sessions.filter((s) => s.perk).length,
      category: sessions.filter((s) => s.category).length, deal_from: sessions.filter((s) => s.deal_from_vnd).length, voucher_max: sessions.filter((s) => s.voucher_max_vnd).length,
      items: 0, items_note: 'API món trong phòng (live.shopee.vn session) trả 403 đòi đăng nhập; không vượt'},
    sessions};
  if (check) doc.live_check = check;
  // Bộ dò giờ vàng: có phiên đã tới giờ mà 0 phiên đang live, tính từ lúc nào.
  doc.no_live_since = startedN > 0 && liveN === 0 ? (prev?.no_live_since || iso(now)) : null;
  return doc;
}

// Thứ tự dò: kênh có phiên đã tới giờ (≤ 3 giờ), rồi phiên hôm nay, rồi còn lại; tối đa MAX_CHECK (trần subrequest Worker).
export function uidsToCheck({plan = [], prev = null}, now = Date.now()) {
  const score = new Map();
  const put = (uid, st) => {
    if (!/^\d+$/.test(String(uid || ''))) return;
    const s = st <= now && st > now - STARTED_KEEP_MS ? 0 : st - now < 18 * 3600e3 ? 1 : 2;
    score.set(String(uid), Math.min(score.get(String(uid)) ?? 9, s));
  };
  for (const it of plan) { const x = it?.item || it || {}; put(x.uid, num(x.start_time) || 0); }
  for (const s of prev?.sessions || []) put(s.uid, Date.parse(s.start_time || '') || 0);
  return [...score.entries()].sort((a, b) => a[1] - b[1]).map(([u]) => u).slice(0, MAX_CHECK);
}

// Dò từng kênh; gặp chặn thì dừng cả lượt dò (không vượt), trả kết quả phần đã dò.
export async function checkOngoing(uids, fetchFn = fetch, now = Date.now()) {
  const ongoing = {}, check = {at: iso(now), asked: uids.length, checked: 0, live: 0, blocked: false};
  for (const uid of uids) {
    let r, j = null;
    try { r = await fetchFn(`https://live.shopee.vn/api/v1/shop_page/live/ongoing?uid=${uid}`, {headers: H}); j = JSON.parse(await r.text()); } catch (e) { j = null; }
    if (!r || !r.ok || !j || (j.err_code ?? 0) !== 0 || j.error) {
      check.blocked = true; check.error = `ONGOING_${r?.status ?? 'net'}_${j?.error ?? j?.err_code ?? 'parse'}`;
      break;
    }
    check.checked++;
    const o = j.data?.ongoing_live || null;
    ongoing[uid] = o; if (o?.session_id) check.live++;
  }
  return {ongoing, check};
}

// 12/12 TĐH A2: ghép shop_id phiên (đang live + hôm nay) với món Shopee của chính gian đó trong deals:shopee (feed AccessTrade,
// đã qua live-deal-verify). Nhãn "Món của gian này đang giảm": KHÔNG phải giá trong live, không tính giá sau mã.
// Một câu D1 đọc 1 dòng jayt_kv; lọc trong D1 để Worker không phải parse cả khóa ~1 MB.
export const SHOP_DEALS_LABEL = 'Món của gian này đang giảm', SHOP_DEALS_MAX = 3;
export const SHOP_DEALS_SQL = `SELECT s.value AS shop, e.value AS item FROM jayt_kv k, json_each(k.payload, '$.items') e, json_each(?1) s
 WHERE k.key = 'deals:shopee' AND (
  CAST(COALESCE(json_extract(e.value, '$.shop_id'), json_extract(e.value, '$.shopid'), json_extract(e.value, '$.shopId'), '') AS TEXT) = s.value
  OR (COALESCE(json_extract(e.value, '$.product_url'), '') || ' ' || COALESCE(json_extract(e.value, '$.productUrl'), '') || ' ' || COALESCE(json_extract(e.value, '$.url'), '')
   || ' ' || COALESCE(json_extract(e.value, '$.route.url'), '') || ' ' || COALESCE(json_extract(e.value, '$.route.aff_link'), '') || ' ' || COALESCE(json_extract(e.value, '$.affiliate_url'), '')) GLOB ('*[/.F%]' || s.value || '[/.F%]*'))`;

const pct = (v) => { const n = num(v); return n === null || n <= 0 ? null : Math.round(n < 1 ? n * 100 : n); };
export function shopDealItem(x, now = Date.now()) {
  const name = String(x?.name || x?.title || '').trim();
  const image = String(x?.image || x?.image_url || x?.imageUrl || '');
  const price = num(x?.priceVnd ?? x?.salePrice ?? x?.price_vnd ?? x?.price); // deals:shopee ghi priceVnd
  const d = pct(x?.discountRate ?? x?.discount_rate ?? x?.discount_pct);
  const go = String(x?.goPath || '');
  const at = Date.parse(x?.observed_at || x?.observedAt || '');
  if (!name || !/^https:\/\//.test(image) || !(price > 0) || !d || !/^\/go\/[A-Za-z0-9_-]{1,180}$/.test(go)) return null;
  if (!Number.isFinite(at) || at > now + 60e3 || now - at > 24 * 3600e3) return null; // luật 19g: nguồn > 24 giờ thì bỏ
  const out = {name: name.slice(0, 90), image, price, discount_pct: d, go_url: 'https://jayt43.com' + go, source: 'deals:shopee (AccessTrade)', observed_at: iso(at)};
  // 12/12 TĐH duyệt: list_price chỉ từ listingPriceVnd của món đã qua live-deal-verify (verifiedAt trong 24 giờ) và lớn hơn giá bán; không suy giá gốc từ %.
  const list = num(x?.listingPriceVnd), ver = Date.parse(x?.verifiedAt || '');
  if (list > price && Number.isFinite(ver) && ver <= now + 60e3 && now - ver <= 24 * 3600e3) { out.list_price = list; out.list_price_verified_at = iso(ver); }
  return out;
}
export function shopsForDeals(doc, now = Date.now()) {
  const today = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  return [...new Set((doc?.sessions || []).filter((s) => s.shop_id && /^\d+$/.test(s.shop_id) && (s.is_live || s.day_vn === today)).map((s) => s.shop_id))];
}
export function attachShopDeals(doc, rows, now = Date.now()) {
  const by = {};
  for (const r of rows || []) {
    let x = r.item; if (typeof x === 'string') { try { x = JSON.parse(x); } catch { continue; } }
    const it = shopDealItem(x, now); if (!it) continue;
    const k = String(r.shop); (by[k] ||= new Map()).set(it.go_url, it);
  }
  const ok = new Set(shopsForDeals(doc, now));
  for (const s of doc.sessions || []) {
    const list = ok.has(s.shop_id) && by[s.shop_id] ? [...by[s.shop_id].values()].sort((a, b) => b.discount_pct - a.discount_pct).slice(0, SHOP_DEALS_MAX) : [];
    if (list.length) { s.shop_deals = list; s.shop_deals_label = SHOP_DEALS_LABEL; } else { delete s.shop_deals; delete s.shop_deals_label; }
  }
  doc.counts = {...doc.counts, shop_deals: (doc.sessions || []).filter((s) => s.shop_deals).length, shop_deals_asked: ok.size};
  return doc;
}

export function isStale(doc, now = Date.now()) {
  const t = Date.parse(doc?.observed_at || '');
  return !Number.isFinite(t) || now - t > STALE_MS;
}

async function getList(kind, limit) {
  const r = await fetch(`${API}${kind}?offset=0&limit=${limit}`, {headers: H});
  const t = await r.text();
  let j = null; try { j = JSON.parse(t); } catch {}
  if (!r.ok || !j || (j.err_code ?? 0) !== 0) throw new Error(`SOURCE_${kind}_${r.status}_${j?.error ?? j?.err_code ?? 'parse'}`);
  return j.data?.list || [];
}

async function readDoc(db) {
  const r = await db.prepare('SELECT details, checked_at FROM health_state WHERE monitor = ?').bind(MONITOR).first();
  try { return r ? JSON.parse(r.details) : null; } catch { return null; }
}

export async function refresh(env, now = Date.now()) {
  const db = env.JAYT_DATA_DB;
  let doc;
  const prev = await readDoc(db).catch(() => null);
  try {
    const [live, plan] = await Promise.all([getList('live', 50), getList('plan', 60)]);
    const {ongoing, check} = await checkOngoing(uidsToCheck({plan, prev}, now), fetch, now);
    doc = buildSanLive({live, plan, ongoing, prev, check}, now);
    const shops = shopsForDeals(doc, now);
    if (shops.length) {
      try { attachShopDeals(doc, (await db.prepare(SHOP_DEALS_SQL).bind(JSON.stringify(shops)).all()).results, now); }
      catch (e) { doc.shop_deals_error = String(e.message || e).slice(0, 120); }
    }
  } catch (e) {
    // Không lách: giữ bản tốt cũ, chỉ ghi lỗi để bộ dò thấy.
    const old = prev || {v: 1, observed_at: null, counts: {live: 0, upcoming: 0, total: 0}, sessions: []};
    doc = {...old, last_error: String(e.message || e).slice(0, 120), last_error_at: iso(now)};
  }
  await db.prepare('INSERT INTO health_state (monitor, details, checked_at) VALUES (?, ?, ?) ON CONFLICT (monitor) DO UPDATE SET details = excluded.details, checked_at = excluded.checked_at')
    .bind(MONITOR, JSON.stringify(doc), iso(now)).run();
  return doc;
}

export default {
  async scheduled(_ev, env, ctx) { ctx.waitUntil(refresh(env)); },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === 'GET' && url.pathname === '/flash') {
      // 12/12: flash sale các sàn ngoài Shopee do job GitHub flash-multi-job.mjs ghi (30 phút/lần).
      const r = await env.JAYT_DATA_DB.prepare('SELECT details FROM health_state WHERE monitor = ?').bind('san-flash-multi').first().catch(() => null);
      let doc = null; try { doc = r ? JSON.parse(r.details) : null; } catch {}
      doc = doc || {v: 1, observed_at: null, platforms: {}};
      const t = Date.parse(doc.observed_at || ''); doc.stale = !Number.isFinite(t) || Date.now() - t > 90 * 60e3;
      return new Response(JSON.stringify(doc), {headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=120', 'access-control-allow-origin': '*'}});
    }
    if (req.method !== 'GET' || url.pathname !== '/now') return new Response('not found', {status: 404});
    const key = new Request('https://jayt-san-live.cache/now'), cache = caches.default;
    let res = await cache.match(key);
    if (!res) {
      const doc = (await readDoc(env.JAYT_DATA_DB)) || {v: 1, observed_at: null, counts: {live: 0, upcoming: 0, total: 0}, sessions: []};
      // Phiên quá giờ kết thúc giữa hai lượt cron: hạ is_live ngay khi đọc.
      const now = Date.now();
      for (const s of doc.sessions || []) if (s.end_time && Date.parse(s.end_time) <= now) s.is_live = false;
      doc.stale = isStale(doc, now);
      res = new Response(JSON.stringify(doc), {headers: {'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60', 'access-control-allow-origin': '*'}});
      ctx.waitUntil(cache.put(key, res.clone()));
    }
    return res;
  },
};
