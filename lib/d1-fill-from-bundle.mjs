// 06/12 TĐH (V2-11717): dòng D1 do build-snapshot đẩy mỏng hơn gói vừa export. Đo 06/12 00:57: mã vouchers-* trên D1 47/0/0/0/0
// (Shopee/TikTok/Lazada/Tiki/CellphoneS) so với gói 150/10/23/22/25; 0 mẹo so với 10. Worker production chọn D1 khi D1 mới hơn gói tĩnh
// -> khách chỉ thấy 47 mã Shopee. Mang mã còn hạn và mẹo từ gói sang D1, mỗi mã kèm đúng route /go của nó.
// Luật: route trùng goPath làm Worker bỏ cả bảng route -> chỉ thêm goPath chưa có; mã không có route hợp lệ (luật isValidSnapshotRouteEntry
// của _worker.js) thì không thêm; mã có ảnh cục bộ (/assets, production chưa có tệp) thì không thêm; không vượt maxBytes (ngưỡng pheu-deal).
// Mẹo chỉ mang khi D1 < 3 mẹo còn hạn, mọi nguồn có trong D1 (deal cùng giá); ảnh nguồn lấy theo món D1; không thêm khóa mới.
// Deal Lazada/TikTok chưa mang: ảnh trong gói là /assets cục bộ, cần ảnh gốc của sàn trước.

const GO_RE = /^\/go\/snapshot-[0-9a-f]{24}$/;
const AFF_PATH = /^\/deep_link\/7056405346456083290(?:\/\d{10,25})?$/;
const DEST_HOSTS = new Set(['tiki.vn', 'www.tiki.vn', 'cellphones.com.vn', 'www.cellphones.com.vn', 'shopee.vn', 'www.shopee.vn',
  'shop.tiktok.com', 'www.tiktok.com', 'tiktok.com', 'lazada.vn', 'www.lazada.vn']);
const BAD_CHARS = /[\x00-\x1f\x7f\s]/;

function destOk(raw) {
  if (typeof raw !== 'string' || !raw.startsWith('https://') || raw.length > 4096 || BAD_CHARS.test(raw)) return false;
  let u; try { u = new URL(raw); } catch { return false; }
  if (u.username || u.password || u.port) return false;
  const authority = raw.slice(8).split(/[/?#]/, 1)[0];
  return !!authority && !/[:@\\]/.test(authority) && DEST_HOSTS.has(u.hostname);
}

export function validSnapshotRoute(r) {
  if (!r || typeof r !== 'object' || typeof r.goPath !== 'string' || !GO_RE.test(r.goPath)) return false;
  if (r.status !== 'verified' || r.fixtureOnly !== false || !destOk(r.destination_url)) return false;
  const a = r.aff_link;
  if (typeof a !== 'string' || a.length > 4096 || a.includes('#') || BAD_CHARS.test(a)) return false;
  let u; try { u = new URL(a); } catch { return false; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.host !== 'go.isclix.com' || !AFF_PATH.test(u.pathname)) return false;
  if ([...u.searchParams.keys()].some((k) => k !== 'url') || u.searchParams.getAll('url').length !== 1) return false;
  return u.searchParams.get('url') === r.destination_url;
}

export function compactSnapshotRoute(r) {
  return {
    goPath: r.goPath,
    status: 'verified',
    fixtureOnly: false,
    aff_link: r.aff_link,
    destination_url: r.destination_url,
    platform: typeof r.platform === 'string' ? r.platform : ''
  };
}

export function extractLiveDealsRoutes(bundle, {maxRoutes = 1200} = {}) { // 10/12 M1: 200/san x 5 + du (truoc 800 lam deal thu 801+ mat link /go)
  const deals = Array.isArray(bundle?.liveDealsMulti) ? bundle.liveDealsMulti : [];
  if (!deals.length || !Array.isArray(bundle?.routes)) return [];
  const bRoutes = new Map();
  for (const r of bundle.routes) if (validSnapshotRoute(r) && !bRoutes.has(r.goPath)) bRoutes.set(r.goPath, r);
  const seen = new Set(), out = [];
  for (const d of deals) {
    const gp = typeof d?.goPath === 'string' ? d.goPath : '';
    if (!gp || seen.has(gp) || !bRoutes.has(gp)) continue;
    seen.add(gp);
    out.push(compactSnapshotRoute(bRoutes.get(gp)));
    if (out.length >= maxRoutes) break;
  }
  return out;
}

const live = (x, now) => Date.parse(x?.expires_at || x?.expiresAt || '') > now;
const bytesOf = (v) => JSON.stringify(v).length + 1;
const httpsOrNull = (img) => (typeof img === 'string' && img.startsWith('https://') ? img : null);

export function fillD1FromBundle(payload, bundle, {now = Date.now(), maxBytes = 8.4 * 1024 * 1024, minTips = 3, maxTips = 10, maxLiveDealRoutes = 1200} = {}) {
  const out = {vouchers: {}, tips: 0, routes: 0, held: 0};
  const snap = payload?.snapshot, bsnap = bundle?.snapshot;
  if (!snap || !Array.isArray(snap.shelves) || !Array.isArray(payload.routes) || !bsnap || !Array.isArray(bsnap.shelves)) return out;
  const haveRoute = new Set(payload.routes.map((r) => r?.goPath).filter(Boolean));
  const bRoutes = new Map();
  for (const r of Array.isArray(bundle.routes) ? bundle.routes : []) if (validSnapshotRoute(r) && !bRoutes.has(r.goPath)) bRoutes.set(r.goPath, r);
  let bytes = JSON.stringify(payload).length;
  const d1Shelf = (id) => snap.shelves.find((s) => s?.id === id);
  const count = (id) => (d1Shelf(id)?.items || []).length;

  // 0) P0 Đường mua (Chỉ thị 19): giữ đủ route /go/snapshot-* của liveDealsMulti (Worker tra parsed.routes của D1; ~366B/route, dưới trần cứng 8,5 MB).
  for (const route of extractLiveDealsRoutes(bundle, {maxRoutes: maxLiveDealRoutes})) {
    if (haveRoute.has(route.goPath)) continue;
    const add = bytesOf(route);
    if (bytes + add > maxBytes) { out.held++; continue; }
    payload.routes.push(route); haveRoute.add(route.goPath); bytes += add; out.routes++;
  }

  // 1) Mã: sàn ít mã nhất trên D1 trước (ngân sách có hạn thì sàn trống được trước).
  const vShelves = bsnap.shelves.filter((s) => /^vouchers-/.test(s?.id || '') && Array.isArray(s.items) && s.items.length);
  vShelves.sort((a, b) => count(a.id) - count(b.id));
  for (const bs of vShelves) {
    let ds = d1Shelf(bs.id);
    const ids = new Set((ds?.items || []).map((x) => x?.id));
    const key = bs.id.slice('vouchers-'.length);
    for (const it of bs.items) {
      // 11/12 M2 (TĐH, báo cáo sáng M3): mã cùng id đã có trên D1 thì THAY bằng bản gói khi bản gói đọc nguồn mới hơn.
      // Trước đây bỏ qua -> mã TikTok/CellphoneS/Tiki giữ checkedAt 01:03 cả ngày dù nguồn đọc lại mỗi vòng.
      if (it?.id && ids.has(it.id) && ds && live(it, now) && (it.image == null || httpsOrNull(it.image))) {
        const i = ds.items.findIndex((x) => x?.id === it.id);
        const oldMs = Date.parse(ds.items[i]?.source?.checkedAt || ''), newMs = Date.parse(it.source?.checkedAt || '');
        if (i >= 0 && Number.isFinite(newMs) && !(newMs <= oldMs) && (it.goPath === ds.items[i].goPath || haveRoute.has(it.goPath))) {
          const add = bytesOf(it) - bytesOf(ds.items[i]);
          if (bytes + add <= maxBytes) { ds.items[i] = it; bytes += add; out.refreshed = (out.refreshed || 0) + 1; }
        }
        continue;
      }
      if (!it?.id || ids.has(it.id) || !live(it, now) || (it.image != null && !httpsOrNull(it.image))) continue;
      const rawRoute = haveRoute.has(it.goPath) ? null : bRoutes.get(it.goPath);
      if (!rawRoute && !haveRoute.has(it.goPath)) continue;
      const route = rawRoute ? compactSnapshotRoute(rawRoute) : null;
      const shell = ds ? null : {id: bs.id, title: bs.title, status: bs.status || 'READY', emptyReason: bs.emptyReason ?? null, items: []};
      const add = bytesOf(it) + (route ? bytesOf(route) : 0) + (shell ? bytesOf(shell) : 0);
      if (bytes + add > maxBytes) { out.held++; continue; }
      if (shell) { snap.shelves.push(shell); ds = shell; }
      if (!Array.isArray(ds.items)) ds.items = [];
      ds.items.push(it); ids.add(it.id); bytes += add;
      if (route) { payload.routes.push(route); haveRoute.add(route.goPath); out.routes++; }
      out.vouchers[key] = (out.vouchers[key] || 0) + 1;
    }
    if (ds && ds.items?.length && ds.status === 'EMPTY') { ds.status = bs.status || 'READY'; ds.emptyReason = bs.emptyReason ?? null; }
  }

  // 2) Mẹo: chỉ khi D1 < minTips mẹo còn hạn; mọi nguồn phải có trên D1 (deal cùng giá); ảnh nguồn theo món D1.
  const tips = snap.copy && Array.isArray(snap.copy.tips) ? snap.copy.tips : null;
  const bTips = Array.isArray(bsnap.copy?.tips) ? bsnap.copy.tips : [];
  const liveTip = (t) => !t?.expiresAt || Date.parse(t.expiresAt) > now;
  if (tips && tips.filter(liveTip).length < minTips) {
    const have = new Set(tips.map((t) => t?.id));
    for (const t of bTips) {
      if (tips.length >= maxTips) break;
      if (!t?.id || have.has(t.id) || !t.expiresAt || !(Date.parse(t.expiresAt) > now) || !Array.isArray(t.sources) || !t.sources.length) continue;
      const sources = [];
      for (const s of t.sources) {
        const item = (d1Shelf(s?.shelfId)?.items || []).find((x) => x?.id === s?.itemId);
        if (!item || (s.priceVnd !== undefined && Number(s.priceVnd) !== Number(item.priceVnd))) break;
        sources.push(Object.hasOwn(s, 'image') ? {...s, image: httpsOrNull(item.image)} : {...s});
      }
      if (sources.length !== t.sources.length) continue;
      const copy = {...t, sources};
      const add = bytesOf(copy);
      if (bytes + add > maxBytes) { out.held++; continue; }
      tips.push(copy); have.add(t.id); bytes += add; out.tips++;
    }
  }
  return out;
}

const LOCAL_IMG_RE = /^\/img\/[A-Za-z0-9_./-]+\.(?:webp|jpe?g|png|avif)$/i;

export function collectLocalImgPaths(snapshot, {shelfIds = ['danang-events']} = {}) {
  const allow = new Set(Array.isArray(shelfIds) ? shelfIds : ['danang-events']);
  const found = new Set();
  for (const sh of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
    if (!sh || !allow.has(sh.id) || !Array.isArray(sh.items)) continue;
    for (const it of sh.items) {
      if (!it || typeof it !== 'object') continue;
      for (const src of [it.image, it.media?.src]) {
        if (typeof src === 'string' && LOCAL_IMG_RE.test(src)) found.add(src);
      }
    }
  }
  return [...found];
}

export async function probeLiveLocalImages(paths, {baseUrl = 'https://jayt43.com', fetchImpl = globalThis.fetch, timeoutMs = 6000} = {}) {
  const list = [...new Set((Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && LOCAL_IMG_RE.test(p)))];
  const live = new Set();
  const missing = [];
  const origin = String(baseUrl || 'https://jayt43.com').replace(/\/+$/, '');
  if (!list.length || typeof fetchImpl !== 'function') return {live, missing, checked: 0};
  await Promise.all(list.map(async (p) => {
    try {
      const res = await fetchImpl(`${origin}${p}`, {method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs)});
      const ct = String(res?.headers?.get?.('content-type') || '');
      if (res?.status === 200 && /^image\//i.test(ct)) live.add(p);
      else missing.push(p);
    } catch {
      missing.push(p);
    }
  }));
  return {live, missing, checked: list.length};
}

// 13/12 M5 (TĐH): ảnh sự kiện nằm trên nhánh anh-phim, Worker trả ở /anh-may/<10 hex>.webp. Hỏi thẳng nhánh, không hỏi jayt43.com (trang trả 403 cho máy GitHub nên trước đây ảnh sự kiện nào cũng bị gỡ).
export const NHANH_ANH = 'https://raw.githubusercontent.com/jayt43com-png/jayt-data/anh-phim';
export function doiDuongAnhMay(snapshot, {shelfIds = ['danang-events']} = {}) {
  const doi = (s) => typeof s === 'string' ? s.replace(/^\/img\/([0-9a-f]{10}\.webp)$/, '/anh-may/$1') : s;
  let n = 0;
  for (const sh of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
    if (!sh || !shelfIds.includes(sh.id) || !Array.isArray(sh.items)) continue;
    for (const it of sh.items) {
      if (!it || typeof it !== 'object') continue;
      const moi = doi(it.image), src = doi(it.media?.src);
      if (moi !== it.image || src !== it.media?.src) n++;
      it.image = moi;
      if (it.media && src !== it.media.src) it.media = {...it.media, src};
    }
  }
  return n;
}

// 08/12 V4: ảnh /img/<hash>.webp mới chỉ tồn tại trên production sau khi deploy studio.
// Trước khi deploy, bản ghi D1 không được trỏ tới ảnh /img/ 404 (gây lỗi console 404 và su-kien 0/2 trên jayt43.com).
export function stripUndeployedEventImages(snapshot, liveImgPaths, {shelfIds = ['danang-events'], reason = 'EVENT_PHOTO_NOT_DEPLOYED'} = {}) {
  const allow = new Set(Array.isArray(shelfIds) ? shelfIds : ['danang-events']);
  const liveSet = liveImgPaths instanceof Set ? liveImgPaths : new Set(Array.isArray(liveImgPaths) ? liveImgPaths : []);
  const out = {checked: 0, stripped: 0, kept: 0, removedPaths: []};
  for (const sh of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
    if (!sh || !allow.has(sh.id) || !Array.isArray(sh.items)) continue;
    for (const it of sh.items) {
      if (!it || typeof it !== 'object') continue;
      const img = typeof it.image === 'string' && LOCAL_IMG_RE.test(it.image) ? it.image : null;
      const mediaSrc = typeof it.media?.src === 'string' && LOCAL_IMG_RE.test(it.media.src) ? it.media.src : null;
      const candidate = img || mediaSrc;
      if (!candidate) continue;
      out.checked++;
      if (liveSet.has(candidate) && (!img || liveSet.has(img)) && (!mediaSrc || liveSet.has(mediaSrc))) {
        out.kept++;
        continue;
      }
      it.image = null;
      delete it.photo_credit;
      if (it.media && typeof it.media === 'object') {
        it.media = {
          ...it.media,
          src: null,
          srcset: '',
          fallback: {...(it.media.fallback ?? {}), active: true, excludeFromImageRow: true},
        };
      }
      it.photo_reason = reason;
      out.stripped++;
      if (!out.removedPaths.includes(candidate)) out.removedPaths.push(candidate);
    }
  }
  return out;
}
