// 12/12 M4 (TĐH): flash sale các sàn ngoài Shopee cho /san. Chỉ nguồn công khai, chạy trên mây.
// Lazada: trang flash sale trả sẵn JSON món (itemId, giá flash, giá gốc, % giảm, suất, giờ). Không có nguồn thật thì ghi lý do, không bịa.
import {wrapAffiliateUrl} from './community-deals.mjs';

export const MIN_PCT = 10, MAX_PCT = 95;

// Lấy object JSON bao quanh vị trí idx (bỏ qua ngoặc trong chuỗi).
export function enclosingObject(s, idx) {
  let depth = 0, start = -1;
  for (let i = idx; i >= 0; i--) {
    const c = s[i];
    if (c === '}') depth++;
    else if (c === '{') { if (depth === 0) { start = i; break; } depth--; }
  }
  if (start < 0) return null;
  let d = 0, inStr = false, esc = false;
  for (let i = start; i < s.length && i - start < 60000; i++) {
    const c = s[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) { try { return JSON.parse(s.slice(start, i + 1)); } catch { return null; } } }
  }
  return null;
}

const vnd = (v) => {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v) : null;
  const n = Number(String(v ?? '').replace(/[^\d]/g, ''));
  return n > 0 ? n : null;
};
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n >= 0 ? n : null; };
const iso = (ms) => (Number(ms) > 1e12 ? new Date(Number(ms)).toISOString() : null);

export function lazadaItem(o, now = Date.now()) {
  if (!o || typeof o !== 'object') return {drop: 'INVALID'};
  const id = String(o.itemId ?? '');
  if (!/^\d{5,}$/.test(id)) return {drop: 'ID'};
  const name = String(o.itemTitle ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!name) return {drop: 'NAME'};
  // Đo 12/12: itemPrice = {itemPrice: giá niêm yết Lazada ghi, itemDiscountPrice: giá flash, itemDiscount: % Lazada ghi};
  // itemSalePrice.itemPrice = giá bán thường trước flash (để so trung thực); itemSaleVolume = suất/đã bán; priceTag.l90dPriceTag.
  const P = o.itemPrice && typeof o.itemPrice === 'object' ? o.itemPrice : o;
  const price = vnd(P.itemDiscountPrice), before = vnd(P.itemPrice);
  if (!(price >= 1000) || !(before > price)) return {drop: 'PRICE'};
  const pct = Math.floor((1 - price / before) * 100);
  if (pct < MIN_PCT || pct > MAX_PCT) return {drop: 'PCT'};
  const normal = vnd(o.itemSalePrice?.itemPrice);
  const V = o.itemSaleVolume && typeof o.itemSaleVolume === 'object' ? o.itemSaleVolume : o;
  const total = int(V.itemTotalStock), left = int(V.itemCurrentStock);
  if (left === 0) return {drop: 'SOLD_OUT'};
  const end = Number(o.endTime), start = Number(o.startTime);
  if (end && end <= now) return {drop: 'ENDED'};
  const lowest90 = o.itemTag?.priceTag?.l90dPriceTag === true;
  const img = String(o.itemImg || o.skuMainImg || '');
  const image = /^https:\/\/[a-z0-9.-]*(slatic\.net|lazcdn\.com|alicdn\.com)\//i.test(img) ? img : null;
  if (!image) return {drop: 'IMAGE'};
  let url = String(o.itemUrl || '');
  if (url.startsWith('//')) url = 'https:' + url;
  if (!/^https:\/\/(www\.)?lazada\.vn\/products\//.test(url)) url = `https://www.lazada.vn/products/i${id}.html`;
  url = url.split('?')[0];
  const go = wrapAffiliateUrl(url, 'lazada');
  if (!go) return {drop: 'AFF'};
  return {item: {
    key: `lazada:${id}`, platform: 'lazada', name: name.slice(0, 140), image, price, before, pct, saveVnd: before - price,
    normalPrice: normal && normal > price && normal <= before ? normal : null,
    pctVsNormal: normal && normal > price && normal <= before ? Math.floor((1 - price / normal) * 100) : null,
    lowest90d: lowest90 || null,
    left, total: total && left != null && left <= total ? total : null, sold: int(V.itemSoldCnt) || null,
    shop: String(o.sellerName || '').trim() || null, startsAt: iso(start), endsAt: iso(end), url, goUrl: go,
  }};
}

export function parseLazadaFlash(html, now = Date.now()) {
  const items = [], seen = new Set(), drops = {};
  let i = -1, n = 0;
  while ((i = html.indexOf('"itemTitle"', i + 1)) >= 0 && n < 500) {
    n++;
    const o = enclosingObject(html, i);
    const r = lazadaItem(o, now);
    if (r.drop) { drops[r.drop] = (drops[r.drop] || 0) + 1; continue; }
    if (seen.has(r.item.key)) continue;
    seen.add(r.item.key); items.push(r.item);
  }
  items.sort((a, b) => b.pct - a.pct || b.saveVnd - a.saveVnd);
  return {items, found: n, drops};
}

// Gói theo sàn: mỗi sàn hoặc có món, hoặc có lý do chưa có nguồn (không bịa).
export function buildFlashMulti(parts, now = Date.now()) {
  const platforms = {};
  for (const [p, v] of Object.entries(parts)) {
    platforms[p] = v.items?.length
      ? {status: 'OK', source: v.source, count: v.items.length, deep30: v.items.filter((x) => x.pct >= 30).length, items: v.items.slice(0, 60)}
      : {status: v.status || 'NO_SOURCE', source: v.source || null, reason: v.reason || 'chưa có nguồn công khai đọc được', count: 0, items: []};
  }
  return {v: 1, observed_at: new Date(now).toISOString(), platforms};
}
