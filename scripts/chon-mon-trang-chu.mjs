// scripts/chon-mon-trang-chu.mjs (12/12 M1): chạy bộ chọn trang chủ trên mây, ghi jayt_kv 'trang-chu:chon' (bảng có sẵn, không đổi lược đồ).
// Đọc: 5 khóa deals:<sàn> + khóa cũ + deal_history theo chỉ mục (domain, product_id) cho món đủ điều kiện. Ghi: 1 dòng.
// Thiếu khóa deals của mọi sàn hoặc D1 lỗi: không ghi (giữ bản tốt, thoát 2). --dry-run: chỉ in số đo. --lam-lai: chọn lại bộ hôm nay khi sửa luật.
import {createHash} from 'node:crypto';
import {mkdir, readFile, writeFile} from 'node:fs/promises';
import {dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {chonTrangChu, duDieuKien, histKey, KHOA_KV} from '../lib/chon-mon-trang-chu.mjs';
import {chonBanner, doAnh, giaCu} from '../lib/banner-ba-mon.mjs';
import {dungTam, khopHaiKhoa, monTrangChu, KHOA_BANNER, nenGhi, ngayVN} from '../lib/banner-tam.mjs';
import {loaiHang} from '../lib/loai-hang.mjs';
import {chonCoAnh, duongAnhMon, khoAnhGithub, tachMon, tenAnhMon} from '../lib/anh-mon.mjs';
import {decodeImage, MAX_IMAGE_BYTES} from '../lib/image-raster.mjs';

export async function docLichSu(query, items, now = Date.now()) {
  const byDomain = new Map(), hist = new Map(), since = new Date(now - 120 * 86400e3).toISOString();
  for (const x of items) {
    const pid = String(x.id).split(':').pop();
    if (!x.domain || !pid) continue;
    if (!byDomain.has(x.domain)) byDomain.set(x.domain, new Set());
    byDomain.get(x.domain).add(pid);
  }
  for (const [domain, set] of byDomain) for (let i = 0, keys = [...set]; i < keys.length; i += 80) {
    const part = keys.slice(i, i + 80);
    const res = await query(`SELECT domain, product_id, price_vnd, observed_at FROM deal_history WHERE domain = ? AND product_id IN (${part.map(() => '?').join(',')}) AND observed_at > ?`, [domain, ...part, since]);
    for (const r of res.results || []) {
      const k = histKey(r.domain, r.product_id);
      if (!hist.has(k)) hist.set(k, []);
      hist.get(k).push({price_vnd: Number(r.price_vnd), observed_at: r.observed_at});
    }
  }
  return hist;
}

// Đo ảnh món (nền trắng, cỡ hàng). Kết quả nhớ theo địa chỉ ảnh trong tệp đệm của GitHub Actions, không ghi D1. Chỉ tải từ CDN ảnh của sàn.
const CDN_ANH = /^https:\/\/(?:salt\.tikicdn\.com|cdn2\.cellphones\.com\.vn|(?:[a-z0-9-]+\.)*slatic\.net|filebroker-cdn\.lazada\.vn|down-vn\.img\.susercontent\.com|p\d+-oec-[a-z]+\.ibyteimg\.com)\//;
const GIAI_ANH = process.env.JAYT_IMAGE_DECODER ?? (process.platform === 'win32' ? 'magick' : 'convert');
// CDN CellphoneS phóng ảnh 600 lên 1028 (enlarge:1): đo bản không phóng để biết cỡ thật.
export const khoaAnh = (url) => createHash('sha1').update(String(url)).digest('hex').slice(0, 16);
export async function doNhieuAnh(urls, kho = {}, {fetchImpl = fetch, toiDa = 200, song = 6} = {}) {
  const can = [...new Set(urls)].filter((u) => CDN_ANH.test(u)), moi = Object.fromEntries(can.map((u) => [khoaAnh(u), kho[khoaAnh(u)]]).filter(([, d]) => d));
  const viec = can.filter((u) => !moi[khoaAnh(u)]).slice(0, toiDa); let tai = 0, loi = 0;
  await Promise.all(Array.from({length: song}, async () => {
    for (let u; (u = viec.shift());) try {
      const r = await fetchImpl(u.replace('/enlarge:1/', '/enlarge:0/'), {signal: AbortSignal.timeout(15000)});
      if (!r.ok) throw Error('HTTP_' + r.status);
      if (Number(r.headers?.get?.('content-length') || 0) > MAX_IMAGE_BYTES) throw Error('ANH_QUA_LON');
      moi[khoaAnh(u)] = doAnh(await decodeImage(Buffer.from(await r.arrayBuffer()), {decoder: GIAI_ANH})); tai++;
    } catch { loi++; } // lỗi không nhớ: lượt sau thử lại
  }));
  return {kho: moi, tai, loi};
}

const GHI_KV = 'INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at';
const tatTam = (m) => `${m.san}${m.chinh ? '*' : ''} ${m.ten} ${m.gia}<-${m.cu} ${m.can_cu.loai}${m.anh_tach ? ` ${m.anh_tach} ${m.tach.rong}x${m.tach.cao} ${m.tach.kb}KB` : ''}`;
// Lượt bấm /go 14 ngày theo loại hàng (click_daily, item_id = đuôi link /go). Lỗi đọc thì coi như chưa có số.
export async function docBam(query, items, now) {
  const bam = new Map();
  try {
    const loai = new Map(items.map((x) => [String(x.goPath || '').split('/').pop(), x.loai || loaiHang(x.name, x.category, x.kind)]));
    for (const r of (await query('SELECT item_id, SUM(clicks) AS clicks FROM click_daily WHERE day >= ? GROUP BY item_id', [ngayVN(now - 14 * 86400e3)])).results || []) {
      const l = loai.get(r.item_id); if (l) bam.set(l, (bam.get(l) || 0) + Number(r.clicks));
    }
  } catch {}
  return bam;
}

export async function chay(query, {dry = false, now = Date.now(), lamLai = false, tepAnh = null, fetchImpl, khoAnh = null} = {}) {
  const rows = (await query("SELECT key, payload FROM jayt_kv WHERE (key >= 'deals:' AND key < 'deals;') OR key IN (?, ?)", [KHOA_KV, KHOA_BANNER])).results || [];
  let truoc = null, tamTruoc = null;
  const items = [], san = {};
  for (const r of rows) {
    let p; try { p = JSON.parse(r.payload); } catch { continue; }
    if (r.key === KHOA_KV) { truoc = p; continue; }
    if (r.key === KHOA_BANNER) { tamTruoc = p; continue; }
    const list = Array.isArray(p?.items) ? p.items : [];
    san[r.key.slice(6)] = list.length;
    items.push(...list);
  }
  if (!items.length) return {ok: false, ly_do: 'KHONG_CO_DEALS', san};
  const hist = await docLichSu(query, items.filter((x) => duDieuKien(x, now)), now);
  let out = chonTrangChu(items, hist, truoc, now, {lamLai});
  // Banner mẫu 3: hỏng phần này không được làm hỏng bộ chọn trang chủ.
  let tamMoi = null, tamDu = [];
  try {
    const uv = items.filter((x) => duDieuKien(x, now)), coGia = uv.filter((x) => giaCu(x, hist.get(histKey(x.domain, x.id)), now));
    let kho = {}; if (tepAnh) try { kho = JSON.parse(await readFile(tepAnh, 'utf8')); } catch {}
    const a = await doNhieuAnh(coGia.map((x) => x.image), kho, {fetchImpl, toiDa: tepAnh || fetchImpl ? 200 : 0});
    const bang = JSON.parse(await readFile(new URL('../config/chuong-trinh.json', import.meta.url), 'utf8')), bam = await docBam(query, items, now);
    const doCua = (x) => a.kho[khoaAnh(x.image)];
    // Hai khóa chọn trong cùng lượt: banner tránh món lớn và 5 món; hết món chính cho tấm chương trình thì món lớn nhường và chọn món khác.
    const goc = out, dung = (hong) => khopHaiKhoa(goc, (cam) => dungTam(uv, {hist, histKey, doCua, bang, bam, cam, hong, now, truoc: lamLai ? null : tamTruoc}), (tranh) => chonTrangChu(items, hist, truoc, now, {lamLai, tranh}));
    // Món chính phải có ảnh tách nền trên nhánh anh-mon, hỏng thì lấy món khác. GitHub hay CDN lỗi làm thiếu tấm thì giữ tấm, anh_tach null và bộ dò báo.
    const nho = Object.fromEntries(Object.entries(kho._tach || {}).slice(-400)), anhMon = {tach: 0, gui: 0};
    let k = dung(new Set()), duoc = new Map();
    if (khoAnh) try {
      const co = await khoAnh.co(), r = await chonCoAnh(dung, async (m) => {
        const ten = tenAnhMon(m.anh); if (nho[ten]?.loi) return nho[ten]; if (nho[ten] && co.has(ten)) return {ten, ...nho[ten]};
        try {
          const a1 = await tachMon(m.anh, m.cat, {sach: m.loai === 'sach' && m.kin >= .93, bia: m.loai === 'sach', giai: GIAI_ANH, fetchImpl}); anhMon.tach++;
          if (a1.loi) return (nho[ten] = {loi: a1.loi});
          if (!co.has(ten)) { await khoAnh.luu(ten, a1.buf); anhMon.gui++; co.set(ten, a1.buf.length); }
          nho[ten] = {kb: Math.round(co.get(ten) / 102.4) / 10, rong: a1.rong, cao: a1.cao}; return {ten, ...nho[ten]};
        } catch (e) { return {loi: String(e.message).slice(0, 40)}; }
      });
      Object.assign(anhMon, {hong: r.ly, du: r.du}); duoc = r.duoc;
      if (r.k.t.do.so_tam >= Math.min(3, k.t.do.so_tam)) k = r.k;
    } catch (e) { anhMon.loi = String(e.message).slice(0, 80); }
    if (tepAnh) { await mkdir(dirname(tepAnh), {recursive: true}); await writeFile(tepAnh, JSON.stringify({...a.kho, _tach: nho})); }
    out = k.chon;
    const t = k.t; tamMoi = t.tam; tamDu = t.du_phong;
    for (const m of [...tamMoi, ...tamDu].flatMap((x) => x.mon)) { delete m.kin; const r = m.chinh && duoc.get(m.id); m.anh_tach = r ? duongAnhMon(r.ten) : null; m.anh_trong = m.anh_tach; /* M7 5462470e đọc anh_trong */ m.tach = r ? {rong: r.rong, cao: r.cao, kb: r.kb} : null; }
    const b = chonBanner(uv, {hist, histKey, doCua, cam: monTrangChu(out), now, truoc: !lamLai && truoc?.ngay === out.ngay && truoc.banner_ba_mon?.v === 2 ? truoc.banner_ba_mon.bo : null});
    out.banner_ba_mon = {v: 2, bo: b.bo, du_phong: b.du_phong}; out.banner_mon = b.banner_mon;
    out.do.banner_do = {...b.do, anh_tai: a.tai, anh_loi: a.loi};
    out.do.tam_do = {...t.do, nhuong: k.nhuong, anh_mon: anhMon, ghi: nenGhi(tamMoi, tamTruoc, now, tamDu)};
  } catch (e) { out.banner_ba_mon = {v: 2, bo: null, du_phong: [], loi: String(e.message).slice(0, 80)}; out.banner_mon = []; }
  const tat = (m) => `${m.san}/${m.loai} ${m.ten} ${m.gia}<-${m.giaCu} (${m.gia_cu_can_cu})`;
  const tom = {banner: [out.banner_ba_mon.bo, ...out.banner_ba_mon.du_phong].filter(Boolean).map((b) => [b.chinh, ...b.phu].map(tat)), ngay: out.ngay, san, ...out.do, mon_lon: Object.fromEntries(Object.entries(out.mon_lon).map(([k, v]) => [k, v ? `${v.platform} ${v.priceVnd} -${v.discountRate}% ${v.can_cu?.loai}` : null])),
    nam_mon: out.nam_mon.map((m) => `${m.nhu_cau}:${m.platform} ${m.priceVnd}`), hom_qua: out.hom_qua?.mon?.map((m) => `${m.trang_thai} ${m.gia_hom_qua}->${m.gia_hom_nay}`) ?? null, thieu: out.thieu};
  tom.tam = [...(tamMoi || []), ...tamDu.map((t) => ({...t, chu: '(du phong) ' + t.chu}))].map((t) => `${t.chu}: ${t.mon.map(tatTam).join(' | ')}`);
  if (!dry) {
    if (out.do.tam_do?.ghi && tamMoi?.length) await query(GHI_KV, [KHOA_BANNER, JSON.stringify({v: 1, ngay: ngayVN(now), generatedAt: new Date(now).toISOString(), tam: tamMoi, du_phong: tamDu}), new Date(now).toISOString(), 'chon-mon-trang-chu (M1)', new Date(now).toISOString()]);
    await query(GHI_KV, [KHOA_KV, JSON.stringify(out), out.generatedAt, 'chon-mon-trang-chu (M1)', out.generatedAt]);
  }
  return {ok: true, ghi: !dry, ...tom};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: process.env.CLOUDFLARE_DATABASE_ID || 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f',
    CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const r = await chay(query, {dry: process.argv.includes('--dry-run'), lamLai: process.argv.includes('--lam-lai'), tepAnh: process.env.TEP_DO_ANH || null,
    khoAnh: process.env.GITHUB_TOKEN && process.env.GITHUB_REPOSITORY ? khoAnhGithub({repo: process.env.GITHUB_REPOSITORY, token: process.env.GITHUB_TOKEN}) : null});
  console.log('CHON_MON_TRANG_CHU ' + JSON.stringify(r, null, 1));
  if (!r.ok) { console.log('::error::CHON_MON_TRANG_CHU ' + r.ly_do); process.exit(2); }
  if (!r.banner.length) console.log('::warning::BANNER_BA_MON khong du bo, trang chu giu banner du phong');
  if (r.thieu.length) console.log('::warning::CHON_MON_TRANG_CHU thieu ' + r.thieu.join(','));
}
