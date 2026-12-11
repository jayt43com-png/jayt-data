// lib/so-san.mjs (12/12 TĐH giao M2): so giá CÙNG MỘT MÓN giữa các sàn.
// Chỉ ghép khi chắc đúng món:
//  (a) cùng mã: GTIN/ISBN, hoặc thương hiệu + mã model (lib/canonical-matcher, chỉ định danh nguyên văn), hoặc
//  (b) cùng tên: tập từ của tên (GIỮ DẤU tiếng Việt, bỏ chữ quảng cáo) trùng khớp hoàn toàn, >= 4 từ,
//      VÀ có ít nhất một dung lượng/khối lượng/mẫu (số + đơn vị, hoặc mã mẫu chữ+số) trùng nhau.
// Giá chênh quá 2 lần trong nhóm => coi là ghép sai, bỏ nhóm. Không ghép trong cùng một sàn.
import {canonicalIdentity} from './canonical-matcher.mjs';

const QUANG_CAO = new Set(['chính', 'hãng', 'hàng', 'freeship', 'free', 'ship', 'sale', 'giá', 'rẻ', 'tốt', 'new', 'mới', 'hot', 'chất', 'lượng', 'cao', 'cấp', 'bảo', 'hành', 'tháng', 'năm', 'official', 'mall', 'store', 'shop', 'tặng', 'kèm', 'quà', 'deal', 'sốc', 'siêu', 'giảm', 'combo', 'flash', 'chuẩn', 'auth', 'authentic', 'nhập', 'khẩu', 'có', 'sẵn', 'loại', '1', 'và', 'cho', 'với', 'của', 'the']);
// Giữ dấu: chỉ hạ chữ thường + NFC. Bỏ [..], (..), 【..】 (thường là quảng cáo), dấu câu.
export function tuCuaTen(ten) {
  const s = String(ten || '').normalize('NFC').toLowerCase().replace(/\[[^\]]*\]|【[^】]*】|\([^)]*\)/g, ' ')
    .replace(/(\d),(\d)/g, '$1.$2').replace(/[^\p{L}\p{N}.]+/gu, ' ');
  return [...new Set(s.split(' ').map(w => w.replace(/^\.+|\.+$/g, '')).filter(w => w && !QUANG_CAO.has(w)))].sort();
}
// Dung lượng / mẫu: "535ml", "1.5kg", "128gb", "20000mah", "65w", mã mẫu chữ+số ("a54", "wh-1000xm5").
export function mauCuaTen(ten) {
  const s = String(ten || '').normalize('NFC').toLowerCase().replace(/(\d),(\d)/g, '$1.$2');
  const out = new Set();
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)\s*(ml|l|lít|g|gr|gram|kg|gb|tb|mah|w|inch|cm|mm|viên|gói|chai|hộp|miếng|túi)(?![\p{L}])/gu)) out.add(Number(m[1]) + m[2].replace(/^(gr|gram)$/, 'g').replace('lít', 'l'));
  for (const m of s.matchAll(/(?<![\p{L}\p{N}])([a-z]{1,6}-?\d{2,6}[a-z0-9-]*)(?![\p{L}\p{N}])/gu)) out.add(m[1].replace(/-/g, ''));
  return [...out].sort();
}
const SAN = p => ({tiktokshop: 'TikTok', tiktok: 'TikTok', shopee: 'Shopee', lazada: 'Lazada', tiki: 'Tiki', cellphones: 'CellphoneS'})[String(p || '').toLowerCase()] || p;

export function khoaMon(it) {
  const id = canonicalIdentity({...it, name: it.name || it.title});
  if (id.key) return 'ma:' + id.key;
  const tu = tuCuaTen(it.name || it.title), mau = mauCuaTen(it.name || it.title);
  if (tu.length < 4 || !mau.length) return null;
  return 'ten:' + JSON.stringify([tu, mau]);
}

// items: món deal mọi sàn ({id, platform, name, priceVnd, goPath}). Trả Map id -> {so_san, re_nhat_trong_n?}.
export function soSanh(items) {
  const nhom = new Map();
  for (const it of items) {
    const gia = Number(it.priceVnd); if (!(gia > 0) || !it.id) continue;
    const k = khoaMon(it); if (!k) continue;
    if (!nhom.has(k)) nhom.set(k, []);
    nhom.get(k).push(it);
  }
  const out = new Map();
  let soNhom = 0;
  for (const ds of nhom.values()) {
    // Mỗi sàn giữ món rẻ nhất của nhóm; cần >= 2 sàn khác nhau.
    const theoSan = new Map();
    for (const it of ds) { const s = SAN(it.platform); const cu = theoSan.get(s); if (!cu || Number(it.priceVnd) < Number(cu.priceVnd)) theoSan.set(s, it); }
    if (theoSan.size < 2) continue;
    const gias = [...theoSan.values()].map(x => Number(x.priceVnd));
    if (Math.max(...gias) > 2 * Math.min(...gias)) continue; // chênh quá 2 lần: nghi ghép sai
    soNhom++;
    const n = theoSan.size, re = Math.min(...gias);
    for (const it of ds) {
      const s = SAN(it.platform);
      const khac = [...theoSan].filter(([s2]) => s2 !== s).map(([s2, x]) => ({san: s2, gia: Number(x.priceVnd), goPath: x.goPath || null, id: x.id}))
        .sort((a, b) => a.gia - b.gia);
      const o = {so_san: khac};
      if (Number(it.priceVnd) <= re) o.re_nhat_trong_n = n;
      out.set(it.id, o);
    }
  }
  return {theoId: out, soNhom};
}

// Gắn vào dòng live_deals_multi ({payload: JSON}).
export function ganSoSan(rows) {
  const items = [];
  for (const r of rows) { try { items.push(JSON.parse(r.payload)); } catch {} }
  const {theoId, soNhom} = soSanh(items);
  let gan = 0;
  const out = rows.map(r => {
    let p; try { p = JSON.parse(r.payload); } catch { return r; }
    delete p.so_san; delete p.re_nhat_trong_n;
    const o = theoId.get(p.id);
    if (o) { Object.assign(p, o); gan++; }
    return {...r, payload: JSON.stringify(p)};
  });
  return {rows: out, gan, soNhom};
}
