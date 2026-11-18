const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const money = value => `${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 20 }).format(value)}đ`;

export function voucherBasketHint({ minimum_spend, discount_value, discount_percentage, max_value } = {}) {
  const basketVnd = positive(minimum_spend) ? minimum_spend : minimum_spend == null || minimum_spend === 0 ? 0 : null;
  const basket = basketVnd === 0 ? 'Không cần mua tối thiểu' : basketVnd === null ? '' : `Mua từ ${money(basketVnd)}`;
  let savingVnd = null;
  let discount = '';
  if (positive(discount_percentage) && discount_percentage <= 100) {
    discount = `giảm ${new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 20 }).format(discount_percentage)}%`;
    if (positive(max_value)) discount += ` (tối đa ${money(max_value)})`;
  } else if (positive(discount_value)) {
    savingVnd = discount_value;
    discount = `giảm ${money(discount_value)}`;
  }
  return { basketVnd, savingVnd, label: [basket, discount].filter(Boolean).join(', ') };
}
