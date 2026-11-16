// The first card of "Deal hôm nay" doubles as the hero. It must be the deal that takes the most real money off AND that many people buy:
// score = saving (list price - price, from evidence) x (1 + log10(1 + units sold)). Books, whose saving is small and whose appeal is narrow,
// are only a hero when nothing else qualifies. Only a card with a proven picture, a price and a real saving can be chosen.
const BOOK = /^(?:sách|sach)\b/iu;
export function heroScore(item) {
 const saving = Number(item?.saving_vnd), sold = Number(item?.sold);
 if (!(saving > 0) || !item?.image || !(Number(item?.priceVnd) > 0)) return 0;
 return saving * (1 + Math.log10(1 + (Number.isFinite(sold) && sold > 0 ? sold : 0)));
}
const isBook = item => BOOK.test(String(item?.title ?? '')) || String(item?.id ?? '').includes('book-');
export function pickHeroIndex(items, {window = 8} = {}) {
 let best = -1, bestScore = 0, bestBook = -1, bestBookScore = 0;
 for (const [index, item] of (items ?? []).slice(0, window).entries()) {
  const score = heroScore(item);
  if (isBook(item)) { if (score > bestBookScore) { bestBook = index; bestBookScore = score; } }
  else if (score > bestScore) { best = index; bestScore = score; }
 }
 return best >= 0 ? best : bestBook;
}
// Moves the chosen card to the front; every other card keeps its order.
export function promoteHero(items, options) {
 const index = pickHeroIndex(items, options);
 if (index <= 0) return {items: [...(items ?? [])], moved: null};
 return {items: [items[index], ...items.slice(0, index), ...items.slice(index + 1)], moved: {from: index, id: items[index].id}};
}
