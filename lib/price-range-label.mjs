const validPrice = (value) => Number.isSafeInteger(value) && value > 0;
const formatPrice = (value) => `${String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ`;

export function priceRangeLabel({ priceMin, priceMax, priceVnd } = {}) {
  const unknown = { kind: 'unknown', label: null };
  const hasRange = priceMin != null || priceMax != null;
  if (hasRange) {
    if (!validPrice(priceMin) || !validPrice(priceMax) || priceMax < priceMin) return unknown;
    const label = formatPrice(priceMin);
    return priceMax === priceMin
      ? { kind: 'single', label }
      : { kind: 'range', label: `Từ ${label}` };
  }
  return validPrice(priceVnd) ? { kind: 'single', label: formatPrice(priceVnd) } : unknown;
}
