export function unitPrice(title, priceVnd) {
  if (typeof title !== 'string' || typeof priceVnd !== 'number' || !Number.isFinite(priceVnd) || priceVnd <= 0) return null;
  // Multipacks and ranges do not establish the amount covered by the price.
  if (/\d\s*[x×]\s*\d|\d\s*(?:kg|ml|lit|lít|g|l)\s*[x×]\s*\d|\d\s*(?:-|–|—|~|đến)\s*\d/iu.test(title)) return null;
  const matches = [...title.matchAll(/(?<![\p{L}\p{N}.,])(?:\d+(?:[.,]\d+)?)\s*(?:kg|ml|lit|lít|g|l)(?![\p{L}\p{N}])/giu)];
  if (matches.length !== 1) return null;
  const parts = matches[0][0].match(/^(\d+(?:[.,]\d+)?)\s*(kg|ml|lit|lít|g|l)$/iu);
  const quantity = Number(parts[1].replace(',', '.'));
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  const unit = parts[2].toLowerCase();
  const per = unit === 'kg' ? '1kg' : unit === 'g' ? '100g' : unit === 'ml' ? '100ml' : '1l';
  const amount = unit === 'g' || unit === 'ml' ? 100 : 1;
  const rounded = Math.ceil((priceVnd / quantity * amount) / 1000) * 1000;
  if (!Number.isSafeInteger(rounded) || rounded <= 0) return null;
  return { per, priceVnd: rounded, label: `${rounded.toLocaleString('vi-VN')}đ / ${per.replace(/^(100|1)/, '$1 ')}` };
}
