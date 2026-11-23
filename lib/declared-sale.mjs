// Tier B deal (Chairman 21/11): "<platform> is selling at N% off" taken from the platform's OWN feed (its list price versus its sale price), never called a JayT list price.
// Reasonableness: N between 10% and 50% (so the list price is at most twice the current price), price at least 5.000đ (no junk), price at most 1 million by default.
export const DECLARED_SALE = Object.freeze({minPct: 10, maxPct: 50, minPriceVnd: 5000, maxPriceVnd: 1000000});
const NAMES = {shopee: 'Shopee', tiktokshop: 'TikTok Shop', lazada: 'Lazada', tiki: 'Tiki', cellphones: 'CellphoneS'};
const whole = value => Number.isSafeInteger(value) && value > 0;
export function declaredSale({priceVnd, listingVnd, platform, maxPriceVnd = DECLARED_SALE.maxPriceVnd} = {}) {
 const source = Object.hasOwn(NAMES, platform) ? NAMES[platform] : null;
 if (!source || !whole(priceVnd) || !whole(listingVnd) || listingVnd <= priceVnd) return null;
 if (priceVnd < DECLARED_SALE.minPriceVnd || priceVnd > maxPriceVnd) return null;
 const off = (listingVnd - priceVnd) * 100;
 if (off < listingVnd * DECLARED_SALE.minPct || off > listingVnd * DECLARED_SALE.maxPct) return null;
 return {sale_pct_declared: Math.floor(off / listingVnd), sale_source: source};
}

// Shopee's AccessTrade feed carries no list price, only the platform's own declared percentage in `discount` (integers 2-50 on 300 sampled rows; 0 when none).
// A percentage alone never reconstructs a list price, so this tier B carries ONLY the declared percent and its source: no price_original, no saving in dong.
export function declaredPercentSale({priceVnd, pct, platform, maxPriceVnd = DECLARED_SALE.maxPriceVnd} = {}) {
 const source = Object.hasOwn(NAMES, platform) ? NAMES[platform] : null;
 if (!source || !whole(priceVnd) || !Number.isInteger(pct)) return null;
 if (priceVnd < DECLARED_SALE.minPriceVnd || priceVnd > maxPriceVnd || pct < DECLARED_SALE.minPct || pct > DECLARED_SALE.maxPct) return null;
 return {sale_pct_declared: pct, sale_source: source};
}