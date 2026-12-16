// radar-ma.mjs (15/12 M2, S70): đọc kênh mã công khai (config/community-sources.json, radar_ma: true) khoảng 15 phút một lần,
// bóc mã theo khung giờ (lib/radar-ma.mjs), ghi THẲNG vào D1 jayt_kv ma:<sàn> để khách thấy ngay, không chờ vòng dữ liệu lớn.
// Chỉ thay phần mã radar (radar: true) của lượt trước; mọi mã khác trong khóa giữ nguyên. Nguồn lỗi -> giữ mã radar cũ còn hạn.
// Bộ dò: nguồn không có bài mới 48 giờ, HTTP lỗi, hoặc 0 mã sau 9h sáng -> ::error và exit 1 (không để job xanh), nhưng vẫn ghi phần đọc được.
// Một câu đọc D1 (<= 5 dòng jayt_kv) + một câu ghi mỗi sàn có đổi + bảng tra /go (resolver_links). Không in khóa.
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {docTelegram, bocBai, docLich, bocLich, gopMa, docChuyenHuong, thanhMa, kyHieu} from '../lib/radar-ma.mjs';
import {themPhamVi, datNoiBat} from '../lib/ma-pham-vi.mjs';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const KEY = {shopee: 'ma:shopee', lazada: 'ma:lazada', tiktokshop: 'ma:tiktok', tiki: 'ma:tiki'};
const CU_48H = 48 * 3600000;
const MAX_DOC_LINK = 60;
const live = (it, now) => String(it?.status ?? 'AVAILABLE').toUpperCase() === 'AVAILABLE' && !(Date.parse(it?.expiresAt || it?.expires_at || '') <= now);
const hash = (s, n) => createHash('sha256').update(String(s)).digest('hex').slice(0, n);

// Đọc mọi nguồn -> {tho[], nguon{id:{ok, bai, moi_nhat, ma, loi}}}
export async function docNguon(sources, {now = Date.now(), fetchImpl = globalThis.fetch} = {}) {
 const tho = [], nguon = {};
 for (const s of sources) {
  const kq = nguon[s.id] = {ok: false, ma: 0};
  try {
   const r = await fetchImpl(s.url, {headers: {'User-Agent': UA, 'Accept-Language': 'vi-VN,vi;q=0.9'}, redirect: 'manual', signal: AbortSignal.timeout(20000)});
   if (r.status !== 200) { kq.loi = 'HTTP_' + r.status; continue; }
   const html = await r.text();
   if (/captcha|verify you are human|cf-challenge/i.test(html.slice(0, 5000))) { kq.loi = 'CHAN_MAY'; continue; }
   const kenh = {id: s.id, label: s.label || s.id, san: s.san || null};
   let ra;
   if (s.chi_do) {
    const bai = docTelegram(html);
    kq.bai = bai.length; kq.moi_nhat = bai.map(b => b.at).sort().at(-1) || null; kq.chi_do = true;
    ra = {ma: [], bo: {}};
   } else if (s.kieu === 'lich') {
    const ev = docLich(html);
    kq.bai = ev.length;
    kq.moi_nhat = ev.map(e => e.startAt).filter(x => Date.parse(x) <= now).sort().at(-1) || null;
    ra = bocLich(ev, kenh);
   } else {
    const bai = docTelegram(html);
    kq.bai = bai.length;
    kq.moi_nhat = bai.map(b => b.at).sort().at(-1) || null;
    ra = {ma: [], bo: {}};
    for (const b of bai) { const x = bocBai(b, kenh); ra.ma.push(...x.ma); for (const [k, v] of Object.entries(x.bo)) ra.bo[k] = (ra.bo[k] || 0) + v; }
   }
   kq.ok = true; kq.ma = ra.ma.length; kq.bo = ra.bo;
   if (!kq.moi_nhat || now - Date.parse(kq.moi_nhat) > CU_48H) kq.loi = 'KHONG_BAI_MOI_48H';
   tho.push(...ra.ma);
  } catch (e) { kq.loi = String(e?.message || e).slice(0, 80); }
 }
 return {tho, nguon};
}

// Gộp mã radar vào payload ma:<sàn> đang có. Mã magiamgia.com (ma_ngay, không radar) trùng bộ số thì nhập vào: thêm 1 nguồn,
// và nếu nguồn đó ghi "gần toàn sàn" thì mã radar hạ về gần toàn sàn (không bao giờ nâng).
export function ghepPayload(prev, moi, {now = Date.now(), giuCu = false, ngay = []} = {}) {
 const p = prev && typeof prev === 'object' ? {...prev} : {schema: 'jayt-ma-kv-v1', items: [], routes: []};
 const items = Array.isArray(p.items) ? p.items : [], routes = Array.isArray(p.routes) ? p.routes : [];
 const cuRadar = items.filter(i => i?.radar === true && live(i, now));
 let ds = giuCu ? cuRadar.map(i => ({item: i, route: routes.find(r => r?.goPath === i.goPath)})) : moi.map(x => ({item: {...x.item}, route: x.route}));
 const conLai = items.filter(i => i?.radar !== true);
 const bo = new Set();
 for (const x of ds) {
  const it = x.item;
  // 16/12 M2: trang kênh chỉ cho ~20 bài mới nhất; bài của nguồn thứ hai trôi khỏi trang thì mã tụt từ 2 về 1 nguồn (SHOPEESALE1512 15/12).
  // Cùng mã (cùng id: bộ số + phạm vi + ngày) thì cộng nguồn đã ghi ở lượt trước.
  const cu = giuCu ? null : cuRadar.find(i => i.id === it.id);
  if (cu?.nguon_ds?.some(n => !(it.nguon_ds || []).includes(n))) {
   it.nguon_ds = [...new Set([...(it.nguon_ds || []), ...cu.nguon_ds])];
   it.so_nguon = it.nguon_ds.length;
   it.terms = String(it.terms).replace(/\d+ nguồn cùng ghi/, `${it.so_nguon} nguồn cùng ghi`);
  }
  const trung = [...conLai, ...ngay].find(i => i?.ma_ngay === true && !bo.has(i) && kyHieu({...i, san: i.platform, max: i.max_discount ?? i.discount_vnd, min: i.min_spend}) === kyHieu({...it, san: it.platform, max: it.max_discount ?? it.discount_vnd, min: it.min_spend}));
  if (trung && !giuCu) {
   bo.add(trung);
   if (!(it.nguon_ds || []).includes('magiamgia.com')) { it.so_nguon = (it.so_nguon || 1) + 1; it.nguon_ds = [...(it.nguon_ds || []), 'magiamgia.com']; }
   it.source = {...it.source, label: `${it.source?.label || ''}, magiamgia.com`.replace(/^, /, '')};
   if (trung.gan_toan_san && it.scope === 'platform_wide') {
    it.scope = 'chuong_trinh'; it.gan_toan_san = true; it.pham_vi_ghi = trung.pham_vi_ghi || 'gần toàn sàn, một số món không áp'; it.loai_pham_vi = 'gan_toan_san';
    it.terms = String(it.terms).replace(/^Áp toàn sàn/, it.pham_vi_ghi.charAt(0).toUpperCase() + it.pham_vi_ghi.slice(1));
   }
   it.terms = String(it.terms).replace(/\d+ nguồn cùng ghi/, `${it.so_nguon} nguồn cùng ghi`);
   if (!it.code && trung.code) { it.code = trung.code; delete it.needs_save; }
  }
 }
 // mã chữ đã có ở mã không radar (vd. AFFD* của AccessTrade) thì giữ bản cũ, không thêm bản radar
 const coMa = new Set(conLai.filter(i => !bo.has(i)).map(i => String(i?.code || '').toUpperCase()).filter(Boolean));
 ds = ds.filter(x => !(x.item.code && coMa.has(String(x.item.code).toUpperCase())));
 const pv = themPhamVi(ds.map(x => x.item), {deals: []});
 const radarItems = pv.items.filter(i => live(i, now));
 const giuItems = conLai.filter(i => !bo.has(i));
 const nhap = [...bo].length;
 // 16/12 (TĐH): mã từ kênh công khai chỉ được tính giá cuối và đứng chỗ nổi bật khi >= 2 nguồn độc lập cùng ghi; 1 nguồn vẫn liệt kê ở /ma.
 p.items = [...giuItems, ...radarItems].map(i => i?.radar === true || i?.ma_ngay === true ? {...i, du_2_nguon: Number(i.so_nguon) >= 2} : i)
  // cờ ô nổi bật tính lại cho MỌI mã mang theo, không giữ cờ cũ của lượt dựng gói trước
  .map(i => i && i.pham_vi !== undefined ? {...i, dat_noi_bat: datNoiBat(i, now)} : i);
 const can = new Set(p.items.map(i => i?.goPath).filter(Boolean)), seen = new Set();
 p.routes = [...routes, ...ds.map(x => x.route).filter(Boolean)].filter(r => r?.goPath && can.has(r.goPath) && !seen.has(r.goPath) && seen.add(r.goPath));
 p.count = p.items.length;
 p.radarAt = new Date(now).toISOString();
 p.radar_count = radarItems.length;
 return {payload: p, radar: radarItems, nhap_magiamgia: nhap};
}

export async function chayRadar({sources, query, now = Date.now(), fetchImpl = globalThis.fetch, ghiGo = null, maNgay = null} = {}) {
 const {tho, nguon} = await docNguon(sources, {now, fetchImpl});
 const gop = gopMa(tho, {now});
 const okSan = new Set(sources.filter(s => nguon[s.id]?.ok && !s.chi_do).flatMap(s => s.san_ds || [s.san || 'shopee']));
 const keys = [...new Set(Object.values(KEY))];
 const prevRows = (await query(`SELECT key, payload FROM jayt_kv WHERE key IN (${keys.map(() => '?').join(',')})`, keys)).results || [];
 const prev = {};
 for (const r of prevRows) { try { prev[r.key] = JSON.parse(r.payload); } catch {} }
 // bộ nhớ link: link nguồn (băm) -> trang đích đã đọc ở lượt trước, không đọc lại
 const nho = new Map();
 for (const p of Object.values(prev)) {
  for (const r of p?.routes || []) if (r?.nguon_link_hash && r?.destination_url) nho.set(r.nguon_link_hash, {san: r.platform, url: r.destination_url});
  for (const [h, v] of Object.entries(p?.radar_link_nho || {})) if (v?.url) nho.set(h, v);
 }
 const dung = new Set();
 let doc = 0;
 const moi = {};
 for (const c of gop) {
  let dich = null;
  const l = c.links[0];
  if (l) {
   const h = hash(l, 16);
   dung.add(h);
   if (nho.has(h)) dich = nho.get(h);
   else if (doc < MAX_DOC_LINK) { doc++; dich = await docChuyenHuong(l, {fetchImpl}); if (dich) nho.set(h, dich); }
  }
  (moi[c.san] ||= []).push(thanhMa(c, {dich, now}));
 }
 const ghi = {}, giu = {}, go = {};
 const nowIso = new Date(now).toISOString();
 for (const [san, key] of Object.entries(KEY)) {
  const list = moi[san] || [];
  const giuCu = !okSan.has(san);
  if (!list.length && !(prev[key]?.items || []).some(i => i?.radar)) continue;
  const {payload, radar, nhap_magiamgia} = ghepPayload(prev[key], list, {now, giuCu, ngay: san === 'shopee' ? (maNgay?.offers || []).map(o => o.item) : []});
  if (!prev[key] && !radar.length) continue;
  payload.radar_link_nho = Object.fromEntries([...nho].filter(([h, v]) => dung.has(h) && v?.san === san));
  const body = JSON.stringify(payload);
  if (Buffer.byteLength(body) >= 1000000) { giu[key] = 'OVER_1MB'; continue; }
  await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
   [key, body, payload.generatedAt || nowIso, 'jayt-data/radar-ma', nowIso]);
  ghi[key] = {radar: radar.length, tong: payload.items.length, toan_san: radar.filter(i => i.scope === 'platform_wide').length, nhap_magiamgia, ...(giuCu ? {giu_cu: true} : {})};
  if (ghiGo && radar.length) {
   try {
    const r = new Map(payload.routes.map(x => [x.goPath, x]));
    go[san] = await ghiGo(query, radar.filter((i, k, ds) => r.get(i.goPath)?.aff_link && ds.findIndex(x => x.goPath === i.goPath) === k)
     .map(i => ({payload: JSON.stringify({goPath: i.goPath, id: i.id, platform: i.platform, name: i.title, route: r.get(i.goPath)})})), nowIso, {don: false});
   } catch (e) { go[san] = 'LOI ' + String(e?.message || e).slice(0, 80); }
  }
 }
 return {job: 'radar-ma', nguon, tho: tho.length, gop: gop.length, doc_link: doc, ghi, giu, go};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
 const cfg = JSON.parse(await readFile('config/community-sources.json', 'utf8'));
 // radar_ma: true = radar đọc (nguồn lịch để enabled=false cho quét cộng đồng khỏi đọc); kênh Telegram đang bật khác chỉ dò tuổi bài (chi_do).
 const sources = [...(cfg.sources || []).filter(s => s?.radar_ma === true && s?.radar_tat !== true),
  ...(cfg.sources || []).filter(s => s?.kind === 'telegram' && s?.enabled === true && s?.radar_ma !== true).map(s => ({...s, chi_do: true}))];
 const {d1Client} = await import('./price-feed-job.mjs');
 const config = await readFile('wrangler.toml', 'utf8');
 const databaseId = config.match(/^database_id\s*=\s*"([a-f0-9-]{36})"/m)?.[1];
 const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: databaseId, CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
 // 16/12 M2 (TĐH): dữ liệu khách thấy được ghi tới 97.000 dòng D1/ngày; quá trần thì dừng trước khi ghi, báo đỏ kèm lý do, giữ bản cũ.
 const ghi = await (await import('../lib/tran-ghi-d1.mjs')).xetGhi({job: 'radar-ma'});
 if (ghi.ghi === false) { console.log('::error::radar-ma khong ghi: ' + ghi.ly); process.exit(1); }
 const {publishGoAliases} = await import('./publish-live-deals-multi.mjs');
 // magiamgia.com (mã theo ngày, 1 GET): thêm một nguồn cùng ghi; nguồn ghi 'gần toàn sàn' thì hạ phạm vi mã radar trùng bộ số.
 const {layMaNgay} = await import('../lib/ma-shopee-ngay.mjs');
 const r = await chayRadar({sources, query, ghiGo: publishGoAliases, maNgay: await layMaNgay()});
 console.log('RADAR_MA ' + JSON.stringify(r));
 const loi = Object.entries(r.nguon).filter(([, v]) => v.loi).map(([k, v]) => `${k}:${v.loi}`);
 const gioVN = new Date(Date.now() + 7 * 3600000).getUTCHours();
 if (gioVN >= 9 && !r.gop) loi.push('0_MA_SAU_9H');
 for (const l of loi) console.log(`::error::Radar ma: ${l}`);
 process.exit(loi.length ? 1 : 0);
}
