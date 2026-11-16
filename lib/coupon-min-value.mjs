export function filterSmallCoupons(coupons, {minVnd = 10000} = {}) {
 if (typeof minVnd !== 'number' || !Number.isFinite(minVnd) || minVnd < 0) throw new RangeError('minVnd must be a finite non-negative number');
 const kept = [], dropped = [];
 for (const coupon of coupons) {
  const benefit = coupon.classification ?? coupon;
  const isPercent = benefit.kind === 'PERCENT' || (benefit.kind == null && benefit.discount_percentage != null);
  // A percentage is not VND; only its explicit cap can be compared here.
  const value = isPercent ? benefit.max_value : benefit.discount_value;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
   kept.push({...coupon, reason: 'unknown_value'});
  } else if (value < minVnd) {
   dropped.push({id: coupon.voucher_id ?? coupon.id, reason: 'below_min_value'});
  } else kept.push(coupon);
 }
 return {kept, dropped};
}
