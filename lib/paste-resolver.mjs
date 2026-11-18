// "Dán là ra" resolver (V2-10226/10227): a pure lookup of a pasted product (already parsed to platform + product id) in the PUBLISHED snapshot.
// Only real snapshot data is returned (priceVnd, best_coupon, price_after_coupon, price_by_platform). No network, no guess: not in the snapshot -> found=false.
const SHELVES = ['deals', 'quick-picks', 'books', 'my-cabinet'];
const norm = value => String(value ?? '').toLowerCase();
const PLATFORM = {tikivn: 'tiki', tiktokshop: 'tiktok'};
const platformOf = value => PLATFORM[norm(value)] ?? norm(value);

function matches(item, platform, productId) {
 const id = norm(item?.id), wanted = norm(productId);
 if (!wanted) return false;
 const itemPlatform = platformOf(item?.platform);
 if (itemPlatform !== platform) return false;
 return id.endsWith(':' + wanted) || id.endsWith('_' + wanted) || id === wanted;
}

export function resolvePaste(parsed, snapshot) {
 const platform = platformOf(parsed?.platform), productId = parsed?.productId ?? parsed?.id;
 if (!platform || !productId) return {found: false, reason: 'LINK_NOT_PARSED'};
 for (const shelf of Array.isArray(snapshot?.shelves) ? snapshot.shelves : []) {
  if (!SHELVES.includes(shelf?.id)) continue;
  const item = (Array.isArray(shelf.items) ? shelf.items : []).find(row => matches(row, platform, productId));
  if (!item) continue;
  const price = Number.isSafeInteger(item.priceVnd) ? item.priceVnd : null;
  if (!price) return {found: false, reason: 'NO_PRICE_IN_SNAPSHOT'};
  const coupon = item.best_coupon && Number.isSafeInteger(item.price_after_coupon) && item.price_after_coupon >= 0 && item.price_after_coupon < price ?
   {best_coupon: item.best_coupon, price_after_coupon: item.price_after_coupon} : {};
  const others = Array.isArray(item.price_by_platform) ? item.price_by_platform.filter(row => platformOf(row?.platform) !== platform && Number.isSafeInteger(row?.price_vnd) && row.price_vnd < price) : [];
  const cheapest = others.sort((a, b) => a.price_vnd - b.price_vnd)[0];
  return {found: true, shelf: shelf.id, item_id: item.id, price_now: price, ...coupon, goPath: item.goPath ?? null,
   ...(cheapest ? {cheaper_elsewhere: {platform: platformOf(cheapest.platform), delta: price - cheapest.price_vnd, goPath: cheapest.source?.goPath ?? null}} : {})};
 }
 return {found: false, reason: 'NOT_IN_SNAPSHOT'};
}
