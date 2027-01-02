import {restoreLazada} from '../lib/restore-lazada.mjs';
// publish-d1-enrich.mjs (03/12 TĐH, V2-11673 phần 2): vòng dữ liệu gọi ngay sau export-studio-bundle.
// Đọc dòng snapshot D1 (site_snapshot_current id=1), gắn mã ghép/giá sau mã/so sàn từ gói vừa export theo id + cùng giá
// (lib/d1-enrich-from-bundle.mjs), ghi lại ĐÚNG dòng đó, chỉ khi generated_at chưa đổi (không đè bản đẩy mới hơn). Không đổi bảng.
// Dùng: node scripts/publish-d1-enrich.mjs <site-snapshot-bundle.json> [--dry-run] [--d1-file <payload.json>]
// Env: CLOUDFLARE_API_TOKEN(_V3), CLOUDFLARE_ACCOUNT_ID; database_id đọc từ wrangler.toml. Không in khóa.
import {tachPhu, docPhu, ghiPhu} from '../lib/goi-phu.mjs';
import {docDeXuat, docDongGhim, ghimMon, docShop, ganVaoKe, LAZADA_FILE} from '../lib/de-xuat-goi.mjs';
import {idsGhim} from '../lib/de-xuat.mjs';
import {snapshotTooLarge, fitSnapshotBudget, doCoGoi, SNAPSHOT_MAX_BYTES, MUC_TIEU} from '../lib/snapshot-size-budget.mjs';
import {readFile, writeFile, mkdir, rename, rm} from 'node:fs/promises';
import {dirname} from 'node:path';
import {enrichSnapshotFromBundle, alignSsrHeroWithD1, appendCouponDeals, fillShortPlatforms, hoanDealCoMa} from '../lib/d1-enrich-from-bundle.mjs';
import {attachReviews} from '../lib/review-ledger.mjs';
import {ganLoai} from '../lib/loai-hang.mjs';
import {packPayload, boPhanKhongDoc} from '../lib/payload-compact.mjs';
import {assertSnapshotWrite, snapshotStats} from '../lib/snapshot-write-gate.mjs';
import {hydrateStudioBundle} from '../lib/compact-studio-bundle.mjs';
import {readHistory, guardSnapshotStrike, snapshotStrikeItems, guardCatalogStrike, catalogStrikeRows} from '../lib/strike-history-guard.mjs';
import {fillD1FromBundle, extractLiveDealsRoutes, collectLocalImgPaths, probeLiveLocalImages, stripUndeployedEventImages} from '../lib/d1-fill-from-bundle.mjs';

const MAX_PAYLOAD = 8.5 * 1024 * 1024;
const LIVE_DEALS_ROUTES_FILE = 'state/cloud/live-deals-routes.json';
async function moD1() {
 const {d1Client} = await import('./price-feed-job.mjs');
 const databaseId = (await readFile('wrangler.toml', 'utf8')).match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 return d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
}
async function docGoiDangChay() {
 return ((await (await moD1())('SELECT payload FROM site_snapshot_current WHERE id = 1')).results || [])[0]?.payload;
}
// 12/12 M2: ghi kệ deals từng sàn vào jayt_kv ke-deal:<sàn> TRƯỚC bước ghi gói, nên gói bị giữ vì một sàn hụt thì bốn sàn kia vẫn có giá mới.
// Lỗi ở đây không chặn gói. Đếm dòng D1 đọc/ghi ra log.
export const DOC_LAI_MS = 3 * 60000;
export async function ghiKeTheoSan(payload, bundle, {goiCu = {}, now = Date.now(), query, boFile = 'state/cloud/live-deal-verify.json', kiem = null, runId = process.env.GITHUB_RUN_ID || null, docLaiMs = DOC_LAI_MS} = {}) {
 const {ghiKeDeal, canKiemLai, dungKe, KE_DEAL_KEYS} = await import('../lib/ke-deal-kv.mjs');
 const TEN_SAN = {shopee: 'Shopee', lazada: 'Lazada', tiktokshop: 'TikTok', tiki: 'Tiki', cellphones: 'CellphoneS'};
 const {publishGoAliases} = await import('./publish-live-deals-multi.mjs');
 const d1 = {doc: 0, ghi: 0}, q0 = query || await moD1();
 const q = async (sql, p) => { const r = await q0(sql, p); d1.doc += Number(r?.meta?.rows_read) || 0; d1.ghi += Number(r?.meta?.rows_written) || 0; return r; };
 let bo = {}, boGia = {}, boLuc = null, coKiem = false;
 // Báo cáo kiểm phải của chính lượt này. Thiếu thì không biết món nào hết hàng: giữ kệ cũ, không ghi gì.
 try { const v = JSON.parse(await readFile(boFile, 'utf8')); boLuc = v.generatedAt; if (v.boIds && now - Date.parse(v.generatedAt) < 3 * 3600000 && (!runId || String(v.runId) === String(runId))) { coKiem = true; bo = {...v.boIds}; boGia = {...v.boGia}; } } catch {}
 if (!coKiem) return {ke: {}, d1, thieuKiem: true, boLuc};
 const goi = hydrateStudioBundle(JSON.parse(JSON.stringify(payload))), live = Array.isArray(bundle?.liveDealsMulti) ? [...bundle.liveDealsMulti] : [];
 // Món trên kệ chưa có giờ đọc thật trong 24 giờ: đọc lại trang sàn ngay (tối đa 60 món mỗi sàn, tổng 3 phút; chưa kịp đọc thì để vòng sau); sàn chặn máy đọc thì món đó không lên kệ, không điền giờ.
 const thieu = canKiemLai(goi?.snapshot ?? goi, live, now); let kiemLai = 0, chuaKip = 0;
 if (thieu.length) { try { const k = await (kiem || (await import('./live-deal-verify.mjs')).verifyBundle)({liveDealsMulti: thieu.map(x => ({...x, platform: TEN_SAN[x.platform] || x.platform}))}, {maxPerPlatform: 60, timeoutMs: 8000, now: new Date(now), hanChot: Date.now() + docLaiMs}); chuaKip = k.report.chuaKip || 0; for (const x of k.kept) if (x.verifiedAt === new Date(now).toISOString()) { live.push(x); kiemLai++; } Object.assign(bo, k.report.boIds); Object.assign(boGia, k.report.boGia); } catch {} }
 // 15/12 M1 (TĐH S66, S67: kệ TikTok đứng 47,2 giờ): gói chỉ mang ~40 món TikTok còn hạn, mốc của kệ là 95 món đã hết hạn cả, nên vòng nào cũng hụt và giữ kệ cũ.
 // Trong khi đó bảng live_deals_multi có ~230 món TikTok vừa đọc lại. Sàn nào hụt thì bù bằng món còn hạn của chính sàn đó ở bảng; mốc và cổng giữ nguyên.
 const buBang = {};
 try {
  const ten = Object.fromEntries(Object.entries(KE_DEAL_KEYS).map(([p, k]) => [k, p])), moc = {...goiCu};
  for (const r of (await q(`SELECT key, json_array_length(payload, '$.items') AS n FROM jayt_kv WHERE key IN (${Object.keys(ten).map(() => '?').join(', ')})`, Object.keys(ten))).results || []) if (ten[r.key] && Number(r.n) > 0) moc[ten[r.key]] = Number(r.n);
  const thu = dungKe(goi?.snapshot ?? goi, {goiCu: moc, live, bo, now}), hut = Object.keys(KE_DEAL_KEYS).filter(p => thu[p].length < (Number(moc[p]) || 0));
  if (hut.length) {
   const co = new Set(live.map(x => x?.id));
   for (const r of (await q(`SELECT platform, payload FROM live_deals_multi WHERE observed_at > ? AND platform IN (${hut.map(() => '?').join(', ')})`, [new Date(now - 24 * 3600000).toISOString(), ...hut.map(p => TEN_SAN[p])])).results || []) {
    let x; try { x = JSON.parse(r.payload); } catch { continue; }
    if (!x?.id || x.hiddenReason || co.has(x.id)) continue;
    live.push(x); co.add(x.id); buBang[r.platform] = (buBang[r.platform] || 0) + 1;
   }
  }
 } catch (e) { buBang.loi = String(e?.message || e).slice(0, 100); }
 const duong = new Map();
 for (const r of [...(goi?.routes || []), ...(bundle?.routes || []), ...live.filter(x => x?.route).map(x => ({goPath: x.goPath, ...x.route}))]) if (r?.goPath && /^https:\/\//.test(String(r.aff_link || '')) && !duong.has(r.goPath)) duong.set(r.goPath, r);
 const ra = await ghiKeDeal(goi?.snapshot ?? goi, {query: q, daGhi: () => d1.ghi, goiCu, live, bo, boGia, now,
  soGia: async ds => { const cho = {shelves: [{id: 'deals', items: ds}]}; guardSnapshotStrike(cho, await readHistory(q, snapshotStrikeItems(cho).map(x => x.id), now), now); },
  ghiLink: async (ds, conLai) => { const co = ds.filter(x => duong.has(x.goPath)); const can = await duongCanGhi(q, co, duong, now); if (can.length * DONG_MOI_LINK > conLai) return null; if (can.length) await publishGoAliases(q, can.map(x => ({payload: JSON.stringify({goPath: x.goPath, id: x.id, platform: x.platform, name: x.title || x.name, route: duong.get(x.goPath)})})), new Date(now).toISOString(), {don: false}); return new Set(co.map(x => x.goPath)); }});
 return {ke: ra, d1, soGhi: ra.soGhi, buBang, chuaKip, boIds: Object.keys(bo).length, boLuc, thieuGio: thieu.length, kiemLai};
}
// resolver_links: bảng + khóa chính + chỉ mục expires_at = 3 dòng ghi mỗi đường mua.
export const DONG_MOI_LINK = 3;
export const tomKe = r => r.thieuKiem ? 'thieu bao cao live-deal-verify cua luot nay, giu ke cu' : Object.entries(r.ke).map(([p, x]) => `${p} ${x.vi} ${x.truoc ?? '-'}>${x.moi}${x.hut ? ' hut ' + x.hut : ''}${x.an ? ' an ' + x.an : ''}${x.loiKiem ? ' go ' + x.loiKiem : ''}`).join(' | ') + ` | d1 doc ${r.d1.doc} ghi ${r.d1.ghi} ngay ${r.soGhi?.ghi ?? 0}${r.chuaKip ? ' chua kip ' + r.chuaKip : ''}${Object.keys(r.buBang || {}).length ? ' bu bang ' + JSON.stringify(r.buBang) : ''}`;
// Đường mua đã có đúng link và còn hạn trên 3 ngày thì không ghi lại (món trên kệ chỉ sống 24 giờ).
// publish-live-deals-multi ghi cùng khóa với tên sàn/tên món khác chữ, so cả payload thì hai bên ghi đè nhau mỗi vòng (đo 12/12: 240/467 dòng).
export async function duongCanGhi(q, ds, duong, now) {
 const co = new Map(), han = new Date(now + 3 * 86400000).toISOString(), ids = [...new Set(ds.map(x => 'go:' + x.goPath))];
 for (let i = 0; i < ids.length; i += 80) {
  const a = ids.slice(i, i + 80);
  for (const r of (await q(`SELECT id, expires_at, json_extract(payload, '$.route.aff_link') AS link FROM resolver_links WHERE id IN (${a.map(() => '?').join(',')})`, a)).results || []) co.set(r.id, r);
 }
 return ds.filter(x => { const c = co.get('go:' + x.goPath); return !c || c.expires_at < han || c.link !== duong.get(x.goPath).aff_link; });
}
export const KE_CU_GIO = 6;
export const keLoi = r => Object.entries(r.ke).filter(([, x]) => x.loiKiem).map(([p, x]) => `${p} go ${x.loiKiem}`).join(', ');
export const keTran = r => [r.thieuKiem && '::error::KE_DEAL_THIEU_KIEM', r.soGhi?.cham && '::error::KE_DEAL_CHAM_TRAN_GHI ' + r.soGhi.ghi + '/15000', r.d1.ghi > 1500 && '::error::KE_DEAL_GHI_QUA_1500 ' + r.d1.ghi + ', khoa ghi ke toi het ngay UTC'].filter(Boolean).map(x => '\n' + x).join('');
export const keCu = r => Object.entries(r.ke).filter(([, x]) => x.tuoiGio > KE_CU_GIO).map(([p, x]) => `${p} ${x.tuoiGio} gio`).join(', ');
async function main() {
 const args = process.argv.slice(2), file = args[0], dry = args.includes('--dry-run');
 const fi = args.indexOf('--d1-file'), d1File = fi > 0 ? args[fi + 1] : null;
 // 12/12 M1 (TĐH P0, luật 22): --out <tệp> cùng --d1-file = gắn d1-enrich vào gói ỨNG VIÊN trên tệp TRƯỚC khi ghi, để bước ghi gói
 // so đủ món (không có khoảng khách thấy gói thiếu món d1-enrich). Không đọc/ghi D1; chặn giá gạch (cần D1) vẫn chạy ở lượt sau ghi.
 const oi = args.indexOf('--out'), outFile = oi > 0 ? args[oi + 1] : null;
 if (outFile && !d1File) { console.error('publish-d1-enrich: --out can --d1-file'); process.exit(64); }
 if (!file) { console.error('usage: node scripts/publish-d1-enrich.mjs <bundle.json> [--dry-run] [--d1-file <payload.json>]'); process.exit(64); }
 // 11/12 M1: GỐC "0 deal mang mã": bundle đã nén (compact-studio-bundle) nên best_coupon chỉ là khóa chuỗi, không có expires_at/giá sau mã
 // → mọi điều kiện "mã còn hạn" của enrich trượt, gắn 0 mã. Bung nén trước khi gắn.
 const bundle = hydrateStudioBundle(JSON.parse(await readFile(file, 'utf8')));
 let query = null, row;
 if (d1File) row = {generated_at: null, payload: await readFile(d1File, 'utf8')};
 else {
  const {d1Client} = await import('./price-feed-job.mjs');
  const config = await readFile('wrangler.toml', 'utf8');
  const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
  query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  row = ((await query('SELECT generated_at, payload FROM site_snapshot_current WHERE id = 1')).results || [])[0];
 }
 if (!row || typeof row.payload !== 'string') { console.log(JSON.stringify({status: 'NO_ROW'})); process.exitCode = 2; return; }
 const payload = packPayload(JSON.parse(row.payload));
 const snap = payload.snapshot ?? payload;
 const before = (snap.shelves || []).find(s => s?.id === 'deals')?.items?.filter(x => x?.best_coupon).length ?? 0;
 const nowMs = Date.now();
 const r = enrichSnapshotFromBundle(snap, bundle.snapshot ?? bundle, {now: nowMs});
 const couponDeals = appendCouponDeals(snap, bundle.snapshot ?? bundle, {now: nowMs, liveDealsMulti: bundle.liveDealsMulti});
 r.items += couponDeals.added;
 // 12/12 M2: chỉ ở lượt gắn TRƯỚC khi ghi (--out): sàn hụt so với gói đang chạy thì bù bằng món vừa kiểm. Đọc 1 dòng D1; đọc lỗi thì bỏ qua, cổng ghi vẫn giữ.
 let buSan = null, goiCu = null;
 if (outFile) {
  try {
   const cf = args.indexOf('--current-file');
   const cur = cf > 0 ? await readFile(args[cf + 1], 'utf8') : await docGoiDangChay();
   if (cur) { goiCu = snapshotStats(JSON.parse(cur)).deals; buSan = fillShortPlatforms(snap, goiCu, bundle.liveDealsMulti); r.items += buSan.added; }
  } catch (e) { buSan = {error: String(e?.code || e?.name || 'ERR')}; }
 }
 // 16/12 M1 (luật 24): ghim món chọn và món so của 20 lời đề xuất, trước khi gắn loại, đường mua và kệ từng sàn. Lỗi thì gói vẫn đi, báo ở DE_XUAT.
 let dx = null;
 try {
  const doc = await docDeXuat(), ids = idsGhim(doc), q = query || (outFile && !args.includes('--current-file') ? await moD1() : null);
  const rows = q ? await docDongGhim(q, ids) : []; let bo = {};
  try { const v = JSON.parse(await readFile('state/cloud/live-deal-verify.json', 'utf8')); if (nowMs - Date.parse(v.generatedAt) < 3 * 3600000) bo = v.boIds || {}; } catch {}
  const ghim = ghimMon(snap, {doc, rows, bo, now: nowMs});
  const co = new Set((bundle.liveDealsMulti || []).map(x => x?.id));
  if (ghim.dong.length) bundle.liveDealsMulti = [...(bundle.liveDealsMulti || []), ...ghim.dong.filter(x => !co.has(x.id)).map(({giaLuc, ...x}) => x)];
  if (couponDeals.ids) { const giu = new Set(ids); couponDeals.ids = couponDeals.ids.filter(x => !giu.has(x)); }
  let lazada = []; try { lazada = JSON.parse(await readFile(LAZADA_FILE, 'utf8')).records || []; } catch {}
  dx = {doc, ghim, shop: await docShop({doc, snap, rows, lazada})}; r.items += ghim.them;
 } catch (e) { dx = {loi: String(e?.message || e).slice(0, 120)}; }
 // 15/12 M1 S60: món của gói chính dựng thẳng từ build-snapshot, chưa qua khâu gắn loại nên khách thấy 'Sạc Anker' không rõ loại. Gắn ở bước cuối, sau khi đã bù món.
 for (const sh of snap.shelves || []) if (sh?.id === 'deals') for (const it of sh.items || []) ganLoai(it);
 // 08/12 V1 (GOP 252): đồng bộ món Hero SSR với deals[0] trên D1 khi cùng id + cùng giá + còn hạn để không đổi ảnh giữa SSR và hydration.
 const heroAlign = alignSsrHeroWithD1(snap, bundle.snapshot ?? bundle, {now: nowMs});
 if (heroAlign.aligned) r.items++;
 // 03/12: đánh giá thật (sách Tiki, quán Foody, phim Moveek) vào D1 cùng lượt
 let rv = {books: 0, venues: 0, films: 0};
 try { rv = attachReviews(snap, JSON.parse(await readFile('state/out/review-ledger.json', 'utf8')), {now: nowMs}); } catch {}
 r.items += rv.books + rv.venues + rv.films;
 // 06/12 TĐH (V2-11717) + 08/12 P0 đường mua: mang đủ route /go/snapshot-* của liveDealsMulti + mã vouchers-* 4 sàn + mẹo sang D1 (trần 8,4 MB < trần cứng 8,5 MB).
 const fill = fillD1FromBundle(payload, bundle, {now: nowMs, maxBytes: 8 * 1024 * 1024});
 r.items += Object.values(fill.vouchers).reduce((a, b) => a + b, 0) + fill.tips + fill.routes;
 // 08/12 V4: chặn ảnh /img/*.webp chưa deploy studio trên production trong kệ danang-events (tránh 404 console và su-kien 0/2).
 let eventImgSanitized = {checked: 0, stripped: 0, kept: 0, removedPaths: []};
 const shouldProbeProdImgs = (Boolean(query) || args.includes('--probe-prod-img')) && process.env.JAYT_SKIP_PROD_IMG_PROBE !== '1';
 if (shouldProbeProdImgs) {
  const evPaths = collectLocalImgPaths(snap, {shelfIds: ['danang-events']});
  if (evPaths.length) {
   const prodBase = process.env.JAYT_PROD_BASE_URL || 'https://jayt43.com';
   const probed = await probeLiveLocalImages(evPaths, {baseUrl: prodBase});
   // 09/12 TDH: khong anh nao tra loi (mang loi, web dang qua tai) thi khong go gi, tranh go nham ca ke.
   if (probed.live.size === 0 && probed.checked >= 2) eventImgSanitized = {checked: probed.checked, stripped: 0, kept: probed.checked, removedPaths: [], skipped: 'PROBE_ALL_FAILED'};
   else eventImgSanitized = stripUndeployedEventImages(snap, probed.live, {shelfIds: ['danang-events']});
   r.items += eventImgSanitized.stripped;
  }
 }
 // 09/12 TDH (Chu tich: o lon Lock&Lock -42% gia gach treo): bo gia gach cao hon dinh lich su JayT > 15% tren MOI ke, ke ca o lon.
 let strike = {flagged: 0, ids: []};
 // 13/12 M2: gói đã tách thì bảng tra nằm ở khóa phụ; sửa giá gạch treo ở đó rồi ghi lại khóa.
 let phuGoi = null; if (query) { try { phuGoi = await docPhu(query, payload); } catch {} }
 const tra = phuGoi ? {resolver: phuGoi} : payload;
 if (query) { try { const hist = await readHistory(query, [...snapshotStrikeItems(snap).map(x => x.id), ...catalogStrikeRows(tra).map(x => ({domain: x.domain, id: x.product_id}))]); strike = guardSnapshotStrike(snap, hist, nowMs); strike.catalog = guardCatalogStrike(tra, hist, nowMs).flagged; strike.flagged += strike.catalog; } catch (e) { strike = {flagged: 0, ids: [], error: String(e?.message || e).slice(0, 120)}; } }
 r.items += strike.flagged;
 let deXuat = {loi: dx?.loi};
 if (dx?.doc) { try { const b = ganVaoKe(snap, {doc: dx.doc, shop: dx.shop, now: nowMs}); deXuat = {...b, ghim: dx.ghim.them, ghim_loai: dx.ghim.loai}; r.items += b?.hien || 0; } catch (e) { deXuat = {loi: String(e?.message || e).slice(0, 120)}; } }
 if (!dry) { try { await mkdir('state/cloud', {recursive: true}); await writeFile('state/cloud/de-xuat-bao-cao.json', JSON.stringify({luc: new Date(nowMs).toISOString(), runId: process.env.GITHUB_RUN_ID || null, ...deXuat}, null, 1) + '\n'); } catch {} }
 process.once('exit', () => console.error('DE_XUAT ' + (deXuat.loi ? 'loi ' + deXuat.loi : deXuat.hien + '/' + deXuat.tong + ' shop ' + deXuat.co_shop + ' ' + JSON.stringify(deXuat.theo_san) + ' thieu ' + JSON.stringify((deXuat.thieu || []).map(x => x.nhu_cau + ':' + x.ly_do)))));
 const after = (snap.shelves || []).find(s => s?.id === 'deals')?.items?.filter(x => x?.best_coupon).length ?? 0;
 // 12/12 M2: thiếu mốc gói đang chạy thì không ghi khóa (không có gì để so "không ít hơn").
 if (outFile && goiCu && !args.includes('--current-file') && !dry) {
  // Vòng mây chỉ giữ 600 ký tự cuối của log nên dòng KE_DEAL in gọn, in sau cùng.
  let dong; try { const kq = await ghiKeTheoSan(payload, bundle, {goiCu, now: nowMs}), cu = keCu(kq), loi = keLoi(kq); dong = tomKe(kq) + keTran(kq) + (cu ? '\n::error::KE_DEAL_CU_HON_6_GIO ' + cu : '') + (loi ? '\n::error::KE_DEAL_MAY_KIEM_LOI ' + loi : ''); } catch (e) { dong = 'loi ' + String(e?.code || e?.message || e).slice(0, 120); }
  process.once('exit', () => console.log('KE_DEAL ' + dong));
 }
 // 11/12 M1 (M6: deal mat ma tren ban xem thu): goi sau enrich vuot 3 MiB thi cong co nem loi, ca lan gan ma bi bo. Cat theo bac (khong cat routes) roi moi do co.
 boPhanKhongDoc(payload);
 // 13/12 M2: phần chỉ vòng dữ liệu đọc tách ra tệp <out>.phu; publish-snapshot-d1 ghi nó vào jayt_kv ngay trước dòng gói.
 const phu = outFile ? tachPhu(payload) : null;
 let fit = fitSnapshotBudget(payload, {max: MUC_TIEU});
 let text = JSON.stringify(payload);
 // 11/12 TĐH: cắt chi tiết rồi vẫn vượt 3 MiB thì KHÔNG chặn cả gói: hoãn phần deal-có-mã vừa thêm (không bỏ món đang có), log deferred, mở Issue goi-day.
 // 13/12 TĐH: phần THÊM chỉ lấp tới 90% trần (trước là trần trừ 24 KB); món đang có và mốc từng sàn vẫn giữ nhờ hoanDealCoMa.
 const tranThem = MUC_TIEU;
 if (snapshotTooLarge(text, tranThem) && couponDeals.ids?.length) {
  const shelf = (snap.shelves || []).find(s => s?.id === 'deals');
  couponDeals.bytesWith = Buffer.byteLength(text); couponDeals.fitWith = fit.steps;
  const h = hoanDealCoMa(shelf, couponDeals.ids, goiCu || {}, () => !snapshotTooLarge(JSON.stringify(payload), tranThem));
  couponDeals.deferred = h.hoan; couponDeals.giuChoMoc = h.can; couponDeals.added = h.giu; delete couponDeals.ids;
  fit = fitSnapshotBudget(payload, {max: MUC_TIEU}); text = JSON.stringify(payload);
  if (query && process.env.GH_TOKEN) { try { (await import('node:child_process')).execFileSync('gh', ['issue', 'create', '--title', 'goi-day: hoan deal co ma vi goi D1 vuot 3 MiB', '--body', `Lượt ${process.env.GITHUB_RUN_ID || ''}: hoãn ${couponDeals.deferred} deal có mã mới thêm (giữ ${couponDeals.added} cho đủ mốc); gói sau khi hoãn ${Buffer.byteLength(text)} byte. Cần tách kệ deals sang jayt_kv (deals:<sàn>).`], {stdio: 'ignore'}); } catch {} }
 }
 if (couponDeals.ids) delete couponDeals.ids;
 // After trimming, restore only missing Lazada products with current D1 aliases and price evidence.
 if (outFile && !dry && goiCu?.lazada && !args.includes('--current-file') &&
     snapshotStats(payload).deals.lazada < goiCu.lazada) {
  try {
   const report = JSON.parse(await readFile('state/cloud/live-deal-verify.json','utf8'));
   const added = await restoreLazada(payload,goiCu.lazada,await moD1(),report);
   if (added) { text = JSON.stringify(payload); r.items += added; }
   console.log('LAZADA_ACTIVE_FILL added=' + added);
  } catch { console.warn('LAZADA_ACTIVE_FILL HELD'); }
 }
 const couponBy = {};
 for (const x of (snap.shelves || []).find(s => s?.id === 'deals')?.items || []) if (x?.best_coupon) couponBy[x.platform || '?'] = (couponBy[x.platform || '?'] || 0) + 1;
 const coGoi = doCoGoi(payload);
 process.once('exit', () => console.error(coGoi.dong));
 const info = {fit, couponDeals, dealsWithCouponByPlatform: couponBy, items: r.items, coupons: r.coupons, cross: r.cross, heroAlign, reviews: rv, fill, eventImgSanitized, giaGachTreo: strike.flagged, giaGachBangTra: strike.catalog, giaGachLoi: strike.error, dealsWithCoupon: `${before}->${after}`, bytes: Buffer.byteLength(text), generatedAt: snap.generatedAt, buSan};
 if (outFile) {
  if (Buffer.byteLength(text) > MAX_PAYLOAD || snapshotTooLarge(text)) { console.log(JSON.stringify({status: 'HELD_SIZE', ...info})); process.exitCode = 2; return; }
  if (phu) await writeFile(outFile + '.phu', JSON.stringify(phu)); else await rm(outFile + '.phu', {force: true});
  await writeFile(outFile + '.tmp', text); await rename(outFile + '.tmp', outFile);
  console.log(JSON.stringify({status: 'WROTE_FILE', out: outFile, addedByPlatform: couponDeals.byPlatform, ...info})); return;
 }
 if (!r.items) { console.log(JSON.stringify({status: 'NOTHING', ...info})); return; }
 if (Buffer.byteLength(text) > MAX_PAYLOAD) { console.log(JSON.stringify({status: 'HELD_SIZE', ...info})); process.exitCode = 2; return; }
 if (dry || !query) { console.log(JSON.stringify({status: 'DRY_RUN', ...info})); return; }
 if (snapshotTooLarge(text)) throw Object.assign(Error('SNAPSHOT_PAYLOAD_TOO_LARGE'), {code: 'SNAPSHOT_PAYLOAD_TOO_LARGE'});
 assertSnapshotWrite({next: payload, nextText: text, current: JSON.parse(row.payload), currentText: row.payload, checkCoupons: true}, 'publish-d1-enrich');
 const res = await query('UPDATE site_snapshot_current SET payload = ? WHERE id = 1 AND generated_at = ?', [text, row.generated_at]);
 const changed = Number(res?.meta?.changes ?? res?.changes ?? NaN);
 if (phuGoi && strike.catalog) await ghiPhu(query, phuGoi);
 const liveRoutes = extractLiveDealsRoutes(bundle);
 if (liveRoutes.length) {
  await mkdir(dirname(LIVE_DEALS_ROUTES_FILE), {recursive: true});
  await writeFile(LIVE_DEALS_ROUTES_FILE + '.tmp', JSON.stringify({generatedAt: bundle.generatedAt || new Date().toISOString(), routes: liveRoutes}) + '\n');
  await rename(LIVE_DEALS_ROUTES_FILE + '.tmp', LIVE_DEALS_ROUTES_FILE);
 }
 console.log(JSON.stringify({status: changed === 0 ? 'SKIPPED_NEWER' : 'PUBLISHED', changes: Number.isFinite(changed) ? changed : null, ...info}));
}
if (process.argv[1]?.endsWith('publish-d1-enrich.mjs')) main().catch(e => { console.error('publish-d1-enrich FAIL', String(e?.message || e).slice(0, 200)); process.exit(1); });
