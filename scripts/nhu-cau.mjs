// 11/12 M3 (TĐH): máy tổng hợp NHU CẦU từ lượt bấm /go của khách (D1 click_daily, gộp theo ngày, không định danh).
// Ghi jayt_kv 'nhu-cau:<YYYY-MM-DD>' (hôm qua + hôm nay, giờ VN) và 'nhu-cau:moi-nhat'. M1 dùng làm tín hiệu nhu cầu số 1.
// Mã link 'snapshot-<hash>' -> tra goPath trong jayt_kv deals:* (deal: sàn, nhóm hàng, giá), ma:* (mã), snapshot production (quán, live).
// Bộ dò: 24 giờ không có dòng click_daily mới -> LỖI (ghi MỘT Issue nhãn nhu-cau qua workflow; tự đóng khi có lại).
import {writeFile, mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const VN = 7 * 3600e3;
export const ngayVN = t => new Date(t + VN).toISOString().slice(0, 10);
export const KHOANG = [[0, 100e3, '<100k'], [100e3, 300e3, '100k-300k'], [300e3, 1e6, '300k-1tr'], [1e6, 5e6, '1tr-5tr'], [5e6, Infinity, '>5tr']];
export const khoangGia = v => (Number(v) > 0 ? KHOANG.find(([a, b]) => v >= a && v < b)[2] : 'chua-ro');
const SAN = s => ({shopee: 'Shopee', lazada: 'Lazada', tiki: 'Tiki', tiktok: 'TikTok', tiktokshop: 'TikTok', cellphones: 'CellphoneS'})[String(s || '').toLowerCase().replace(/\.(vn|com)$/, '').replace(/^www\./, '').replace(/\.com\.vn$/, '')] || (s || 'khac');
const LOAI_KHOI = {voucher: 'ma', vouchers: 'ma', danang: 'quan', 'ca-phe': 'quan', rap: 'quan'};

// bang: Map goPath -> {loai, san, nhom, gia, ten}
export function tongHop(rows, bang, ngay) {
  const r = {ngay, tong: 0, theo_san: {}, theo_loai: {}, theo_nhom: {}, khoang_gia: {}, top_mon: [], chua_ro: 0};
  const mon = new Map();
  const cong = (o, k, n) => { o[k] = (o[k] || 0) + n; };
  for (const x of rows) {
    if (x.day !== ngay) continue;
    const n = Number(x.clicks) || 0; if (!n) continue;
    const goPath = /^snapshot-[0-9a-f]{24}$/.test(x.item_id) ? '/go/' + x.item_id : null;
    const info = (goPath && bang.get(goPath)) || null;
    const khoi = String(x.kind || '').startsWith('snap:') ? x.kind.slice(5) : null;
    const loai = info?.loai || LOAI_KHOI[khoi] || (x.kind === 'product' ? 'deal' : x.kind === 'coupon' ? 'ma' : 'chua-ro');
    const san = SAN(info?.san || x.platform);
    r.tong += n; cong(r.theo_san, san, n); cong(r.theo_loai, loai, n);
    if (loai === 'deal') { cong(r.theo_nhom, info?.nhom || 'chua-ro', n); cong(r.khoang_gia, khoangGia(info?.gia), n); }
    if (!info) r.chua_ro += n;
    const k = x.item_id; const m = mon.get(k) || {ma_link: k, loai, san, nhom: info?.nhom || null, gia: info?.gia || null, ten: info?.ten || null, luot: 0}; m.luot += n; mon.set(k, m);
  }
  r.top_mon = [...mon.values()].sort((a, b) => b.luot - a.luot).slice(0, 20);
  return r;
}

export function bangTra({deals = [], ma = [], snapshot = null}) {
  const b = new Map();
  for (const d of deals) if (d?.goPath) b.set(d.goPath, {loai: 'deal', san: d.platform, nhom: d.category || null, gia: d.priceVnd || null, ten: String(d.name || '').slice(0, 80)});
  for (const m of ma) { const g = m?.goPath || m?.source?.goPath; if (g && !b.has(g)) b.set(g, {loai: 'ma', san: m.platform, nhom: null, gia: null, ten: String(m.title || '').slice(0, 80)}); }
  for (const q of snapshot?.dnQuan?.items || []) for (const g of JSON.stringify(q).match(/\/go\/snapshot-[0-9a-f]{24}/g) || []) if (!b.has(g)) b.set(g, {loai: 'quan', san: 'Đà Nẵng', nhom: q.shelf || null, gia: null, ten: q.name || null});
  for (const l of snapshot?.liveSchedule?.items || snapshot?.liveSchedule || []) for (const g of JSON.stringify(l).match(/\/go\/snapshot-[0-9a-f]{24}/g) || []) if (!b.has(g)) b.set(g, {loai: 'live', san: l.platform || null, nhom: null, gia: null, ten: l.title || l.brand || null});
  for (const s of snapshot?.shelves || []) for (const it of s.items || []) if (it?.goPath && !b.has(it.goPath)) b.set(it.goPath, {loai: /voucher|ma/.test(s.id) ? 'ma' : 'deal', san: it.platform, nhom: it.category || null, gia: it.priceVnd || it.price || null, ten: String(it.title || it.name || '').slice(0, 80)});
  return b;
}

async function main() {
  const now = Date.now(), homNay = ngayVN(now), homQua = ngayVN(now - 86400e3);
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client(process.env);
  const rows = (await query(`SELECT day, kind, item_id, platform, clicks FROM click_daily WHERE day >= ?`, [homQua])).results || [];
  const kv = async p => ((await query(`SELECT payload FROM jayt_kv WHERE key >= ? AND key < ?`, [p + ':', p + ';'])).results || []).flatMap(x => JSON.parse(x.payload).items || []);
  let snapshot = null;
  try { const {timBanProduction} = await import('./khach-thay.mjs'); const {base} = await timBanProduction(process.env); snapshot = await (await fetch(base + '/studio-api/snapshot', {headers: {accept: 'application/json'}, signal: AbortSignal.timeout(30000)})).json(); } catch {}
  const bang = bangTra({deals: await kv('deals'), ma: await kv('ma'), snapshot});
  const ket = [homQua, homNay].map(n => tongHop(rows, bang, n));
  const coMoi = rows.some(x => x.day === homNay || x.day === homQua);
  const at = new Date(now).toISOString();
  if (process.argv.includes('--write-d1')) {
    for (const k of ket) await query(`INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at`, ['nhu-cau:' + k.ngay, JSON.stringify(k), at, 'jayt-data/nhu-cau click_daily']);
    await query(`INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ','now')) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at`, ['nhu-cau:moi-nhat', JSON.stringify({generatedAt: at, hom_qua: ket[0], hom_nay: ket[1], co_dong_moi_24h: coMoi}), at, 'jayt-data/nhu-cau click_daily']);
  }
  const out = {schema: 'jayt-nhu-cau-v1', generatedAt: at, verdict: coMoi ? 'OK' : 'LOI', ly_do: coMoi ? null : 'click_daily không có dòng mới trong 24 giờ (ngày ' + homQua + '..' + homNay + ') - bộ đếm /go không ghi', so_dong: rows.length, bang_tra: bang.size, hom_qua: ket[0], hom_nay: ket[1]};
  await mkdir('state/cloud-deploy', {recursive: true});
  await writeFile('state/cloud-deploy/nhu-cau.json', JSON.stringify(out, null, 1));
  console.log('NHU_CAU', JSON.stringify({verdict: out.verdict, so_dong: rows.length, hom_qua: ket[0].tong, hom_nay: ket[1].tong, chua_ro: ket[0].chua_ro + ket[1].chua_ro, bang_tra: bang.size}));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error('NHU_CAU_HONG', e.message); process.exit(1); });
