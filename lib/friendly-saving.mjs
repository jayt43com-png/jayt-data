export function friendlySaving({ priceVnd, listPriceVnd } = {}) {
  if (!Number.isSafeInteger(priceVnd) || priceVnd <= 0 ||
      !Number.isSafeInteger(listPriceVnd) || listPriceVnd <= 0) return null;

  const saving = listPriceVnd - priceVnd;
  if (saving < 5000) return null;
  const step = saving < 100000 ? 1000 : saving < 1000000 ? 5000 : 10000;
  const amountVnd = Math.floor(saving / step) * step;
  return { amountVnd, label: `Rẻ hơn khoảng ${String(amountVnd).replace(/\B(?=(\d{3})+(?!\d))/g, '.')}đ` };
}
