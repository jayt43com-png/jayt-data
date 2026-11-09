import {collectMultiCoupons} from '../scripts/coupon-multi-job.mjs';
import {couponMultiSample, sampleNow} from './coupon-multi.sample.mjs';
import permissions from '../config/campaign-permissions.json' with {type: 'json'};
export const now = sampleNow;
export const config = {...permissions, lazada_at_approved: true, channels: {...permissions.channels, lazada: {...permissions.channels.lazada, campaign: 'APPROVED', publication: 'ALLOWED_WITH_GUARD'}}};

// Synthetic fixture only: 200 distinct codes and 30 events, never published.
export function optimizerSample() {
 const sample = couponMultiSample(); delete sample.lazAffiliateCsv;
 const normalized = collectMultiCoupons(sample, {now, config});
 const records = [], events = [];
 for (const platform of ['shopee', 'tiktokshop', 'lazada', 'tiki', 'cellphones']) {
  const seed = normalized.records.find(row => row.platform === platform && row.classification.kind === 'AMOUNT');
  for (let i = 0; i < 40; i++) {
   const ship = i % 5 === 0, promo = i % 10 === 9;
   records.push({...structuredClone(seed), id: `TESTONLY_${platform}_${i}`, code: `TESTONLY_${platform}_${i}`,
    classification: {...seed.classification, kind: ship ? 'FREESHIP' : 'AMOUNT', freeship: ship, minimum_spend: 0,
     discount_value: ship ? null : 10000 + i * 1000, max_value: ship ? 25000 : null},
    ...(promo ? {payment_method: ['VNPAY', 'MoMo', 'ZaloPay'][Math.floor(i / 10) % 3], stackable_with_platform_coupon: true, stackability_source_url: seed.source_url} : {})});
  }
  for (let i = 0; i < 3; i++) events.push({id: `${platform}_dead_${i}`, coupon_id: `TESTONLY_${platform}_38`, platform,
   type: 'report_dead', created_at: new Date(now - (i + 1) * 60000).toISOString()});
  events.push({id: `${platform}_old`, coupon_id: `TESTONLY_${platform}_37`, platform, type: 'report_dead', created_at: new Date(now - 7200001).toISOString()},
   {id: `${platform}_future`, coupon_id: `TESTONLY_${platform}_37`, platform, type: 'report_dead', created_at: new Date(now + 1).toISOString()},
   {id: `${platform}_alive`, coupon_id: `TESTONLY_${platform}_37`, platform, type: 'used_success', created_at: new Date(now).toISOString()});
 }
 return {fixtureOnly: true, records, events};
}
