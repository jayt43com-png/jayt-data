import {leadWeek, platformLeadByCategory} from './platform-lead-by-category.mjs';
import {sourceTime} from './data-window.mjs';

export function inferCrossMarketCategory(title) {
 const t = String(title ?? '').toLowerCase();
 if (!t) return 'Điện tử';
 if (/tủ\s*lạnh/u.test(t)) return 'Tủ lạnh';
 if (/máy\s*giặt/u.test(t)) return 'Máy giặt';
 if (/máy\s*sấy|tháp\s*giặt\s*sấy/u.test(t)) return 'Máy sấy';
 if (/điều\s*hòa|máy\s*lạnh/u.test(t)) return 'Điều hòa';
 if (/tivi|smart\s*tv|\btv\b/u.test(t)) return 'Tivi';
 if (/máy\s*lọc\s*không\s*khí/u.test(t)) return 'Máy lọc không khí';
 if (/hút\s*bụi/u.test(t)) return 'Máy hút bụi';
 if (/laptop|macbook|ipad|máy\s*tính\s*bảng|tablet/u.test(t)) return 'Laptop & Tablet';
 if (/iphone|samsung\s*galaxy|xiaomi|redmi|oppo|vivo|realme|điện\s*thoại/u.test(t)) return 'Điện thoại';
 if (/tai\s*nghe|loa|đồng\s*hồ|smartwatch|pin\s*dự\s*phòng|sạc|cáp/u.test(t)) return 'Phụ kiện';
 return 'Gia dụng';
}

export function recordsFromCrossMarketLookup(cmData) {
 if (!cmData || cmData.fixtureOnly === true || !Array.isArray(cmData.items)) return [];
 const out = [];
 const fallbackAt = cmData.generated_at ?? cmData.checked_at ?? null;
 for (const it of cmData.items) {
  if (!it || typeof it !== 'object' || !it.brand || !it.core_model) continue;
  const rows = Array.isArray(it.price_by_platform) ? it.price_by_platform : (Array.isArray(it.rows) ? it.rows : []);
  if (rows.length < 2) continue;
  const titleHint = rows.find(r => typeof r?.title === 'string' && r.title.trim())?.title ?? '';
  const category = (typeof it.category === 'string' && it.category.trim()) ? it.category.trim() : inferCrossMarketCategory(titleHint);
  for (const r of rows) {
   const plat = String(r?.platform ?? '').trim().toLowerCase();
   const price = Number(r?.price_vnd);
   const observedAt = r?.observed_at ?? it.checked_at ?? fallbackAt;
   const src = r?.source_url ?? r?.affiliate_url ?? r?.aff_link ?? '';
   if (!plat || !Number.isSafeInteger(price) || price <= 0 || !observedAt || typeof src !== 'string' || !src.trim()) continue;
   out.push({
    id: `${plat}:${r.sku ?? it.core_model}`,
    platform: plat,
    brand: String(it.brand).trim(),
    model: String(it.core_model).trim(),
    name: String(r.title ?? `${it.brand} ${it.core_model}`).trim(),
    price_vnd: price,
    observed_at: observedAt,
    source: src.trim(),
    category,
    fixtureOnly: false
   });
  }
 }
 return out;
}

export function captureLeadWeek(records, previous, {now = Date.now(), allowFixtures = false, extraRecords = []} = {}) {
 const allRecords = Array.isArray(extraRecords) && extraRecords.length ? [...(Array.isArray(records) ? records : []), ...extraRecords] : (Array.isArray(records) ? records : []);
 const prevHasEntries = previous?.entries && typeof previous.entries === 'object' && Object.keys(previous.entries).length > 0;
 if (previous?.week === leadWeek(now) && sourceTime(previous.computed_at) <= now && prevHasEntries) return previous;
 const entries = platformLeadByCategory(allRecords, {now, allowFixtures});
 if (!Object.keys(entries).length && previous?.week === leadWeek(now) && sourceTime(previous.computed_at) <= now) return previous;
 return {week: leadWeek(now), computed_at: new Date(now).toISOString(),
  fixtureOnly: allRecords.some(row => row?.fixtureOnly || row?.source === 'fixture'),
  entries};
}
