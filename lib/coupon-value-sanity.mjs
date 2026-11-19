const MAX_MIN_SPEND = 100_000_000;

export function checkCouponValue(coupon) {
 const {discount_type, discount_value, min_spend, max_discount} = coupon ?? {};
 const type = typeof discount_type === 'string' ? discount_type.trim() : '';
 const reasons = [];
 if (!type) reasons.push('MISSING_DISCOUNT_TYPE');
 if (type === 'percent' && !(Number.isFinite(discount_value) && discount_value >= 1 && discount_value <= 100)) {
  reasons.push('PERCENT_OUT_OF_RANGE');
 }
 if (typeof min_spend === 'number') {
  if (min_spend < 0 || min_spend > MAX_MIN_SPEND) reasons.push('MIN_SPEND_OUT_OF_RANGE');
  if (type === 'fixed' && min_spend > 0 && typeof discount_value === 'number' && discount_value > min_spend) {
   reasons.push('DISCOUNT_EXCEEDS_MIN_SPEND');
  }
 }
 if (typeof max_discount === 'number' && max_discount < 0) reasons.push('NEGATIVE_MAX_DISCOUNT');
 return {ok: reasons.length === 0, reasons};
}
