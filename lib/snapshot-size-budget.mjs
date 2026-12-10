// 11/12 M1 (P0 TĐH): gói site_snapshot_current 6,6 MB làm Worker vượt CPU (lỗi 1102 trên /studio-api/snapshot).
// Mọi chỗ ghi gói phải qua đây: cắt theo bậc tới khi <= trần; vẫn quá trần thì KHÔNG ghi, giữ gói cũ.
export const SNAPSHOT_MAX_BYTES = Number(process.env.JAYT_SNAPSHOT_MAX_BYTES || 3 * 1024 * 1024);

const bytes = value => Buffer.byteLength(typeof value === 'string' ? value : JSON.stringify(value));

export function snapshotTooLarge(text, max = SNAPSHOT_MAX_BYTES) {
 const n = bytes(text);
 return n > max ? {bytes: n, max} : null;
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

const STEPS = [
 ['pd-series-12', b => { for (const d of b.snapshot?.productDetails || []) if (d) d.price_series = thin(d.price_series, 12); }],
 // 11/12: routes 2 MB vì gộp ~570 route deal sống; /go của deal sống Worker tra được trong live_deals_multi (resolveLiveDealGo), nên chỉ giữ route mà gói còn nhắc tới (kệ, trang món, links, catalog). Chạy TRƯỚC links-dedupe.
 ['routes-used', b => { if (!Array.isArray(b.routes)) return; const text = JSON.stringify({snapshot: b.snapshot, links: b.resolver?.links, catalog: b.resolver?.catalog}); b.routes = b.routes.filter(r => !r?.goPath || text.includes('"' + r.goPath + '"')); }],
 // routes và resolver.links trùng goPath (607/617 ngày 10/12): Worker gộp theo goPath, giữ bản routes.
 ['links-dedupe', b => { const seen = new Set((b.routes || []).map(r => r && r.goPath)); if (Array.isArray(b.resolver?.links)) b.resolver.links = b.resolver.links.filter(l => !(l && seen.has(l.goPath))); }],
 ['catalog-600', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 600, ids, ['id', 'goPath', 'slug']); }],
 ['pd-150', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 150, ids, ['id', 'itemId', 'goPath', 'slug']); }],
 ['catalog-300', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 300, ids, ['id', 'goPath', 'slug']); }],
 ['pd-light', b => { for (const d of b.snapshot?.productDetails || []) if (d) { delete d.similar; delete d.similar_items; delete d.noteEvidence; delete d.pdp_missing; d.price_series = thin(d.price_series, 8); } }],
 ['pd-100', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 100, ids, ['id', 'itemId', 'goPath', 'slug']); }],
 ['deals-250', b => { const s = (b.snapshot?.shelves || []).find(x => x?.id === 'deals'); if (s && Array.isArray(s.items) && s.items.length > 250) s.items = s.items.slice(0, 250); }],
 ['catalog-150', (b, ids) => { if (b.resolver?.catalog) b.resolver.catalog = keepFirst(b.resolver.catalog, 150, ids, ['id', 'goPath', 'slug']); }],
 ['pd-60', (b, ids) => { if (b.snapshot?.productDetails) b.snapshot.productDetails = keepFirst(b.snapshot.productDetails, 60, ids, ['id', 'itemId', 'goPath', 'slug']); }],
 ['routes-shelf', b => { if (!Array.isArray(b.routes)) return; const text = JSON.stringify(b.snapshot?.shelves || []); b.routes = b.routes.filter(r => !r?.goPath || text.includes('"' + r.goPath + '"')); }],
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
