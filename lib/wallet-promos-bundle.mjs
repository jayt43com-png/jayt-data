// 02/12 TĐH Claude (nối B2): chọn ưu đãi ví (VNPAY-QR, MoMo, ZaloPay) từ data/wallet-promos-*.json để đưa vào gói web.
// Chỉ giữ ưu đãi thật: còn hạn theo giờ VN, có số tiền giảm > 0, có link nguồn https, không phải bài thông báo/danh sách trúng,
// câu chữ không chứa chữ cấm. Không bịa: thiếu dữ liệu thì trả mảng rỗng.
const BANNED = /(hoa hồng|tiếp thị|affiliate|đừng bỏ lỡ|cơ hội cuối|sốc|siêu|khủng|\bhot\b|100%|chắc chắn|đảm bảo)/iu;
const NOT_OFFER = /(danh sách|công bố|thông báo|trúng thưởng|kết quả)/iu;
const WALLET = { vnpay_qr: 'VNPAY-QR', momo: 'MoMo', zalopay: 'ZaloPay' };
const CASHBACK_RE = /\b(hoàn\s*tiền|hoàn\s*xu|cashback|hoàn\s+\d|nhận\s*thưởng)\b/iu;

export function inferWalletPromoKind(row) {
 if (!row || typeof row !== 'object') return 'giam';
 if (row.kind === 'hoan' || row.kind === 'giam') return row.kind;
 const hay = `${row.ten ?? ''} ${row.dieu_kien ?? ''} ${row.pham_vi ?? ''}`;
 return CASHBACK_RE.test(hay) ? 'hoan' : 'giam';
}

export function vnToday(now = Date.now()) {
 return new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
}

export function cleanText(s, max = 90) {
 const t = String(s ?? '').replace(/\s+/g, ' ').replace(BANNED, '').replace(/\s+([.,;:])/g, '$1').trim();
 return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…' : t;
}

export function selectWalletPromos(sources, {now = Date.now(), limit = 6} = {}) {
 const today = vnToday(now), out = [], seen = new Set();
 for (const src of Array.isArray(sources) ? sources : []) {
  const rows = Array.isArray(src?.items) ? src.items : Array.isArray(src?.offers) ? src.offers : [];
  for (const r of rows) {
   if (!r || typeof r !== 'object') continue;
   const wallet = WALLET[r.vi];
   const giam = Number(r.giam_vnd);
   const han = typeof r.han === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.han) ? r.han : null;
   const url = typeof r.url_nguon === 'string' && /^https:\/\//.test(r.url_nguon) ? r.url_nguon : null;
   const ten = String(r.ten ?? '');
   if (!wallet || !Number.isFinite(giam) || giam <= 0 || !han || han < today || !url) continue;
   if (NOT_OFFER.test(ten)) continue;
   const san = cleanText(r.san, 40);
   if (!san) continue;
   const key = wallet + '|' + san.toLowerCase() + '|' + giam;
   if (seen.has(key)) continue;
   seen.add(key);
   out.push({wallet, kind: inferWalletPromoKind(r), san, giam_vnd: Math.round(giam), han, url_nguon: url, ten: cleanText(ten, 90), checked_at: r.checked_at ?? src.checked_at ?? null});
  }
 }
 // ưu đãi giảm nhiều trước, cùng mức thì hạn gần trước; mỗi ví tối đa 2 để đủ 3 ví
 out.sort((a, b) => b.giam_vnd - a.giam_vnd || a.han.localeCompare(b.han));
 const per = {}, picked = [];
 for (const o of out) { if ((per[o.wallet] = (per[o.wallet] || 0) + 1) <= 2) picked.push(o); if (picked.length >= limit) break; }
 return picked;
}
