import assert from 'node:assert/strict';
import {test} from 'node:test';
import {applyImageTermsReviews} from '../lib/campaign-image-terms.mjs';

 test('image terms: many reviews with one changed permission -> only matching reviews accepted', () => {
 const now = Date.parse('2026-01-01T00:00:00Z');
 const source_url = 'https://api.accesstrade.vn/v1/campaigns';
 const campaigns = Array.from({length: 25}, (_, i) => ({platform: 'shopee', campaignId: `fixture-${i}`, terms: `terms-${i}`, source_url}));
 const reviews = campaigns.map(row => ({...row, reviewer: 'Fixture reviewer', reviewed_at: new Date(now).toISOString(),
  valid_until: new Date(now + 1).toISOString(), permission: 'OFFICIAL_PRODUCT_FEED_AFFILIATE_ONLY'}));
 const accepted = applyImageTermsReviews({campaigns}, {campaigns: reviews}, {now});
 assert.deepEqual(accepted.campaigns.map(row => row.campaignId), campaigns.map(row => row.campaignId));
 assert.ok(accepted.campaigns.every(row => row.status === 'VERIFIED'));
 const changed = reviews.map((row, i) => i === 0 ? {...row, permission: 'NOT_VERIFIED'} : row);
 const result = applyImageTermsReviews({campaigns}, {campaigns: changed}, {now});
 assert.deepEqual(result.campaigns.filter(row => row.status !== 'VERIFIED').map(row => row.campaignId), [campaigns[0].campaignId]);
 assert.deepEqual(result.campaigns.filter(row => row.status === 'VERIFIED').map(row => row.campaignId), campaigns.slice(1).map(row => row.campaignId));
});
