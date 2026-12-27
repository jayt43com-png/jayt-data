// 10/12 M3 (TDH): Shopee va Lazada chan may doc trang (IP GitHub, Cloudflare, may nha) => doi chieu tung mon voi
// nguon doi tac AccessTrade /v1/datafeeds (co gia + trang thai). Can cu ghi ro: verifiedBasis 'nguon-doi-tac' + gio doc.
// Shopee tra theo sku (= itemid), Lazada theo product_id 476_<sku>. Mon khong tra duoc thi khong ket luan (luat 19g lo phan cu).
// TikTok: /v2 chi tim theo tu khoa, do mau 10/12 tim duoc 3/19 => chua dung lam bo kiem.
export const PARTNER_TOLERANCE = 0.005, PARTNER_RISE_HIDE = 0.05;
export const PARTNER_PER_RUN = 160; // 10/12: ~4 phut/luot, ~10 luot/ngay => phu het Shopee + Lazada dang hien

export function partnerPath(deal) {
  const id = String(deal?.id || '');
  // 10/12: id vong du lieu la "shopee:shopee:<itemid>" (dau hai cham) -> truoc day khong khop, 150/281 mon Shopee khong bao gio duoc doi chieu.
  if (deal?.platform === 'Shopee') {
    const m = /[_:](\d{5,})$/.exec(id) || /shopee\.vn\/(?:product\/\d+\/|.*-i\.\d+\.)(\d{5,})/.exec(String(deal?.sourceUrl || ''));
    return m ? `/v1/datafeeds?domain=shopee.vn&sku=${m[1]}` : null;
  }
  if (deal?.platform === 'Lazada') { const m = /^lazada:476_(\d{5,})$/.exec(id); return m ? `/v1/datafeeds?domain=lazada.vn&product_id=476_${m[1]}` : null; }
  return null;
}

export function partnerRowPrice(platform, row) {
  const price = Number(row?.price), discount = Number(row?.discount);
  // Lazada: price = gia goc, discount = gia ban. Shopee: price = gia ban, discount = % giam.
  if (platform === 'Lazada') return discount > 0 && discount <= price ? discount : price;
  return price;
}

// row: dong dau tien AccessTrade tra (hoac null). Tra ket luan + can cu.
export function judgePartner(deal, row, nowIso) {
  if (!row) return {verdict: 'khong-soat-duoc', basis: 'nguon-doi-tac', note: 'khong-thay'};
  if (Number(row.status_discount) === 0) return {verdict: 'khong-soat-duoc', basis: 'nguon-doi-tac', note: 'het-km'};
  const src = partnerRowPrice(deal.platform, row), ours = Number(deal.priceVnd);
  if (!(src > 0) || !(ours > 0)) return {verdict: 'khong-soat-duoc', basis: 'nguon-doi-tac', note: 'thieu-gia'};
  if (src > ours * (1 + PARTNER_RISE_HIDE)) return {verdict: 'gia-tang', basis: 'nguon-doi-tac', pagePrice: src, checkedAt: nowIso};
  return {verdict: 'dung', basis: 'nguon-doi-tac', pagePrice: src, checkedAt: nowIso, sourceUpdate: String(row.update_time || '')};
}

export async function fetchPartnerRow(path, {token, fetchImpl = fetch, sleep = ms => new Promise(r => setTimeout(r, ms)), paceMs = 1500} = {}) {
  for (let k = 0; k < 3; k++) {
    await sleep(paceMs);
    try {
      const r = await fetchImpl('https://api.accesstrade.vn' + path, {headers: {authorization: 'Token ' + token, accept: 'application/json'}, signal: AbortSignal.timeout(20000)});
      if (r.status === 429 || r.status === 403 || r.status === 401) return {error:r.status};
      if (r.status >= 500) { await sleep(3000); continue; }
      if (r.status !== 200) return {error: r.status};
      const j = await r.json();
      return {row: Array.isArray(j?.data) ? j.data[0] || null : null};
    } catch { await sleep(2000); }
  }
  return {error: 'retry'};
}
