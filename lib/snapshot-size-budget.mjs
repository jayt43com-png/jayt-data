// 11/12 M1 (P0 TĐH): gói site_snapshot_current 6,6 MB làm Worker vượt CPU (lỗi 1102 trên /studio-api/snapshot).
// Mọi chỗ ghi gói phải qua đây: cắt theo bậc tới khi <= trần; vẫn quá trần thì KHÔNG ghi, giữ gói cũ.
// 11/12 TĐH duyệt có điều kiện: 3,3 MiB vì đã có (a) dò sau ghi qua canonical_deployment (snapshot-probe.mjs, seen200) và
// (b) lưu gói cũ trước khi ghi + tự trả gói cũ khi 1102/5xx hoặc gói > 3 MiB mà dò mù, mở Issue goi-day.
export const SNAPSHOT_MAX_BYTES = Number(process.env.JAYT_SNAPSHOT_MAX_BYTES || Math.round(3.3 * 1024 * 1024));

const bytes = value => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value));

export function snapshotTooLarge(text, max = SNAPSHOT_MAX_BYTES) {
 const n = bytes(text);
 return n > max ? {bytes: n, max} : null;
}

// 12/12 M2: lượt gắn trước khi ghi lấp đầy gói tới sát trần, nên lượt gắn sau (đánh giá, mã mới) và job Đà Nẵng mỗi giờ không còn chỗ ghi.
// Phần deal-có-mã THÊM chỉ được lấp tới trần trừ khoản chừa này; món đang có và mốc từng sàn không bị cắt.
export const CHUA_CHO = 24 * 1024;
export const BAO_DONG = 0.85;
// 13/12 TĐH: bậc cắt chi tiết nhắm 90% trần để vòng sau thêm deal không vượt; trần ghi vẫn là SNAPSHOT_MAX_BYTES.
export const MUC_TIEU = Math.floor(SNAPSHOT_MAX_BYTES * 0.9);
// Một dòng cỡ từng phần gói + % trần, in mỗi vòng; từ 85% trần thì kèm ::warning::.
export function doCoGoi(body, {max = SNAPSHOT_MAX_BYTES} = {}) {
 const s = body?.snapshot ?? body ?? {}, kb = v => v === undefined ? 0 : Math.round(bytes(v) / 1024), ke = {};
 for (const x of s.shelves || []) { const k = x?.id === 'deals' ? 'deals' : /^vouchers/.test(x?.id) ? 'ma' : 'ke_khac'; ke[k] = (ke[k] || 0) + bytes(x); }
 const tong = bytes(body), pct = tong / max;
 const phan = {...Object.fromEntries(Object.entries(ke).map(([k, v]) => [k, Math.round(v / 1024)])), snap_khac: kb({...s, shelves: undefined}), routes: kb(body?.routes), packed: kb(body?.packed), resolver: kb(body?.resolver)};
 const dong = 'GOI_CO ' + tong + '/' + max + ' ' + (pct * 100).toFixed(1) + '% KB ' + Object.entries(phan).map(([k, v]) => k + '=' + v).join(' ');
 return {tong, pct, phan, dong: dong + (pct >= BAO_DONG ? '\n::warning::GOI_CO_85 goi ' + (pct * 100).toFixed(1) + '% tran' : '')};
}

// Ném lỗi khi quá trần; dùng ở bước ghi D1.
export function assertSnapshotSize(text, max = SNAPSHOT_MAX_BYTES) {
 const over = snapshotTooLarge(text, max);
 if (over) throw Object.assign(Error(`SNAPSHOT_PAYLOAD_TOO_LARGE:${over.bytes}>${over.max}`), {code: 'SNAPSHOT_PAYLOAD_TOO_LARGE', ...over});
 return bytes(text);
}

const thin = (series, keep) => {
 if (!Array.isArray(series) || series.length <= keep) return series;
 const out = [], step = (series.length - 1) / (keep - 1);
 for (let i = 0; i < keep; i++) out.push(series[Math.round(i * step)]);
 return out;
};

// Món đang nằm trên kệ (khách thấy) được giữ trước khi cắt bớt danh sách.
const shelfIds = body => {
 const ids = new Set();
 for (const shelf of body?.snapshot?.shelves || []) for (const it of shelf?.items || []) {
  for (const k of ['id', 'itemId', 'goPath', 'slug']) if (it && typeof it[k] === 'string') ids.add(it[k]);
 }
 return ids;
};
const keepFirst = (rows, n, ids, keys) => {
 if (!Array.isArray(rows) || rows.length <= n) return rows;
 const hit = r => keys.some(k => r && typeof r[k] === 'string' && ids.has(r[k]));
 const pri = rows.filter(hit), rest = rows.filter(r => !hit(r));
 return [...pri, ...rest].slice(0, n);
};

export function balanceDeals(items, n) {
 const keep = new Set(items.filter(x => x?.best_coupon).slice(0, n));
 const groups = new Map();
 for (const x of items) if (!keep.has(x)) { const k = x?.platform || '?'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x); }
 const lists = [...groups.values()];
 for (let i = 0; keep.size < n && lists.some(l => i < l.length); i++) for (const l of lists) if (i < l.length && keep.size < n) keep.add(l[i]);
 return items.filter(x => keep.has(x));
}

const STEPS = [
 ['pd-series-12', b => { for (const d of b.snapshot?.productDetails || []) if (d) d.price_series = thin(d.price_series, 12); }],
 // 11/12 TĐH: KHÔNG cắt routes (bản production chưa có /go dự phòng trong live_deals_multi; link mua ưu tiên trên cỡ gói).
 // routes và resolver.links trùng goPath (607/617 ngày 10/12): Worker gộp theo goPath, giữ bản routes.
 ['links-dedupe', b => { const seen = new Set((b.routes || []).map(r => r && r.goPath)); if (Array.isArray(b.resolver?.links)) b.resolver.links = b.resolver.links.filter(l => !(l && seen.has(l.goPath))); }],
 ['catalog-600', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 600, ids, ['id', 'goPath', 'slug']); }],
 ['pd-150', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 150, ids, ['id', 'itemId', 'goPath', 'slug']); }],
 ['catalog-300', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 300, ids, ['id', 'goPath', 'slug']); }],
 ['pd-light', b => { for (const d of b.snapshot?.productDetails || []) if (d) { delete d.similar; delete d.similar_items; delete d.noteEvidence; delete d.pdp_missing; d.price_series = thin(d.price_series, 8); } }],
 ['pd-100', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 100, ids, ['id', 'itemId', 'goPath', 'slug']); }],
 // 11/12 Chủ tịch (luật 22): không bậc nào được cắt kệ deals, routes, kệ mã hay best_coupon; bậc deals-250 đã bỏ. Chỉ cắt phần chi tiết (productDetails, catalog, price_series).
 ['catalog-150', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 150, ids, ['id', 'goPath', 'slug']); }],
 ['pd-60', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 60, ids, ['id', 'itemId', 'goPath', 'slug']); }],
 ['pd-series-0', b => { for (const d of b.snapshot?.productDetails || []) if (d) d.price_series = thin(d.price_series, 4); }],
 ['catalog-60', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 60, ids, ['id', 'goPath', 'slug']); }],
 ['pd-30', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 30, ids, ['id', 'itemId', 'goPath', 'slug']); }],
];

// Cắt tại chỗ trên body; trả về các bậc đã dùng và cỡ cuối (đo bằng toText).
export function fitSnapshotBudget(body, {max = SNAPSHOT_MAX_BYTES, toText = JSON.stringify} = {}) {
 const before = bytes(toText(body));
 const used = [];
 let size = before;
 if (size <= max) return {before, after: size, steps: used, fits: true};
 const ids = shelfIds(body);
 for (const [name, apply] of STEPS) {
  apply(body, ids);
  used.push(name);
  size = bytes(toText(body));
  if (size <= max) break;
 }
 return {before, after: size, steps: used, fits: size <= max};
}
