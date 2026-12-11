// 12/12 M4: phần thuần (test được) cho flash sale đọc bằng trình duyệt chạy ngầm: robots.txt, thẻ CellphoneS, món Tiki.
import {wrapAffiliateUrl} from './community-deals.mjs';

// robots.txt nhóm User-agent: *; hỗ trợ * và $ như Google. Không có dòng chặn khớp thì cho phép.
export function robotsAllows(txt, path) {
  let applies = false, inGroupHeader = false; const dis = [], allow = [];
  for (const raw of String(txt || '').split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const key = line.slice(0, i).trim().toLowerCase(), val = line.slice(i + 1).trim();
    if (key === 'user-agent') { if (!inGroupHeader) applies = false; applies = applies || val === '*'; inGroupHeader = true; continue; }
    inGroupHeader = false;
    if (!applies || !val) continue;
    if (key === 'disallow') dis.push(val); else if (key === 'allow') allow.push(val);
  }
  const toRe = (p) => new RegExp('^' + p.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*').replace(/\\\$$/, '$'));
  const longest = (arr) => Math.max(-1, ...arr.filter((p) => toRe(p).test(path)).map((p) => p.length));
  const d = longest(dis), a = longest(allow);
  return d < 0 || a >= d;
}

const vnd = (s) => { const n = Number(String(s || '').replace(/[^\d]/g, '')); return n > 0 ? n : null; };

// Thẻ CellphoneS (innerText đã đọc trong trình duyệt): tên, giá thường, giá niêm yết, [Flash Sale] giá flash, giá niêm yết, "Bắt đầu sau/Kết thúc sau HH:MM:SS", "Giảm N%".
export function cpsCard({href, name, image, text}, now = Date.now()) {
  if (!href || !/^\/[a-z0-9-]+\.html$/i.test(href)) return {drop: 'HREF'};
  const t = String(text || '').replace(/\s+/g, ' ');
  const fsIdx = t.search(/Flash Sale/i);
  if (fsIdx < 0) return {drop: 'NOT_FLASH'};
  const after = t.slice(fsIdx);
  const prices = [...after.matchAll(/(\d{1,3}(?:\.\d{3})+)\s*đ/g)].map((m) => vnd(m[1]));
  const price = prices[0], before = prices[1];
  if (!(price >= 1000) || !(before > price)) return {drop: 'PRICE'};
  const normal = vnd((t.slice(0, fsIdx).match(/(\d{1,3}(?:\.\d{3})+)\s*đ/) || [])[1]);
  const pct = Math.floor((1 - price / before) * 100);
  if (pct < 1 || pct > 95) return {drop: 'PCT'};
  const cd = after.match(/(Bắt đầu sau|Kết thúc sau|Còn lại)\s*:?\s*(?:(\d{1,2})\s*ngày\s*)?(\d{1,2})\s*:\s*(\d{2})\s*:\s*(\d{2})/i);
  let startsAt = null, endsAt = null, status = 'UNKNOWN';
  if (cd) {
    const ms = ((Number(cd[2] || 0) * 24 + Number(cd[3])) * 3600 + Number(cd[4]) * 60 + Number(cd[5])) * 1000;
    const at = new Date(Math.round((now + ms) / 60000) * 60000).toISOString();
    if (/Bắt đầu/i.test(cd[1])) { startsAt = at; status = 'UPCOMING'; } else { endsAt = at; status = 'LIVE'; }
  }
  const url = 'https://cellphones.com.vn' + href;
  const go = wrapAffiliateUrl(url, 'cellphones');
  if (!go) return {drop: 'AFF'};
  const img = /^https:\/\/cdn2?\.cellphones\.com\.vn\//.test(String(image || '')) ? image : null;
  if (!img) return {drop: 'IMAGE'};
  return {item: {key: 'cellphones:' + href.slice(1, -5), platform: 'cellphones', name: String(name || '').trim().slice(0, 140), image: img,
    price, before, pct, saveVnd: before - price, normalPrice: normal && normal > price && normal <= before ? normal : null,
    pctVsNormal: normal && normal > price && normal <= before ? Math.floor((1 - price / normal) * 100) : null,
    status, startsAt, endsAt, url, goUrl: go}};
}

// Món Tiki từ JSON API trang /deal-hot (tên trường thường gặp của Tiki; thiếu trường bắt buộc thì bỏ, không đoán).
export function tikiDeal(x, now = Date.now()) {
  const p = x?.product && typeof x.product === 'object' ? {...x, ...x.product} : x;
  if (!p || typeof p !== 'object') return {drop: 'INVALID'};
  const id = String(p.id ?? p.product_id ?? '');
  if (!/^\d{3,}$/.test(id)) return {drop: 'ID'};
  const price = Number(x.special_price ?? p.special_price ?? p.price), before = Number(p.list_price ?? p.original_price);
  if (!(price >= 1000) || !(before > price)) return {drop: 'PRICE'};
  const pct = Math.floor((1 - price / before) * 100);
  if (pct < 1 || pct > 95) return {drop: 'PCT'};
  const name = String(p.name || '').trim(); if (!name) return {drop: 'NAME'};
  const image = String(p.thumbnail_url || p.image_url || '');
  if (!/^https:\/\/salt\.tikicdn\.com\//.test(image)) return {drop: 'IMAGE'};
  const path = String(p.url_path || p.url_key || '').replace(/^\//, '').split('?')[0];
  const url = path ? `https://tiki.vn/${path.endsWith('.html') ? path : path + '.html'}` : `https://tiki.vn/p${id}.html`;
  const go = wrapAffiliateUrl(url, 'tiki'); if (!go) return {drop: 'AFF'};
  const prog = x.progress || p.progress || {};
  const qty = Number(prog.qty ?? x.qty), sold = Number(prog.qty_ordered ?? x.qty_ordered);
  const toIso = (v) => { const n = Number(v); return n > 1e9 ? new Date(n < 1e12 ? n * 1000 : n).toISOString() : (typeof v === 'string' && Date.parse(v) ? new Date(Date.parse(v)).toISOString() : null); };
  const startsAt = toIso(x.special_from_date ?? x.from_date), endsAt = toIso(x.special_to_date ?? x.to_date);
  if (endsAt && Date.parse(endsAt) <= now) return {drop: 'ENDED'};
  const left = qty > 0 && sold >= 0 && sold <= qty ? qty - sold : null;
  if (left === 0) return {drop: 'SOLD_OUT'};
  return {item: {key: 'tiki:' + id, platform: 'tiki', name: name.slice(0, 140), image, price, before, pct, saveVnd: before - price,
    left, total: qty > 0 ? qty : null, sold: sold > 0 ? sold : null, status: startsAt && Date.parse(startsAt) > now ? 'UPCOMING' : 'LIVE', startsAt, endsAt, url, goUrl: go}};
}
