const FOOD_LABELS = {
  vietnamese: 'Quán ăn Việt',
  seafood: 'Hải sản',
  noodle: 'Quán mì',
  pho: 'Quán phở',
  bun: 'Quán bún',
  mi_quang: 'Quán mì Quảng',
};

export function categoryLabel(category, tags) {
  if (category === 'food') {
    const cuisine = typeof tags?.cuisine === 'string' ? tags.cuisine.trim().toLowerCase() : '';
    return Object.hasOwn(FOOD_LABELS, cuisine) ? FOOD_LABELS[cuisine] : 'Quán ăn';
  }
  if (category === 'cafe') return 'Quán cà phê';
  if (category === 'cinema') return 'Rạp chiếu phim';
  if (category === 'bookstore') return 'Hiệu sách';
  return 'Địa điểm';
}
