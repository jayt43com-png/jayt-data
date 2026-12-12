// 11/12 M4 (TĐH duyệt, M1 đồng ý): lịch sử giá TikTok TỰ QUAN SÁT theo ngày VN, lưu trong jayt_kv (16 khóa tiktok-price:NN).
// Deal chỉ khi giá hôm nay thấp hơn TRUNG VỊ các ngày trước (trong 30 ngày) >= 30% và có >= 7 ngày giá. Không đủ điểm: không xếp hạng.
// Trung vị (không phải đỉnh) để một ngày giá vọt không tạo "giá gốc giả".
export const MIN_DAYS = 7, WINDOW_DAYS = 30, KEEP_DAYS = 35, CHUNKS = 16, MIN_PCT = 30, MAX_PCT = 90;
const DAY = 86_400_000, VN = 7 * 3_600_000;
const dayKey = (ts) => new Date(ts + VN).toISOString().slice(0, 10);
const okId = (v) => /^\d{6,}$/.test(String(v ?? ''));
const okPrice = (n) => Number.isSafeInteger(n) && n >= 10_000 && n <= 100_000_000;

function put(items, pid, price, ts, now) {
  if (!okId(pid) || !okPrice(price) || !Number.isFinite(ts) || ts > now + 5 * 60_000 || now - ts > KEEP_DAYS * DAY) return;
  const it = items[pid] || (items[pid] = {d: {}});
  const k = dayKey(ts);
  if (!(it.d[k] <= price)) it.d[k] = price;
}

function prune(items, now) {
  const cut = dayKey(now - KEEP_DAYS * DAY);
  for (const [pid, it] of Object.entries(items)) {
    for (const k of Object.keys(it.d)) if (k < cut) delete it.d[k];
    if (!Object.keys(it.d).length) delete items[pid];
  }
  return items;
}

export function mergeDays(state, observations, now = Date.now()) {
  const items = structuredClone(state?.items || {});
  for (const o of observations || []) put(items, String(o?.product_id ?? ''), Number(o?.price_vnd), Date.parse(o?.observed_at ?? ''), now);
  return {v: 1, updated_at: new Date(now).toISOString(), items: prune(items, now)};
}

export function seedFromHistoryRows(state, rows, now = Date.now()) {
  const items = structuredClone(state?.items || {});
  for (const h of rows || []) {
    if (h?.source_kind && h.source_kind !== 'ACCESSTRADE_TIKTOK_V2_PRICE_OBSERVED') continue;
    const pid = String(h?.item_id ?? h?.product_id ?? '').replace(/^tiktok(?:shop)?:/i, '');
    put(items, pid, Number(h?.price_vnd ?? h?.price), Date.parse(h?.observed_at ?? ''), now);
  }
  return {v: 1, updated_at: state?.updated_at || null, items: prune(items, now)};
}

export function medianDeals(observations, state, now = Date.now(), {minDays = MIN_DAYS, minPct = MIN_PCT, maxPct = MAX_PCT} = {}) {
  const today = dayKey(now), from = dayKey(now - WINDOW_DAYS * DAY), out = [], seen = new Set();
  for (const o of observations || []) {
    const pid = String(o?.product_id ?? '');
    if (!okId(pid) || seen.has(pid) || !okPrice(o.price_vnd)) continue;
    if (!/^https:\/\//.test(String(o.image || '')) || !o.aff_link) continue;
    const days = Object.entries(state?.items?.[pid]?.d || {}).filter(([k]) => k >= from && k < today).sort(([a], [b]) => a.localeCompare(b));
    if (days.length < minDays) continue;
    const ps = days.map(([, p]) => p).sort((a, b) => a - b), m = ps.length;
    const median = Math.round(m % 2 ? ps[(m - 1) / 2] : (ps[m / 2 - 1] + ps[m / 2]) / 2);
    if (o.price_vnd >= median) continue;
    const pct = Math.round(((median - o.price_vnd) * 100) / median);
    if (pct < minPct || pct > maxPct) continue;
    seen.add(pid);
    out.push({
      domain: 'tiktok.com', product_id: pid, name: o.name, price_original: median, price_vnd: o.price_vnd, pct,
      image: o.image, url: o.url, aff_link: o.aff_link, cate: o.cate || null, shop_name: o.shop_name || null, update_time: o.observed_at || null,
      evidence_basis: 'MEDIAN_30D_SELF_OBSERVED',
      discount_evidence: {median_vnd: median, points: m, from: days[0][0], to: days[m - 1][0], below_usual_days: ps.filter((p) => p > o.price_vnd).length},
    });
  }
  return out;
}

// 12/12 M1 (B3): món giảm thật so trung vị, gói vào MỘT khóa D1 để cầu nối 30 phút đọc được (trước đây chỉ vòng mây đọc, rồi cầu nối xóa mất mức giảm).
// Giữ món của các lượt quét trước tới 24 giờ vì mỗi lượt chỉ quét một nhóm từ khóa. at = giờ đọc giá thật của từng món, không làm mới.
export const DEAL_KEY = 'tiktok-deal:trung-vi', DEAL_TTL_MS = 24 * 3_600_000;
export function gopDealTrungVi(cu, scan, now = Date.now()) {
  const items = {}, con = (at) => { const t = Date.parse(at ?? ''); return Number.isFinite(t) && t <= now + 5 * 60_000 && now - t <= DEAL_TTL_MS; };
  for (const [pid, x] of Object.entries(cu?.items || {})) if (con(x.at)) items[pid] = x;
  for (const pid of scan?.da_doc || []) if (items[pid] && Date.parse(scan.at) >= Date.parse(items[pid].at)) delete items[pid]; // vừa đọc lại mà không còn giảm sâu
  for (const x of scan?.items || []) {
    const e = x?.discount_evidence;
    if (x?.evidence_basis !== 'MEDIAN_30D_SELF_OBSERVED' || !okPrice(e?.median_vnd) || !okPrice(x.price_vnd) || !con(x.update_time)) continue;
    items[String(x.product_id)] = {name: x.name, price_vnd: x.price_vnd, median_vnd: e.median_vnd, points: e.points, from: e.from, to: e.to, at: x.update_time};
  }
  return {v: 1, updated_at: new Date(now).toISOString(), items};
}

export function toChunks(state) {
  const parts = Array.from({length: CHUNKS}, () => ({}));
  for (const [pid, it] of Object.entries(state?.items || {})) parts[Number(pid.slice(-6)) % CHUNKS][pid] = it;
  return parts.map((items, i) => ({key: 'tiktok-price:' + String(i).padStart(2, '0'), payload: JSON.stringify({v: 1, updated_at: state?.updated_at || null, items})}));
}

export function fromChunks(rows) {
  const items = {};
  let updated = null;
  for (const r of rows || []) {
    try { const j = JSON.parse(r.payload); Object.assign(items, j.items || {}); if (j.updated_at && (!updated || j.updated_at > updated)) updated = j.updated_at; } catch {}
  }
  return {v: 1, updated_at: updated, items};
}
