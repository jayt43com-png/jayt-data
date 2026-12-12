// scripts/chon-mon-trang-chu.mjs (12/12 M1): chạy bộ chọn trang chủ trên mây, ghi jayt_kv 'trang-chu:chon' (bảng có sẵn, không đổi lược đồ).
// Đọc: 5 khóa deals:<sàn> + khóa cũ + deal_history theo chỉ mục (domain, product_id) cho món đủ điều kiện. Ghi: 1 dòng.
// Thiếu khóa deals của mọi sàn hoặc D1 lỗi: không ghi (giữ bản tốt, thoát 2). --dry-run: chỉ in số đo. --lam-lai: chọn lại bộ hôm nay khi sửa luật.
import {fileURLToPath} from 'node:url';
import {chonTrangChu, duDieuKien, histKey, KHOA_KV} from '../lib/chon-mon-trang-chu.mjs';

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

export async function chay(query, {dry = false, now = Date.now(), lamLai = false} = {}) {
  const rows = (await query("SELECT key, payload FROM jayt_kv WHERE (key >= 'deals:' AND key < 'deals;') OR key = ?", [KHOA_KV])).results || [];
  let truoc = null;
  const items = [], san = {};
  for (const r of rows) {
    let p; try { p = JSON.parse(r.payload); } catch { continue; }
    if (r.key === KHOA_KV) { truoc = p; continue; }
    const list = Array.isArray(p?.items) ? p.items : [];
    san[r.key.slice(6)] = list.length;
    items.push(...list);
  }
  if (!items.length) return {ok: false, ly_do: 'KHONG_CO_DEALS', san};
  const hist = await docLichSu(query, items.filter((x) => duDieuKien(x, now)), now);
  const out = chonTrangChu(items, hist, truoc, now, {lamLai});
  const tom = {ngay: out.ngay, san, ...out.do, mon_lon: Object.fromEntries(Object.entries(out.mon_lon).map(([k, v]) => [k, v ? `${v.platform} ${v.priceVnd} -${v.discountRate}% ${v.can_cu?.loai}` : null])),
    nam_mon: out.nam_mon.map((m) => `${m.nhu_cau}:${m.platform} ${m.priceVnd}`), hom_qua: out.hom_qua?.mon?.map((m) => `${m.trang_thai} ${m.gia_hom_qua}->${m.gia_hom_nay}`) ?? null, thieu: out.thieu};
  if (!dry) {
    await query('INSERT INTO jayt_kv (key, payload, generated_at, source, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, generated_at = excluded.generated_at, source = excluded.source, updated_at = excluded.updated_at',
      [KHOA_KV, JSON.stringify(out), out.generatedAt, 'chon-mon-trang-chu (M1)', out.generatedAt]);
  }
  return {ok: true, ghi: !dry, ...tom};
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const {d1Client} = await import('./price-feed-job.mjs');
  const query = d1Client({...process.env, CLOUDFLARE_DATABASE_ID: process.env.CLOUDFLARE_DATABASE_ID || 'e96bd0b5-d582-476b-84bb-be2ab1d2bc7f',
    CLOUDFLARE_API_TOKEN_V3: process.env.CLOUDFLARE_API_TOKEN_V3 || process.env.CLOUDFLARE_API_TOKEN});
  const r = await chay(query, {dry: process.argv.includes('--dry-run'), lamLai: process.argv.includes('--lam-lai')});
  console.log('CHON_MON_TRANG_CHU ' + JSON.stringify(r, null, 1));
  if (!r.ok) { console.log('::error::CHON_MON_TRANG_CHU ' + r.ly_do); process.exit(2); }
  if (r.thieu.length) console.log('::warning::CHON_MON_TRANG_CHU thieu ' + r.thieu.join(','));
}
