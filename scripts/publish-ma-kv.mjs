// publish-ma-kv.mjs (11/12 M2, TĐH + Chủ tịch duyệt bảng jayt_kv 12:25): ghi đủ kệ mã từng sàn vào D1 jayt_kv
// với khóa ma:<sàn> để /ma (M6) đọc thẳng, bỏ trần 24 mã của gói lite. Không cắt mã (luật 22).
// Kệ một sàn rơi quá 1/2 so với dòng đang có thì giữ dòng cũ. Payload < 1 MB. Một câu đọc (5 dòng) mỗi lượt.
// Usage: node scripts/publish-ma-kv.mjs <bundle.json>   Env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID. Không in khóa.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {themPhamVi} from '../lib/ma-pham-vi.mjs';
import {kyHieu} from '../lib/radar-ma.mjs';
const kyMa = i => kyHieu({...i, san: i?.platform, max: i?.max_discount ?? i?.discount_vnd, min: i?.min_spend});
const dealsOf = b => { const sh = (b?.snapshot ?? b ?? {}).shelves; return (Array.isArray(sh) ? sh : []).find(s => s?.id === 'deals')?.items || []; };

export const MA_KEYS = Object.freeze([
 ['ma:shopee', 'vouchers-shopee'],
 ['ma:lazada', 'vouchers-lazada'],
 ['ma:tiktok', 'vouchers-tiktokshop'],
 ['ma:tiki', 'vouchers-tiki'],
 ['ma:cellphones', 'vouchers-cellphones']
]);
const MAX_BYTES = 1000000;

// d1Shelves/d1Routes: kệ và routes của gói D1 đang chạy (site_snapshot_current, ghi ngay trước bước này).
// Gói D1 có thể nhiều mã hơn bundle (Lazada 28 vs 21): lấy HỢP hai bên theo id, bundle trước, để khóa ma:<sàn>
// không bao giờ ít hơn kệ khách đang thấy (M6 chỉ thay kệ khi số mã D1 kv >= gói).
export function maPayloads(bundle, {d1Shelves = [], d1Routes = []} = {}) {
 const snap = bundle?.snapshot ?? bundle ?? {};
 const shelves = Array.isArray(snap.shelves) ? snap.shelves : [];
 const generatedAt = bundle?.generatedAt ?? snap.generatedAt ?? null;
 const routeList = [...(Array.isArray(bundle?.routes) ? bundle.routes : Array.isArray(snap.routes) ? snap.routes : []), ...(Array.isArray(d1Routes) ? d1Routes : [])];
 const out = {};
 for (const [key, shelfId] of MA_KEYS) {
  const sh = shelves.find(s => s?.id === shelfId);
  const d1 = (Array.isArray(d1Shelves) ? d1Shelves : []).find(s => s?.id === shelfId);
  const items = [];
  const ids = new Set();
  for (const it of [...(Array.isArray(sh?.items) ? sh.items : []), ...(Array.isArray(d1?.items) ? d1.items : [])]) {
   const id = it?.id ?? it?.code ?? JSON.stringify(it);
   if (ids.has(id)) continue;
   ids.add(id); items.push(it);
  }
  // Kèm bản ghi routes của chính các mã này để nút /go không phụ thuộc gói snapshot có đủ routes hay không.
  const paths = new Set(items.map(i => i?.goPath).filter(Boolean));
  const routes = [];
  const seenR = new Set();
  for (const r of routeList) if (paths.has(r?.goPath) && !seenR.has(r.goPath)) { seenR.add(r.goPath); routes.push(r); }
  out[key] = {schema: 'jayt-ma-kv-v1', shelf: shelfId, title: sh?.title ?? d1?.title ?? null, generatedAt, count: items.length, items, routes, missing_routes: paths.size - new Set(routes.map(r => r.goPath)).size, ...(Number(sh?.tran) > 0 ? {tran: Number(sh.tran)} : {})};
 }
 return out;
}

// 16/12 M2 (TĐH): nội dung không đổi thì không ghi. So nội dung bỏ các mốc giờ; quá 2 giờ thì ghi lại để giờ kiểm không quá 3 giờ.
export const GHI_LAI_MS = 2 * 3600000, NHIP_KEY = 'nhip:kv-ma-refresh';
const GIO_KY = new Set(['checkedAt', 'checked_at', 'refreshedAt', 'generatedAt', 'generated_at', 'sourceAt', 'radarAt', 'observed_at']);
export const kyNoiDung = p => JSON.stringify(p, (k, v) => GIO_KY.has(k) ? undefined : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a < b ? -1 : 1)) : v);
export function decideMaWrite(prevCount, newCount) {
 if (!(newCount > 0)) return {write: false, why: 'EMPTY'};
 if (prevCount > 0 && newCount * 2 < prevCount) return {write: false, why: 'DROP_OVER_HALF'};
 return {write: true, why: 'OK'};
}

// sources (11/12, kv-ma-refresh 30 phút): {shopee|lazada|tiktok|tiki|cellphones: {ok, at}}. ok=false -> giữ dòng cũ (SOURCE_ERROR);
// at = giờ đọc nguồn thật của sàn đó -> cột generated_at (không ghi giờ export là giờ nguồn).
const live = (it, now) => String(it?.status ?? 'AVAILABLE').toUpperCase() === 'AVAILABLE' && !(Date.parse(it?.expiresAt || it?.expires_at || '') <= now);
export async function publishMaKv(bundle, {query, now = Date.now(), source = 'jayt-data/publish-ma-kv', sources = null, only = null, maNgay = null, ghiGo = null, nhip = false} = {}) {
 // Một dòng đọc: kệ + routes của gói D1 đang chạy. Lỗi đọc thì đi tiếp bằng bundle (không chặn).
 let d1Shelves = [], d1Routes = [];
 try {
  const row = ((await query("SELECT json_extract(payload,'$.snapshot.shelves') AS s, json_extract(payload,'$.routes') AS r FROM site_snapshot_current WHERE id = 1")).results || [])[0];
  const s = row?.s ? JSON.parse(row.s) : [];
  const r = row?.r ? JSON.parse(row.r) : [];
  d1Shelves = Array.isArray(s) ? s.filter(x => /^vouchers-/.test(x?.id || '')) : [];
  d1Routes = Array.isArray(r) ? r : [];
 } catch { d1Shelves = []; d1Routes = []; }
 const payloads = maPayloads(bundle, {d1Shelves, d1Routes});
 const keys = Object.keys(payloads);
 const prevRows = (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${keys.map(() => '?').join(',')})`, keys)).results || [];
 const prevCount = {}, prevMeta = {}, prevKy = {}, khongDoi = {};
 let ngayCu = {items: [], routes: []};
 const radarCu = {};
 for (const r of prevRows) { try { const pp = JSON.parse(r.payload); prevCount[r.key] = (pp?.items || []).length; if (r.key === 'ma:shopee') ngayCu = {items: (pp?.items || []).filter(x => x?.ma_ngay === true && x?.radar !== true), routes: pp?.routes || []}; radarCu[r.key] = {items: (pp?.items || []).filter(x => x?.radar === true && live(x, now)), routes: pp?.routes || []}; prevMeta[r.key] = {tran: Number(pp?.tran) || 0, at: Date.parse(pp?.refreshedAt || '')}; prevKy[r.key] = {at: Date.parse(pp?.refreshedAt || ''), ky: kyNoiDung(pp)}; } catch { prevCount[r.key] = 0; } }
 const written = {}, held = {}, go = {};
 const nowIso = new Date(now).toISOString();
 for (const key of keys) {
  const p = payloads[key];
  const plat = key.slice(3);
  if (only && !only.includes(plat)) continue; // 11/12 M2: moi workflow chi ghi khoa cua minh (ma:shopee do coupon-shopee-hourly)
  if (sources && sources[plat]?.ok === false) { held[key] = 'SOURCE_ERROR'; continue; }
  // 15/12 M2 (S69): voucher Shopee theo ngày. Không đi qua gói (cổng gói đòi hạn > 24 giờ), chỉ vào khóa ma:shopee và tự hết lúc 23:59.
  // Nguồn lỗi thì giữ mã ngày của lượt trước còn hạn. Mã đã có sẵn trong kệ thì không thêm lần nữa.
  if (key === 'ma:shopee' && maNgay) {
   const moi = maNgay.offers?.length ? {items: maNgay.offers.map(o => o.item), routes: maNgay.offers.map(o => o.route)} : ngayCu;
   const coId = new Set(p.items.map(i => i?.id)), coMa = new Set(p.items.map(i => String(i?.code || '').toUpperCase()).filter(Boolean));
   const kyRadar = new Set((radarCu[key]?.items || []).map(kyMa));
   const them = moi.items.filter(i => !coId.has(i.id) && !(i.code && coMa.has(String(i.code).toUpperCase())) && !kyRadar.has(kyMa(i)));
   const duong = new Set(them.map(i => i.goPath)), coR = new Set(p.routes.map(r => r.goPath));
   p.items = [...p.items, ...them]; p.routes = [...p.routes, ...moi.routes.filter(r => duong.has(r?.goPath) && !coR.has(r.goPath) && coR.add(r.goPath))];
   maNgay.da_them = them.length;
  }
  // 15/12 M2 (S70): mã radar khung giờ (scripts/radar-ma.mjs, 15 phút) nằm ngoài gói -> mang theo bản còn hạn, không để lượt ghi này xóa.
  if (radarCu[key]?.items.length) {
   const coId = new Set(p.items.map(i => i?.id)), duong = new Set(radarCu[key].items.map(i => i.goPath)), coR = new Set(p.routes.map(r => r.goPath));
   p.items = [...p.items, ...radarCu[key].items.filter(i => !coId.has(i.id))];
   p.routes = [...p.routes, ...radarCu[key].routes.filter(r => duong.has(r?.goPath) && !coR.has(r.goPath) && coR.add(r.goPath))];
  }
  p.items = p.items.filter(it => live(it, now));
  // 11/12 Chủ tịch qua TĐH: phạm vi từng mã, mô tả, thứ tự (toàn sàn/freeship/hợp giỏ trước, riêng shop sau), lợi nhất cho giỏ kèm phạm vi
  const pv = themPhamVi(p.items, {deals: dealsOf(bundle)});
  p.items = pv.items; p.loi_nhat_gio = pv.loi_nhat_gio; p.dem_pham_vi = pv.dem_pham_vi; p.gan_mon_shop = pv.gan_mon_shop; p.nhom_freeship = pv.nhom_freeship; p.toan_san = pv.toan_san;
  p.count = p.items.length;
  if (sources?.[plat]?.at) p.sourceAt = sources[plat].at;
  p.refreshedAt = nowIso; // giờ ghi khóa, tách riêng; checkedAt từng mã giữ giờ nguồn
  // 12/12 M2 (TĐH, luật 22): ma:shopee do job mã giờ ghi với trần lớn (JAYT_SHOPEE_VOUCHERS_MAX); vòng dữ liệu xuất kệ trần 150 cho gói.
  // Kệ trần nhỏ hơn, ít mã hơn thì không đè dòng trần lớn còn mới (< 3 giờ); quá 3 giờ thì ghi như thường.
  const pm = prevMeta[key];
  if (pm && pm.tran > (p.tran || 0) && (prevCount[key] || 0) > p.items.length && now - pm.at < 3 * 3600000) { held[key] = 'GIU_BAN_TRAN_LON'; continue; }
  const d = decideMaWrite(prevCount[key] || 0, p.items.length);
  if (!d.write) { held[key] = d.why; continue; }
  if (prevKy[key] && now - prevKy[key].at < GHI_LAI_MS && prevKy[key].ky === kyNoiDung(JSON.parse(JSON.stringify(p)))) { khongDoi[key] = p.items.length; continue; }
  let body = JSON.stringify(p);
  if (Buffer.byteLength(body) >= MAX_BYTES) { held[key] = 'OVER_1MB'; continue; }
  await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
   [key, body, p.sourceAt || p.generatedAt || nowIso, source, nowIso]);
  written[key] = p.items.length;
  // 15/12 M2: mã chỉ có ở khóa ma:* (ngoài gói) bấm /go ra 404 -> ghi link vào bảng tra resolver_links (có sẵn, chỉ ghi khi đổi hoặc sắp hết hạn).
  if (ghiGo) { try { const r = new Map(p.routes.map(x => [x.goPath, x])); go[plat] = await ghiGo(query, p.items.filter((i, k, ds) => r.get(i.goPath)?.aff_link && ds.findIndex(x => x.goPath === i.goPath) === k).map(i => ({payload: JSON.stringify({goPath: i.goPath, id: i.id, platform: i.platform, name: i.title, route: r.get(i.goPath)})})), nowIso, {don: false}); } catch (e) { go[plat] = 'LOI ' + String(e?.message || e).slice(0, 80); } }
  if (p.missing_routes) held[key + ':missing_routes'] = p.missing_routes;
 }
 // Nhịp riêng của kv-ma-refresh: 1 dòng mỗi lượt, để ma-kv-age biết vừa kiểm xong dù không khóa nào phải ghi.
 if (nhip) await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at', [NHIP_KEY, JSON.stringify({at: nowIso}), nowIso, source, nowIso]);
 return {job: 'ma-kv', status: Object.keys(written).length || Object.keys(khongDoi).length ? 'OK' : 'HELD', written, khong_doi: khongDoi, dong_ghi_kv: Object.keys(written).length + (nhip ? 1 : 0), held, prev: prevCount, ...(ghiGo ? {go} : {})};
}

// 17/12 TĐH B1: dừng vì trần ghi D1 là việc đúng, không phải lỗi: ghi rõ lý do, giữ ma:<san> cũ, exit 0.
export function dungViTranGhi(ghi) {
 if (ghi?.ghi !== false) return null;
 const so = Number.isFinite(ghi.rows) ? ` ${ghi.rows}/${ghi.tran}` : '';
 return {exit: 0, dong: [`::warning::${ghi.job || 'ma-kv'} dung vi tran ghi D1 (${ghi.ly}${so}), giu ma:<san> cu`, 'MA_KV ' + JSON.stringify({job: 'ma-kv', status: 'DUNG_TRAN_GHI', ly: ghi.ly, rows: ghi.rows ?? null, tran: ghi.tran ?? null})]};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const file = process.argv[2];
 if (!file) { console.error('usage: node scripts/publish-ma-kv.mjs <bundle.json>'); process.exit(64); }
 const bundle = JSON.parse(await readFile(file, 'utf8'));
 const {d1Client} = await import('./price-feed-job.mjs');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 // 16/12 M2 (TĐH): dữ liệu khách thấy được ghi tới 97.000 dòng D1/ngày; quá trần thì dừng trước khi ghi, báo đỏ kèm lý do, giữ bản cũ.
 const {xetGhi, tenJob} = await import('../lib/tran-ghi-d1.mjs');
 const ghi = await xetGhi({job: tenJob() || 'kv-ma-refresh'});
 const dung = dungViTranGhi(ghi);
 if (dung) { for (const d of dung.dong) console.log(d); process.exit(dung.exit); }
 const si = process.argv.indexOf('--sources');
 let sources = null;
 if (si > 0) { try { sources = JSON.parse(await readFile(process.argv[si + 1], 'utf8')); } catch { sources = null; } }
 const oi = process.argv.indexOf('--only');
 const only = oi > 0 ? String(process.argv[oi + 1] || '').split(',').filter(Boolean) : null;
 const {publishGoAliases} = await import('./publish-live-deals-multi.mjs');
 const {layMaNgay} = await import('../lib/ma-shopee-ngay.mjs');
 const maNgay = !only || only.includes('shopee') ? await layMaNgay() : null;
 const r = await publishMaKv(bundle, {query, sources, only, maNgay, ghiGo: publishGoAliases, nhip: Boolean(only && !only.includes('shopee'))});
 // bộ dò: sau 9 giờ sáng mà nguồn không cho mã ngày nào thì báo lỗi trên lượt chạy (không chặn ghi các mã khác)
 if (maNgay && !maNgay.offers.length && new Date(Date.now() + 7 * 3600000).getUTCHours() >= 9) console.log('::error::Ma Shopee theo ngay: 0 ma, ly do ' + maNgay.ly_do);
 if (maNgay) console.log('MA_SHOPEE_NGAY ' + JSON.stringify({ngay: maNgay.ngay ?? null, ly_do: maNgay.ly_do, doc_duoc: maNgay.offers.length, da_them: maNgay.da_them ?? 0, bo: maNgay.bo ?? {}}));
 console.log('MA_KV ' + JSON.stringify(r));
 process.exit(r.status === 'OK' ? 0 : 1);
}
