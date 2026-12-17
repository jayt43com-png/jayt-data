// fsv-con-tren-nguon.mjs (17/12 M2, TĐH duyệt): mã freeship FSV của AccessTrade ghi hạn giả (năm 2038).
// Không hiện năm 2038, không hiện ngày hết hạn, không đếm ngược: mã chỉ "còn trên nguồn" khi lượt đọc AccessTrade gần nhất
// thấy nó và lượt đó cách hiện tại <= 3 giờ. Lượt đọc không còn thấy mã thì mã không vào gói.
// Chỉ mở cho freeship nhóm chinh_thuc (AccessTrade); mã không hạn khác vẫn bị bỏ như cũ.
import {CLB_RE} from './can-cu-cheo.mjs';

export const TOI_DA_MS = 3 * 3600e3;
// 17/12 TĐH GẤP: CỜ MẶC ĐỊNH TẮT. Giao diện production và go-live-3 chưa đọc han_that, sẽ dựng đồng hồ "Còn hh:mm:ss" từ expiresAt
// (giờ đọc + 3 giờ) = đếm ngược giả. Chỉ TĐH bật (JAYT_FSV_CON_TREN_NGUON=1) khi bản giao diện đọc han_that đã lên production và đo thấy thẻ FSV
// không đồng hồ, không ngày. Bài học: trường mới làm giao diện cũ hiện sai thì phải có cờ tắt tới khi giao diện đọc được trường đó.
export const BAT_FSV = process.env.JAYT_FSV_CON_TREN_NGUON === '1';
export const HAN_GIA_RE = /20[3-9]\d/; // năm giả của nguồn, không bao giờ ra gói

// Bản ghi đã qua cổng của coupon-job (state/cloud/results/coupon-shopee-gates.json, acceptedRecords).
export function fsvConTrenNguon(records = [], now = Date.now(), {bat = BAT_FSV} = {}) {
 const out = [];
 if (bat !== true) return out;
 for (const r of Array.isArray(records) ? records : []) {
  const code = String(r?.code || '').trim();
  if (!/^FSV-\d{6,}$/i.test(code) || r.expiry_known !== false || r.scope !== 'toan_san' || r.shop_id) continue;
  const obs = Date.parse(r.observed_at || '');
  if (!Number.isFinite(obs) || obs > now + 60e3 || now - obs > TOI_DA_MS) continue;
  const chu = `${r.title || ''} ${r.description || ''}`;
  if (CLB_RE.test(chu)) continue;
  const aff = r.affiliate_url ?? r.aff_link, dest = r.source_url ?? r.link;
  if (!aff || !dest) continue;
  const max = Number(r.max_value) > 0 ? Number(r.max_value) : Number(r.discount_value) > 0 ? Number(r.discount_value) : null;
  const min = Number.isSafeInteger(r.minimum_spend) && r.minimum_spend >= 0 ? r.minimum_spend : null;
  if (min === null) continue; // đơn tối thiểu phải có trong nguồn
  out.push({
   id: String(r.id), code, platform: 'shopee', merchant: 'shopee',
   title: String(r.title || '').replace(HAN_GIA_RE, '').trim(), description: String(r.description || '').replace(HAN_GIA_RE, '').trim(),
   affiliate_url: aff, source_url: dest, scope: 'platform_wide', shop_id: null,
   minimum_spend: min, discount_value: max ?? 0, freeshipHighlight: true,
   observed_at: new Date(obs).toISOString(), expires_at: null,
   han_kieu: 'con_tren_nguon'
  });
 }
 return out;
}

// Trường thời gian cho món trên kệ: hạn nội bộ = giờ đọc + 3 giờ (để máy tự bỏ khi nguồn cũ), han_that false để giao diện không dựng đồng hồ.
export function hanConTrenNguon(observedAt) {
 const obs = Date.parse(observedAt || '');
 if (!Number.isFinite(obs)) return null;
 const het = new Date(obs + TOI_DA_MS).toISOString();
 return {expiresAt: het, expires_at: het, refresh_by: het, han_kieu: 'con_tren_nguon', han_that: false, xem_lai_luc: new Date(obs).toISOString()};
}
