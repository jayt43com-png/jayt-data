import {sample, iso, now} from '../V2-312/deal-coupons.mjs';

export function priceInput() {
 const input = sample();
 input.deal.source = {label: 'fixture', checkedAt: iso(now - 3600000), goPath: '/go/snapshot-fixture-deal'};
 input.rawSource = {...input.rawSource, source: 'fixture', observed_at: iso(now - 3600000),
  shipping: {fee: 30000, discount: 20000, source: 'fixture',
   observed_at: iso(now - 3600000), expires_at: iso(now + 3600000)}};
 return input;
}
