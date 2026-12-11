// publish-live-deals-multi.mjs (30/11 TDH) - dua deal da san (liveDealsMulti cua goi tinh) len bang D1 live_deals_multi.
// Ly do: Worker chi dung liveDealsMulti cua goi tinh khi goi <= 6 gio; goi tinh chi doi khi deploy -> web that mat deal Shopee/Lazada/TikTok
// 6 gio sau moi lan deploy. Bang D1 nay duoc vong du lieu lam moi moi lan export; Worker doc khi goi tinh da cu.
// Anh: dung imageRemote (CDN chinh thuc trong CSP), vi anh cuc bo /assets/deals/* cua deal moi khong co trong goi da deploy.
// Dung: node scripts/publish-live-deals-multi.mjs <duong-dan-site-snapshot-bundle.json> [--dry-run]
// Can env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID; database_id doc tu wrangler.toml. Khong in khoa.
import {readFile, writeFile, mkdir, rename} from 'node:fs/promises';
import {dirname} from 'node:path';
import {d1Client} from './price-feed-job.mjs';
import {extractLiveDealsRoutes} from '../lib/d1-fill-from-bundle.mjs';
import {hydrateStudioBundle} from '../lib/compact-studio-bundle.mjs';
import {normalizeDealPayload} from '../lib/aff-campaign.mjs';
import {ganLichSu, dongLichSuMoi, RUN_LICH_SU} from '../lib/lich-su-gia.mjs';
import {ganSoSan} from '../lib/so-san.mjs';

const LIVE_DEALS_ROUTES_FILE = 'state/cloud/live-deals-routes.json';

const MIN_PER_PLATFORM_KEEP = 0.5; // chot "khong bao gio te hon": san nao roi > 1/2 so voi lan dang co tren D1 thi KHONG ghi de san do
export function toD1Rows(bundle, now = Date.now()) {
  // 10/12 M2: since 09/12 the bundle is compacted (best_coupon / coupons_applicable -> string ids + snapshot.couponCatalog).
  // Rows written raw carried only the id (171/765 deals), the card had no coupon object and "Chép mã và mua" vanished. Hydrate first.
  bundle = hydrateStudioBundle(bundle);
  const rows = [];
  // 08/12 TDH: link mua di kem tung deal (payload.route). Snapshot D1 da cham tran (9,1 MB bi D1 tu choi, ma 7500)
  // nen 631 link moi khong vao duoc bang tra -> /go/snapshot-* 404. Worker tra tiep route trong bang nay.
  const routeByGo = new Map(extractLiveDealsRoutes(bundle).map((r) => [r.goPath, r]));
  for (const d of Array.isArray(bundle?.liveDealsMulti) ? bundle.liveDealsMulti : []) {
    if (!d || typeof d.id !== 'string' || !d.id || typeof d.platform !== 'string' || !d.imageRemote) continue;
    const obs = Date.parse(d.observedAt); if (!Number.isFinite(obs) || obs > now) continue;
    if (!/^\/go\/[A-Za-z0-9_-]{1,180}$/.test(String(d.goPath || ''))) continue;
    const route = routeByGo.get(d.goPath);
    const payload = {...d, image: d.imageRemote, media: undefined, ...(route ? {route: {aff_link: route.aff_link, destination_url: route.destination_url}} : {})};
    normalizeDealPayload(payload); // 10/12 M3-A: deep link luon neu chien dich
    delete payload.imageRemote; delete payload.media;
    rows.push({id: d.id, platform: d.platform, observed_at: new Date(obs).toISOString(), payload: JSON.stringify(payload)});
  }
  return rows;
}
// 09/12 TDH (Chu tich chup the "Noi chien Elmich -59%": gach 4.618.000d, D1 deal_history 30 ngay chi 1.872.000-2.340.000d).
// Gia gach san treo cao hon dinh lich su 30 ngay > 15% la gia goc gia (luat 20d): danh dau unverifiedDiscount + list_over_history
// (giao dien da an -X%, gach, "Bot") va ha discountRate ve muc giam that so voi dinh lich su, de mon khong dung dau ke "giam sau".
// deal_history chi ghi khi gia doi, nen 1 dong cu >= 3 ngay = gia dung yen tu do. Chi ap khi lan do dau cach >= 3 ngay; khong co lich su thi giu nguyen (khong doan).
// 09/12 Chu tich duyet ("oke"): o lon + danh sach deal chi chan khi gia gach >= 2 lan dinh lich su (truoc 1,15).
export const HIST_OVER = 2, HIST_MIN_N = 1, HIST_MIN_DAYS = 3;
export const histKey = (domain, id) => `${domain}|${String(id).split(':').pop()}`;
export function guardStrikeVsHistory(rows, hist, now = Date.now()) {
  let flagged = 0;
  const out = rows.map((r) => {
    const p = JSON.parse(r.payload);
    const h = hist.get(histKey(p.domain, p.id));
    const list = Number(p.listingPriceVnd), price = Number(p.priceVnd);
    if (!h || h.n < HIST_MIN_N || now - Date.parse(h.tu) < HIST_MIN_DAYS * 86400000) return r;
    if (!(list > 0 && price > 0 && h.mx > 0) || list <= h.mx * HIST_OVER) return r;
    flagged++;
    const real = h.mx > price ? Math.round((h.mx - price) / h.mx * 100) : 0;
    Object.assign(p, {unverifiedDiscount: true, list_over_history: true, history_peak_vnd: h.mx, discountRate: real, listedDiscountRate: p.discountRate});
    return {...r, payload: JSON.stringify(p)};
  });
  return {rows: out, flagged};
}
async function readHistory(query, rows, now = Date.now()) {
  // 09/12 TDH: loc kem domain de di chi muc (domain, product_id) - ban cu quet ca bang moi lan goi (6,5 trieu dong doc D1/ngay).
  const byDomain = new Map();
  for (const r of rows) { const p = JSON.parse(r.payload); const d = String(p.domain || ''), pid = String(p.id).split(':').pop(); if (!d || !pid) continue; if (!byDomain.has(d)) byDomain.set(d, new Set()); byDomain.get(d).add(pid); }
  const since = new Date(now - 120 * 86400000).toISOString(), hist = new Map();
  for (const [domain, set] of byDomain) for (let i = 0, keys = [...set]; i < keys.length; i += 80) {
    const part = keys.slice(i, i + 80);
    // 12/12 M2 (TĐH: lịch sử giá): đọc từng dòng đổi giá thay vì gộp - cùng số dòng quét (rows read); gộp mx/n/tu trong JS, giữ ds cho lib/lich-su-gia.
    const res = await query(`SELECT domain, product_id, price_vnd, observed_at, run_id FROM deal_history WHERE domain = ? AND product_id IN (${part.map(() => '?').join(',')}) AND observed_at > ?`, [domain, ...part, since]);
    for (const x of res.results || []) {
      const k = `${x.domain}|${x.product_id}`, h = hist.get(k) || {mx: 0, n: 0, tu: null, ds: []};
      h.ds.push({price_vnd: Number(x.price_vnd), observed_at: x.observed_at});
      // Dòng lịch sử M2 tự ghi (Shopee/Lazada/TikTok) không vào phép kiểm giá gạch: giữ nguyên cách lọc deal trước 12/12.
      if (!String(x.run_id || '').startsWith(RUN_LICH_SU)) { h.mx = Math.max(h.mx, Number(x.price_vnd) || 0); h.n++; if (!h.tu || x.observed_at < h.tu) h.tu = x.observed_at; }
      hist.set(k, h);
    }
  }
  // Món chỉ có dòng M2 (n = 0): guardStrikeVsHistory bỏ qua vì n < HIST_MIN_N; ds vẫn dùng cho lịch sử giá.
  return hist;
}
// 12/12 M2: ghi dòng đổi giá Shopee/Lazada/TikTok vào deal_history (bảng có sẵn, chỉ khi giá đổi). Lỗi thì bỏ qua, không chặn lượt.
async function ghiLichSu(query, rows, hist, publishedAt) {
  const moi = dongLichSuMoi(rows, hist, histKey, publishedAt);
  for (let i = 0; i < moi.length; i += 20) {
    const chunk = moi.slice(i, i + 20);
    await query('INSERT INTO deal_history (domain, product_id, price_vnd, discount_rate, observed_at, run_id) VALUES ' + chunk.map(() => '(?, ?, ?, ?, ?, ?)').join(', '), chunk.flat());
  }
  return moi.length;
}
// 09/12 TDH (Chu tich: "quet deal moi thi khach dang xem co bi anh huong khi mat deal cu?"): KHONG xoa roi ghi lai.
// Ghi de mon moi truoc, roi an mon da roi (observed_at = HIDDEN_AT: Worker chi hien dong moi nen tu bo qua), dong van con de /go mo dung san.
// Mon an giu toi da 7 ngay va HIDDEN_MAX dong, vi moi luot bam link cu quet ca bang (han muc doc D1).
export const HIDDEN_AT = '1970-01-01T00:00:00.000Z';
// 10/12 M1 (TĐH, M6 đo D1): Worker đọc deal quét cả bảng (1.761 dòng, 673 dòng ẩn). /go nay tra bảng resolver_links theo khóa 'go:<goPath>' (7 ngày),
// nên chỉ giữ HIDDEN_MAX dòng ẩn cho Worker cũ còn tra LIKE; đặt JAYT_LDM_HIDDEN_MAX=0 khi Worker studio tra resolver_links đã lên.
const HIDDEN_CUT = '2000-01-01T00:00:00.000Z', HIDDEN_DAYS = 7, HIDDEN_MAX = Number(process.env.JAYT_LDM_HIDDEN_MAX ?? 200);
export const GO_ALIAS_DAYS = 7;
// Ghi bảng tra /go theo khóa chính (resolver_links đã có sẵn, không đổi lược đồ). Chỉ ghi lại khi link đổi hoặc hạn còn < 6 ngày: ít dòng ghi.
export async function publishGoAliases(query, rows, publishedAt) {
  const at = Date.parse(publishedAt), exp = new Date(at + GO_ALIAS_DAYS * 86400000).toISOString(), renew = new Date(at + (GO_ALIAS_DAYS - 1) * 86400000).toISOString();
  const items = [];
  for (const r of rows) { let p; try { p = JSON.parse(r.payload); } catch { continue; } if (!/^\/go\/[A-Za-z0-9_-]{1,180}$/.test(String(p?.goPath || '')) || !p?.route?.aff_link) continue; items.push(['go:' + p.goPath, exp, JSON.stringify({goPath: p.goPath, id: p.id, platform: p.platform, name: p.name, route: {aff_link: p.route.aff_link, destination_url: p.route.destination_url}})]); }
  for (let i = 0; i < items.length; i += 25) {
    const chunk = items.slice(i, i + 25);
    await query('INSERT INTO resolver_links (id, expires_at, payload) VALUES ' + chunk.map(() => '(?, ?, ?)').join(', ') + ' ON CONFLICT(id) DO UPDATE SET expires_at = excluded.expires_at, payload = excluded.payload WHERE resolver_links.payload <> excluded.payload OR resolver_links.expires_at < ?', [...chunk.flat(), renew]);
  }
  await query("DELETE FROM resolver_links WHERE id >= 'go:' AND id < 'go;' AND expires_at < ?", [publishedAt]);
  return items.length;
}
export const MERGE_BELOW = 0.9;
// 12/12 M1 (TĐH (a), trần GHI D1 100k/ngày): chỉ ghi lại dòng khi payload đổi HOẶC observed_at trên D1 đã cũ >= 12 giờ.
// Không bỏ hẳn làm mới: Worker go-live-2 lọc 24 giờ, nên món không đổi vẫn được ghi lại trước khi bị coi là cũ (sáng 12/12 Lazada/TikTok bị ẩn vì cũ).
export const REFRESH_MS = 12 * 3600000;
const VOLATILE = ['observedAt', 'verifiedAt'];
export function stablePayload(text) {
  try { const p = JSON.parse(text); for (const k of VOLATILE) delete p[k]; return JSON.stringify(p); } catch { return String(text); }
}
export function needsWrite(row, old, publishedAt) {
  if (!old) return true;
  if (Date.parse(publishedAt) - Date.parse(old.observed_at) >= REFRESH_MS) return true;
  return stablePayload(old.payload) !== stablePayload(row.payload);
}
// 12/12 M1 (TĐH, luật 22): chỉ ẩn dòng VẮNG MẶT khi lượt đó của sàn đã đọc ĐỦ (complete[p] === true: pages = total, không 403/429)
// VÀ số món mới >= 80% lượt trước. Thiếu tín hiệu đủ (mặc định) thì giữ nguyên: dòng cũ tự hết theo cửa sổ 24 giờ + mốc min 100 của Worker.
export const HIDE_ABSENT_MIN = 0.8;
export async function publishRows(query, rows, publishedAt, {complete = {}} = {}) {
  const by = rows.reduce((m, r) => (m[r.platform] = (m[r.platform] || 0) + 1, m), {});
  // 10/12 M1: không đếm dòng gom-deal (Cloudflare tự ghi, không bị ẩn ở đây) — trước đây Shopee 97 bị so với 282 (132 dòng gom-deal) nên giữ sai.
  const cur = (await query('SELECT platform, COUNT(*) AS n FROM live_deals_multi WHERE observed_at > ? AND payload NOT LIKE \'%"nguon":"gom-deal"%\' GROUP BY platform', [HIDDEN_CUT])).results || [];
  const curBy = Object.fromEntries(cur.map(r => [r.platform, Number(r.n)]));
  const skip = new Set(Object.entries(curBy).filter(([p, n]) => n >= 10 && (by[p] || 0) < n * MIN_PER_PLATFORM_KEEP).map(([p]) => p));
  // 11/12 M1 (Chủ tịch, luật 22): sàn giảm quá 10% so với lượt trước thì vẫn ghi dòng mới nhưng GIỮ dòng cũ còn sống (không làm cũ), gộp hai lượt.
  // Dòng cũ tự hết khi quá 24 giờ (Worker lọc theo observed_at thật). Món máy kiểm đã ẩn (hết hàng, tăng giá) không bị gộp lại.
  const merge = new Set(Object.entries(curBy).filter(([p, n]) => n >= 10 && !skip.has(p) && (by[p] || 0) < n * MERGE_BELOW).map(([p]) => p));
  let written = 0, unchanged = 0;
  // 11/12 M1 (TĐH): Worker production đọc "ORDER BY rowid LIMIT 800" = 800 dòng tươi cũ nhất, nên sàn ghi sau cùng rơi khỏi cửa sổ (TikTok 0).
  // Chỉ đổi thứ tự ghi: sàn ít dòng ghi trước (rowid nhỏ hơn). Không bỏ, không làm cũ dòng nào; observed_at giữ giờ đọc thật.
  for (const p of Object.keys(by).sort((a, b) => by[a] - by[b])) {
    if (skip.has(p)) continue;
    const mine = rows.filter(r => r.platform === p), ids = new Set(mine.map(r => r.id));
    // Một lần đọc dòng còn hiện của sàn (thay cho lệnh UPDATE quét bảng cũ): dùng để so payload và tìm dòng cần ẩn.
    const old = new Map(((await query('SELECT id, observed_at, payload FROM live_deals_multi WHERE platform = ? AND observed_at > ?', [p, HIDDEN_CUT])).results || [])
      .filter(x => !String(x.payload).includes('"nguon":"gom-deal"')).map(x => [x.id, x]));
    const todo = mine.filter(r => needsWrite(r, old.get(r.id), publishedAt));
    unchanged += mine.length - todo.length;
    for (let i = 0; i < todo.length; i += 20) {
      const chunk = todo.slice(i, i + 20);
      const sql = 'INSERT OR REPLACE INTO live_deals_multi (id, platform, observed_at, payload, published_at) VALUES ' + chunk.map(() => '(?, ?, ?, ?, ?)').join(', ');
      await query(sql, chunk.flatMap(r => [r.id, r.platform, r.observed_at, r.payload, publishedAt]));
      written += chunk.length;
    }
    // Ẩn dòng còn hiện mà lượt này không có (trước: published_at <> lượt này; nay dòng giữ nguyên không ghi lại nên so theo id).
    const hideAbsent = !merge.has(p) && complete[p] === true && mine.length >= HIDE_ABSENT_MIN * (curBy[p] || 0);
    const gone = hideAbsent ? [...old.keys()].filter(id => !ids.has(id)) : [];
    for (let i = 0; i < gone.length; i += 90) {
      const part = gone.slice(i, i + 90);
      await query(`UPDATE live_deals_multi SET observed_at = ? WHERE id IN (${part.map(() => '?').join(',')})`, [HIDDEN_AT, ...part]);
    }
  }
  await query('DELETE FROM live_deals_multi WHERE observed_at < ? AND published_at < ?', [HIDDEN_CUT, new Date(Date.parse(publishedAt) - HIDDEN_DAYS * 86400000).toISOString()]);
  await query('DELETE FROM live_deals_multi WHERE id IN (SELECT id FROM live_deals_multi WHERE observed_at < ? ORDER BY published_at DESC LIMIT -1 OFFSET ?)', [HIDDEN_CUT, HIDDEN_MAX]);
  // Doi moc phien ban SAU CUNG: Worker bo ban nho dem da luu giua luc dang ghi.
  if (written) await query('UPDATE live_deals_multi SET published_at = ? WHERE rowid = (SELECT MAX(rowid) FROM live_deals_multi)', [new Date(Date.parse(publishedAt) + 1).toISOString()]);
  const hidden = Number((await query('SELECT COUNT(*) AS n FROM live_deals_multi WHERE observed_at < ?', [HIDDEN_CUT])).results?.[0]?.n || 0);
  return {written, unchanged, skip, merge, curBy, hidden};
}
// 11/12 M1 (Chủ tịch duyệt bảng jayt_kv, TĐH tạo): mỗi lượt ghi deals:<sàn> = toàn bộ deal còn sống của sàn, để Worker đọc theo sàn (nới gốc trần 800 dòng / cắt gói lite).
// Cổng không ít hơn: sàn giảm quá 10% so với khóa đang có thì gộp món cũ còn tươi (<= 24 giờ, theo observed_at thật). Payload > 1 MB thì không ghi, giữ bản cũ, log.
export const KV_PLATFORM = {Shopee: 'shopee', Lazada: 'lazada', TikTok: 'tiktok', Tiki: 'tiki', CellphoneS: 'cellphones'};
export const KV_MAX_BYTES = 1000 * 1000;
export async function publishKvDeals(query, rows, publishedAt, skip = new Set()) {
  const out = {};
  const nowMs = Date.parse(publishedAt), fresh = x => nowMs - Date.parse(x?.observed_at || x?.observedAt || 0) <= 86400000;
  for (const [platform, slug] of Object.entries(KV_PLATFORM)) {
    if (skip.has(platform)) { out[slug] = {status: 'HELD'}; continue; }
    const items = [];
    for (const r of rows) if (r.platform === platform) { try { items.push({...JSON.parse(r.payload), observed_at: r.observed_at}); } catch {} }
    if (!items.length) { out[slug] = {status: 'NO_ROWS'}; continue; }
    const key = 'deals:' + slug;
    let old = [];
    try { const p = JSON.parse((await query('SELECT payload FROM jayt_kv WHERE key = ?', [key])).results?.[0]?.payload || '{}'); old = Array.isArray(p.items) ? p.items : []; } catch {}
    let merged = 0;
    if (old.length >= 10 && items.length < old.length * MERGE_BELOW) {
      const have = new Set(items.map(x => x.id));
      for (const x of old) if (x?.id && !have.has(x.id) && fresh(x)) { items.push(x); have.add(x.id); merged++; }
    }
    items.sort((a, b) => (Number(b.discountRate) || 0) - (Number(a.discountRate) || 0));
    let payload = JSON.stringify({platform, generatedAt: publishedAt, count: items.length, items});
    let bytes = Buffer.byteLength(payload), compact = false;
    // Quá 1 MB: không bỏ món nào; coupons_applicable (≈2,4 KB/món) đổi thành coupon_ids, chi tiết mã đọc ở khóa ma:<sàn> (M2). best_coupon giữ nguyên.
    if (bytes > KV_MAX_BYTES) {
      for (const x of items) if (Array.isArray(x.coupons_applicable)) { x.coupon_ids = x.coupons_applicable.map(c => c?.voucher_id || c?.id || c?.code).filter(Boolean); delete x.coupons_applicable; }
      payload = JSON.stringify({platform, generatedAt: publishedAt, count: items.length, compact: 'coupon_ids', items});
      bytes = Buffer.byteLength(payload); compact = true;
    }
    if (bytes > KV_MAX_BYTES) { out[slug] = {status: 'TOO_LARGE_KEPT_OLD', count: items.length, bytes, before: old.length}; continue; }
    await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
      [key, payload, publishedAt, 'publish-live-deals-multi', new Date().toISOString()]);
    out[slug] = {status: 'WRITTEN', before: old.length, after: items.length, merged, bytes, compact};
  }
  return out;
}
// 10/12 M3: may kiem nong (deal-heat-recheck) doc trang san, an mon het hang / tang gia, sua gia lech. Vong 2 gio ghi
// INSERT OR REPLACE tu nguon cu se dua mon do tro lai. Giu ket luan cua may kiem 24 gio: mon da an thi khong ghi lai,
// mon da sua gia ma nguon van ra gia cu thi giu gia da kiem.
export const HEAT_KEEP_MS = 86400000;
export async function readHeatVerdicts(query) {
  const res = await query('SELECT id, payload FROM live_deals_multi WHERE payload LIKE \'%"priceFixedAt"%\' OR payload LIKE \'%"hiddenReason"%\'');
  const olds = new Map();
  for (const x of res.results || []) { try { olds.set(x.id, JSON.parse(x.payload)); } catch {} }
  return olds;
}
export function keepHeatVerdict(rows, olds, nowMs = Date.now()) {
  const kept = {hidden: 0, fixed: 0}, out = [];
  for (const r of rows) {
    const old = olds.get(r.id);
    if (!old) { out.push(r); continue; }
    if (old.hiddenReason && nowMs - Date.parse(old.hiddenAt) < HEAT_KEEP_MS) { kept.hidden++; continue; }
    if (old.priceFixedAt && nowMs - Date.parse(old.priceFixedAt) < HEAT_KEEP_MS) {
      const p = JSON.parse(r.payload);
      if (Number(p.priceVnd) === Number(old.priceFixedFrom)) {
        for (const k of ['priceVnd', 'verifiedPriceVnd', 'priceFixedFrom', 'priceFixedAt', 'discountRate']) if (old[k] != null) p[k] = old[k];
        delete p.final_price_view; delete p.price_after_coupon;
        kept.fixed++; out.push({...r, payload: JSON.stringify(p)}); continue;
      }
    }
    out.push(r);
  }
  return {rows: out, kept};
}
// 10/12 M1 (NGAN_SACH_GOI_MIEN_PHI): tran D1 rieng cua job nay moi luot; cham tran thi dung, khong ghi tiep.
// 12 luot/ngay x tran 30k doc = 360k (~10% tran 3,5 trieu). Ghi that ~2-3k/luot (1.000 dong x 2 chi muc + dong an); tran 8k/luot la chan an toan.
export const D1_BUDGET = {read: Number(process.env.JAYT_D1_READ_CAP || 30000), write: Number(process.env.JAYT_D1_WRITE_CAP || 8000)};
export function withD1Budget(query, budget = D1_BUDGET) {
  const used = {read: 0, write: 0};
  const guarded = async (sql, params) => {
    if (used.read >= budget.read || used.write >= budget.write) throw Object.assign(Error(`D1_BUDGET_EXCEEDED read=${used.read}/${budget.read} write=${used.write}/${budget.write}`), {code: 'D1_BUDGET_EXCEEDED'});
    const r = await query(sql, params);
    used.read += Number(r?.meta?.rows_read) || 0; used.write += Number(r?.meta?.rows_written) || 0;
    return r;
  };
  guarded.used = used;
  return guarded;
}
async function main() {
  const file = process.argv[2]; const dry = process.argv.includes('--dry-run');
  if (!file) { console.error('usage: node scripts/publish-live-deals-multi.mjs <bundle.json> [--dry-run]'); process.exit(64); }
  const bundle = JSON.parse(await readFile(file, 'utf8'));
  const rows = toD1Rows(bundle);
  const by = rows.reduce((m, r) => (m[r.platform] = (m[r.platform] || 0) + 1, m), {});
  if (dry) { console.log(JSON.stringify({status: 'DRY_RUN', rows: rows.length, byPlatform: by})); return; }
  const config = await readFile('wrangler.toml', 'utf8');
  const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  const query = withD1Budget(d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN}));
  await query('CREATE TABLE IF NOT EXISTS live_deals_multi (id TEXT PRIMARY KEY, platform TEXT NOT NULL, observed_at TEXT NOT NULL, payload TEXT NOT NULL, published_at TEXT NOT NULL)');
  await query('CREATE INDEX IF NOT EXISTS live_deals_multi_observed ON live_deals_multi (observed_at)');
  const publishedAt = new Date().toISOString();
  let guarded = {rows, flagged: 0};
  let lichSu = 0, lichSuGhi = 0;
  try { const hist = await readHistory(query, rows); guarded = guardStrikeVsHistory(rows, hist); const ls = ganLichSu(guarded.rows, hist, histKey); guarded.rows = ls.rows; lichSu = ls.gan; try { lichSuGhi = await ghiLichSu(query, rows, hist, publishedAt); } catch (e) { console.error('lich-su ghi skipped', String(e?.message || e).slice(0, 120)); } } catch (e) { console.error('history guard skipped', e?.message || e); }
  let soSan = {gan: 0, soNhom: 0};
  try { const ss = ganSoSan(guarded.rows); guarded.rows = ss.rows; soSan = {gan: ss.gan, soNhom: ss.soNhom}; } catch (e) { console.error('so-san skipped', e?.message || e); }
  let heat = {rows: guarded.rows, kept: {hidden: 0, fixed: 0}};
  try { heat = keepHeatVerdict(guarded.rows, await readHeatVerdicts(query)); } catch (e) { console.error('heat verdict skipped', e?.message || e); }
  const {written, unchanged, skip, merge, curBy, hidden} = await publishRows(query, heat.rows, publishedAt, {complete: bundle?.liveDealsMultiComplete && typeof bundle.liveDealsMultiComplete === 'object' ? bundle.liveDealsMultiComplete : {}});
  let kv = {};
  try { kv = await publishKvDeals(query, heat.rows, publishedAt, skip); } catch (e) { kv = {error: String(e?.message || e).slice(0, 160)}; }
  console.log('KV_DEALS ' + JSON.stringify(kv));
  let goAliases = 0;
  try { goAliases = await publishGoAliases(query, heat.rows.filter(r => !skip.has(r.platform)), publishedAt); } catch (e) { console.error('go aliases skipped', e?.message || e); }
  const liveRoutes = extractLiveDealsRoutes(bundle);
  if (liveRoutes.length) {
    await mkdir(dirname(LIVE_DEALS_ROUTES_FILE), {recursive: true});
    await writeFile(LIVE_DEALS_ROUTES_FILE + '.tmp', JSON.stringify({generatedAt: bundle.generatedAt || publishedAt, routes: liveRoutes}) + '\n');
    await rename(LIVE_DEALS_ROUTES_FILE + '.tmp', LIVE_DEALS_ROUTES_FILE);
  }
  console.log(JSON.stringify({status: skip.size ? 'PARTIAL_HELD' : 'PUBLISHED', written, unchanged, giaGachTreo: guarded.flagged, lichSuGia: lichSu, lichSuGhi, soSan, mayKiemGiu: heat.kept, liveRoutes: liveRoutes.length, goAliases, byPlatform: by, heldPlatforms: [...skip], mergedPlatforms: [...merge], previous: curBy, hiddenKept: hidden, d1: {...query.used, cap: D1_BUDGET}}));
  if (skip.size) process.exitCode = 2;
}
if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('publish-live-deals-multi.mjs')) main().catch(e => { console.error('publish-live-deals-multi FAIL', e?.message || e); process.exit(1); });
