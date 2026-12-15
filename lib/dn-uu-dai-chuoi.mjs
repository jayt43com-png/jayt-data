// 10/12 M5: ưu đãi chuỗi cà phê/đồ ăn còn hạn, có chi nhánh Đà Nẵng, khách lấy được qua đường JayT.
// Trước đây ưu đãi chuỗi chỉ hiện khi danh sách quán có một quán trùng tên chuỗi; danh sách quán chọn lọc (Foody) không có quán chuỗi nên ưu đãi Highlands qua Zalo mất khỏi trang.
// Chỉ nhận ưu đãi có hạn thật (expires_at), đã bắt đầu, có chi nhánh Đà Nẵng và có đường /go của JayT. Không đoán, không viết thêm chữ.
// 12/12 TĐH chốt YN-02 (A): chuỗi chưa có chiến dịch đi qua /go/chuoi-<id>; đích nằm trong sổ config/chuoi-go.json (Worker tra sổ, không nhận URL từ tham số).
// anh = ảnh mặt tiền thật trong kho studio (/img), nguon_anh = trang gốc của ảnh; rỗng thì giao diện không dựng thẻ chuỗi đó.
import {readFileSync} from 'node:fs';

const SO = JSON.parse(readFileSync(new URL('../config/chuoi-go.json', import.meta.url), 'utf8').replace(/^﻿/, ''));
export const SO_CHUOI = Object.freeze(Object.fromEntries((SO.items || []).filter(x => /^[a-z0-9-]{2,40}$/.test(x?.id || '')).map(x => [x.id, Object.freeze({...x})])));
// giữ tên cũ cho mã đang dùng
export const GO_CHUOI = SO_CHUOI;
const MOI_CHUOI = 3, MOI_CHUOI_ZALO = 12, TOI_DA = 24; // 12/12 M5: uu dai Zalo cung mot cua, giao dien gom mot the va ke du trong tam -> khong cat con 3
// 12/12 M5: chuỗi chưa ghi ảnh trong sổ thì lấy ảnh job mây danang-landmark-photo-job đã dựng (brands[].slug = id chuỗi), có tác giả + giấy phép trong sổ ảnh
function anhSoAnh(id, ledgerFile = 'state/cloud/images/danang-landmark-ledger.json') {
 try {
  const L = JSON.parse(readFileSync(ledgerFile, 'utf8').replace(/^﻿/, ''));
  const b = (L.brands || []).find(x => x?.slug === id && /^[0-9a-f]{10}\.webp$/.test(String(x.file || '').split('/').pop()) && /^https:\/\//.test(x.source_url || ''));
  return b ? {anh: '/img/' + String(b.file).split('/').pop(), nguon_anh: b.source_url} : null;
 } catch { return null; }
}
const vnDate = ms => new Date(ms + 7 * 3600000).toISOString().slice(0, 10);
const clean = (s, n) => typeof s === 'string' && s.trim() && !/[<>]|javascript:/i.test(s) ? s.replace(/\s+/g, ' ').trim().slice(0, n) : '';

export function goCuaUuDai(p) {
 const r = SO_CHUOI[p?.chain_id]; if (!r) return '';
 if (r.chi_zalo) return r.go && /zalo\s*mini\s*app/i.test(String(p.conditions || '')) ? r.go : '';
 return /^https:\/\//.test(String(r.dich || '')) ? `/go/chuoi-${r.id}` : '';
}

const dong = n => `${Math.round(n).toLocaleString('vi-VN')}đ`;
// 12/12 M7: chỉ ra lợi có số. "Giảm 50K" / "Giảm 50.000đ" -> "bớt 50.000đ"; "Giảm 20%" -> "bớt 20%"; "Mua 1 tặng 1" -> "mua 1 tặng 1"; còn lại null (thẻ dùng line)
export function loiNgan(val) {
 const v = String(val || '').trim();
 let m = /^giảm\s*(\d{1,4})\s*k$/iu.exec(v);
 if (m) return `bớt ${dong(+m[1] * 1000)}`;
 m = /^giảm\s*(\d{1,3}(?:\.\d{3})+)\s*(?:đ|vnđ|vnd)$/iu.exec(v);
 if (m) return `bớt ${dong(+m[1].replace(/\./g, ''))}`;
 m = /^giảm\s*(\d{1,2})\s*%$/iu.exec(v);
 if (m) return `bớt ${m[1]}%`;
 m = /^mua\s*(\d+)\s*tặng\s*(\d+)$/iu.exec(v);
 if (m) return `mua ${m[1]} tặng ${m[2]}`;
 return null;
}
// "hoá đơn từ 135K" / "đơn từ 120.000đ" -> 135000
export function donTu(text) {
 const m = /(?:hoá|hóa)?\s*đơn\s*(?:tối thiểu\s*)?từ\s*(\d{1,4})\s*k\b|(?:hoá|hóa)?\s*đơn\s*(?:tối thiểu\s*)?từ\s*(\d{1,3}(?:\.\d{3})+)\s*(?:đ|vnđ|vnd)/iu.exec(String(text || ''));
 return m ? (m[1] ? +m[1] * 1000 : +m[2].replace(/\./g, '')) : 0;
}
export function tomTat(ten, val, han, title, dk) {
 const loi = loiNgan(val); if (!loi) return '';
 const tu = loi.startsWith('bớt') ? donTu(title) || donTu(dk) : 0;
 const nhom = /nhóm\s*(?:từ\s*)?(\d{1,2})\s*(?:-|–|đến)?\s*\d{0,2}\s*khách/iu.exec(String(dk || ''));
 const them = tu ? ` cho hóa đơn từ ${dong(tu)}` : nhom ? ` cho nhóm từ ${nhom[1]} khách` : '';
 return `${ten} ${loi}${them}, hạn ${han.slice(8, 10)}/${han.slice(5, 7)}`;
}

export function dnUuDaiChuoi(file, now = Date.now()) {
 const items = Array.isArray(file?.items) ? file.items : [], today = vnDate(now), out = [], dem = {};
 const xep = items.slice().sort((a, b) => String(a?.expires_at || '').localeCompare(String(b?.expires_at || '')));
 for (const p of xep) {
  const han = String(p?.expires_at || '').slice(0, 10), bd = String(p?.starts_at || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(han) || han < today || (bd && bd > today)) continue;
  const so = SO_CHUOI[p?.chain_id];
  const go = goCuaUuDai(p), chi = Array.isArray(p.da_nang_branches) ? p.da_nang_branches.map(b => clean(b, 80)).filter(Boolean).slice(0, 4) : [];
  const badge = clean(p.promo_badge, 60), title = clean(p.title, 120), ten = clean(p.chain_name, 40) || clean(so?.ten, 40);
  if (!so || !go || !chi.length || !badge || !title || !ten) continue;
  if ((dem[p.chain_id] = (dem[p.chain_id] || 0) + 1) > (so.chi_zalo ? MOI_CHUOI_ZALO : MOI_CHUOI)) continue;
  const val = (title.match(/giảm\s*\d+\s*[K%]|mua\s*\d+\s*tặng\s*\d+/i)?.[0] || badge.split('·')[0].trim()).replace(/^./, c => c.toUpperCase()).slice(0, 24);
  const tom_tat = tomTat(ten, val, han, title, p.conditions);
  out.push({id: clean(p.id, 120), chain: p.chain_id, name: ten, val, line: title, badge, tom_tat,
   dk: clean(p.conditions, 400).split(/(?<=\.)\s+/).filter(Boolean).slice(0, 3), han, chi_nhanh: chi, go, nguon: clean(p.source_url, 200),
   campaign: so.campaign || null, ...(so.anh ? {anh: so.anh, nguon_anh: so.nguon_anh || ''} : anhSoAnh(p.chain_id) || {anh: '', nguon_anh: ''}), loai: so.loai});
 }
 return out.slice(0, TOI_DA);
}
// 15/12 M5 (S59, DN-01): giờ mở và mức giá có nguồn của quán hãng ở Đà Nẵng (data/danang/gio-gia-hang.json). Thiếu link nguồn, sai dạng giờ hoặc quá hạn thì bỏ, không đoán.
export function gioGiaHang(so, now = Date.now()) {
 if (!/^\d{4}-\d{2}-\d{2}$/.test(so?.het || '') || vnDate(now) > so.het) return {};
 const link = u => /^https:\/\/[^\s<>"]+$/.test(String(u || '')), gio = /^([01]\d|2[0-3]):[0-5]\d$/, out = {};
 for (const x of Array.isArray(so.items) ? so.items : []) {
  if (!SO_CHUOI[x?.id]) continue;
  const g = link(x.gio_nguon) ? (x.gio || []).filter(k => gio.test(k?.tu || '') && gio.test(k?.den || '') && k.tu < k.den).map(k => ({noi: clean(k.noi, 24), thu: Array.isArray(k.thu) ? k.thu.filter(n => n >= 1 && n <= 7) : [1, 2, 3, 4, 5, 6, 7], tu: k.tu, den: k.den})) : [];
  const gia = link(x.gia_nguon) && /\d{2,3}\.000đ/.test(String(x.gia || '')) ? clean(x.gia, 40) : '';
  if (g.length || gia) out[x.id] = {...(g.length ? {gio: g, gio_nguon: x.gio_nguon} : {}), ...(gia ? {gia, gia_nguon: x.gia_nguon} : {}), ngay_xem: so.ngay_xem};
 }
 return out;
}
const GIO_GIA = JSON.parse(readFileSync(new URL('../data/danang/gio-gia-hang.json', import.meta.url), 'utf8').replace(/^\uFEFF/, ''));
// Khối đặt vào snapshot: {luc, items}; luc = lúc tệp ưu đãi được dựng, để bước gắn lại (dn-keo-d1) chỉ thay khi mới hơn.
export function dnUuDaiChuoiKhoi(file, now = Date.now()) {
 const items = dnUuDaiChuoi(file, now), luc = Date.parse(file?.generated_at) ? new Date(file.generated_at).toISOString() : new Date(now).toISOString();
 return items.length ? {luc, items, quan: gioGiaHang(GIO_GIA, now)} : null;
}
