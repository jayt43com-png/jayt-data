// 09/12 TDH (Chu tich: the Elmich "-59%" sai, o lon Lock&Lock "-42%" sai): gia gach (price_original / listingPriceVnd)
// cao hon gia cao nhat JayT tung do > 15% la gia gach treo. deal_history chi ghi khi gia doi, nen 1 dong cu >= 3 ngay = gia dung yen tu do.
// Cua so 120 ngay (Lock&Lock Tiki dung yen 338.720d tu 02/11 > 30 ngay van phai bat duoc).
// 09/12 Chu tich duyet ("oke"): o lon + danh sach deal chi chan khi gia gach >= 2 lan dinh lich su (truoc 1,15).
export const HIST_OVER = 2, HIST_MIN_N = 1, HIST_MIN_DAYS = 3, HIST_WINDOW_DAYS = 120;
export const histKey = (domain, id) => `${domain}|${String(id).split(':').pop()}`;

// 09/12 TDH: ban dau loc "product_id IN" khong kem domain -> chi muc deal_history_product (domain, product_id, id) khong dung duoc,
// moi lan goi quet ca bang (~25k dong x 257 lan = 6,5 trieu dong doc D1/ngay, vong du lieu tu dung tu 16:07 vi vuot tran 3,5 trieu).
// Nay nhom theo domain: "domain = ? AND product_id IN (...)" di dung chi muc. Nhan id day du "san:domain:pid" hoac {domain, id}.
export async function readHistory(query, productIds, now = Date.now()) {
  const byDomain = new Map();
  for (const x of productIds) {
    const domain = typeof x === 'object' && x ? String(x.domain || '') : domainOf(x);
    const pid = String(typeof x === 'object' && x ? x.id : x).split(':').pop();
    if (!domain || !pid) continue;
    if (!byDomain.has(domain)) byDomain.set(domain, new Set());
    byDomain.get(domain).add(pid);
  }
  const since = new Date(now - HIST_WINDOW_DAYS * 86400000).toISOString(), hist = new Map();
  for (const [domain, set] of byDomain) {
    const keys = [...set];
    for (let i = 0; i < keys.length; i += 80) {
      const part = keys.slice(i, i + 80);
      const res = await query(`SELECT domain, product_id, MAX(price_vnd) AS mx, COUNT(*) AS n, MIN(observed_at) AS tu FROM deal_history WHERE domain = ? AND product_id IN (${part.map(() => '?').join(',')}) AND observed_at > ? GROUP BY domain, product_id`, [domain, ...part, since]);
      for (const r of res.results || []) hist.set(`${r.domain}|${r.product_id}`, {mx: Number(r.mx), n: Number(r.n), tu: r.tu});
    }
  }
  return hist;
}

// Tra ve {peak, real} neu gia gach treo, null neu khong du can cu hoac gia gach hop ly.
export const FEED_OVER = 2; // Chu tich 09/12: deal_feed Tiki/CellphoneS chi chan khi gia gach >= 2 lan dinh lich su
export function judgeStrike(h, list, price, now = Date.now(), over = HIST_OVER) {
  if (!h || h.n < HIST_MIN_N || now - Date.parse(h.tu) < HIST_MIN_DAYS * 86400000) return null;
  if (!(list > 0 && price > 0 && h.mx > 0) || list <= h.mx * over) return null;
  return {peak: h.mx, real: h.mx > price ? Math.round((h.mx - price) / h.mx * 100) : 0};
}

const domainOf = (id) => String(id).split(':')[1] || '';
// Mon trong snapshot: id "tiki:tiki.vn:62_1454601", priceVnd, price_original. Di qua moi ke, moi tang.
export function snapshotStrikeItems(snap) {
  const out = []; const seen = new Set();
  const walk = (o, d) => {
    if (!o || typeof o !== 'object' || d > 8 || seen.has(o)) return; seen.add(o);
    if (Array.isArray(o)) { for (const x of o) walk(x, d + 1); return; }
    if (typeof o.id === 'string' && o.id.split(':').length >= 3 && Number(o.priceVnd) > 0 && (Number(o.price_original) > 0 || Number(o.discountEvidence?.listingPrice) > 0)) out.push(o);
    for (const v of Object.values(o)) if (v && typeof v === 'object') walk(v, d + 1);
  };
  walk(snap, 0); return out;
}

export function guardSnapshotStrike(snap, hist, now = Date.now()) {
  let flagged = 0; const ids = [];
  for (const it of snapshotStrikeItems(snap)) {
    const h = hist.get(histKey(domainOf(it.id), it.id)), price = Number(it.priceVnd);
    const vPo = judgeStrike(h, Number(it.price_original), price, now);
    const vEv = judgeStrike(h, Number(it.discountEvidence?.listingPrice), price, now);
    if (!vPo && !vEv) continue;
    const v = vPo || vEv;
    flagged++; ids.push(it.id);
    // Go dung truong treo; truong con lai hop voi lich su thi giu (SH781: price_original 653.000d dung, bang chung 1.550.000d treo).
    if (vEv) { it.listed_discount_evidence = it.discountEvidence; delete it.discountEvidence; }
    if (vPo) {
      it.listed_price_original = it.price_original; delete it.price_original;
      if (it.discountEvidence) { it.listed_discount_evidence = it.discountEvidence; delete it.discountEvidence; }
      it.unverifiedDiscount = true;
      if ('sale_pct_declared' in it) it.sale_pct_declared = v.real;
      if (typeof it.reason === 'string') it.reason = it.reason.replace(/^Giảm \d+% · tiết kiệm [\d.]+đ · /, '');
    }
    it.list_over_history = true; it.history_peak_vnd = v.peak;
  }
  return {flagged, ids};
}

// Bang tra mon resolver.catalog (dong {domain, product_id, price_vnd, listing_price_vnd, discount_rate}): trang chu ghep vao luoi deal.
// SH781 Tiki: listing 1.550.000d, dinh lich su 825.000d -> go listing, % ve muc that.
export function catalogStrikeRows(body) {
  const rows = body?.resolver?.catalog; return Array.isArray(rows) ? rows.filter((r) => r && r.product_id && Number(r.listing_price_vnd) > 0 && Number(r.price_vnd) > 0) : [];
}
export function guardCatalogStrike(body, hist, now = Date.now()) {
  let flagged = 0;
  for (const r of catalogStrikeRows(body)) {
    const v = judgeStrike(hist.get(histKey(r.domain, r.product_id)), Number(r.listing_price_vnd), Number(r.price_vnd), now);
    if (!v) continue;
    flagged++;
    Object.assign(r, {listed_listing_price_vnd: r.listing_price_vnd, listed_discount_rate: r.discount_rate, listing_price_vnd: null, discount_rate: v.real, list_over_history: true, history_peak_vnd: v.peak, unverifiedDiscount: true});
  }
  return {flagged};
}
