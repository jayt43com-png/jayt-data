const tiers = [50000, 100000, 300000, 500000, 1000000];

export function budgetBadge(priceVnd) {
  if (!Number.isSafeInteger(priceVnd) || priceVnd <= 0) return null;
  const tierVnd = tiers.find((tier) => priceVnd <= tier);
  if (tierVnd === undefined) return null;
  const amount = tierVnd === 1000000 ? '1 triệu' : `${tierVnd / 1000}K`;
  return { tierVnd, label: `${priceVnd === tierVnd ? '' : 'Dưới '}${amount}` };
}
