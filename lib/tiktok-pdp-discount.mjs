// 09/12 TĐH (Luật 15): AccessTrade TikTok v2 trả giá bán = giá gốc, nên % giảm phải đọc từ trang sản phẩm công khai
// shop.tiktok.com/vn/pdp/<id> (HTML dựng sẵn, không đăng nhập). Trang đọc từ máy chủ hiển thị giá quy đổi bị trôi theo lần đọc,
// nên CHỈ lấy tỉ lệ giảm sàn khai trên cùng SKU, cùng lần đọc (origin_price_decimal vs sale_price_decimal);
// giá bán khách thấy vẫn lấy từ feed VN của AccessTrade.

export const PDP_URL = id => `https://shop.tiktok.com/vn/pdp/${id}`;
const PDP_UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36';

function sliceJsonArray(html, key) {
 const start = html.indexOf(`"${key}":[`);
 if (start < 0) return null;
 const open = start + key.length + 3; // vị trí dấu '['
 let i = open + 1, depth = 1, inStr = false;
 for (; i < html.length && depth > 0; i++) {
  const c = html[i];
  if (inStr) { if (c === '\\') i++; else if (c === '"') inStr = false; continue; }
  if (c === '"') inStr = true; else if (c === '[') depth++; else if (c === ']') depth--;
 }
 if (depth !== 0) return null;
 try { return JSON.parse(html.slice(open, i)); } catch { return null; }
}

/**
 * Tách % giảm sàn khai từ HTML trang sản phẩm. Chỉ nhận khi mọi SKU còn hàng cùng một tỉ lệ giảm
 * (không lẫn biến thể), giá gốc > giá bán trên cùng SKU, và tỉ lệ khớp ô "discount" của khối giá chung.
 * Trả {ok, reason, pct, ratio, skuCount, inStock}.
 */
export function extractPdpDiscount(html) {
 let t = String(html ?? '');
 // Trang chuyển hướng theo slug nhúng dữ liệu trong chuỗi JSON lồng (\"skus\":[...]): gỡ một lớp thoát.
 if (!t.includes('"skus":[') && t.includes('\\"skus\\":[')) {
  const at = t.indexOf('\\"skus\\":[');
  const head = t.indexOf('\\"price\\":{\\"symbol_position');
  const from = head >= 0 ? Math.min(head, at) : at;
  t = t.slice(from, at + 300_000).replace(/\\\\/g, '\u0000').replace(/\\"/g, '"').replace(/\u0000/g, '\\');
 }
 if (!t || /captcha/i.test(t) && !t.includes('"skus":[')) return {ok: false, reason: 'BLOCKED'};
 const skus = sliceJsonArray(t, 'skus');
 if (!Array.isArray(skus) || skus.length === 0) return {ok: false, reason: 'NO_SKUS'};
 const live = skus.filter(s => s && Number(s.status) === 1 && Number(s.stock) > 0);
 if (live.length === 0) return {ok: false, reason: 'OUT_OF_STOCK'};
 const ratios = [];
 for (const s of live) {
  const sale = Number(s?.price?.sale_price_decimal);
  const orig = Number(s?.price?.origin_price_decimal);
  if (!(sale > 0) || !(orig > 0)) return {ok: false, reason: 'PRICE_INVALID'};
  if (String(s?.price?.currency_name || 'VND').toUpperCase() !== 'VND') return {ok: false, reason: 'CURRENCY_NOT_VND'};
  ratios.push(orig > sale ? (orig - sale) / orig : 0);
 }
 const pcts = ratios.map(r => Math.round(r * 100));
 if (new Set(pcts).size !== 1) return {ok: false, reason: 'SKU_DISCOUNT_MIXED'};
 const pct = pcts[0];
 const head = t.match(/"price":\{[^{}]*"discount":"-?(\d{1,2})%"/);
 if (head && Math.abs(Number(head[1]) - pct) > 1) return {ok: false, reason: 'DISCOUNT_MISMATCH'};
 if (pct <= 0) return {ok: true, reason: null, pct: 0, ratio: 0, skuCount: live.length};
 return {ok: true, reason: null, pct, ratio: ratios[0], skuCount: live.length};
}

/** Giá gốc suy từ % sàn khai, làm tròn nghìn — cùng công thức giao diện dùng cho món "sàn khai giảm" (ui/home-v3.js). */
export function originalFromDeclaredPct(priceVnd, pct) {
 if (!(priceVnd > 0) || !(pct > 0) || pct >= 95) return null;
 return Math.round(priceVnd / (1 - pct / 100) / 1000) * 1000;
}

export async function fetchPdpDiscount(productId, {fetchImpl = globalThis.fetch, retries = 3, pauseMs = 1500} = {}) {
 let last = {ok: false, reason: 'NOT_FETCHED'};
 for (let attempt = 0; attempt <= retries; attempt++) {
  try {
   const r = await fetchImpl(PDP_URL(productId), {headers: {'User-Agent': PDP_UA, 'Accept-Language': 'vi-VN,vi;q=0.9'}});
   if (r.status === 404) return {ok: false, reason: 'NOT_FOUND'};
   const html = await r.text();
   last = r.ok ? extractPdpDiscount(html) : {ok: false, reason: `HTTP_${r.status}`};
   if (last.reason !== 'BLOCKED' && !String(last.reason || '').startsWith('HTTP_')) return last;
  } catch (e) {
   last = {ok: false, reason: 'NETWORK'};
  }
  if (pauseMs > 0) await new Promise(res => setTimeout(res, pauseMs * (attempt + 1)));
 }
 return last;
}
