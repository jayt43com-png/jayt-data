const money = value => Number.isSafeInteger(value) && value > 0;

// Arithmetic only: provenance, freshness and affiliate checks remain with their
// existing gates. Never infer a missing anchor or change the supplied deal.
// discount_pct is a whole percentage, rounded to nearest (half rounds up).
export function checkDealSavingConsistency(deals) {
 if (!Array.isArray(deals)) throw new TypeError('deals must be an array');
 const violations = [];
 for (const [index, deal] of deals.entries()) {
  const add = (field, reason) => violations.push({index, id: deal?.id ?? null, field, reason});
  if (!deal || typeof deal !== 'object' || Array.isArray(deal)) {
   add('deal', 'TYPE'); continue;
  }
  const validPrice = money(deal.price);
  if (!validPrice) add('price', 'POSITIVE_SAFE_INTEGER_REQUIRED');
  const hasBefore = Object.hasOwn(deal, 'price_before');
  const hasSaving = Object.hasOwn(deal, 'saving_vnd');
  const hasPercent = Object.hasOwn(deal, 'discount_pct');
  const validBefore = hasBefore && money(deal.price_before);
  if (hasBefore && !validBefore) add('price_before', 'POSITIVE_SAFE_INTEGER_REQUIRED');
  if (!hasBefore && (hasSaving || hasPercent)) add('price_before', 'REQUIRED_FOR_SAVING');
  const validSaving = Number.isSafeInteger(deal.saving_vnd) && deal.saving_vnd >= 0;
  const validPercent = Number.isInteger(deal.discount_pct) && deal.discount_pct >= 0 && deal.discount_pct <= 100;
  if (hasSaving && !validSaving) add('saving_vnd', 'NON_NEGATIVE_SAFE_INTEGER_REQUIRED');
  if (hasPercent && !validPercent) add('discount_pct', 'INTEGER_PERCENT_REQUIRED');
  if (!validPrice || !validBefore) continue;
  if (deal.price_before < deal.price) { add('price_before', 'BELOW_PRICE'); continue; }
  const saving = deal.price_before - deal.price;
  if (hasSaving && validSaving && deal.saving_vnd !== saving) add('saving_vnd', 'ARITHMETIC_MISMATCH');
  // Integer arithmetic keeps half-percent boundaries exact at large VND values.
  const before = BigInt(deal.price_before);
  const percent = Number((BigInt(saving) * 200n + before) / (2n * before));
  if (hasPercent && validPercent && deal.discount_pct !== percent) add('discount_pct', 'ARITHMETIC_MISMATCH');
 }
 return {status: violations.length ? 'HELD' : 'PASS', checked: deals.length, violations};
}
