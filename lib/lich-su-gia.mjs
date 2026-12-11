// lib/lich-su-gia.mjs (12/12 TĐH giao M2): lịch sử giá cho từng món ở deals:<sàn> và pdp:<id>.
// Nguồn: D1 deal_history (chỉ ghi khi giá ĐỔI) => giá tại thời điểm t = lần đổi gần nhất <= t.
// Chỉ ghi khi có >= 7 ngày giá; không ước, không nội suy. Thiếu dữ liệu thì không có trường.
export const NGAY = 86400000, TOI_THIEU_NGAY = 7;
const ngayVn = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);

// doi: [{price_vnd, observed_at}] (thứ tự bất kỳ); giaHienTai: giá đang bán (payload.priceVnd).
export function tomTatLichSu(doi, giaHienTai, now = Date.now()) {
  const ds = (Array.isArray(doi) ? doi : []).map(x => ({gia: Number(x.price_vnd ?? x.gia), t: Date.parse(x.observed_at ?? x.t)}))
    .filter(x => x.gia > 0 && Number.isFinite(x.t) && x.t <= now).sort((a, b) => a.t - b.t);
  if (!ds.length) return null;
  const tu = ds[0].t, soNgay = Math.floor((now - tu) / NGAY);
  if (soNgay < TOI_THIEU_NGAY) return null;
  const giaLuc = t => { let g = null; for (const x of ds) { if (x.t <= t) g = x.gia; else break; } return g; };
  const moc30 = now - 30 * NGAY, cur = Number(giaHienTai) > 0 ? Number(giaHienTai) : null;
  // Các mức giá có hiệu lực trong 30 ngày: giá ở đầu cửa sổ (nếu đã có), các lần đổi trong cửa sổ, giá hiện tại.
  const ung = [];
  const g0 = giaLuc(moc30); if (g0 != null) ung.push({gia: g0, t: moc30});
  for (const x of ds) if (x.t > moc30) ung.push(x);
  // Giá hiện tại trùng mức của lần đổi cuối thì là cùng một mức (ngày = ngày bắt đầu mức đó), chỉ thêm khi khác.
  if (cur != null && cur !== ds[ds.length - 1].gia) ung.push({gia: cur, t: now});
  let min = ung[0];
  for (const x of ung) if (x.gia < min.gia || (x.gia === min.gia && x.t > min.t)) min = x; // trùng giá: lấy mức gần nhất, ngày = lúc bắt đầu mức đó
  const tuanTruoc = giaLuc(now - 7 * NGAY);
  const doi30 = new Set(ung.map(x => x.gia)).size > 1;
  // Cờ chỉ ghi khi true (thiếu = false): deals:tiki ~878 KB sát trần 1 MB của khóa.
  const o = {
    gia_min_30n: min.gia,
    gia_min_30n_ngay: ngayVn(min.t),
    gia_tuan_truoc: tuanTruoc,
    so_ngay_lich_su: soNgay,
    gia_doi_30n: doi30,
    dang_thap_nhat_30n: cur != null && cur <= min.gia,
    dang_cao_hon_tuan_truoc: cur != null && tuanTruoc != null && cur > tuanTruoc,
  };
  for (const k of ['gia_doi_30n', 'dang_thap_nhat_30n', 'dang_cao_hon_tuan_truoc']) if (!o[k]) delete o[k];
  if (o.gia_tuan_truoc == null) delete o.gia_tuan_truoc;
  return o;
}
export const TRUONG_LICH_SU = ['gia_min_30n', 'gia_min_30n_ngay', 'gia_tuan_truoc', 'so_ngay_lich_su', 'gia_doi_30n', 'dang_thap_nhat_30n', 'dang_cao_hon_tuan_truoc'];

// rows: dòng live_deals_multi {payload: JSON}; hist: Map histKey -> {ds: [{price_vnd, observed_at}]}.
export function ganLichSu(rows, hist, keyOf, now = Date.now()) {
  let gan = 0;
  const out = rows.map(r => {
    const p = JSON.parse(r.payload);
    for (const k of TRUONG_LICH_SU) delete p[k];
    const h = hist.get(keyOf(p.domain, p.id));
    const t = h?.ds ? tomTatLichSu(h.ds, p.priceVnd, now) : null;
    if (!t) return {...r, payload: JSON.stringify(p)};
    gan++;
    return {...r, payload: JSON.stringify(Object.assign(p, t))};
  });
  return {rows: out, gan};
}

// 12/12 M2: Shopee, Lazada, TikTok chưa có lịch sử trong D1 (deal_history chỉ có Tiki, CellphoneS do job riêng ghi).
// Bắt đầu ghi vào deal_history (bảng có sẵn), CHỈ khi giá đổi so với dòng gần nhất (hoặc chưa có dòng).
// run_id 'm2-ls:<giờ>' để phép kiểm giá gạch (guardStrikeVsHistory) không tính các dòng này: không đổi cách lọc deal đang chạy.
export const SAN_GHI_LICH_SU = new Set(['Shopee', 'Lazada', 'TikTok']);
export const RUN_LICH_SU = 'm2-ls:';
export function dongLichSuMoi(rows, hist, keyOf, publishedAt) {
  const out = [];
  for (const r of rows) {
    if (!SAN_GHI_LICH_SU.has(r.platform)) continue;
    let p; try { p = JSON.parse(r.payload); } catch { continue; }
    const gia = Number(p.priceVnd); if (!(gia > 0) || !p.domain || !p.id) continue;
    const ds = hist.get(keyOf(p.domain, p.id))?.ds || [];
    const cuoi = ds.reduce((a, x) => (!a || x.observed_at > a.observed_at ? x : a), null);
    if (cuoi && Number(cuoi.price_vnd) === gia) continue;
    out.push([p.domain, String(p.id).split(':').pop(), gia, Number.isFinite(Number(p.discountRate)) && p.discountRate !== '' && p.discountRate != null ? Math.round(Number(p.discountRate)) : null, r.observed_at || publishedAt, RUN_LICH_SU + publishedAt]);
  }
  return out;
}