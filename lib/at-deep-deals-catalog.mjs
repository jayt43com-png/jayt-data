// 08/12: đưa deal giảm >=30% từ quét toàn trang AccessTrade (scripts/at-deep-deals-job.mjs)
// vào catalog mà build-snapshot đưa qua selectDeals. Không bịa giá gốc: chỉ giữ giá gốc khi nguồn có
// và lớn hơn giá bán; phần trăm khai của sàn đi theo đường tier B (declaredSalePct) sẵn có.
export const AT_DEEP_SCHEMA = 'jayt-at-deep-deals-v1';
export const AT_DEEP_SOURCE_TAG = 'at-deep-deals';
export const AT_DEEP_WINDOW_MS = 72 * 3600000;
const HELD_RE = /^(?:HELD|FAIL|ERROR|NEEDS_DATA|NO_DATA|MISSING|SOURCE_.*(?:MISSING|NOT_STAGED))/;
const GO_RE = /^\/go\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;
const UNSAFE_TEXT_RE = /[<>]|https?:\/\/|javascript:|data:/i;
const PLATFORMS = new Set(['lazada', 'tiki', 'cellphones', 'tiktokshop', 'shopee']);

const text = value => {
 if (typeof value !== 'string') return null;
 const out = value.replace(/\s+/g, ' ').trim();
 return out && !UNSAFE_TEXT_RE.test(out) ? out : null;
};
const money = value => {
 const n = typeof value === 'string' && value.trim() ? Number(value) : value;
 return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
};
const https = value => {
 if (typeof value !== 'string' || !value.trim()) return null;
 try {
  const url = new URL(value.trim());
  return url.protocol === 'https:' ? url.toString() : null;
 } catch { return null; }
};

export function atDeepToCatalogRecords(doc, {now = Date.now(), minPct = 30} = {}) {
 const empty = {records: [], links: [], dropped: {}};
 if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return empty;
 if (doc.schema && doc.schema !== AT_DEEP_SCHEMA) return empty;
 if (doc.fixtureOnly === true || (typeof doc.status === 'string' && HELD_RE.test(doc.status))) return empty;
 const records = [], links = [], dropped = {}, seen = new Set();
 const drop = reason => { dropped[reason] = (dropped[reason] ?? 0) + 1; };
 for (const row of Array.isArray(doc.records) ? doc.records : []) {
  if (!row || typeof row !== 'object' || row.fixtureOnly === true) { drop('INVALID'); continue; }
  const platform = String(row.platform ?? '').trim().toLowerCase();
  if (!PLATFORMS.has(platform)) { drop('PLATFORM'); continue; }
  const id = String(row.product_id ?? '').trim() || String(row.id ?? '').replace(/^[a-z]+:/, '').trim();
  if (!id || !/^[A-Za-z0-9._-]{1,80}$/.test(id) || seen.has(platform + ':' + id)) { drop('ID'); continue; }
  const name = text(row.title ?? row.name);
  if (!name) { drop('NAME'); continue; }
  const price = money(row.price_vnd);
  if (!price) { drop('PRICE'); continue; }
  const obsMs = Date.parse(row.observed_at ?? doc.observed_at);
  if (!Number.isFinite(obsMs) || obsMs > now || now - obsMs >= AT_DEEP_WINDOW_MS) { drop('STALE'); continue; }
  const listRaw = money(row.price_original ?? row.listing_price_vnd);
  const listPrice = listRaw && listRaw > price ? listRaw : null;
  const pct = listPrice ? Math.floor((listPrice - price) * 100 / listPrice) : Number(row.sale_pct_declared);
  if (!(pct >= minPct && pct <= 95)) { drop('PCT'); continue; }
  const url = https(row.url ?? row.product_url);
  const aff = https(row.aff_link);
  if (!url || !aff) { drop('LINK'); continue; }
  const goPath = GO_RE.test(String(row.go_link ?? '')) ? row.go_link : `/go/at-${platform}-${id}`.replace(/[^A-Za-z0-9/._-]/g, '-');
  const observedAt = new Date(obsMs).toISOString();
  const expiresAt = new Date(obsMs + AT_DEEP_WINDOW_MS).toISOString();
  const image = https(row.image);
  seen.add(platform + ':' + id);
  records.push({
   id, product_id: id, platform, merchant: platform, name, title: name,
   price_vnd: price,
   // Có giá gốc từ feed: đi đường bằng chứng giá niêm yết (tiết kiệm bằng đồng); không có: tier B phần trăm sàn khai.
   ...(listPrice ? {listing_price_vnd: listPrice, original_price_vnd: listPrice,
    discountEvidence: {source_kind: 'ACCESSTRADE_DATAFEED', source_url: url, price_vnd: price, listing_price_vnd: listPrice,
     observed_at: observedAt, source_updated_at: observedAt,
     // 11/12 M4: giá thường = trung vị giá JayT tự theo dõi (TikTok), kèm số ngày và khoảng ngày làm căn cứ.
     ...(row.discount_evidence?.median_vnd ? {basis: 'MEDIAN_30D_SELF_OBSERVED', median_vnd: row.discount_evidence.median_vnd,
      points: row.discount_evidence.points, from: row.discount_evidence.from, to: row.discount_evidence.to} : {})}}
    : {sale_pct_declared: pct, declaredSalePct: pct}),
   ...(image ? {image} : {}),
   ...(text(row.category) ? {category: text(row.category)} : {}),
   url, product_url: url, destination_url: url, source_url: url,
   aff_link: aff, affiliate_url: aff,
   ...(text(row.domain) ? {domain: text(row.domain)} : {}),
   observed_at: observedAt, source_updated_at: row.source_updated_at ?? observedAt, expires_at: expiresAt,
   availability: 'IN_STOCK', fixtureOnly: false, source: AT_DEEP_SOURCE_TAG
  });
  links.push({goPath, platform, channel: platform, destination_url: url, url, aff_link: aff, affiliate_url: aff,
   status: 'ACTIVE', verified: true, checked_at: observedAt, observed_at: observedAt, expires_at: expiresAt,
   fixtureOnly: false, source: AT_DEEP_SOURCE_TAG});
 }
 return {records, links, dropped};
}

// Ghép vào input.catalog; không đè bản ghi catalog sẵn có cùng sàn + id (bản cũ thắng).
// Không tự thêm link /go: link chỉ vào registry sau khi vòng D1 bấm kiểm thật (verifyCandidateLinks),
// một link chưa kiểm cùng đích sẽ làm entertainmentAction báo AMBIGUOUS_GO_BINDING.
export function mergeAtDeepIntoInput(input, doc, {now = Date.now(), normalizeCatalog, incoming: tiem = null} = {}) {
 const {records: incoming, dropped} = tiem ? {records: tiem, dropped: 0} : atDeepToCatalogRecords(doc, {now});
 if (!incoming.length) return {added: 0, dropped};
 const base = input.catalog
  ? (normalizeCatalog ? normalizeCatalog(input.catalog)
   : Array.isArray(input.catalog) ? {records: [...input.catalog]} : {...input.catalog, records: [...(input.catalog.records ?? [])]})
  : {records: [], priceObservations: []};
 const records = (base.records ?? []).filter(row => row?.source !== AT_DEEP_SOURCE_TAG);
 const have = new Set(records.map(row => String(row?.platform ?? row?.merchant ?? '').toLowerCase() + ':' + String(row?.id)));
 let added = 0;
 for (const row of incoming) {
  if (have.has(row.platform + ':' + row.id)) continue;
  records.push(row); added++;
 }
 // 17/12 M1: base đã chuẩn hóa, cờ fixtureOnly gốc của nó = 'có một món mẫu'. Giữ cờ đó thì lần chuẩn hóa sau đánh dấu CẢ kho là mẫu; mỗi món đã mang cờ riêng.
 const {fixtureOnly: _goc, ...giu} = base;
 input.catalog = {...giu, ...(input.catalog?.fixtureOnly === true || input.catalog?.publication === 'HELD_FIXTURE' ? {fixtureOnly: true} : {}), records};
 return {added, dropped};
}

// Lấy tệp quét mới nhất từ nhánh at-scan (GitHub at-full-scan đẩy lên) ra thư mục tạm cho at-deep-deals-job.
// Chỉ đọc git; lỗi thì trả null để vòng D1 giữ nguyên dữ liệu cũ.
export async function extractAtScanBranch({root = '.', ref = 'origin/at-scan', fetch = true, match = null} = {}) {
 const {execFileSync} = await import('node:child_process');
 const {mkdtempSync, writeFileSync} = await import('node:fs');
 const {tmpdir} = await import('node:os');
 const {join} = await import('node:path');
 const git = (...args) => execFileSync('git', ['-C', root, ...args], {encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'ignore']});
 if (fetch) git('fetch', '-q', '--depth=1', 'origin', '+refs/heads/at-scan:refs/remotes/origin/at-scan');
 // 10/12 M1: root vòng mây là state/cloud (thư mục con) → đường dẫn tương đối ra rỗng, files=0, Shopee deep 0. --full-tree đọc từ gốc kho.
 const files = git('ls-tree', '--full-tree', '--name-only', ref, 'state/at-scan/').split('\n').map(s => s.trim())
  .filter(name => /^state\/at-scan\/[A-Za-z0-9._-]+\.json$/.test(name) && !name.endsWith('/summary.json') && (!match || match.test(name)));
 if (!files.length) return null;
 const dir = mkdtempSync(join(tmpdir(), 'at-scan-'));
 for (const name of files) writeFileSync(join(dir, name.split('/').pop()), git('show', `${ref}:${name}`));
 return {dir, files: files.length};
}
