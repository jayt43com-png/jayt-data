// The first card of "Deal hôm nay" doubles as the hero. For Da Nang students and office workers,
// the hero prioritizes non-book everyday/tech items in 25.000đ .. 700.000đ with a real image and real saving.
// Books and >700.000đ / bulky appliances only fall back when no everyday <=700.000đ non-book item qualifies.

const BOOK_RE = /^(?:sách|sach|combo\s+sách|bộ\s+sách|truyện)\b|\b(?:toeic|ielts|giáo\s+trình|luyện\s+thi|quét\s+mã\s+qr\s+sau\s+sách|gồm\s+sách)\b/iu;
const SMALL_ACCESSORY_PREFIX_RE = /^(?:remote|điều\s+khiển|khung\s+treo|giá\s+treo|giá\s+đỡ|ốp|vỏ\s+bọc|túi\s+bọc|bọc\s+che|chân\s+đế|cáp|dây)\b/iu;
const BULKY_APPLIANCE_RE = /\b(?:tủ\s+lạnh|tủ\s+đông|tủ\s+mát|tủ\s+chăm\s+sóc\s+quần\s+áo|máy\s+giặt|máy\s+sấy\s+(?:quần\s+áo|bơm\s+nhiệt|\d+\s*kg)|máy\s+sấy\s+aqua|máy\s+sấy\s+lg|máy\s+sấy\s+samsung|máy\s+sấy\s+electrolux|tháp\s+giặt|giặt\s+sấy|điều\s+hòa|máy\s+lạnh|tivi|smart\s+tv|google\s+tv|android\s+tv)\b/iu;
const LIFESTYLE_FAVORED_RE = /\b(?:bình\s+giữ\s+nhiệt|ly\s+giữ\s+nhiệt|cốc\s+giữ\s+nhiệt|tai\s+nghe|cáp\s+sạc|củ\s+sạc|sạc\s+nhanh|sạc\s+dự\s+phòng|pin\s+dự\s+phòng|chuột|bàn\s+phím|giá\s+đỡ|đế\s+tản\s+nhiệt|đèn\s+bàn|đèn\s+học|đèn\s+led|ấm\s+đun|ấm\s+siêu\s+tốc|cây\s+lau\s+nhà|gối|balo|sổ\s+tay|bàn\s+chải\s+điện|máy\s+sấy\s+tóc|sữa\s+rửa\s+mặt|nước\s+tẩy\s+trang|kem\s+chống\s+nắng|sữa\s+tắm|lăn\s+khử\s+mùi)\b/iu;

export function isHeroBook(item) {
 const title = String(item?.title ?? '').trim();
 const cat = String(item?.category ?? '').trim().toLowerCase();
 return cat === 'sách' || cat === 'sach' || BOOK_RE.test(title) || String(item?.id ?? '').includes('book-');
}

export function isBulkyAppliance(item) {
 const title = String(item?.title ?? '').trim();
 const price = Number(item?.priceVnd);
 if (SMALL_ACCESSORY_PREFIX_RE.test(title) && Number.isFinite(price) && price > 0 && price <= 700000) return false;
 return BULKY_APPLIANCE_RE.test(title);
}

function hasValidHeroImage(item) {
 const img = item?.image ?? item?.media?.src;
 if (typeof img !== 'string' || !img.trim()) return false;
 if (/\.svg(?:$|\?)/i.test(img)) return false;
 if (item?.media?.fallback?.active === true) return false;
 return true;
}

export function heroScore(item) {
 const saving = Number(item?.saving_vnd), sold = Number(item?.sold ?? item?.units_sold);
 const price = Number(item?.priceVnd);
 if (!(saving > 0) || !hasValidHeroImage(item) || !(price > 0)) return 0;
 return saving * (1 + Math.log10(1 + (Number.isFinite(sold) && sold > 0 ? sold : 0)));
}

function declaredTierBScore(item) {
 const pct = Number(item?.sale_pct_declared);
 const price = Number(item?.priceVnd);
 if (item?.deal_tier !== 'B' || !(pct >= 15 && pct <= 50) || !hasValidHeroImage(item) || !(price > 0)) return 0;
 const impliedSaving = Math.round((price * pct) / (100 - pct));
 return impliedSaving * 0.85;
}

function lifestyleBoost(item) {
 const title = String(item?.title ?? '');
 const cat = String(item?.category ?? '').toLowerCase();
 if (LIFESTYLE_FAVORED_RE.test(title) || ['phụ kiện', 'gia dụng', 'làm đẹp', 'văn phòng phẩm'].includes(cat)) return 1.15;
 return 1;
}

export function pickHeroIndex(items, {window = 12, minPrice = 25000, maxPrice = 700000} = {}) {
 const slice = (items ?? []).slice(0, Math.max(0, window));
 // Tiers: 0 = non-book non-bulky 25k..700k, 1 = non-book non-bulky <=700k,
 // 2 = non-book non-bulky <=2M, 3 = other non-book, 4 = book fallback.
 const bestByTier = new Map();

 const consider = (tier, index, weightedScore) => {
  if (!(weightedScore > 0)) return;
  const prev = bestByTier.get(tier);
  if (!prev || weightedScore > prev.score) {
   bestByTier.set(tier, {index, score: weightedScore});
  }
 };

 for (const [index, item] of slice.entries()) {
  const baseScore = heroScore(item);
  if (!(baseScore > 0)) continue;
  const price = Number(item?.priceVnd);
  const book = isHeroBook(item);
  const bulky = isBulkyAppliance(item);
  if (book) {
   consider(4, index, baseScore);
  } else if (!bulky && price >= minPrice && price <= maxPrice) {
   consider(0, index, baseScore * lifestyleBoost(item));
  } else if (!bulky && price > 0 && price <= maxPrice) {
   consider(1, index, baseScore * lifestyleBoost(item));
  } else if (!bulky && price <= 2000000) {
   consider(2, index, baseScore);
  } else {
   consider(3, index, baseScore);
  }
 }

 for (const tier of [0, 1]) {
  if (bestByTier.has(tier)) return bestByTier.get(tier).index;
 }

 // Before falling back to >700k appliances or books, check if a verified Tier-B lifestyle deal in 25k..700k exists.
 let bestTierBIdx = -1, bestTierBScore = 0;
 for (const [index, item] of slice.entries()) {
  if (isHeroBook(item) || isBulkyAppliance(item)) continue;
  const price = Number(item?.priceVnd);
  if (!(price >= minPrice && price <= maxPrice)) continue;
  const score = declaredTierBScore(item) * lifestyleBoost(item);
  if (score > bestTierBScore) {
   bestTierBIdx = index;
   bestTierBScore = score;
  }
 }
 if (bestTierBIdx >= 0) return bestTierBIdx;

 for (const tier of [2, 3, 4]) {
  if (bestByTier.has(tier)) return bestByTier.get(tier).index;
 }
 return -1;
}

// Moves the chosen card to the front; every other card keeps its order.
export function promoteHero(items, options) {
 const index = pickHeroIndex(items, options);
 if (index <= 0) return {items: [...(items ?? [])], moved: null};
 return {items: [items[index], ...items.slice(0, index), ...items.slice(index + 1)], moved: {from: index, id: items[index].id}};
}
