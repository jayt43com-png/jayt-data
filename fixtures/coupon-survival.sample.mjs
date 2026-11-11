// Synthetic inputs for the offline engine only; never published.
export const now = Date.parse('2026-11-11T05:00:00Z');
const iso = at => new Date(at).toISOString();
export function survivalSample({minutes = 5, bounces = 0} = {}) {
 const make = (id, discount, flash) => ({id, code: id, platform: 'shopee', source: 'fixture',
  observed_at: iso(now - 60000), not_before: iso(now - minutes * 60000),
  expires_at: iso(now + 3600000), window_scope: flash ? 'flash' : 'day',
  classification: {kind: 'AMOUNT', minimum_spend: 100000, discount_value: discount}});
 const records = [make('TESTONLY_FLASH', 50000, true), make('TESTONLY_BACKUP', 20000, false)];
 const events = Array.from({length: bounces}, (_, i) => ({id: 'TESTONLY_BOUNCE_' + i,
  source: 'fixture', observed_at: iso(now), type: 'rapid_recopy_bounce', platform: 'shopee',
  coupon_id: records[0].id, next_coupon_id: records[1].id, elapsed_ms: 15000,
  created_at: iso(now - (i + 1) * 3 * 60000)}));
 return {fixtureOnly: true, records, events};
}
